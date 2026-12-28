// @vitest-environment jsdom
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarkdownRevisionCommit, MarkdownRevisionSnapshot } from '@app/schemas';
import { importMarkdownToDocJson } from 'src/domains/markdown';

vi.hoisted(() => Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} }));
const mocks = vi.hoisted(() => ({ read: vi.fn(), commit: vi.fn(), dirty: vi.fn(), report: vi.fn() }));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: { 'read-document': mocks.read, 'commit-markdown-revision': mocks.commit } }));
vi.mock('../../../../../shared/services/markdownService', () => ({ parseMarkdown: vi.fn(), parseMarkdownToBlocksByStreaming: vi.fn() }));
vi.mock('../../../services/markdownRuntime/parser', async () => {
  const { parseMarkdownToBlocksInNode } = await import('src/domains/markdown/features/normalization');
  return { parseMarkdownToBlockEvents: parseMarkdownToBlocksInNode };
});

import { getAllExtensions } from '../../../core/extensionRegistry';
import { alignEditorDocument } from '../../../functions/alignEditorDocument';
import { parseEditorDocumentJson } from '../../../functions/parseEditorDocumentJson';
import { getRenderVirtualizationState, renderVirtualizationPluginKey, switchRenderVirtualizationInUpdate } from '../../RenderVirtualization/state/renderVirtualizationPlugin';
import { useRevisionStore } from '../../Revision/runtime';
import { beginMarkdownDocumentSession, loadMarkdownDocumentSession, refreshMarkdownDocumentSession, saveMarkdownDocumentSession } from '../index';

type Pending = MarkdownRevisionSnapshot['pendingRevisions'];
type Block = readonly [id: string, text: string];

const paragraph = ([id, text]: Block): JSONContent => ({ type: 'rootBlock', attrs: { id }, content: [
  { type: 'baseBlock', attrs: { id: `${id}-text` }, ...(text ? { content: [{ type: 'text', text }] } : {}) },
] });
const documentOf = (blocks: readonly Block[]): JSONContent => ({ type: 'doc', content: blocks.map(paragraph) });
const suggestion = (blockId: string, newMarkdown: string, revision = 1): Pending[number] => ({ id: `pending-${blockId}`, revision, blockId,
  newMarkdown, source: 'ai', operation: 'update', metaJson: null, createdAt: 1, updatedAt: revision });
const start: readonly Block[] = [['a', '第一段'], ['b', '第二段'], ['c', '第三段']];

async function imported(markdown: string): Promise<JSONContent> {
  const { docJson } = await importMarkdownToDocJson(markdown);
  if (!docJson) throw new Error('夹具 Markdown 没有内容');
  return docJson;
}

const editors: Editor[] = [];
let version: number;
/** 产品按段落数和功能开关判断是否启用虚拟化，这里只控制判断结果。 */
let longDocument = false;
async function open(content: JSONContent, pending: Pending = [], prepare?: (editor: Editor) => void): Promise<Editor> {
  setActivePinia(createPinia());
  const editor = new Editor({ extensions: getAllExtensions({ findReplaceStore: null }), content: documentOf([['x', '']]) });
  editors.push(editor);
  mocks.read.mockResolvedValueOnce({ success: true, data: { content, pendingRevisions: pending, versionNumber: version } });
  await loadMarkdownDocumentSession(editor, beginMarkdownDocumentSession(editor, 'doc', { setDirty: mocks.dirty, reportError: mocks.report,
    prepareUpdate: transaction => { switchRenderVirtualizationInUpdate(transaction, editor.state, longDocument || getRenderVirtualizationState(editor.state)?.enabled === true); } }));
  prepare?.(editor);
  return editor;
}
/** 数据库里来了新版本（Agent、CLI 或另一个入口写入），当前编辑器收到通知后同步。 */
async function updateElsewhere(editor: Editor, content: JSONContent, pending: Pending = []): Promise<void> {
  mocks.read.mockResolvedValueOnce({ success: true, data: { content, pendingRevisions: pending, versionNumber: ++version } });
  await refreshMarkdownDocumentSession(editor, 'doc');
}
/** 保存当前正文，等同自动保存落库。 */
async function save(editor: Editor, pending: Pending = []): Promise<void> {
  mocks.read.mockResolvedValueOnce({ success: true, data: { content: savedContent, pendingRevisions: pending, versionNumber: version } });
  await saveMarkdownDocumentSession(editor, 'doc');
}
let savedContent: unknown;

const texts = (editor: Editor): string[] => {
  const result: string[] = [];
  editor.state.doc.forEach(root => { result.push(root.textContent); });
  return result;
};
function endOf(editor: Editor, id: string): number {
  let end = -1;
  editor.state.doc.forEach((root, position) => { if (root.attrs.id === id) end = position + root.nodeSize - 2; });
  if (end < 0) throw new Error(`没有段落 ${id}`);
  return end;
}
function type(editor: Editor, id: string, text: string): void {
  editor.commands.setTextSelection(endOf(editor, id));
  editor.view.dispatch(editor.state.tr.insertText(text));
}
const rootById = (document: ProseMirrorNode, id: string): ProseMirrorNode => {
  for (let index = 0; index < document.childCount; index++) if (document.child(index).attrs.id === id) return document.child(index);
  throw new Error(`没有段落 ${id}`);
};

beforeEach(() => {
  vi.clearAllMocks();
  version = 1;
  longDocument = false;
  savedContent = undefined;
  mocks.commit.mockImplementation(async (request: MarkdownRevisionCommit) => {
    savedContent = request.baseline;
    return { success: true, data: { content: request.baseline, pendingRevisions: [], versionNumber: ++version } };
  });
});
afterEach(() => { editors.splice(0).forEach(editor => editor.destroy()); document.body.replaceChildren(); });

describe('文档在别处更新后，撤销和重做只管用户自己的输入', () => {
  it('连续整段替换按区间映射，跨区间的选区和中间一段的输入历史都保留', async () => {
    const source = Array.from({ length: 101 }, (_, i): Block => [String(i), '海岸调查']);
    const editor = await open(documentOf(source));
    type(editor, '50', '手写');
    editor.commands.setTextSelection({ from: endOf(editor, '20') - 1, to: endOf(editor, '80') });
    const changed = source.map(([id, text]): Block => [id, id === '50' ? text : '东湾' + text]);
    const steps: number[] = [];
    editor.on('transaction', ({ transaction }) => {
      if (transaction.docChanged) steps.push(transaction.steps.length);
    });
    await updateElsewhere(editor, documentOf(changed));
    expect(editor.state.selection.from).toBe(endOf(editor, '20') - 1);
    expect(editor.state.selection.to).toBe(endOf(editor, '80'));
    expect(texts(editor)[50]).toBe('海岸调查手写');
    expect(steps).toEqual([2]);
    editor.commands.undo();
    expect(texts(editor)).toEqual(changed.map(([, text]) => text));
    editor.commands.redo();
    expect(texts(editor)[50]).toBe('海岸调查手写');
  });

  it('别处改了另一段、又在前面插入一段：撤销只去掉自己打的字，重做恢复', async () => {
    const editor = await open(documentOf(start));
    type(editor, 'b', '手写');
    await updateElsewhere(editor, documentOf([['new', '插到最前'], ['a', '第一段'], ['b', '第二段'], ['c', '第三段改过']]));
    expect(texts(editor)).toEqual(['插到最前', '第一段', '第二段手写', '第三段改过']);
    editor.commands.undo();
    expect(texts(editor)).toEqual(['插到最前', '第一段', '第二段', '第三段改过']);
    expect(mocks.dirty).toHaveBeenLastCalledWith(true);
    editor.commands.redo();
    expect(texts(editor)).toEqual(['插到最前', '第一段', '第二段手写', '第三段改过']);
  });

  it('刚打过字的段落在别处被删掉：那一步作废，不把段落带回来，更早的输入仍能撤销', async () => {
    const editor = await open(documentOf(start));
    savedContent = documentOf(start);
    type(editor, 'a', '早');
    type(editor, 'b', '晚');
    await save(editor);
    await updateElsewhere(editor, documentOf([['a', '第一段早'], ['c', '第三段']]));
    expect(texts(editor)).toEqual(['第一段早', '第三段']);
    editor.commands.undo();
    expect(texts(editor)).toEqual(['第一段早', '第三段']);
    editor.commands.undo();
    expect(texts(editor)).toEqual(['第一段', '第三段']);
  });

  it.each([
    ['改在自己打的字中间', '第二段今天的天气很好'],
    ['整段重写', '完全不同的一段'],
  ])('同一段在别处被改（%s）：撤销不去掉别处改的内容', async (_name, rewritten) => {
    const editor = await open(documentOf(start));
    savedContent = documentOf(start);
    type(editor, 'a', '早');
    type(editor, 'b', '今天天气好');
    await save(editor);
    await updateElsewhere(editor, documentOf([['a', '第一段早'], ['b', rewritten], ['c', '第三段']]));
    editor.commands.undo();
    expect(texts(editor)).toEqual(['第一段早', rewritten, '第三段']);
    editor.commands.undo();
    expect(texts(editor)).toEqual(['第一段', rewritten, '第三段']);
    editor.commands.redo();
    expect(texts(editor)).toEqual(['第一段早', rewritten, '第三段']);
  });

  it('自己新写的一整段在别处被改写：撤销不删掉改写后的内容', async () => {
    const editor = await open(documentOf([['a', '第一段'], ['b', '']]));
    savedContent = documentOf([['a', '第一段'], ['b', '']]);
    type(editor, 'b', '我写的整段');
    await save(editor);
    await updateElsewhere(editor, documentOf([['a', '第一段'], ['b', '润色后的整段']]));
    editor.commands.undo();
    expect(texts(editor)).toEqual(['第一段', '润色后的整段']);
  });

  it('别处只改格式和段落属性，不改文字：同一段里打的字仍能撤销', async () => {
    const editor = await open(documentOf(start));
    savedContent = documentOf(start);
    type(editor, 'b', '手写');
    await save(editor);
    const target = parseEditorDocumentJson(editor.getJSON(), editor.schema).toJSON() as JSONContent;
    const root = target.content?.[1];
    if (!root?.content?.[0]) throw new Error('夹具缺少第二段');
    root.attrs = { ...root.attrs, backgroundColor: 'red_bg' };
    root.content[0].content = [{ type: 'text', marks: [{ type: 'bold' }], text: '第二' }, { type: 'text', text: '段手写' }];
    await updateElsewhere(editor, target);
    expect(rootById(editor.state.doc, 'b').attrs.backgroundColor).toBe('red_bg');
    editor.commands.undo();
    expect(texts(editor)).toEqual(['第一段', '第二段', '第三段']);
    expect(rootById(editor.state.doc, 'b').firstChild?.firstChild?.marks.map(mark => mark.type.name)).toEqual(['bold']);
  });

  it('连续几次更新后，逐步撤销再逐步重做，每一步都对得上', async () => {
    const editor = await open(documentOf(start));
    type(editor, 'a', '一');
    await updateElsewhere(editor, documentOf([['a', '第一段'], ['b', '第二段'], ['c', '第三段改1']]));
    type(editor, 'b', '二');
    await updateElsewhere(editor, documentOf([['n', '新段'], ['a', '第一段'], ['b', '第二段'], ['c', '第三段改2']]));
    type(editor, 'n', '三');
    await updateElsewhere(editor, documentOf([['n', '新段'], ['a', '第一段'], ['m', '中间'], ['b', '第二段'], ['c', '第三段改3']]));
    const steps = [
      ['新段三', '第一段一', '中间', '第二段二', '第三段改3'],
      ['新段', '第一段一', '中间', '第二段二', '第三段改3'],
      ['新段', '第一段一', '中间', '第二段', '第三段改3'],
      ['新段', '第一段', '中间', '第二段', '第三段改3'],
    ];
    expect(texts(editor)).toEqual(steps[0]);
    for (const step of steps.slice(1)) { editor.commands.undo(); expect(texts(editor)).toEqual(step); }
    for (const step of steps.slice(0, 3).reverse()) { editor.commands.redo(); expect(texts(editor)).toEqual(step); }
  });

  it('一次粘贴的几段是整体一步：其中一段被别处改过，撤销仍整体去掉，重做带回别处改过的版本', async () => {
    const editor = await open(documentOf(start));
    savedContent = documentOf(start);
    const pasted = parseEditorDocumentJson(documentOf([['p', '贴一'], ['q', '贴二'], ['r', '贴三']]), editor.schema);
    editor.view.dispatch(editor.state.tr.insert(endOf(editor, 'a') + 2, pasted.content));
    await save(editor);
    const after = ['第一段', '贴一', '别处改了贴二', '贴三', '第二段', '第三段'];
    await updateElsewhere(editor, documentOf([['a', '第一段'], ['p', '贴一'], ['q', '别处改了贴二'], ['r', '贴三'], ['b', '第二段'], ['c', '第三段']]));
    expect(texts(editor)).toEqual(after);
    editor.commands.undo();
    expect(texts(editor)).toEqual(['第一段', '第二段', '第三段']);
    editor.commands.redo();
    expect(texts(editor)).toEqual(after);
  });

  it('表格里别处改了一格，另一格里打的字仍能撤销', async () => {
    const docJson = await imported('| 名称 | 数值 |\n| --- | --- |\n| 重点 | 10 |\n| 次要 | 20 |');
    const editor = await open(docJson);
    const at = (text: string) => {
      let found = -1;
      editor.state.doc.descendants((node, position) => { if (node.text === text) found = position + text.length; });
      return found;
    };
    editor.view.dispatch(editor.state.tr.insertText('手写', at('次要')));
    const target = JSON.parse(JSON.stringify(docJson).replace('"10"', '"12"')) as JSONContent;
    await updateElsewhere(editor, target);
    expect(at('次要手写')).toBeGreaterThan(0);
    expect(at('12')).toBeGreaterThan(0);
    editor.commands.undo();
    expect(at('次要')).toBeGreaterThan(0);
    expect(at('12')).toBeGreaterThan(0);
  });
});

describe('修改建议到达、接受、拒绝之后，用户之前打的字仍能撤销', () => {
  async function typedThenSuggested(blockId: string, markdown: string) {
    const editor = await open(documentOf(start));
    savedContent = documentOf(start);
    type(editor, 'b', '手写');
    await save(editor);
    const blocks = documentOf([['a', '第一段'], ['b', '第二段手写'], ['c', '第三段']]);
    await updateElsewhere(editor, blocks, [suggestion(blockId, markdown)]);
    expect(useRevisionStore(editor).getCanonicalSession(blockId)?.projection).toBe('ready');
    return { editor, blocks, revision: useRevisionStore(editor) };
  }

  it('建议还没处理时撤销：自己的字去掉，建议还在，正文基线正确', async () => {
    const { editor, revision } = await typedThenSuggested('c', '第三段新写法');
    editor.commands.undo();
    expect(texts(editor)[1]).toBe('第二段');
    expect(texts(editor)[2]).toContain('新写法');
    expect(texts({ state: { doc: revision.readBaseline() } } as Editor)).toEqual(['第一段', '第二段', '第三段']);
  });

  it('接受另一段的建议后撤销、重做', async () => {
    const { editor, revision } = await typedThenSuggested('c', '第三段新写法');
    mocks.commit.mockImplementationOnce(async () => ({ success: true, data: {
      content: documentOf([['a', '第一段'], ['b', '第二段手写'], ['c', '第三段新写法']]), pendingRevisions: [], versionNumber: ++version } }));
    await revision.acceptAllRevisionsInDocument();
    expect(texts(editor)).toEqual(['第一段', '第二段手写', '第三段新写法']);
    expect(mocks.dirty).toHaveBeenLastCalledWith(false);
    editor.commands.undo();
    expect(texts(editor)).toEqual(['第一段', '第二段', '第三段新写法']);
    editor.commands.redo();
    expect(texts(editor)).toEqual(['第一段', '第二段手写', '第三段新写法']);
  });

  it.each(['换个说法的第二段手写', '第二段新插入手写'])('拒绝建议「%s」后撤销，自己的字照样能去掉', async markdown => {
    const { editor, blocks, revision } = await typedThenSuggested('b', markdown);
    mocks.commit.mockImplementationOnce(async () => ({ success: true, data: { content: blocks, pendingRevisions: [], versionNumber: ++version } }));
    await revision.rejectAllRevisionsInDocument();
    expect(texts(editor)).toEqual(['第一段', '第二段手写', '第三段']);
    editor.commands.undo();
    expect(texts(editor)).toEqual(['第一段', '第二段', '第三段']);
  });

  it('没变的建议显示原样留着，在建议里打过的字也还能撤销', async () => {
    const { editor, blocks } = await typedThenSuggested('b', '换个说法的第二段手写');
    type(editor, 'b', '再补');
    const shown = rootById(editor.state.doc, 'b');
    const target = JSON.parse(JSON.stringify(blocks)) as JSONContent;
    target.content?.push(paragraph(['d', '第四段']));
    await updateElsewhere(editor, target, [suggestion('b', '换个说法的第二段手写')]);
    expect(texts(editor)[3]).toBe('第四段');
    expect(rootById(editor.state.doc, 'b')).toBe(shown);
    editor.commands.undo();
    expect(texts(editor)[1]).not.toContain('再补');
    expect(texts(editor)[1]).toContain('换个说法');
  });

  it('表格建议以“旧表加新表”显示时，别处更新不拆掉重画，正文基线里没有对照用的旧表', async () => {
    const docJson = await imported('| 名称 | 数值 |\n| --- | --- |\n| 重点 | 10 |\n\n结尾');
    const tableId: unknown = docJson.content?.[0]?.attrs?.id;
    if (typeof tableId !== 'string') throw new Error('夹具缺少表格');
    const pending = [suggestion(tableId, '| 全新 | 三列 | 表 |\n| --- | --- | --- |\n| 甲 | 乙 | 丙 |\n| 丁 | 戊 | 己 |')];
    const editor = await open(docJson, pending);
    const revision = useRevisionStore(editor);
    expect(revision.getCanonicalSession(tableId)?.projection).toBe('ready');
    const shown = Array.from({ length: editor.state.doc.childCount }, (_, index) => editor.state.doc.child(index));
    const target = JSON.parse(JSON.stringify(docJson).replace('结尾', '结尾改过')) as JSONContent;
    await updateElsewhere(editor, target, pending);
    expect(editor.state.doc.childCount).toBe(shown.length);
    shown.slice(0, -1).forEach((root, index) => { expect(editor.state.doc.child(index)).toBe(root); });
    expect(revision.readBaseline().eq(parseEditorDocumentJson(target, editor.schema))).toBe(true);
    // 建议撤下后，对照用的旧表也一起离开。
    await updateElsewhere(editor, target, []);
    expect(editor.state.doc.eq(parseEditorDocumentJson(target, editor.schema))).toBe(true);
  });
});

describe('更新只动变了的部分', () => {
  it('没保存的草稿留着并继续算未保存；没有草稿时不标成未保存，也不当成用户改动', async () => {
    const editor = await open(documentOf(start));
    const userChanges = vi.fn();
    editor.on('transaction', ({ transaction }) => { if (transaction.docChanged && !transaction.getMeta('internal')) userChanges(); });
    await updateElsewhere(editor, documentOf([['a', '第一段'], ['b', '第二段'], ['c', '第三段改过']]));
    expect(mocks.dirty).toHaveBeenLastCalledWith(false);
    expect(userChanges).not.toHaveBeenCalled();
    type(editor, 'a', '草稿');
    await updateElsewhere(editor, documentOf([['a', '第一段'], ['b', '第二段再改'], ['c', '第三段改过']]));
    expect(texts(editor)).toEqual(['第一段草稿', '第二段再改', '第三段改过']);
    expect(mocks.dirty).toHaveBeenLastCalledWith(true);
  });

  it('没变的段落沿用原来的页面元素，图片、公式不会重新加载', async () => {
    const docJson = await imported('开头\n\n$$\nx^2\n$$\n\n```js\nconst a = 1\n```\n\n结尾');
    const editor = await open(docJson);
    const before = [...editor.view.dom.children];
    const target = JSON.parse(JSON.stringify(docJson).replace('结尾', '结尾改过')) as JSONContent;
    target.content?.unshift(paragraph(['front', '插到最前']));
    await updateElsewhere(editor, target);
    expect(texts(editor)[0]).toBe('插到最前');
    expect([...editor.view.dom.children].slice(1)).toEqual(before);
  });

  it('大文档窗口外的更新：已装入和保活的段落不变，撤销仍可用', async () => {
    const blocks = Array.from({ length: 200 }, (_, index): Block => [`b${index}`, `第 ${index} 段`]);
    const editor = await open(documentOf(blocks), [], current => {
      current.view.dispatch(current.state.tr.setMeta(renderVirtualizationPluginKey, { setEnabled: true, hydrate: ['b70', 'b71'], pin: ['b72'] }));
    });
    type(editor, 'b70', '手写');
    const changed = blocks.map(([id, text]): Block => [id, id === 'b180' ? '别处改了' : text]);
    await updateElsewhere(editor, documentOf([['front', '插到最前'], ...changed]));
    const virtual = getRenderVirtualizationState(editor.state);
    expect([...virtual?.hydratedSet ?? []]).toEqual(['b70', 'b71']);
    expect([...virtual?.pinnedSet ?? []]).toEqual(['b72']);
    editor.commands.undo();
    expect(rootById(editor.state.doc, 'b70').textContent).toBe('第 70 段');
    expect(rootById(editor.state.doc, 'b180').textContent).toBe('别处改了');
  });

  it('别处往短文档里写入长文：更新时就启用虚拟化，只装入光标附近', async () => {
    const editor = await open(documentOf(start));
    type(editor, 'b', '手写');
    const long = Array.from({ length: 1600 }, (_, index): Block => [`n${index}`, `新 ${index}`]);
    longDocument = true;
    await updateElsewhere(editor, documentOf([...start, ...long]));
    const virtual = getRenderVirtualizationState(editor.state);
    expect(virtual?.enabled).toBe(true);
    expect(virtual?.hydratedSet.has('b')).toBe(true);
    expect(virtual?.hydratedSet.size).toBeLessThan(200);
    editor.commands.undo();
    expect(texts(editor)[1]).toBe('第二段');
  });

  it('光标所在的段落被改写或挪走时，仍在原来的字旁边', async () => {
    const editor = await open(documentOf(start));
    editor.commands.setTextSelection(endOf(editor, 'b') - 1);
    await updateElsewhere(editor, documentOf([['a', '第一段'], ['b', '改写在前：第二段'], ['c', '第三段']]));
    expect(editor.state.selection.$head.parent.textBetween(0, editor.state.selection.$head.parentOffset)).toBe('改写在前：第二');
    await updateElsewhere(editor, documentOf([['b', '改写在前：第二段'], ['a', '第一段'], ['c', '第三段']]));
    expect(editor.state.selection.$head.node(1).attrs.id).toBe('b');
    expect(editor.state.selection.$head.parentOffset).toBe('改写在前：第二'.length);
  });

  it('算差的结果与目标文档完全一致，包括表格、列表、代码和标记', async () => {
    const markdown = [
      '开头 **粗体** 和 *斜体*\n\n- 一\n- 二\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n\n```js\na\n```\n\n结尾',
      '开头 粗体 和 *斜体*\n\n- 一\n- 二点五\n- 三\n\n| 甲 | 乙 | 丙 |\n| --- | --- | --- |\n| 1 | 3 | 4 |\n| 5 | 6 | 7 |\n\n```ts\nb\n```\n\n$$\nx\n$$',
      '# 标题\n\n开头 **粗体** 和 `斜体`\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n| 8 | 9 |',
    ];
    const editor = await open(documentOf(start));
    const documents = await Promise.all(markdown.map(imported));
    // 三份导入稿的根块编号互不相同，按顺序借用同一批编号，才会走到逐块对齐。
    const versions = documents.map(json => {
      const document = JSON.parse(JSON.stringify(json)) as JSONContent;
      document.content?.forEach((root, index) => { root.attrs = { ...root.attrs, id: `r${index}` }; });
      return parseEditorDocumentJson(document, editor.schema);
    });
    for (const from of versions) {
      for (const to of versions) {
        const state = editor.state.apply(alignEditorDocument(editor.state.tr, from).setMeta('pendingRevisionApply', true));
        const next = alignEditorDocument(state.tr, to);
        expect(state.doc.eq(from)).toBe(true);
        expect(next.doc.eq(to)).toBe(true);
      }
    }
  });

  it('输入法组字时到达的更新，等组字结束再落到正文', async () => {
    const editor = await open(documentOf(start));
    document.body.append(editor.view.dom);
    editor.view.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    expect(editor.view.composing).toBe(true);
    const updating = updateElsewhere(editor, documentOf([['a', '第一段'], ['b', '第二段'], ['c', '第三段改过']]));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(texts(editor)[2]).toBe('第三段');
    editor.view.dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    await updating;
    expect(texts(editor)[2]).toBe('第三段改过');
  });
});
