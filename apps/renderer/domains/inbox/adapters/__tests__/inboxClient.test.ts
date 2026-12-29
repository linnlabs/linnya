// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { inboxClient } from '../inboxClient';

const SAMPLE_ITEM = {
  id: 'item-1',
  project_id: 'p1',
  source: 'email',
  account: 'ops@example.com',
  external_id: 'ext-1',
  title: '发货确认',
  direction: 'incoming' as const,
  sender: '李四',
  summary: '已发货',
  url: 'https://example.com/1',
  occurred_at: 1_700_000_000_000,
  received_at: 1_700_000_001_000,
  read_at: null,
  handled_at: null,
  conversation_id: null,
  delivery: 'none' as const,
};

const SAMPLE_OVERVIEW_ITEM = {
  id: 'item-1',
  project_id: 'p1',
  source: 'email',
  sender: '李四',
  title: '发货确认',
  summary: '已发货',
  direction: 'incoming' as const,
  received_at: 1_700_000_001_000,
  read_at: null,
  handled_at: null,
};

describe('inboxClient 合同解析', () => {
  const originalElectronApi = window.electronAPI;

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(window, 'electronAPI', {
      value: originalElectronApi,
      configurable: true,
      writable: true,
    });
  });

  it('按 @app/schemas/inbox 真实合同解析 overview、list、update、configure 与 onNotify，且不再暴露 pendingTotal', async () => {
    expect('pendingTotal' in inboxClient).toBe(false);

    let notifyHandler: ((event: unknown, open: boolean) => void) | undefined;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const unsubscribeChanged = vi.fn();
    const unsubscribeNotify = vi.fn();
    const inboxBridge = {
      overview: vi.fn().mockResolvedValueOnce({
        items: [SAMPLE_OVERVIEW_ITEM],
        next_cursor: 'opaque-cursor-2',
      }),
      list: vi.fn()
        .mockResolvedValueOnce({
          items: [SAMPLE_ITEM],
          pending_count: 1,
          unread_count: 1,
          next_cursor: 'cursor-2',
          settings: { muted: false, conversation_id: null },
        })
        .mockResolvedValueOnce({ invalid: true }),
      update: vi.fn().mockResolvedValueOnce({ ...SAMPLE_ITEM, handled_at: 1_700_000_002_000 }),
      configure: vi.fn().mockResolvedValueOnce({ muted: true, conversation_id: 'c1' }),
      onChanged: vi.fn().mockReturnValue(unsubscribeChanged),
      onNotify: vi.fn((cb: (event: unknown, open: boolean) => void) => {
        notifyHandler = cb;
        return unsubscribeNotify;
      }),
    };

    Object.defineProperty(window, 'electronAPI', {
      value: { inbox: inboxBridge },
      configurable: true,
      writable: true,
    });

    const overviewPage = await inboxClient.overview({ status: 'pending', limit: 30 });
    expect(overviewPage.items).toHaveLength(1);
    expect(overviewPage.next_cursor).toBe('opaque-cursor-2');
    expect(inboxBridge.overview).toHaveBeenCalledWith({ status: 'pending', limit: 30 });

    const page = await inboxClient.list({ project_id: 'p1', status: 'pending', limit: 20 });
    expect(page.items).toHaveLength(1);
    expect(page.next_cursor).toBe('cursor-2');
    expect(inboxBridge.list).toHaveBeenCalledWith({ project_id: 'p1', status: 'pending', limit: 20 });

    await expect(inboxClient.list({ project_id: 'p1' })).rejects.toThrow();

    const updated = await inboxClient.update({ project_id: 'p1', item_id: 'item-1', action: 'handle' });
    expect(updated.handled_at).toBe(1_700_000_002_000);

    const configured = await inboxClient.configure({ project_id: 'p1', muted: true, conversation_id: 'c1' });
    expect(configured).toEqual({ muted: true, conversation_id: 'c1' });

    const received: unknown[] = [];
    const disposeChanged = inboxClient.onChanged(() => undefined);
    const disposeNotify = inboxClient.onNotify((event, open) => received.push({ event, open }));

    notifyHandler?.({ project_id: 'p1', item_id: 'item-1', count: 1 }, false);
    notifyHandler?.({ project_id: 123 }, true);
    expect(received).toEqual([{ event: { project_id: 'p1', item_id: 'item-1', count: 1 }, open: false }]);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    disposeChanged();
    disposeNotify();
    expect(unsubscribeChanged).toHaveBeenCalledOnce();
    expect(unsubscribeNotify).toHaveBeenCalledOnce();
  });
});
