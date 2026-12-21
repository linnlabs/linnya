// @vitest-environment jsdom
import { Editor, type JSONContent } from '@tiptap/core';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownRevisionCommitSchema, type MarkdownRevisionSnapshot } from '@app/schemas';

vi.hoisted(() => Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} }));
const mocks = vi.hoisted(() => ({ read: vi.fn(), commit: vi.fn() }));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: { 'read-document': mocks.read, 'commit-markdown-revision': mocks.commit } }));
vi.mock('../../../../../../../shared/services/markdownService', () => ({ parseMarkdown: vi.fn(), parseMarkdownToBlocksByStreaming: vi.fn() }));
vi.mock('../../../../../services/markdownRuntime/parser', async () => {
  const { parseMarkdownToBlocksInNode } = await import('src/domains/markdown/features/normalization');
  return { parseMarkdownToBlockEvents: parseMarkdownToBlocksInNode };
});

import { getAllExtensions } from '../../../../../core/extensionRegistry';
import { parseEditorDocumentJson } from '../../../../../functions/parseEditorDocumentJson';
import { beginMarkdownDocumentSession, loadMarkdownDocumentSession } from '../../../../document-session';
import { useRevisionStore } from '../../../useRevisionStore';

const editors: Editor[] = [];
beforeEach(() => { vi.clearAllMocks(); setActivePinia(createPinia()); });
afterEach(() => { editors.splice(0).forEach(editor => editor.destroy()); });

const root = (id: string, content: JSONContent): JSONContent => ({ type: 'rootBlock', attrs: { id }, content: [content] });
const placeholder = (id: string): JSONContent => ({ type: 'baseBlock', attrs: { id: `${id}-content`, blockType: 'base' } });

/** 全文写入会把每一项的层级和间隔随提议保存，单块 Markdown 的前导空格只是投影结果。 */
const proposals = [
  { id: 'step', markdown: '10. 第十步', level: 0, spacing: 'loose', listType: 'ordered', start: 10, marker: '.' },
  { id: 'child', markdown: '    - 子项', level: 1, spacing: 'tight', listType: 'bullet', marker: '-' },
  { id: 'grandchild', markdown: '      3) 孙项', level: 2, spacing: 'tight', listType: 'ordered', start: 3, marker: ')' },
] as const;

function snapshot(): MarkdownRevisionSnapshot {
  return {
    versionNumber: 1,
    content: { type: 'doc', content: [
      root('anchor', { type: 'baseBlock', attrs: { id: 'anchor-content', blockType: 'base' }, content: [{ type: 'text', text: '前文' }] }),
      ...proposals.map(({ id }) => root(id, placeholder(id))),
    ] },
    pendingRevisions: proposals.map(({ id, markdown, level, spacing }, index) => ({
      id: `pending-${id}`, revision: 1, blockId: id, newMarkdown: markdown, source: 'ai', operation: 'insert',
      metaJson: JSON.stringify({ operation: 'insert', anchorBlockId: 'anchor', listLevel: level, listSeparatorBefore: spacing }),
      createdAt: index + 1, updatedAt: 1,
    })),
  };
}

async function open(editor: Editor) {
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot() });
  await loadMarkdownDocumentSession(editor, beginMarkdownDocumentSession(editor, 'doc', { setDirty: vi.fn(), reportError: vi.fn() }));
}

function createEditor() {
  const editor = new Editor({ extensions: getAllExtensions({ layoutManagerInstance: ref(null), findReplaceStore: null }) });
  editors.push(editor);
  return editor;
}

const listItems = (editor: Editor) => editor.getJSON().content?.slice(1).map(node => node.content?.[0]);

describe('新增列表项在审阅时的样子', () => {
  it('按提议的层级、编号、标记和间隔显示，重新打开后不变', async () => {
    const editor = createEditor();
    const expected = proposals.map(({ level, spacing, listType, marker, ...item }) => expect.objectContaining({
      type: 'listItemBlock',
      attrs: expect.objectContaining({
        level, listType, marker, separatorBefore: spacing, ...('start' in item ? { start: item.start } : {}),
      }),
    }));
    await open(editor);
    expect(listItems(editor)).toEqual(expected);
    await open(editor);
    expect(listItems(editor)).toEqual(expected);
  });

  it('拒绝时提交的正文仍是打开时的正文，占位块不带着列表格式写回', async () => {
    const editor = createEditor();
    await open(editor);
    const original = parseEditorDocumentJson(snapshot().content, editor.schema).toJSON();
    mocks.commit.mockImplementation(async (input: unknown) => ({
      success: true, data: { content: MarkdownRevisionCommitSchema.parse(input).baseline, versionNumber: 2, pendingRevisions: [] },
    }));
    await useRevisionStore(editor).rejectAllRevisionsInDocument();
    expect(MarkdownRevisionCommitSchema.parse(mocks.commit.mock.lastCall?.[0]).baseline).toEqual(original);
  });
});
