// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createApp, nextTick } from 'vue';
import { CanvasTextCardSchema, CanvasDocumentCardSchema } from '@plugin/canvas/shared';
import { CanvasLockedCardReader } from '../../cardEditing';
import { createCanvasCardContent } from '..';
import type { CanvasCardMediaPort } from '..';
vi.mock('../../cardRendering/content', async importOriginal => ({ ...await importOriginal<typeof import('../../cardRendering/content')>(), resolveCanvasDisplayImages: async (assets: Readonly<Record<string, string>>) => assets }));
const image = { assetId: 'image-1', mediaType: 'image/png' as const, byteLength: 3, width: 1, height: 1, displayWidth: 1, displayHeight: 1, sha256: 'a'.repeat(64), dataUri: 'data:image/png;base64,YWJj' };
function fixture() {
  const readImage = vi.fn(async () => image);
  const port: CanvasCardMediaPort = { readImage, previewImage: vi.fn(), reference: async documentId => ({ documentId, title: '文档', status: 'available', nodeType: 'markdown', path: 'workspace:/文档' }), subscribe: () => () => {}, subscribeAvailability: () => () => {}, preview: async input => ({ documentId: input.documentId, title: null, nodeType: null, status: 'outside_project' }), projectId: () => 'project', openDocument: async () => {} };
  return { content: createCanvasCardContent('doc', port), readImage, port };
}
const card = CanvasTextCardSchema.parse({ id: 'c1', type: 'text', schemaVersion: 1, revision: 1, order: 'a0', locked: false, color: 'white', createdBy: { kind: 'user', conversationId: null, runId: null }, updatedBy: { kind: 'user', conversationId: null, runId: null }, createdAt: 0, updatedAt: 0, x: 0, y: 0, width: 280, height: 180, parentId: null, data: { contentVersion: 1, content: { type: 'doc', content: [{ type: 'image', attrs: { assetId: 'image-1', src: 'asset:image-1', alt: '', title: null } }] } } });
describe('受管卡片内容投影', () => {
  it('行内图片只临时替换DOM src，不改结构化正文或持久化dataURI', async () => {
    const f = fixture();
    const element = await f.content.create(card, new AbortController().signal, 1);
    expect(element.querySelector('img')?.getAttribute('src')).toBe(image.dataUri);
    expect(card.data.content.content[0]?.attrs?.src).toBe('asset:image-1');
    expect(await f.content.resolveImageSource('asset:image-1')).toBe(image.dataUri);
    expect(f.readImage).toHaveBeenCalledTimes(1);
    f.content.dispose();
  });
  it.each([false, true])('锁定阅读器缺图时拒绝正文，只向仍打开的页面报错（提前关闭=%s）', async closed => {
    const f = fixture();
    const pending = Promise.withResolvers<typeof image>();
    f.readImage.mockReturnValueOnce(pending.promise);
    const prepareText = vi.fn(f.content.prepareText);
    const onVisible = vi.fn(), onClose = vi.fn(), onError = vi.fn();
    const app = createApp(CanvasLockedCardReader, {
      card: { ...card, locked: true }, camera: { x: 0, y: 0, zoom: 1 },
      prepareText, onVisible, onClose, onError,
    });
    const root = document.createElement('div');
    app.mount(root);
    await nextTick();
    expect(f.readImage).toHaveBeenCalledWith('doc', image.assetId);
    if (closed) app.unmount();
    const missing = new Error('asset missing');
    pending.reject(missing);
    await expect(prepareText.mock.results[0].value).rejects.toBe(missing);
    expect(root.querySelector('img')).toBeNull();
    expect(onVisible).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(closed ? 0 : 1);
    expect(onError).toHaveBeenCalledTimes(closed ? 0 : 1);
    if (!closed) app.unmount();
    f.content.dispose();
  });
  it('刚prepare尚未建立归属的插图可显示，读取失败明确失败不回退远程URL', async () => {
    const f = fixture(); await f.content.stageImage(image);
    expect(await f.content.resolveImageSource('asset:image-1')).toBe(image.dataUri);
    expect(f.readImage).not.toHaveBeenCalled();
    f.readImage.mockRejectedValueOnce(new Error('asset missing'));
    await expect(f.content.resolveImageSource('asset:missing')).rejects.toThrow('asset missing');
    f.content.dispose();
  });
  it('仅通过当前身份预览后通知已打开，通知在导航卸载表面之前发送', async () => {
    const f = fixture();
    const target = CanvasDocumentCardSchema.parse({ ...card, type: 'document', data: { documentId: 'target' } }), opened = vi.fn();
    await expect(f.content.open(target, opened)).rejects.toThrow(); expect(opened).not.toHaveBeenCalled(); f.content.dispose();
    const ready = fixture(); ready.port.preview = async () => ({ documentId: 'target', title: '项目文档', nodeType: 'markdown', status: 'ready', content: { revisionKey: 'v1', summary: '摘要' } });
    ready.port.openDocument = async () => { expect(opened).toHaveBeenCalledExactlyOnceWith(target.id); };
    await ready.content.open(target, opened); ready.content.dispose();
  });
});
