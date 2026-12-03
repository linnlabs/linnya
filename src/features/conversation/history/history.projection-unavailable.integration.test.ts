import Database from 'better-sqlite3';
import express from 'express';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { CONVERSATION_SCHEMAS } from '../../../app-hosts/linnya/adapters/persistence/event-store/conversation.schema';
import { SQLiteEventStore } from '../../../app-hosts/linnya/adapters/persistence/event-store/sqlite.implementation';
import * as reader from '../../../app-hosts/linnya/adapters/persistence/event-store/ui-projection/sqliteUiMessagesReader';
import {
  hasConversationUiProjectionRebuildFailure,
  recordConversationUiProjectionRebuildFailure,
} from '../../../app-hosts/linnya/adapters/persistence/event-store/ui-projection/projectionRebuildFailures';
import { HistoryRepository } from './history.repository';
import { HistoryService } from './history.service';
import { createHistoryRouter } from './history.router';
import { apiFetch, getApiBaseUrl } from '@/shared/services/aiService/common';
import { loadHistoryWindowTail } from '@/domains/conversation/history/orchestration/historyWindowTailLoader';
import { useMessageWindowStore } from '@/domains/conversation/message-window/store/messageWindowStore';

vi.mock('@/shared/services/aiService/common', () => ({ apiFetch: vi.fn(), getApiBaseUrl: vi.fn() }));

const cleanups: (() => void | Promise<void>)[] = [];

async function setup() {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY); CREATE TABLE assets (id TEXT PRIMARY KEY);');
  for (const schema of CONVERSATION_SCHEMAS) db.exec(schema);
  cleanups.push(() => { db.close(); });
  const seed = (conversationId: string, status: 'pending' | 'ready') => {
    db.prepare('INSERT INTO conversations (conversation_id, created_at, last_event_at) VALUES (?, 1, 1)').run(conversationId);
    db.prepare(`
      INSERT INTO conversation_ui_projection_state (conversation_id, status, revision, last_event_rowid, rebuilt_at)
      VALUES (?, ?, 1, 0, NULL)
    `).run(conversationId, status);
  };
  const repository = new HistoryRepository(new SQLiteEventStore(db), {
    readTail: (id, limit) => reader.readTail(db, id, limit),
    readBefore: (id, cursor, limit) => reader.readBefore(db, id, cursor, limit),
    readAfter: (id, cursor, limit) => reader.readAfter(db, id, cursor, limit),
    readAround: (id, anchor, limit) => reader.readAround(db, id, anchor, limit),
    readWindowRefresh: (id, query) => reader.readWindowRefresh(db, id, query),
    readRunFinalAnswer: (id, run) => reader.readRunFinalAnswer(db, id, run),
    readTurnIndex: id => reader.readTurnIndex(db, id),
    readSubrunTrace: (id, parent, child, options) => reader.readSubrunTrace(db, id, parent, child, options),
    hasProjectionRebuildFailure: id => hasConversationUiProjectionRebuildFailure(db, id),
  });
  const service = new HistoryService(repository,
    { requestDeletion: async () => { throw new Error('Unexpected deletion'); } },
    { readPendingConversationIds: async () => new Set(), retryPending: async () => { throw new Error('Unexpected cleanup'); } },
    async () => null,
  );
  const app = express();
  app.use('/api/v1/conversation', createHistoryRouter(service));
  const server = await new Promise<Server>(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  cleanups.push(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP address');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  vi.mocked(getApiBaseUrl).mockResolvedValue(baseUrl);
  vi.mocked(apiFetch).mockImplementation((input, init) => fetch(input, init));
  const get = async (conversationId: string, path: string) => {
    const response = await fetch(`${baseUrl}/api/v1/conversation/${conversationId}/${path}`);
    return { status: response.status, body: await response.json() };
  };
  return { db, seed, service, get };
}

const WINDOW_PATHS = [
  'ui-messages/tail?limit=10',
  'ui-messages/before?cursor=5&limit=10',
  'ui-messages/after?cursor=5&limit=10',
  'ui-messages/around?anchor_message_id=message-1&limit=10',
  'ui-messages/refresh?known_revision=1&first_sort_seq=1&last_sort_seq=2&follow_tail=true',
];

describe('UI read model 重建失败 → 历史窗口无法显示', () => {
  beforeEach(() => { setActivePinia(createPinia()); vi.resetAllMocks(); });
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  it('只有 pending 且记下重建失败时，窗口端点才答 unavailable', async () => {
    const { db, seed, get } = await setup();
    seed('stuck', 'pending');
    for (const path of WINDOW_PATHS) {
      expect(await get('stuck', path), path).toEqual({
        status: 409, body: { success: false, status: 'preparing', conversation_id: 'stuck' },
      });
    }

    recordConversationUiProjectionRebuildFailure(db, 'stuck', 'old tool result shape');
    for (const path of WINDOW_PATHS) {
      expect(await get('stuck', path), path).toEqual({
        status: 409, body: { success: false, status: 'unavailable', conversation_id: 'stuck' },
      });
    }
  });

  it('其他会话、ready 会话与 CLI 读取合同不受失败记录影响', async () => {
    const { db, seed, service, get } = await setup();
    seed('stuck', 'pending');
    seed('waiting', 'pending');
    seed('readable', 'ready');
    recordConversationUiProjectionRebuildFailure(db, 'stuck', 'old tool result shape');
    recordConversationUiProjectionRebuildFailure(db, 'readable', 'stale record');

    expect((await get('waiting', 'ui-messages/tail?limit=10')).body.status).toBe('preparing');
    expect(await get('readable', 'ui-messages/tail?limit=10')).toMatchObject({
      status: 200, body: { success: true, conversation_id: 'readable', messages: [] },
    });
    // CLI 经同一 service 读取，messages 合同里仍只有 preparing。
    expect(await service.readUiMessagesTail('stuck', 10)).toEqual({ status: 'preparing', conversation_id: 'stuck' });
  });

  it('Renderer 打开对话时把 unavailable 当作终态，不进入 preparing', async () => {
    const { db, seed } = await setup();
    seed('stuck', 'pending');
    seed('waiting', 'pending');
    recordConversationUiProjectionRebuildFailure(db, 'stuck', 'old tool result shape');

    await expect(loadHistoryWindowTail('waiting', 80)).resolves.toBe('preparing');
    expect(useMessageWindowStore().status).toBe('preparing');

    await expect(loadHistoryWindowTail('stuck', 80)).resolves.toBe('unavailable');
    expect(useMessageWindowStore()).toMatchObject({
      conversationId: 'stuck', status: 'unavailable', error: null, rows: [], loadingMode: null,
    });
  });
});
