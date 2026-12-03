// @vitest-environment jsdom
import { Editor, type JSONContent } from '@tiptap/core';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MarkdownRevisionSnapshot } from '@app/schemas';
import { importMarkdownToDocJson } from 'src/domains/markdown';

vi.hoisted(() => Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} }));
const mocks = vi.hoisted(() => ({ read: vi.fn(), commit: vi.fn() }));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: { 'read-document': mocks.read, 'commit-markdown-revision': mocks.commit } }));
vi.mock('../../../../../../../shared/services/markdownService', () => ({ parseMarkdown: vi.fn(), parseMarkdownToBlocksByStreaming: vi.fn() }));
vi.mock('../../../../../services/markdownRuntime/parser', async () => {
  const { parseMarkdownToBlocksInNode } = await import('src/domains/markdown/features/normalization');
  return { parseMarkdownToBlockEvents: parseMarkdownToBlocksInNode };
});

import { getAllExtensions } from '../../../../../core/extensionRegistry';
import { beginMarkdownDocumentSession, loadMarkdownDocumentSession } from '../../../../document-session';
import { useRevisionStore } from '../../../useRevisionStore';
import { readRevisionIndicatorSummary } from '../../../readModel';

const editors: Editor[] = [];
const BASELINE_TABLE = [
  '| 模块 | 现状 | 缺口 |',
  '| --- | --- | --- |',
  '| 文档数据库 | SQLite 与文件存储 | 保持 |',
  '| 审阅 | 待定修订与批注 | 没有统一入口 |',
  '| 自动化 | 没有调度器 | 由外部触发 |',
].join('\n');
// 只改第二、三行各一格，表头与第一行不动。
const PROPOSED_TABLE = BASELINE_TABLE
  .replace('没有统一入口', '侧栏已显示运行状态')
  .replace('没有调度器', '已有定时任务');

function createEditor() {
  setActivePinia(createPinia());
  const editor = new Editor({
    extensions: getAllExtensions({ layoutManagerInstance: ref(null), findReplaceStore: null }),
    content: { type: 'doc', content: [{ type: 'rootBlock', attrs: { id: 'placeholder' }, content: [{ type: 'baseBlock', attrs: { id: 'placeholder-content', blockType: 'base' } }] }] },
  });
  editors.push(editor);
  return editor;
}

async function importDocument(markdown: string): Promise<JSONContent> {
  const imported = (await importMarkdownToDocJson(markdown)).docJson;
  if (!imported) throw new Error('表格导入失败');
  return imported;
}

function tableRootId(document: JSONContent): string {
  const id: unknown = document.content?.[0]?.attrs?.id;
  if (typeof id !== 'string') throw new Error('基线缺少表格根块');
  return id;
}

async function openWithTableUpdate(editor: Editor, baseline: JSONContent, newMarkdown: string) {
  const data: MarkdownRevisionSnapshot = {
    content: baseline, versionNumber: 1,
    pendingRevisions: [{ id: 'pending-table', revision: 1, blockId: tableRootId(baseline), newMarkdown,
      source: 'ai', operation: 'update', metaJson: JSON.stringify({ operation: 'update' }), createdAt: 1, updatedAt: 1 }],
  };
  mocks.read.mockResolvedValueOnce({ success: true, data });
  const session = beginMarkdownDocumentSession(editor, 'table-document', { setDirty: vi.fn(), reportError: vi.fn() });
  await loadMarkdownDocumentSession(editor, session);
  return useRevisionStore(editor);
}

/** 文档里带某种修订标记的文字总长，即读者看到的删除线／新增下划线的字数。 */
function markedTextLength(editor: Editor, changeType: 'insert' | 'delete'): number {
  let length = 0;
  editor.state.doc.descendants(node => {
    if (node.isText && node.marks.some(mark => mark.type.name === 'revisionMark' && mark.attrs.changeType === changeType)) {
      length += node.text?.length ?? 0;
    }
  });
  return length;
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => { editors.splice(0).forEach(editor => editor.destroy()); vi.restoreAllMocks(); });

it('表格被改写时，画了删除线的旧内容计入该块与全文的删除数', async () => {
  const editor = createEditor();
  const baseline = await importDocument(BASELINE_TABLE);
  const store = await openWithTableUpdate(editor, baseline, PROPOSED_TABLE);
  const blockId = tableRootId(baseline);

  expect(store.getCanonicalSession(blockId)?.projection).toBe('ready');
  const struck = markedTextLength(editor, 'delete');
  const added = markedTextLength(editor, 'insert');
  // 夹具确实画出了删除线与新增，否则下面的相等没有意义。
  expect(struck).toBeGreaterThan(0);
  expect(added).toBeGreaterThan(0);

  // 块头的“+X / −Y”与底部“待处理修订”的合计都必须和读者看到的标记一致。
  const summary = readRevisionIndicatorSummary(store.getCanonicalSession(blockId));
  expect({ insertCount: summary.insertCount, deleteCount: summary.deleteCount })
    .toEqual({ insertCount: added, deleteCount: struck });
  expect(store.canonicalPendingStats.value).toEqual({ insertCount: added, deleteCount: struck });
});
