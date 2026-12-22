// @vitest-environment jsdom
import { Editor, Node } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import StarterKit from '@tiptap/starter-kit';
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NodeSelection } from '@tiptap/pm/state';
import type { DocumentReferenceCandidate, DocumentReferencePresentation } from '@app/schemas';
import { readReferenceBlockLabel, readReferenceBlockRange, readReferenceOutline } from '@linnya/markdown-document-core/references';
import { BaseBlock } from '../../../blocks/BaseBlock';
import { HeadingBlock } from '../../../blocks/HeadingBlock';
import { ClipboardCopyExtension } from '../../../extensions/clipboard/ClipboardCopyExtension';
import { ClipboardListener } from '../../../extensions/clipboard/ClipboardListener';
import { INTERNAL_SLICE_MIME } from '../../../extensions/clipboard/definitions/internalClipboard';
import type { DocumentReferenceUiPort } from '../definitions/documentReferenceUi';
import { readEditorReferenceRoots } from '../functions/readEditorReferenceRoots';
import { copyDocumentBlockReference } from '../orchestration/copyDocumentBlockReference';
import { createDocumentReferenceExtension } from '../orchestration/createDocumentReferenceExtension';
import { openDocumentOccurrence, openDocumentReferenceTarget } from '../orchestration/openDocumentReferenceTarget';
import { clearReferenceReturn, referenceReturnState } from '../store/referenceReturnStore';
import { createDocumentReferenceNodeView } from '../ui/createDocumentReferenceNodeView';

const host = vi.hoisted(() => ({
  notify: vi.fn(),
  read: vi.fn(),
  open: vi.fn(),
  currentFile: { value: null as string | null },
  editor: { value: null as Editor | null },
}));
vi.mock('@tiptap/vue-3', async importOriginal => ({
  ...await importOriginal<typeof import('@tiptap/vue-3')>(),
  VueNodeViewRenderer: vi.fn(() => vi.fn()),
}));
vi.mock('@plugin/renderer/documentReferences', () => ({ readDocumentReference: host.read, queryDocumentReferences: vi.fn() }));
vi.mock('@plugin/renderer/workspaceRuntime', () => ({
  getCurrentWorkspaceProjectId: () => 'project',
  showWorkspaceNotification: host.notify,
}));
vi.mock('@plugin/renderer/workspaceNavigation', () => ({
  getWorkspaceNavigationPort: () => ({ openDocumentByNodeType: host.open }),
}));
vi.mock('@/app/active-document', () => ({
  useFileStore: () => ({ get currentFilePath() { return host.currentFile.value; } }),
}));
vi.mock('@/shared/ports/markdownDocumentEditorRuntimePort', () => ({
  getMarkdownDocumentEditorRuntimePort: () => ({ getReadyEditor: () => host.editor.value }),
}));

function createClipboardData(values: Map<string, string>) {
  return {
    setData: (type: string, value: string) => { values.set(type, value); },
    getData: (type: string) => values.get(type) ?? '',
    clearData: () => values.clear(),
    get types() { return [...values.keys()]; },
    files: [],
  };
}
class ClipboardTestEvent extends Event {
  readonly values = new Map<string, string>();
  readonly clipboardData = createClipboardData(this.values);
}

const Root = Node.create({
  name: 'rootBlock',
  content: 'baseBlock|headingBlock',
  addAttributes: () => ({
    id: { default: null, renderHTML: attributes => ({ 'data-id': attributes.id }) },
    annotations: { default: [] },
  }),
  parseHTML: () => [{ tag: 'div[data-root]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, 'data-root': '' }, 0],
});
const heading = (id: string, level: number, text: string) => ({
  type: 'rootBlock', attrs: { id }, content: [{ type: 'headingBlock', attrs: { level }, content: [{ type: 'text', text }] }],
});
const paragraph = (id: string, text: string) => ({
  type: 'rootBlock', attrs: { id }, content: [{ type: 'baseBlock', content: [{ type: 'text', text }] }],
});
// 两节下面各有一个“对比”：同名小节要靠上级区分，跳转与范围也不能串到另一个。
const INTERVIEW = [
  heading('title', 1, '供应商访谈纪要'),
  heading('bg', 2, '一、背景'),
  paragraph('bg-1', '背景说明'),
  heading('bg-cmp', 3, '对比'),
  paragraph('bg-cmp-1', '价格最低的是北辰材料'),
  heading('end', 2, '二、结论'),
  paragraph('end-1', '首选北辰材料'),
  heading('end-cmp', 3, '对比'),
  paragraph('end-cmp-1', '结论里的对比'),
  heading('appendix', 2, '附录'),
  paragraph('appendix-1', '原件在共享盘'),
];
const interview: DocumentReferencePresentation = {
  documentId: 'interview', title: '供应商访谈纪要.md', nodeType: 'document', path: 'workspace:/供应商访谈纪要.md', status: 'available',
};
const candidate: DocumentReferenceCandidate = {
  documentId: 'interview', title: '供应商访谈纪要.md', nodeType: 'document', path: 'workspace:/供应商访谈纪要.md', projectId: 'project',
};
const weekly = { documentId: 'weekly', projectId: 'project', title: '采购周报.md', nodeType: 'document' };

const editors: Editor[] = [];
/** 目标文档的当前正文：标签、候选小节都按它算，与 Host 读目标结构是同一套规则。 */
let targetDoc: Editor | null = null;

function port(): DocumentReferenceUiPort {
  const roots = () => readEditorReferenceRoots(requireTarget().state.doc);
  return {
    getProjectId: () => 'project',
    query: vi.fn(async () => [candidate]),
    resolve: vi.fn(async () => interview),
    readCached: () => interview,
    resolveBlock: vi.fn(async (_documentId: string, blockId: string) => {
      const currentRoots = roots();
      const label = readReferenceBlockLabel(currentRoots, blockId, interview.title);
      if (label === null) return { status: 'missing' as const };
      const kind = readReferenceBlockRange(currentRoots, blockId)?.kind;
      return kind ? { status: 'found' as const, label, kind } : { status: 'found' as const, label };
    }),
    readOutline: vi.fn(async () => readReferenceOutline(roots(), interview.title)),
    subscribe: () => () => {},
    mountPreview: vi.fn(async () => () => {}),
    renderIcon: () => () => {},
    readIcon: () => defineComponent({ render: () => null }),
    open: vi.fn(async () => {}),
    dispose: vi.fn(),
    report: vi.fn(),
  };
}
function requireTarget(): Editor {
  if (!targetDoc) throw new Error('测试没有建目标文档');
  return targetDoc;
}

function createEditor(content: object[], referencePort: DocumentReferenceUiPort = port(), ownDocumentId: string | null = null): Editor {
  // 跳转时按 .editor-shell 找滚动容器，与文档页面的结构一致。
  const shell = document.createElement('div');
  shell.className = 'editor-shell';
  Object.defineProperty(shell, 'scrollTo', { value: vi.fn() });
  document.body.append(shell);
  const editor = new Editor({
    element: shell,
    extensions: [
      Document.extend({ content: 'rootBlock+' }),
      StarterKit.configure({ document: false, trailingNode: false }),
      Root, BaseBlock, HeadingBlock, ClipboardCopyExtension, ClipboardListener,
      createDocumentReferenceExtension(referencePort, undefined, { readOwnDocumentId: () => ownDocumentId }),
    ],
    content: { type: 'doc', content },
  });
  editors.push(editor);
  return editor;
}

function rootById(editor: Editor, id: string) {
  const found = editor.state.doc.content.content.find(node => node.attrs.id === id);
  if (!found) throw new Error(`测试文档里没有 ${id}`);
  return found;
}

function references(editor: Editor) {
  const found: { documentId: unknown; referenceId: unknown; blockId: unknown }[] = [];
  editor.state.doc.descendants(node => {
    if (node.type.name === 'documentReference')
      found.push({ documentId: node.attrs.documentId, referenceId: node.attrs.referenceId, blockId: node.attrs.blockId ?? null });
  });
  return found;
}

function press(editor: Editor, key: string): void {
  editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

/** 浏览器里复制自定义类型只能在 copy 事件里写；这里让 execCommand('copy') 像浏览器一样派发那次事件。 */
function captureNextCopy(): ClipboardTestEvent {
  const event = new ClipboardTestEvent('copy', { cancelable: true });
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: (command: string) => command === 'copy' && window.dispatchEvent(event),
  });
  return event;
}

function paste(editor: Editor, values: ReadonlyMap<string, string>): void {
  const event = new ClipboardTestEvent('paste', { cancelable: true });
  for (const [type, value] of values) event.values.set(type, value);
  editor.view.dom.dispatchEvent(event);
}

beforeEach(() => {
  // jsdom 不排版，Range 没有矩形；插入引用后编辑器要把光标滚进视口，给它一个空矩形。
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => document.createElement('span').getClientRects() });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => document.createElement('span').getBoundingClientRect() });
  setActivePinia(createPinia());
  vi.stubGlobal('ClipboardEvent', ClipboardTestEvent);
  host.read.mockResolvedValue(interview);
  host.open.mockResolvedValue(undefined);
  targetDoc = createEditor(INTERVIEW);
});
afterEach(() => {
  editors.splice(0).forEach(editor => editor.destroy());
  targetDoc = null;
  host.editor.value = null;
  host.currentFile.value = null;
  clearReferenceReturn();
  Reflect.deleteProperty(document, 'execCommand');
  Reflect.deleteProperty(Range.prototype, 'getClientRects');
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  document.body.replaceChildren();
});

describe('引用一节或一段', () => {
  it('@ 输入文档名时在文档下面列出各级小节，同名小节带上级；选中小节插入指向这一节的引用，标签写成“文档 › 小节”', async () => {
    const editor = createEditor([paragraph('w-1', '对比见：')], port(), 'weekly');
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.commands.insertContent(' @供应');
    const rows = () => [...document.querySelectorAll('.document-reference-menu .select-option .option-label')].map(row => row.textContent);
    await vi.waitFor(() => expect(rows()).toEqual([
      '供应商访谈纪要.md',
      '供应商访谈纪要.md › 一、背景',
      '供应商访谈纪要.md › 一、背景 › 对比',
      '供应商访谈纪要.md › 二、结论',
      '供应商访谈纪要.md › 二、结论 › 对比',
      '供应商访谈纪要.md › 附录',
    ]));

    for (let step = 0; step < 4; step += 1) press(editor, 'ArrowDown');
    press(editor, 'Enter');

    expect(references(editor)).toEqual([{ documentId: 'interview', referenceId: expect.any(String), blockId: 'end-cmp' }]);
    expect(document.querySelector('.document-reference-menu')).toBeNull();
    await vi.waitFor(() => expect(editor.view.dom.querySelector('.markdown-document-reference')?.textContent)
      .toBe('供应商访谈纪要.md › 二、结论 › 对比'));
  });

  it('标签跟着目标正文走：改了标题跟着改；那一块被删掉写“这一段已不在”并标成失效；目标文档删除后只说文档已删除', async () => {
    const referencePort = port();
    const changed = { notify: () => {} };
    referencePort.subscribe = (_documentId, listener) => { changed.notify = listener; return () => {}; };
    const view = createDocumentReferenceNodeView({ documentId: 'interview', referenceId: 'ref', blockId: 'end-cmp' }, referencePort, { readSourceDocumentId: () => 'weekly' });
    document.body.append(view.dom);
    await vi.waitFor(() => expect(view.dom.textContent).toBe('供应商访谈纪要.md › 二、结论 › 对比'));

    const target = requireTarget();
    target.commands.insertContentAt(target.state.doc.resolve(0).posAtIndex(5) + 2, '最终');
    changed.notify();
    await vi.waitFor(() => expect(view.dom.textContent).toBe('供应商访谈纪要.md › 最终二、结论 › 对比'));

    let removeFrom = 0, removeTo = 0;
    target.state.doc.forEach((node, offset) => { if (node.attrs.id === 'end-cmp') { removeFrom = offset; removeTo = offset + node.nodeSize; } });
    target.commands.deleteRange({ from: removeFrom, to: removeTo });
    changed.notify();
    await vi.waitFor(() => expect(view.dom.textContent).toBe('供应商访谈纪要.md › 该段落已不存在'));
    expect(view.dom.dataset.blockStatus).toBe('missing');

    vi.mocked(referencePort.resolve).mockResolvedValue({ ...interview, status: 'deleted' });
    changed.notify();
    await vi.waitFor(() => expect(view.dom.textContent).toBe('文档已删除'));
    expect(view.dom.dataset.status).toBe('deleted');
    expect(view.dom.dataset.blockStatus).toBeUndefined();

    view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(referencePort.open).toHaveBeenCalledWith(
      { ...interview, status: 'deleted' },
      { blockId: 'end-cmp', sourceDocumentId: 'weekly' },
    ));
    view.destroy();
  });

  it('复制这一节的引用：外部应用得到“文档 › 小节”链接；粘进别的文档并进当前段落，指向同一节，每次粘贴都是新的引用身份', async () => {
    const copied = captureNextCopy();
    await copyDocumentBlockReference(requireTarget(), 'interview', rootById(requireTarget(), 'end-cmp'));
    expect(copied.values.get('text/plain')).toMatch(/^\[供应商访谈纪要\.md › 二、结论 › 对比\]\(workspace:\/.+\)$/);
    expect(host.notify).toHaveBeenCalledWith('已复制引用，可粘贴到任意文档', 'success');
    const clipboardReferenceId = /"referenceId":"([^"]+)"/.exec(copied.values.get(INTERNAL_SLICE_MIME) ?? '')?.[1];
    expect(clipboardReferenceId).toBeTruthy();

    const weeklyEditor = createEditor([paragraph('w-1', '原话出处：')], port(), 'weekly');
    weeklyEditor.commands.setTextSelection(weeklyEditor.state.doc.content.size - 1);
    paste(weeklyEditor, copied.values);
    paste(weeklyEditor, copied.values);

    expect(weeklyEditor.state.doc.childCount).toBe(1);
    const pasted = references(weeklyEditor);
    expect(pasted.map(reference => [reference.documentId, reference.blockId])).toEqual([['interview', 'end-cmp'], ['interview', 'end-cmp']]);
    expect(new Set([clipboardReferenceId, ...pasted.map(reference => reference.referenceId)]).size).toBe(3);
  });

  it('点小节引用：打开目标后标出整节（到下一个同级或更高标题前），给出回到来源；编辑正文后标记收起', async () => {
    const target = requireTarget();
    host.editor.value = target;
    host.currentFile.value = 'interview';

    await openDocumentReferenceTarget({ target: { ...interview, nodeType: 'document' }, projectId: 'project', blockId: 'bg', source: weekly });

    expect(host.open).toHaveBeenCalledWith({ documentId: 'interview', projectId: 'project', nodeType: 'document', displayName: '供应商访谈纪要.md' });
    const marked = [...target.view.dom.querySelectorAll('.document-reference-target')];
    expect(marked.map(element => element.getAttribute('data-id'))).toEqual(['bg', 'bg-1', 'bg-cmp', 'bg-cmp-1']);
    expect(marked[0].classList.contains('is-first')).toBe(true);
    expect(marked[marked.length - 1]?.classList.contains('is-last')).toBe(true);
    expect(referenceReturnState.current).toEqual({ targetDocumentId: 'interview', source: weekly });
    // 光标落在这一节的开头，不在另一个同名小节。
    expect(target.state.selection.$from.node(1).attrs.id).toBe('bg');

    target.commands.insertContentAt(target.state.selection.from, '改');
    expect(target.view.dom.querySelector('.document-reference-target')).toBeNull();
  });

  it('点到的那一节已不在：打开文档并提示，不标记、不给回到来源；打开期间又切走了就不再定位', async () => {
    const target = requireTarget();
    host.editor.value = target;
    host.currentFile.value = 'interview';

    await openDocumentReferenceTarget({ target: { ...interview, nodeType: 'document' }, projectId: 'project', blockId: 'gone', source: weekly });
    expect(host.notify).toHaveBeenCalledWith('引用的段落已不在文档中，已打开文档', 'info');
    expect(target.view.dom.querySelector('.document-reference-target')).toBeNull();
    expect(referenceReturnState.current).toBeNull();

    host.notify.mockClear();
    host.currentFile.value = 'another';
    await openDocumentReferenceTarget({ target: { ...interview, nodeType: 'document' }, projectId: 'project', blockId: 'bg', source: weekly });
    expect(target.view.dom.querySelector('.document-reference-target')).toBeNull();
    expect(host.notify).not.toHaveBeenCalled();
    expect(referenceReturnState.current).toBeNull();
  });

  it('从“被引用”跳到来源里的那一处：只标出那一块，选中那个引用或第几处名字，底部回到列表所在的文档；那一块已不在时提示', async () => {
    const source = createEditor([
      { type: 'rootBlock', attrs: { id: 'w-1' }, content: [{ type: 'baseBlock', content: [
        { type: 'text', text: '原话出处 ' },
        { type: 'documentReference', attrs: { documentId: 'interview', referenceId: 'r-1' } },
        { type: 'text', text: '，以访谈为准。' },
      ] }] },
      heading('w-h', 2, '风险'),
      paragraph('w-2', '上次的供应商访谈纪要里说交期偏长，再翻一下供应商访谈纪要。'),
    ], port(), 'weekly');
    host.editor.value = source;
    host.currentFile.value = 'weekly';
    const opened = { documentId: 'weekly', title: '采购周报.md', nodeType: 'document' };
    const returnTo = { documentId: 'interview', projectId: 'project', title: '供应商访谈纪要.md', nodeType: 'document' };
    const marked = () => [...source.view.dom.querySelectorAll('.document-reference-target')].map(element => element.getAttribute('data-id'));

    await openDocumentOccurrence({ projectId: 'project', document: opened, blockId: 'w-1', hit: { kind: 'reference', referenceId: 'r-1' }, returnTo });
    expect(host.open).toHaveBeenCalledWith({ documentId: 'weekly', projectId: 'project', nodeType: 'document', displayName: '采购周报.md' });
    expect(marked()).toEqual(['w-1']);
    const selection = source.state.selection;
    expect(selection instanceof NodeSelection ? selection.node.attrs.referenceId : null).toBe('r-1');
    expect(referenceReturnState.current).toEqual({ targetDocumentId: 'weekly', source: returnTo });

    // 同一段里写了两次名字，选中的是列表里那第二处。
    await openDocumentOccurrence({ projectId: 'project', document: opened, blockId: 'w-2', hit: { kind: 'mention', phrase: '供应商访谈纪要', ordinal: 1 }, returnTo });
    const { from, to } = source.state.selection;
    expect(source.state.doc.textBetween(from, to)).toBe('供应商访谈纪要');
    expect(source.state.doc.textBetween(source.state.selection.$from.start(), from)).toBe('上次的供应商访谈纪要里说交期偏长，再翻一下');
    expect(marked()).toEqual(['w-2']);

    // 来源里的标题块只标它自己，不像引用一节那样标到下一个标题前；待接受的引用没有可选中的节点，光标留在块首。
    await openDocumentOccurrence({ projectId: 'project', document: opened, blockId: 'w-h', hit: null, returnTo });
    expect(marked()).toEqual(['w-h']);
    expect(source.state.selection.$from.node(1).attrs.id).toBe('w-h');

    clearReferenceReturn();
    await openDocumentOccurrence({ projectId: 'project', document: opened, blockId: 'gone', hit: null, returnTo });
    expect(host.notify).toHaveBeenCalledWith('原引用位置已变更，已打开文档', 'info');
    expect(referenceReturnState.current).toBeNull();
  });

  it('段落引用与带段首摘录的标签用末尾省略而不叠加中间截断，整篇与小节引用仍保留中间截断', async () => {
    targetDoc = createEditor([
      heading('t', 1, '供应商访谈纪要'),
      heading('sec', 2, '二、结论'),
      paragraph('long-para', '清晨记录潮位，午后再测一次，确认没有遗漏。'),
    ]);
    const refPort = port();

    const paragraphView = createDocumentReferenceNodeView(
      { documentId: 'interview', referenceId: 'ref-para', blockId: 'long-para' },
      refPort,
      { readSourceDocumentId: () => 'weekly' }
    );
    const sectionView = createDocumentReferenceNodeView(
      { documentId: 'interview', referenceId: 'ref-sec', blockId: 'sec' },
      refPort,
      { readSourceDocumentId: () => 'weekly' }
    );
    const wholeDocView = createDocumentReferenceNodeView(
      { documentId: 'interview', referenceId: 'ref-doc', blockId: null },
      refPort,
      { readSourceDocumentId: () => 'weekly' }
    );

    try {
      await vi.waitFor(() => {
        expect(paragraphView.dom.getAttribute('aria-label')).toBe('供应商访谈纪要.md › 清晨记录潮位，午后再测一次，确认…');
        expect(sectionView.dom.getAttribute('aria-label')).toBe('供应商访谈纪要.md › 二、结论');
        expect(wholeDocView.dom.getAttribute('aria-label')).toBe('供应商访谈纪要.md');
      });

      const paraLabel = paragraphView.dom.querySelector('[data-document-reference-label]');
      expect(paraLabel?.querySelector('.linnya-ui-middle-truncate')).toBeNull();
      expect(paraLabel?.textContent).toBe('供应商访谈纪要.md › 清晨记录潮位，午后再测一次，确认…');

      const secLabel = sectionView.dom.querySelector('[data-document-reference-label]');
      expect(secLabel?.querySelector('.linnya-ui-middle-truncate')).not.toBeNull();

      const docLabel = wholeDocView.dom.querySelector('[data-document-reference-label]');
      expect(docLabel?.querySelector('.linnya-ui-middle-truncate')).not.toBeNull();
    } finally {
      paragraphView.destroy();
      sectionView.destroy();
      wholeDocView.destroy();
    }
  });
});
