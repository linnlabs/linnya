import type { SandboxJsonObject } from '@plugin/backend/sandboxRuntime';
import { isRecord } from '@plugin/slides/shared/valueRecord';
import type { DeckSpec } from '@plugin/slides/shared';

import { projectSandboxJsonObject } from '../../../sandbox/sandboxJson';
import { PRESENTATION_BUILD_MATERIALIZATION_IMAGE_MAX_BYTES } from '../definitions/presentationBuildWorkerProtocol';

/**
 * 物化传输里的图片表。
 *
 * Host 解析图片后，每个图片元素都带一份完整的 data URI；同一张图被切条、裁细节等手法
 * 引用多次时，原样传输会把字节乘以引用次数（一份 10 页稿实测约 75 MB，超过 64 MB 上限）。
 * 序列化时把图片来源换成 `{ kind: 'materialized_image', index }`，字节只在图片表里放一次；
 * Worker 解码时按索引换回同一个字符串，下游编译器看到的仍是普通 data URI。
 *
 * 只认图片元素的 `src` 与页面背景的 `image` 两个键：DeckSpec 里图片来源只出现在这两处，
 * 解析后都是 `{ kind: 'data_uri' }`，作者源码不可能写出 `materialized_image`。
 */
const MATERIALIZED_IMAGE_KIND = 'materialized_image';
const IMAGE_SOURCE_KEYS: ReadonlySet<string> = new Set(['src', 'image']);

export interface PackedMaterializationDeckSpec {
  readonly deckSpec: SandboxJsonObject;
  readonly images: readonly string[];
}

export function packMaterializationImages(deckSpec: DeckSpec): PackedMaterializationDeckSpec {
  const images: string[] = [];
  const indexByDataUri = new Map<string, number>();
  const projected = projectSandboxJsonObject(deckSpec, (key, value) => {
    if (!IMAGE_SOURCE_KEYS.has(key) || !isDataUriImageRef(value)) return value;
    let index = indexByDataUri.get(value.dataUri);
    if (index === undefined) {
      index = images.length;
      images.push(value.dataUri);
      indexByDataUri.set(value.dataUri, index);
    }
    return { kind: MATERIALIZED_IMAGE_KIND, index };
  });
  return { deckSpec: projected, images };
}

/**
 * 不同图片的解码字节超过预算时，返回给作者看的说明；没超出返回 null。
 *
 * 预算按图片表计，所以同一张图切条、裁细节多少次都只算一次。超出时作者能改：缩小照片
 * 或少用几张不同的图。若不在这里拦住，后面会撞上传输上限，被误报成内部合同故障。
 */
export function describeImageBudgetOverflow(deckSpec: DeckSpec): string | null {
  const dataUris = new Set<string>();
  collectDataUris(deckSpec, null, dataUris);
  const sizes = [...dataUris].map(decodedDataUriBytes);
  const totalBytes = sizes.reduce((total, size) => total + size, 0);
  if (totalBytes <= PRESENTATION_BUILD_MATERIALIZATION_IMAGE_MAX_BYTES) return null;
  const largest = [...sizes].sort((left, right) => right - left).slice(0, 3).map(formatMebibytes);
  return `Slides deck uses ${sizes.length} distinct images totaling ${formatMebibytes(totalBytes)}, `
    + `above the ${formatMebibytes(PRESENTATION_BUILD_MATERIALIZATION_IMAGE_MAX_BYTES)} limit. `
    + `Largest images: ${largest.join(', ')}.`;
}

export function isMaterializationImageTable(value: unknown): value is readonly string[] {
  return Array.isArray(value)
    && value.every(entry => typeof entry === 'string' && entry.startsWith('data:'));
}

/**
 * 按图片表还原 deckSpec。返回新的对象树，不改写传入的传输对象：Host 发送前会用同一个
 * 解码函数自检，传输对象必须保持打包后的形态。
 */
export function unpackMaterializationImages(value: unknown, images: readonly string[]): unknown {
  return unpackValue(value, images, null);
}

function unpackValue(value: unknown, images: readonly string[], key: string | null): unknown {
  if (key !== null && IMAGE_SOURCE_KEYS.has(key) && isMaterializedImageRef(value)) {
    const dataUri = images[value.index];
    if (dataUri === undefined) {
      throw new Error('Slides materialization image reference is out of range.');
    }
    return { kind: 'data_uri', dataUri };
  }
  if (Array.isArray(value)) return value.map(entry => unpackValue(entry, images, null));
  if (!isRecord(value)) return value;
  const restored: Record<string, unknown> = {};
  for (const [entryKey, entry] of Object.entries(value)) {
    restored[entryKey] = unpackValue(entry, images, entryKey);
  }
  return restored;
}

function collectDataUris(value: unknown, key: string | null, dataUris: Set<string>): void {
  if (key !== null && IMAGE_SOURCE_KEYS.has(key) && isDataUriImageRef(value)) {
    dataUris.add(value.dataUri);
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectDataUris(entry, null, dataUris);
    return;
  }
  if (!isRecord(value)) return;
  for (const [entryKey, entry] of Object.entries(value)) collectDataUris(entry, entryKey, dataUris);
}

/** Host 解析出的图片 data URI 都是 base64 编码（见图片来源解析）。 */
function decodedDataUriBytes(dataUri: string): number {
  return Buffer.byteLength(dataUri.slice(dataUri.indexOf(',') + 1), 'base64');
}

function formatMebibytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function isDataUriImageRef(value: unknown): value is { readonly kind: 'data_uri'; readonly dataUri: string } {
  return isRecord(value) && value.kind === 'data_uri' && typeof value.dataUri === 'string';
}

function isMaterializedImageRef(value: unknown): value is { readonly kind: typeof MATERIALIZED_IMAGE_KIND; readonly index: number } {
  return isRecord(value)
    && value.kind === MATERIALIZED_IMAGE_KIND
    && typeof value.index === 'number'
    && Number.isInteger(value.index)
    && value.index >= 0;
}
