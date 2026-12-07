interface CachedDisplayImage {
  readonly source: string;
  readonly bytes: number;
  readonly revoke?: () => void;
}

const cache = new Map<string, CachedDisplayImage>();
const pending = new Map<string, { readonly input: string; readonly result: Promise<string> }>();
let cachedBytes = 0,
  generation = 0,
  decoding: Promise<void> = Promise.resolve();
const budget = 32 * 1024 * 1024;
const LOSSY_DISPLAY_QUALITY = 0.92;

function canUseObjectUrl(): boolean {
  return (
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function' &&
    typeof URL.revokeObjectURL === 'function'
  );
}

function imageBlob(source: string): { readonly blob: Blob; readonly mime: string } {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(source);
  if (!match?.[1] || !match[2]) throw new Error('resource_unavailable');
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return { blob: new Blob([bytes], { type: match[1] }), mime: match[1] };
}
function dataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('image_display_encode_failed'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('image_display_encode_failed'));
    reader.readAsDataURL(blob);
  });
}
function remember(key: string, entry: CachedDisplayImage): void {
  const previous = cache.get(key);
  if (previous) {
    cache.delete(key);
    cachedBytes -= previous.bytes;
    previous.revoke?.();
  }
  if (entry.bytes > budget) return;
  while (cache.size && cachedBytes + entry.bytes > budget) {
    const oldest = cache.entries().next().value;
    if (!oldest) break;
    cache.delete(oldest[0]);
    cachedBytes -= oldest[1].bytes;
    oldest[1].revoke?.();
  }
  cache.set(key, entry);
  cachedBytes += entry.bytes;
}
async function publishDisplayBlob(
  key: string,
  blob: Blob,
  fallbackSource: string | null,
  token: number
): Promise<string> {
  if (canUseObjectUrl()) {
    const url = URL.createObjectURL(blob);
    if (token !== generation) {
      URL.revokeObjectURL(url);
      throw new DOMException('Canvas image preparation disposed', 'AbortError');
    }
    remember(key, { source: url, bytes: blob.size, revoke: () => URL.revokeObjectURL(url) });
    return url;
  }
  const source = fallbackSource ?? (await dataUri(blob));
  if (token === generation) remember(key, { source, bytes: source.length * 2 });
  return source;
}
async function prepare(assetId: string, source: string, token: number): Promise<string> {
  if (token !== generation)
    throw new DOMException('Canvas image preparation disposed', 'AbortError');
  const key = assetId;
  const { blob, mime } = imageBlob(source);
  const original = await createImageBitmap(blob);
  let resized: ImageBitmap | null = null;
  try {
    if (Math.max(original.width, original.height) <= 2048) {
      return await publishDisplayBlob(key, blob, source, token);
    }
    const ratio = 2048 / Math.max(original.width, original.height),
      width = Math.max(1, Math.round(original.width * ratio)),
      height = Math.max(1, Math.round(original.height * ratio));
    resized = await createImageBitmap(original, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: 'high',
    });
    const canvas = new OffscreenCanvas(width, height),
      context = canvas.getContext('2d');
    if (!context) throw new Error('image_display_context_unavailable');
    context.drawImage(resized, 0, 0);
    // 照片板保留 JPEG/WebP 有损格式（~300KB），避免把 >2048px 照片转成 10-21MiB 无损 PNG 撑爆缓存。
    const outputBlob = await canvas.convertToBlob(
      mime === 'image/png' ? { type: 'image/png' } : { type: mime, quality: LOSSY_DISPLAY_QUALITY }
    );
    return await publishDisplayBlob(key, outputBlob, null, token);
  } finally {
    resized?.close();
    original.close();
  }
}
/** 命中跨画布打开复用的显示源，避免重开同一画布时再次走完整 base64 IPC。 */
export function readCachedCanvasDisplayImage(assetId: string): string | null {
  const cached = cache.get(assetId);
  if (!cached) return null;
  cache.delete(assetId);
  cache.set(assetId, cached);
  return cached.source;
}
function display(assetId: string, source: string): Promise<string> {
  // 受管 assetId 对应不可变字节；命中时不再解码原图和计算整图散列。
  const cached = readCachedCanvasDisplayImage(assetId);
  if (cached) return Promise.resolve(cached);
  const current = pending.get(assetId);
  if (current?.input === source) return current.result;
  const token = generation;
  // 同时解码多张大图会绕过纹理预算；每次只持有一张原图bitmap，且从未先挂入DOM。
  const result = decoding.then(() => prepare(assetId, source, token));
  decoding = result.then(
    () => undefined,
    () => undefined
  );
  const settled = result.finally(() => {
    if (pending.get(assetId)?.result === settled) pending.delete(assetId);
  });
  pending.set(assetId, { input: source, result: settled });
  return settled;
}
/** 前台与隐藏worker共用。返回只读显示源，原资产与正文身份不发生变化。 */
export async function resolveCanvasDisplayImages(
  assets: Readonly<Record<string, string>>,
  signal: AbortSignal
): Promise<Readonly<Record<string, string>>> {
  const result: Record<string, string> = {};
  for (const [assetId, source] of Object.entries(assets)) {
    signal.throwIfAborted();
    result[assetId] = await display(assetId, source);
  }
  signal.throwIfAborted();
  return result;
}
export function clearCanvasDisplayImageCache(): void {
  generation++;
  for (const entry of cache.values()) entry.revoke?.();
  cache.clear();
  pending.clear();
  cachedBytes = 0;
}
