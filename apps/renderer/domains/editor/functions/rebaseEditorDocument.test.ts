import { describe, expect, it } from 'vitest';
import { Schema, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { DocumentRebaseConflictError, rebaseEditorDocument } from './rebaseEditorDocument';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    block: {
      group: 'block',
      content: 'inline*',
      attrs: { id: { default: null } },
      toDOM: () => ['div', 0],
      parseDOM: [{ tag: 'div' }],
    },
    text: { group: 'inline' },
  },
  marks: {},
});

function doc(blocks: readonly (readonly [id: string, text: string])[]): ProseMirrorNode {
  return schema.node('doc', null, blocks.map(([id, text]) => (
    schema.node('block', { id }, text ? [schema.text(text)] : [])
  )));
}

function catchError(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error('预期抛出错误');
}

const overlapKey = 'workspace.fileManager.markdown.overlappingEditConflict';
const reorderKey = 'workspace.fileManager.markdown.concurrentReorderConflict';

describe('rebaseEditorDocument', () => {
  it('同一段两边都改时抛带重叠冲突文案的错误，原句保留在 message', () => {
    const error = catchError(() => rebaseEditorDocument(
      doc([['b1', '原文']]),
      doc([['b1', '本地修改']]),
      doc([['b1', '远端修改']]),
    ));
    expect(error).toBeInstanceOf(DocumentRebaseConflictError);
    expect(error).toMatchObject({
      message: '本地编辑与远端修改重叠，已保留本地内容，请先处理冲突。',
      userMessage: { key: overlapKey },
    });
  });

  it.each([
    {
      label: '新增块身份冲突',
      base: [['b1', '原文']] as const,
      local: [['b1', '原文'], ['new-block-id', '本地新增']] as const,
      remote: [['b1', '原文'], ['new-block-id', '远端新增']] as const,
      id: 'new-block-id',
    },
    {
      label: '块删除与编辑冲突',
      base: [['b1', '原文'], ['deleted-block-id', '原文']] as const,
      local: [['b1', '原文']] as const,
      remote: [['b1', '原文'], ['deleted-block-id', '远端编辑']] as const,
      id: 'deleted-block-id',
    },
  ])('$label 走同一重叠冲突文案，内部编号只留在 message 里', ({ base, local, remote, id }) => {
    const error = catchError(() => rebaseEditorDocument(doc(base), doc(local), doc(remote)));
    expect(error).toBeInstanceOf(DocumentRebaseConflictError);
    const conflict = error as DocumentRebaseConflictError;
    expect(conflict.userMessage).toEqual({ key: overlapKey });
    expect(conflict.message).toContain(id);
    expect(JSON.stringify(conflict.userMessage)).not.toContain(id);
  });

  it('两边都调整段落顺序时抛并发重排冲突文案', () => {
    const error = catchError(() => rebaseEditorDocument(
      doc([['a', '一'], ['b', '二'], ['c', '三']]),
      doc([['b', '二'], ['a', '一'], ['c', '三']]),
      doc([['a', '一'], ['c', '三'], ['b', '二']]),
    ));
    expect(error).toBeInstanceOf(DocumentRebaseConflictError);
    expect(error).toMatchObject({
      message: '文档发生并发重排，已保留本地内容，请先处理冲突。',
      userMessage: { key: reorderKey },
    });
  });

  it('文档块身份缺失或重复仍是普通程序状态错误', () => {
    const error = catchError(() => rebaseEditorDocument(
      doc([['dup', '原文']]),
      doc([['dup', '本地一'], ['dup', '本地二']]),
      doc([['dup', '远端修改']]),
    ));
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(DocumentRebaseConflictError);
    expect(error).toMatchObject({ message: '文档块身份缺失或重复' });
    expect(Reflect.get(error as Error, 'userMessage')).toBeUndefined();
  });

  it('不同段落分别改动仍可正常合并', () => {
    const merged = rebaseEditorDocument(
      doc([['a', '原文一'], ['b', '原文二']]),
      doc([['a', '本地修改'], ['b', '原文二']]),
      doc([['a', '原文一'], ['b', '远端修改']]),
    );
    expect(merged.textContent).toBe('本地修改远端修改');
  });
});
