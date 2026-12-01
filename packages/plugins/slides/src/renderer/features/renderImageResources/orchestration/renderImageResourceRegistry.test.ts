import { beforeEach, describe, expect, it, vi } from 'vitest';
import { acquireDocumentPreviewImage } from '@plugin/renderer/documentPreview';
import type { ManagedRenderImage } from '@plugin/slides/shared/renderModel';
import type { SlideRenderModel } from '../../../types/render';
import {
  createRenderImageResourceRegistry,
} from './renderImageResourceRegistry';
import { loadSlideImageResources } from './loadSlideImageResources';

vi.mock('@plugin/renderer/documentPreview', () => ({ acquireDocumentPreviewImage: vi.fn() }));

interface DecodeLatch {
  resolve: () => void;
  reject: (error: Error) => void;
}

class ControlledImage {
  public static readonly instances: ControlledImage[] = [];
  public static readonly decodeLatches: DecodeLatch[] = [];

  public naturalWidth = 320;
  public naturalHeight = 180;
  public crossOrigin: string | null = null;
  public src = '';

  constructor() {
    ControlledImage.instances.push(this);
  }

  decode(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      ControlledImage.decodeLatches.push({ resolve, reject });
    });
  }
}

function createImageSlide(
  slideId: string,
  imageId: string,
  dataUri: string,
): SlideRenderModel {
  return {
    slideId,
    index: 0,
    layoutKey: 'structured',
    background: { paint: { type: 'solid', color: '#FFFFFF' } },
    elements: [{
      id: imageId,
      kind: 'image',
      box: { x: 0, y: 0, w: 4, h: 3, unit: 'in' },
      zIndex: 0,
      assetRef: { type: 'data', dataUri },
      fitMode: 'cover',
    }],
  };
}

async function waitForDecodeCount(count: number): Promise<void> {
  await vi.waitFor(() => {
    expect(ControlledImage.decodeLatches).toHaveLength(count);
  });
}

describe('renderImageResourceRegistry', () => {
  beforeEach(() => {
    ControlledImage.instances.length = 0;
    ControlledImage.decodeLatches.length = 0;
    vi.stubGlobal('Image', ControlledImage);
  });

  it('scopes managed photos by document and tier, retaining the handle through decode', async () => {
    const registry = createRenderImageResourceRegistry();
    const release = vi.fn();
    vi.mocked(acquireDocumentPreviewImage).mockResolvedValue({ url: 'blob:test', release });
    const photo: ManagedRenderImage = {
      type: 'managed', projectId: 'p', documentId: 'doc', assetId: 'photo',
      mediaType: 'image/png', sha256: 'a'.repeat(64), width: 4000, height: 2000,
    };
    const blank = createImageSlide('s1', 'image', '');
    const slide = { ...blank, elements: [], background: { ...blank.background, managedImage: photo } };
    const low = loadSlideImageResources(slide, { registry });
    const same = loadSlideImageResources(slide, { registry });
    const high = loadSlideImageResources(slide, { registry, display: { slideWidth: 12, slideHeight: 6, pixelsPerInch: 96 } });
    await waitForDecodeCount(2);
    expect(vi.mocked(acquireDocumentPreviewImage).mock.calls.map(([request]) => request.maxEdgePx)).toEqual([512, 2048]);
    expect(release).not.toHaveBeenCalled();
    for (const latch of ControlledImage.decodeLatches) latch.resolve();
    await Promise.all([low, same, high]);
    expect(release).toHaveBeenCalledTimes(2);
  });

  it('upgrades a rotated portrait when its short displayed edge fills a wide frame', async () => {
    const registry = createRenderImageResourceRegistry();
    vi.mocked(acquireDocumentPreviewImage).mockClear().mockResolvedValue({ url: 'blob:portrait', release: vi.fn() });
    const photo: ManagedRenderImage = { type: 'managed', projectId: 'p', documentId: 'd', assetId: 'photo',
      mediaType: 'image/jpeg', sha256: 'a'.repeat(64), width: 4000, height: 2000 };
    const slide: SlideRenderModel = { ...createImageSlide('s1', 'i', ''), elements: [{
      id: 'i', kind: 'image', box: { x: 0, y: 0, w: 12, h: 6, unit: 'in' },
      zIndex: 0, assetRef: photo, fitMode: 'cover',
    }] };
    const pending = loadSlideImageResources(slide, { registry, display: { slideWidth: 12, slideHeight: 6, pixelsPerInch: 80 } });
    await waitForDecodeCount(1);
    Object.assign(ControlledImage.instances[0], { naturalWidth: 512, naturalHeight: 1024 });
    ControlledImage.decodeLatches[0].resolve();
    await waitForDecodeCount(2);
    Object.assign(ControlledImage.instances[1], { naturalWidth: 1024, naturalHeight: 2048 });
    ControlledImage.decodeLatches[1].resolve();
    expect((await pending).get('i')?.naturalWidth).toBe(1024);
    expect(vi.mocked(acquireDocumentPreviewImage).mock.calls.map(([request]) => request.maxEdgePx)).toEqual([1024, 2048]);
  });

  it('deduplicates in-flight decode work across slide consumers', async () => {
    const registry = createRenderImageResourceRegistry();
    const dataUri = 'data:image/png;base64,SAME';
    const firstSlide = createImageSlide('s1', 's1-image', dataUri);
    const secondSlide = createImageSlide('s2', 's2-image', dataUri);

    const firstPending = loadSlideImageResources(firstSlide, { registry });
    const secondPending = loadSlideImageResources(secondSlide, { registry });
    await waitForDecodeCount(1);
    ControlledImage.decodeLatches[0]?.resolve();

    const [firstResources, secondResources] = await Promise.all([firstPending, secondPending]);
    expect(ControlledImage.instances).toHaveLength(1);
    expect(firstResources.get('s1-image')).toBe(secondResources.get('s2-image'));
  });

  it('aborting one consumer never cancels the shared decode needed by another consumer', async () => {
    const registry = createRenderImageResourceRegistry();
    const controller = new AbortController();
    const source = 'data:image/png;base64,SHARED';

    const cancelledConsumer = registry.load(source, controller.signal);
    const activeConsumer = registry.load(source);
    await waitForDecodeCount(1);
    controller.abort(new Error('slide changed'));
    ControlledImage.decodeLatches[0]?.resolve();

    await expect(cancelledConsumer).rejects.toThrow('slide changed');
    await expect(activeConsumer).resolves.toMatchObject({
      naturalWidth: 320,
      naturalHeight: 180,
    });
    expect(ControlledImage.instances).toHaveLength(1);
  });

  it('keeps in-flight work above capacity until a settled resource can be evicted', async () => {
    const registry = createRenderImageResourceRegistry({ maxEntries: 1 });
    const first = registry.load('data:image/png;base64,FIRST');
    const second = registry.load('data:image/png;base64,SECOND');
    await waitForDecodeCount(2);
    const firstAgain = registry.load('data:image/png;base64,FIRST');
    expect(registry.size).toBe(2);
    ControlledImage.decodeLatches[0]?.resolve();
    const [loaded, shared] = await Promise.all([first, firstAgain]);
    expect(shared).toBe(loaded);
    expect(ControlledImage.instances).toHaveLength(2);
    // 第二份资源尚未完成，不能为容量上限丢掉其共享任务。
    expect(registry.size).toBe(2);
    ControlledImage.decodeLatches[1]?.resolve();
    await second;
    expect(registry.size).toBe(1);
    expect(registry.decodedBytes).toBe(320 * 180 * 4);
  });

  it('evicts least-recently-used decoded resources within the configured bound', async () => {
    const registry = createRenderImageResourceRegistry({
      maxEntries: 1,
      maxDecodedBytes: 320 * 180 * 4,
    });

    const firstLoad = registry.load('data:image/png;base64,A');
    await waitForDecodeCount(1);
    ControlledImage.decodeLatches[0]?.resolve();
    await firstLoad;

    const secondLoad = registry.load('data:image/png;base64,B');
    await waitForDecodeCount(2);
    ControlledImage.decodeLatches[1]?.resolve();
    await secondLoad;

    const reloadedFirst = registry.load('data:image/png;base64,A');
    await waitForDecodeCount(3);
    ControlledImage.decodeLatches[2]?.resolve();
    await reloadedFirst;

    expect(ControlledImage.instances).toHaveLength(3);
    expect(registry.size).toBe(1);
    expect(registry.decodedBytes).toBe(320 * 180 * 4);
  });
});
