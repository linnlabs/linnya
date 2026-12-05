// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import type { DocumentImageAsset } from '@app/schemas';
import { WORKSPACE_TREE_DRAG_TYPES } from '@plugin/renderer/workspaceRuntime';
import { CanvasCardIdSchema, type CanvasCommitResult } from '@plugin/canvas/shared';
import { createCanvasDocumentSession, type CanvasDocumentPort } from '../../canvasDocument';
import {
  createCanvasCardCreation,
  installCanvasMediaInput,
  type CanvasCardCreationPort,
  type CanvasTreeDropHint,
} from '..';
import { createCanvasCardContent } from '../../cardMedia';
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
  const existing = {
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
  } as const;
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
async function dropFixture() {
  const f = await fixture(),
    stage = document.createElement('div'),
    editor = document.createElement('div'),
    hints: (CanvasTreeDropHint | null)[] = [],
    report = vi.fn();
  const dispose = installCanvasMediaInput({
    stage,
    editor,
    creation: f.creation,
    content: createCanvasCardContent('doc', {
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
    }),
    // 拖放不经过正文插入点；只有粘贴到正文时才会读。
    captureInsertion: () => {
      throw new Error('drop never reads the text insertion point');
    },
    worldPoint: point => ({ x: point.x * 2, y: point.y * 2 }),
    report,
    clearFailure: () => {},
    canWrite: () => true,
    hint: value => hints.push(value),
  });
  return { ...f, stage, hints, report, dispose };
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
  expect(String(f.report.mock.calls[0]?.[0]?.message)).toBe('画布不能放进它自己');
  expect(f.commit).not.toHaveBeenCalled();
  f.dispose();
  f.creation.dispose();
  await f.session.close();
});
