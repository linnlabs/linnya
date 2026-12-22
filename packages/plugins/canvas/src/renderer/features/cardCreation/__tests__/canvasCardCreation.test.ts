// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import type { DocumentImageAsset } from '@app/schemas';
import type {
  EmbeddedMarkdownClientPoint,
  EmbeddedMarkdownInsertion,
} from '@plugin/renderer/embeddedMarkdownEditor';
import { WORKSPACE_TREE_DRAG_TYPES } from '@plugin/renderer/workspaceRuntime';
import { CanvasCardIdSchema, CanvasDocumentCardSchema, type CanvasCommitResult } from '@plugin/canvas/shared';
import { createCanvasDocumentSession, type CanvasDocumentPort } from '../../canvasDocument';
import {
  createCanvasCardCreation,
  installCanvasMediaInput,
  type CanvasCardCreationPort,
  type CanvasTreeDropHint,
} from '..';
import { createCanvasCardContent } from '../../cardMedia';
import CanvasDocumentPicker from '../ui/CanvasDocumentPicker.vue';
const asset: DocumentImageAsset = {
  assetId: 'asset',
  mediaType: 'image/png',
  byteLength: 3,
  width: 960,
  height: 480,
  displayWidth: 960,
  displayHeight: 480,
  sha256: 'a'.repeat(64),
  dataUri: 'data:image/png;base64,YWJj',
};
async function fixture() {
  const commit = vi.fn(
    async (input: Parameters<CanvasDocumentPort['commit']>[0]): Promise<CanvasCommitResult> => ({
      documentId: 'doc',
      requestId: input.requestId,
      sequence: 0,
      results: [],
      refs: { $image0: CanvasCardIdSchema.parse('c1'), $image1: CanvasCardIdSchema.parse('c2') },
    })
  );
  const document: CanvasDocumentPort = {
    read: async () => ({ schemaVersion: 1, documentId: 'doc', sequence: 0, elements: [] }),
    commit,
    changes: vi.fn(),
    editing: async () => {},
    undo: vi.fn(),
    close: async () => {},
    subscribe: () => () => {},
  };
  const session = createCanvasDocumentSession(document);
  await session.open('doc');
  const prepareImage = vi.fn(async () => asset),
    select = vi.fn(async () => {});
  const port: CanvasCardCreationPort = { prepareImage, queryDocuments: async () => [] };
  const creation = createCanvasCardCreation(session, port, () => ({ x: 0, y: 0 }), select);
  return { session, creation, commit, prepareImage, select };
}
it('多图准备全部成功后一次提交与选择，任何一张失败不留下半批卡片', async () => {
  const f = await fixture(),
    files = [
      new File(['one'], 'one.png', { type: 'image/png' }),
      new File(['two'], 'two.png', { type: 'image/png' }),
    ];
  f.prepareImage.mockRejectedValueOnce(new Error('invalid_image'));
  await expect(f.creation.importFiles(files)).rejects.toThrow('invalid_image');
  expect(f.commit).not.toHaveBeenCalled();
  f.prepareImage.mockResolvedValueOnce(asset).mockRejectedValueOnce(new Error('second invalid'));
  await expect(f.creation.importFiles(files)).rejects.toThrow('second invalid');
  expect(f.commit).not.toHaveBeenCalled();
  await f.creation.importFiles(files, { x: 10, y: 20 });
  expect(f.commit).toHaveBeenCalledOnce();
  expect(f.commit.mock.calls[0]?.[0].operations).toMatchObject([
    { op: 'addImage', width: 480, height: 240, x: 10, y: 20 },
    { op: 'addImage', x: 34, y: 44 },
  ]);
  expect(f.select).toHaveBeenCalledWith(['c1', 'c2']);
  f.creation.dispose();
  await f.session.close();
});
it('文档选择器保留打开菜单时的位置，异步选文档不改成视口中心', async () => {
  const f = await fixture();
  await f.creation.showDocuments({ x: 410, y: 220 });
  await f.creation.addDocument('target-document');
  expect(f.commit.mock.calls[0]?.[0].operations).toMatchObject([
    { op: 'addDocument', x: 410, y: 220 },
  ]);
  f.creation.dispose();
  await f.session.close();
});
it('工具条插入没有落点：按新卡尺寸向页面要空地，多图按整组错开后的范围要', async () => {
  const f = await fixture();
  const place = vi.fn(() => ({ x: 900, y: 500 }));
  const creation = createCanvasCardCreation(
    f.session,
    { prepareImage: f.prepareImage, queryDocuments: async () => [] },
    place,
    f.select
  );
  await creation.showDocuments();
  await creation.addDocument('target-document');
  expect(place).toHaveBeenLastCalledWith({ width: 320, height: 240 });
  expect(f.commit.mock.calls[0]?.[0].operations).toMatchObject([
    { op: 'addDocument', x: 900, y: 500 },
  ]);
  await creation.importFiles([
    new File(['one'], 'one.png', { type: 'image/png' }),
    new File(['two'], 'two.png', { type: 'image/png' }),
  ]);
  // 两张 480×240 依次错开 24px，整组占 504×264。
  expect(place).toHaveBeenLastCalledWith({ width: 504, height: 264 });
  expect(f.commit.mock.calls[1]?.[0].operations).toMatchObject([
    { op: 'addImage', x: 900, y: 500 },
    { op: 'addImage', x: 924, y: 524 },
  ]);
  creation.dispose();
  f.creation.dispose();
  await f.session.close();
});
it('旋转照片按显示尺寸建框，编码尺寸和原资产身份保持不变', async () => {
  const f = await fixture();
  f.prepareImage.mockResolvedValueOnce({
    ...asset,
    mediaType: 'image/jpeg',
    width: 120,
    height: 80,
    displayWidth: 80,
    displayHeight: 120,
  });
  await f.creation.importFiles([new File(['jpeg'], 'portrait.jpg', { type: 'image/jpeg' })]);
  expect(f.commit.mock.calls[0]?.[0].operations).toMatchObject([
    { op: 'addImage', width: 80, height: 120, data: { assetId: asset.assetId } },
  ]);
  f.creation.dispose();
  await f.session.close();
});
it('文档候选不含当前画布自身', async () => {
  const f = await fixture(),
    candidate = (documentId: string) => ({
      documentId,
      title: documentId,
      nodeType: 'document',
      path: `workspace:/${documentId}`,
      projectId: 'project',
    });
  const creation = createCanvasCardCreation(
    f.session,
    {
      prepareImage: f.prepareImage,
      queryDocuments: async () => [candidate('doc'), candidate('notes')],
    },
    () => ({ x: 0, y: 0 }),
    f.select
  );
  await creation.showDocuments();
  expect(creation.picker.candidates.value.map(item => item.documentId)).toEqual(['notes']);
  creation.dispose();
  f.creation.dispose();
  await f.session.close();
});
it('右键菜单在同一点再次插入文档时自动错开，避免完全重合覆盖', async () => {
  const existing = CanvasDocumentCardSchema.parse({
    schemaVersion: 1,
    id: 'c1',
    type: 'document',
    revision: 1,
    order: 'a0',
    locked: false,
    color: 'white',
    x: 410,
    y: 220,
    width: 320,
    height: 240,
    parentId: null,
    createdBy: { kind: 'user', conversationId: null, runId: null },
    updatedBy: { kind: 'user', conversationId: null, runId: null },
    createdAt: 0,
    updatedAt: 0,
    data: { documentId: 'doc-1' },
  });
  const commit = vi.fn(
    async (input: Parameters<CanvasDocumentPort['commit']>[0]): Promise<CanvasCommitResult> => ({
      documentId: 'doc',
      requestId: input.requestId,
      sequence: 1,
      results: [{ index: 0, status: 'applied', id: CanvasCardIdSchema.parse('c2'), reason: null }],
      refs: { $document: CanvasCardIdSchema.parse('c2') },
    })
  );
  const documentPort: CanvasDocumentPort = {
    read: async () => ({ schemaVersion: 1, documentId: 'doc', sequence: 1, elements: [existing] }),
    commit,
    changes: vi.fn(),
    editing: async () => {},
    undo: vi.fn(),
    close: async () => {},
    subscribe: () => () => {},
  };
  const session = createCanvasDocumentSession(documentPort);
  await session.open('doc');
  const creation = createCanvasCardCreation(
    session,
    { prepareImage: vi.fn(async () => asset), queryDocuments: async () => [] },
    () => ({ x: 0, y: 0 }),
    vi.fn(async () => {})
  );
  await creation.showDocuments({ x: 410, y: 220 });
  await creation.addDocument('doc-2');
  expect(commit.mock.calls[0]?.[0].operations).toMatchObject([
    { op: 'addDocument', x: 438, y: 248 },
  ]);
  creation.dispose();
  await session.close();
});

/** jsdom 没有 DragEvent/DataTransfer：按浏览器拖动途中的样子造一个，只给类型，内容到松手才读得到。 */
function treeDrag(
  target: HTMLElement,
  type: 'dragover' | 'drop' | 'dragleave',
  item: { readonly id: string; readonly folder?: boolean } | null,
  at = { x: 300, y: 200 }
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const types = item
    ? [WORKSPACE_TREE_DRAG_TYPES.itemId, ...(item.folder ? [WORKSPACE_TREE_DRAG_TYPES.folder] : [])]
    : [];
  Object.defineProperties(event, {
    clientX: { value: at.x },
    clientY: { value: at.y },
    relatedTarget: { value: null },
    dataTransfer: {
      value: {
        types,
        files: [],
        getData: (format: string) =>
          type === 'drop' && item && format === WORKSPACE_TREE_DRAG_TYPES.itemId ? item.id : '',
      },
    },
  });
  target.dispatchEvent(event);
  return event;
}
function fileDrag(
  target: HTMLElement,
  type: 'dragover' | 'drop' | 'dragleave',
  files: readonly File[],
  at = { x: 300, y: 200 },
  types: readonly string[] = ['Files']
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    clientX: { value: at.x },
    clientY: { value: at.y },
    relatedTarget: { value: null },
    dataTransfer: {
      value: {
        types,
        files,
        getData: () => '',
      },
    },
  });
  target.dispatchEvent(event);
  return event;
}

async function dropFixture(overrides?: {
  readonly canWrite?: () => boolean;
  readonly captureInsertion?: (point?: EmbeddedMarkdownClientPoint) => EmbeddedMarkdownInsertion;
  readonly editorVisible?: boolean;
  readonly takeTriggeredPastePoint?: () => { readonly x: number; readonly y: number } | null;
}) {
  const f = await fixture(),
    surface = document.createElement('section'),
    stage = document.createElement('div'),
    editor = document.createElement('div'),
    hints: (CanvasTreeDropHint | null)[] = [],
    report = vi.fn(),
    clearFailure = vi.fn();
  editor.style.display = overrides?.editorVisible ? 'block' : 'none';
  surface.append(stage, editor);
  const baseContent = createCanvasCardContent('doc', {
    readImage: async () => asset,
    previewImage: vi.fn(),
    reference: async documentId => ({
      documentId,
      title: '文档',
      status: 'available',
      nodeType: 'markdown',
      path: 'workspace:/文档',
    }),
    subscribe: () => () => {},
    subscribeAvailability: () => () => {},
    preview: async input => ({
      documentId: input.documentId,
      title: null,
      nodeType: null,
      status: 'outside_project',
    }),
    projectId: () => 'project',
    openDocument: async () => {},
  });
  const stageImage = vi.fn(async () => {}),
    releaseStagedImages = vi.fn();
  const dispose = installCanvasMediaInput({
    surface,
    stage,
    editor,
    creation: f.creation,
    content: { ...baseContent, stageImage, releaseStagedImages },
    captureInsertion:
      overrides?.captureInsertion ??
      (() => {
        throw new Error('drop outside editing text card never reads the text insertion point');
      }),
    worldPoint: point => ({ x: point.x * 2, y: point.y * 2 }),
    report,
    clearFailure,
    canWrite: overrides?.canWrite ?? (() => true),
    hint: value => hints.push(value),
    takeTriggeredPastePoint: overrides?.takeTriggeredPastePoint,
  });
  return {
    ...f,
    surface,
    stage,
    editor,
    hints,
    report,
    clearFailure,
    stageImage,
    releaseStagedImages,
    dispose,
  };
}
it('从文件树拖文档进画布：拖动中的落点框与松手后的文档卡完全重合，拖出画布提示消失', async () => {
  const f = await dropFixture();
  const over = treeDrag(f.stage, 'dragover', { id: 'target-document' });
  expect(over.defaultPrevented).toBe(true);
  const hint = f.hints.at(-1);
  expect(hint).toEqual({
    kind: 'document',
    rect: { x: 600, y: 400, width: 320, height: 240 },
  });
  treeDrag(f.stage, 'dragleave', { id: 'target-document' });
  expect(f.hints.at(-1)).toBeNull();
  treeDrag(f.stage, 'dragover', { id: 'target-document' });
  treeDrag(f.stage, 'drop', { id: 'target-document' });
  await vi.waitFor(() => expect(f.commit).toHaveBeenCalledOnce());
  expect(f.hints.at(-1)).toBeNull();
  expect(f.commit.mock.calls[0]?.[0].operations).toMatchObject([
    {
      op: 'addDocument',
      x: 600,
      y: 400,
      width: 320,
      height: 240,
      data: { documentId: 'target-document' },
    },
  ]);
  f.dispose();
  f.creation.dispose();
  await f.session.close();
});
it('拖文件夹进画布：悬停时就提示不能放，并且不接收放下；拖当前画布到自己上松手时说明原因、不提交', async () => {
  const f = await dropFixture();
  const over = treeDrag(f.stage, 'dragover', { id: 'folder', folder: true });
  expect(over.defaultPrevented).toBe(false);
  expect(f.hints.at(-1)).toEqual({ kind: 'folder', point: { x: 300, y: 200 } });
  treeDrag(f.stage, 'dragover', { id: 'doc' });
  treeDrag(f.stage, 'drop', { id: 'doc' });
  await vi.waitFor(() => expect(f.report).toHaveBeenCalledOnce());
  expect(String(f.report.mock.calls[0]?.[0]?.message)).toBe('无法将画布拖入自身');
  expect(f.commit).not.toHaveBeenCalled();
  f.dispose();
  f.creation.dispose();
  await f.session.close();
});
it('文字卡编辑中从外部拖入图片：落在正文里按落点插图，落在卡片外维持新建图片卡', async () => {
  const insert = vi.fn(() => true),
    cancel = vi.fn(),
    captureInsertion = vi.fn(() => ({ insert, cancel }));
  const f = await dropFixture({ editorVisible: true, captureInsertion });
  const prose = document.createElement('div');
  const childDropListener = vi.fn();
  prose.addEventListener('drop', childDropListener);
  f.editor.append(prose);
  const files = [
    new File(['one'], 'one.png', { type: 'image/png' }),
    new File(['two'], 'two.png', { type: 'image/png' }),
  ];

  const overEditor = fileDrag(prose, 'dragover', files, { x: 320, y: 210 });
  expect(overEditor.defaultPrevented).toBe(true);
  const dropEditor = fileDrag(prose, 'drop', files, { x: 320, y: 210 });
  expect(dropEditor.defaultPrevented).toBe(true);
  // 捕获阶段截走外部拖图，避免 ProseMirror 原生处理重复插入或吞掉事件。
  expect(childDropListener).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(insert).toHaveBeenCalledOnce());
  expect(captureInsertion).toHaveBeenCalledWith({ clientX: 320, clientY: 210 });
  expect(insert).toHaveBeenCalledWith({
    type: 'doc',
    content: [
      { type: 'image', attrs: { assetId: 'asset', src: 'asset:asset', alt: '', title: null } },
      { type: 'image', attrs: { assetId: 'asset', src: 'asset:asset', alt: '', title: null } },
    ],
  });
  expect(cancel).toHaveBeenCalled();
  expect(f.commit).not.toHaveBeenCalled();

  // 同一编辑态下把外部图片拖到卡片外的画布空白处，仍新建图片卡。
  fileDrag(f.stage, 'drop', [files[0]!], { x: 120, y: 80 });
  await vi.waitFor(() => expect(f.commit).toHaveBeenCalledOnce());
  expect(f.commit.mock.calls[0]?.[0].operations).toMatchObject([
    { op: 'addImage', x: 240, y: 160, data: { assetId: 'asset' } },
  ]);
  expect(captureInsertion).toHaveBeenCalledOnce();
  f.dispose();
  f.creation.dispose();
  await f.session.close();
});
it('拖入图片到文档详情、锁定卡阅读器、分区标题或连线标签时按卡片外处理新建图片卡，不污染输入框', async () => {
  const f = await dropFixture({ editorVisible: false });
  const detail = document.createElement('section');
  detail.className = 'canvas-document-detail';
  const lockedReader = document.createElement('div');
  lockedReader.className = 'canvas-editor-overlay canvas-locked-reader';
  const sectionInput = document.createElement('input');
  sectionInput.className = 'canvas-section-title-input';
  sectionInput.value = '原分区标题';
  const connectionInput = document.createElement('input');
  connectionInput.className = 'canvas-connection-label-input';
  connectionInput.value = '原连线标签';
  const searchPanel = document.createElement('div');
  searchPanel.className = 'canvas-search-panel';
  f.surface.append(detail, lockedReader, sectionInput, connectionInput, searchPanel);

  const image = new File(['img'], 'shot.png', { type: 'image/png' });
  for (const [index, target] of [detail, lockedReader, sectionInput, connectionInput].entries()) {
    const over = fileDrag(target, 'dragover', [image], { x: 100 + index * 20, y: 50 });
    expect(over.defaultPrevented).toBe(true);
    const drop = fileDrag(target, 'drop', [image], { x: 100 + index * 20, y: 50 });
    expect(drop.defaultPrevented).toBe(true);
  }
  await vi.waitFor(() => expect(f.commit).toHaveBeenCalledTimes(4));
  expect(sectionInput.value).toBe('原分区标题');
  expect(connectionInput.value).toBe('原连线标签');

  // 搜索面板等覆盖浮层保持忽略，不拦截拖放也不建卡。
  const ignoredDrop = fileDrag(searchPanel, 'drop', [image], { x: 50, y: 50 });
  expect(ignoredDrop.defaultPrevented).toBe(false);
  expect(f.commit).toHaveBeenCalledTimes(4);
  f.dispose();
  f.creation.dispose();
  await f.session.close();
});
it('非图片文件、超限图片、只读画布、异步关闭卡片与编辑器内部拖拽均遵循既有规则', async () => {
  const insert = vi.fn(() => true),
    cancel = vi.fn(),
    captureInsertion = vi.fn(() => ({ insert, cancel }));
  let writable = true;
  const f = await dropFixture({
    editorVisible: true,
    canWrite: () => writable,
    captureInsertion,
  });
  const prose = document.createElement('div');
  const internalDrop = vi.fn();
  prose.addEventListener('drop', internalDrop);
  f.editor.append(prose);

  // 非图片文件拖入编辑中的文字卡：拦截默认行为，不插图、不建卡、不报错。
  const textDrop = fileDrag(prose, 'drop', [new File(['plain'], 'note.txt', { type: 'text/plain' })]);
  expect(textDrop.defaultPrevented).toBe(true);
  expect(captureInsertion).not.toHaveBeenCalled();
  expect(f.prepareImage).not.toHaveBeenCalled();
  expect(f.report).not.toHaveBeenCalled();

  // 编辑器内部拖拽（无 Files/文件树类型）：完全放行给 ProseMirror 自己处理。
  const internalOver = fileDrag(prose, 'dragover', [], { x: 10, y: 10 }, ['text/html']);
  const internalEvent = fileDrag(prose, 'drop', [], { x: 10, y: 10 }, ['text/html']);
  expect(internalOver.defaultPrevented).toBe(false);
  expect(internalEvent.defaultPrevented).toBe(false);
  expect(internalDrop).toHaveBeenCalledOnce();

  // 超限或不支持的图片文件：沿用 prepareImage 报错并释放插入锚点。
  const badImage = new File(['bad'], 'oversize.png', { type: 'image/png' });
  f.prepareImage.mockRejectedValueOnce(new Error('图片文件超过大小限制'));
  fileDrag(prose, 'drop', [badImage]);
  await vi.waitFor(() => expect(f.report).toHaveBeenCalledTimes(1));
  expect(String(f.report.mock.calls[0]?.[0]?.message)).toBe('图片文件超过大小限制');
  expect(insert).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledTimes(1);

  // 异步准备图片期间卡片被关闭：报告与粘贴一致的提示。
  insert.mockReturnValueOnce(false);
  fileDrag(prose, 'drop', [new File(['ok'], 'ok.png', { type: 'image/png' })]);
  await vi.waitFor(() => expect(f.report).toHaveBeenCalledTimes(2));
  expect(String(f.report.mock.calls[1]?.[0]?.message)).toBe('原文字卡已关闭，请重新插入图片');

  // 只读画布：卡内和卡外分别沿用既有的只读提示。
  writable = false;
  fileDrag(prose, 'drop', [new File(['ok'], 'ro-in.png', { type: 'image/png' })]);
  expect(String(f.report.mock.calls[2]?.[0]?.message)).toBe('画布为只读，无法插入图片');
  fileDrag(f.stage, 'drop', [new File(['ok'], 'ro-out.png', { type: 'image/png' })]);
  expect(String(f.report.mock.calls[3]?.[0]?.message)).toBe('画布为只读，无法添加卡片');
  expect(f.commit).not.toHaveBeenCalled();

  f.dispose();
  f.creation.dispose();
  await f.session.close();
});

it('菜单触发的图片粘贴按右键落点导入图片卡，不再按视口中心找空地', async () => {
  const triggeredPoint = { x: 420, y: 260 };
  const takeTriggeredPastePoint = vi.fn(() => triggeredPoint);
  const f = await dropFixture({ takeTriggeredPastePoint });
  const file = new File(['one'], 'one.png', { type: 'image/png' });
  const paste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(paste, 'clipboardData', {
    value: { files: [file], getData: () => '' },
  });
  f.stage.dispatchEvent(paste);
  await vi.waitFor(() => expect(f.commit).toHaveBeenCalledOnce());
  expect(takeTriggeredPastePoint).toHaveBeenCalledOnce();
  expect(f.commit.mock.calls[0]?.[0].operations).toMatchObject([
    { op: 'addImage', x: 420, y: 260 },
  ]);
  f.dispose();
  f.creation.dispose();
  await f.session.close();
});
it('文档列表开在停着的鼠标下面时回车仍放第一篇，鼠标真的移动后才跟着鼠标选', async () => {
  const f = await fixture();
  const file = (documentId: string, title: string) => ({
    documentId, title, nodeType: 'document', path: `workspace:/${title}`, projectId: 'project',
  });
  const addDocument = vi.fn(async () => {});
  const creation = { ...f.creation, addDocument };
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({ render: () => h(CanvasDocumentPicker, { creation }) });
  app.mount(host);
  creation.picker.show();
  creation.picker.install([file('a', '访谈.md'), file('b', '报告.md')]);
  await nextTick();
  const report = [...document.querySelectorAll('.canvas-panel-row')][1];
  if (!report) throw new Error('文档列表没有渲染');
  const pressEnter = () => report.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  // 指针没动时浏览器只补发 mouseenter，不补 mousemove。
  report.dispatchEvent(new MouseEvent('mouseenter'));
  await nextTick();
  pressEnter();
  expect(addDocument).toHaveBeenLastCalledWith('a');
  report.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  await nextTick();
  pressEnter();
  expect(addDocument).toHaveBeenLastCalledWith('b');
  app.unmount();
  host.remove();
});
it('文档很多时，方向键移动的高亮始终滚到可见，搜索后列表回到顶部', async () => {
  const f = await fixture();
  const scrolledTo: Element[] = [];
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value(this: Element) { scrolledTo.push(this); },
  });
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({ render: () => h(CanvasDocumentPicker, { creation: f.creation }) });
  app.mount(host);
  f.creation.picker.show();
  f.creation.picker.install(Array.from({ length: 40 }, (_, index) => ({
    documentId: `d${index}`, title: `文档 ${index}`, nodeType: 'document', path: `workspace:/文档 ${index}`, projectId: 'project',
  })));
  await nextTick();
  await nextTick();
  const list = document.querySelector('.canvas-panel-list'),
    input = document.querySelector<HTMLInputElement>('.canvas-document-picker input');
  if (!list || !input) throw new Error('文档列表没有渲染');
  const press = async (key: string) => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await nextTick();
    await nextTick();
    return scrolledTo[scrolledTo.length - 1]?.textContent?.trim();
  };
  expect(await press('ArrowUp')).toBe('文档 39');
  expect(await press('ArrowDown')).toBe('文档 0');
  list.scrollTop = 900;
  input.value = '文档';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
  expect(list.scrollTop).toBe(0);
  app.unmount();
  host.remove();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});
