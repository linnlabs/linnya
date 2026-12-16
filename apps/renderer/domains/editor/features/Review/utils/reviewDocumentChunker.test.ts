// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { Editor, Node } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportReviewDocumentChunk, groupReviewDocumentChunks } from './reviewDocumentChunker';

const Root = Node.create({
  name: 'rootBlock',
  content: 'baseBlock',
  addAttributes: () => ({ id: { default: null } }),
  renderHTML: () => ['section', 0],
});
const Base = Paragraph.extend({ name: 'baseBlock', addAttributes: () => ({ id: { default: null } }) });

const cleanup: (() => void)[] = [];

function createEditor(ids: string[]) {
  const editor = new Editor({
    extensions: [Document.extend({ content: 'rootBlock+' }), Root, Base, Text],
    content: {
      type: 'doc',
      content: ids.map((id, index) => ({
        type: 'rootBlock',
        attrs: { id },
        content: [{ type: 'baseBlock', attrs: { id: `${id}-p` }, content: [{ type: 'text', text: `块${index + 1}` }] }],
      })),
    },
  });
  cleanup.push(() => editor.destroy());
  return editor;
}

function deleteRoot(editor: Editor, blockId: string) {
  editor.state.doc.forEach((node, offset) => {
    if (node.attrs.id === blockId) {
      editor.view.dispatch(editor.state.tr.delete(offset, offset + node.nodeSize));
    }
  });
}

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
});
afterEach(() => {
  cleanup.splice(0).forEach(dispose => dispose());
  vi.unstubAllGlobals();
});

describe('reviewDocumentChunker', () => {
  it('按块数和字符数规划分组，并在导出时把版本号直接写入 DocumentView', async () => {
    const editor = createEditor(['a', 'b', 'c']);
    const groups = await groupReviewDocumentChunks({
      editor,
      config: { maxBlocksPerChunk: 2, maxCharsPerChunk: 10000 },
    });
    expect(groups.map(group => ({ chunkIndex: group.chunkIndex, blockIds: [...group.blockIds] }))).toEqual([
      { chunkIndex: 0, blockIds: ['a', 'b'] },
      { chunkIndex: 1, blockIds: ['c'] },
    ]);

    const chunk = await exportReviewDocumentChunk({
      editor,
      documentId: 'doc-1',
      group: groups[0],
      versionNumber: 3,
    });
    expect(chunk?.document_fragment).toContain('document_id: doc-1\ndocument_version: 3\ndoc_type: markdown');
    expect(chunk?.document_fragment).toContain('块1');
    expect(chunk?.document_fragment).toContain('块2');
    expect(chunk?.document_fragment).not.toContain('块3');
    expect(chunk?.document_fragment).toContain('blocks_shown: 2');
    expect(chunk?.document_fragment).toContain('blocks_total: 3');
  });

  it('发送前重新导出时跳过已删块，不纳入后来新增块，整组删光返回 null', async () => {
    const editor = createEditor(['a', 'b']);
    const groups = await groupReviewDocumentChunks({
      editor,
      config: { maxBlocksPerChunk: 2, maxCharsPerChunk: 10000 },
    });
    deleteRoot(editor, 'b');
    const newNode = editor.schema.nodeFromJSON({
      type: 'rootBlock',
      attrs: { id: 'new' },
      content: [{ type: 'baseBlock', attrs: { id: 'new-p' }, content: [{ type: 'text', text: '新增块' }] }],
    });
    editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, newNode));

    const chunk = await exportReviewDocumentChunk({
      editor,
      documentId: 'doc-1',
      group: groups[0],
      versionNumber: 2,
    });
    expect(chunk?.document_fragment).toContain('块1');
    expect(chunk?.document_fragment).not.toContain('块2');
    expect(chunk?.document_fragment).not.toContain('新增块');
    expect(chunk?.blocksCount).toBe(1);

    deleteRoot(editor, 'a');
    expect(await exportReviewDocumentChunk({
      editor,
      documentId: 'doc-1',
      group: groups[0],
      versionNumber: 2,
    })).toBeNull();
  });
});
