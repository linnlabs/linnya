import { z } from 'zod';
import { CanvasCardIdSchema, type CanvasCardId } from '@plugin/canvas/shared';
import type { CanvasRasterTile } from '../../../kernel';

/** 单张卡面最多记住的像素数；更大的卡不记，打开时照常从占位出图。 */
export const CANVAS_RASTER_MEMORY_CARD_PIXELS = 2_000_000;
/** 本机全部画布合计的磁盘上限；超出后从最久没更新的删起。 */
export const CANVAS_RASTER_MEMORY_BYTES = 64 * 1024 * 1024;
/**
 * 记录读完后立即解码的像素总量（约 32MB 位图）：画布内容还在读取时先把最近记下的卡面解好，
 * 卡片出现的第一帧就能画上。超出的部分等卡片出现时再解，会晚一两帧。
 */
export const CANVAS_RASTER_MEMORY_PREDECODE_PIXELS = 8_000_000;
/**
 * 打开画布时最多等记忆就绪多久。就绪通常只要几毫秒；等它是因为之后创建内核会占住主线程，
 * 解码结果要排到卡片出现之后才送达，卡片就会先空一两帧。超过上限照常打开，记住的卡面晚一点画上。
 */
export const CANVAS_RASTER_MEMORY_READY_WAIT_MS = 40;
/** 正式位图装入后隔多久写盘：连续缩放时同一张卡会多次重出，只记停下来的那一张。 */
export const CANVAS_RASTER_MEMORY_WRITE_DELAY_MS = 800;
/** 一次写盘最多读回多少张卡；读回是同步的，其余顺延到下一轮。 */
export const CANVAS_RASTER_MEMORY_WRITE_BATCH = 48;

export const CanvasRasterMemoryRecordSchema = z.object({
  canvasId: z.string(),
  cardId: CanvasCardIdSchema,
  /** 出图环境与卡片自身（主题、像素比、字体、类型、尺寸、颜色、数据）。不同就不能用这张画面。 */
  base: z.string(),
  /** base 加内容版本与采样档。与新出的图相同，表示两张画面应当一致。 */
  portable: z.string(),
  /** 位图像素与卡片 CSS 像素之比。 */
  scale: z.number().positive(),
  /** 这张卡引用的文档。下次打开时据此提前确认它们是否仍可见，不必等画布内容读完。 */
  references: z.array(z.string()),
  /** 位图像素数。 */
  pixels: z.number().positive(),
  bytes: z.number().nonnegative(),
  savedAt: z.number(),
  /** PNG 字节。直接存字节而不是 Blob：记录自包含，读出后不必再向磁盘取一次。 */
  image: z.instanceof(ArrayBuffer),
});
export type CanvasRasterMemoryRecord = z.infer<typeof CanvasRasterMemoryRecordSchema>;

/** 磁盘上的卡面记录。只是可重建的缓存：读写失败、被清空都只会让下次打开从占位开始。 */
export interface CanvasRasterMemoryStore {
  load(canvasId: string): Promise<readonly CanvasRasterMemoryRecord[]>;
  save(record: CanvasRasterMemoryRecord): Promise<void>;
  remove(canvasId: string, cardIds: readonly CanvasCardId[]): Promise<void>;
  /** 合计超过上限时从最久没更新的删起。 */
  prune(maxBytes: number): Promise<void>;
}
export interface CanvasRasterMemoryCodec {
  /**
   * 把内核当前的位图片拼成整卡画面。内核的位图不能跨任务保留，所以拼合必须同步完成，
   * 编码留给返回的 encode 稍后再做。超过像素上限返回 null。
   */
  capture(
    tiles: readonly CanvasRasterTile[]
  ): { readonly pixels: number; encode(): Promise<ArrayBuffer> } | null;
  decode(image: ArrayBuffer): Promise<ImageBitmap>;
}
/** 一次正式出图的身份；key 只在本次打开内有效，其余与 CanvasRasterMemoryRecord 同义。 */
export interface CanvasRasterMemoryStamp {
  readonly key: string;
  readonly base: string;
  readonly portable: string;
  readonly scale: number;
  /** 整张卡在这一档的像素数。 */
  readonly pixels: number;
  readonly references: readonly string[];
}
export interface CanvasRememberedRaster {
  /** 归调用方所有：装入内核或自行关闭。 */
  readonly bitmap: ImageBitmap;
  readonly portable: string;
  readonly scale: number;
}
export interface CanvasRasterMemoryPorts {
  /** 见 CanvasKernel.readSettledRaster；卡片已不在画布上时同样返回 null。 */
  readSettled(
    id: CanvasCardId
  ): { readonly key: string; readonly tiles: readonly CanvasRasterTile[] } | null;
  /** 见 CanvasKernel.closeRasterSource。 */
  closeSource(id: CanvasCardId): void;
  hasCard(id: CanvasCardId): boolean;
  /** 读盘或解码完成，可以再问一次 recall。 */
  changed(): void;
}
/** 一张画布在本次打开期间的卡面记忆。 */
export interface CanvasRasterMemory {
  /** 记录已读完、该提前解码的已解好，或已等到上限。永不拒绝。 */
  readonly ready: Promise<void>;
  connect(ports: CanvasRasterMemoryPorts): void;
  /** 这张卡是否还可能给出记住的画面（记录还没读完时一律为 true）；用来免去多余的可见性查询。 */
  remembers(id: CanvasCardId): boolean;
  /**
   * 取这张卡上次记住的画面，每张卡每次打开只给一次。解码与确认可见同时进行：
   * authorized 为 false 时只做准备、不给出。
   * 'pending'：还在读盘、解码或等确认，读盘和解码好了会调 changed；null：没有、环境已变或已经给过。
   */
  recall(
    id: CanvasCardId,
    base: string,
    authorized: boolean
  ): CanvasRememberedRaster | 'pending' | null;
  /** 这张卡引用的文档已不可见：删掉记录，不再给出。 */
  forget(id: CanvasCardId): void;
  /** 这张卡本次打开不再用旧画面（例如正式出图失败，要让身份牌回来）；记录保留。 */
  dismiss(id: CanvasCardId): void;
  /** 正式位图已装入：此后不再给出旧画面，并在停顿后把新画面记下来。 */
  settled(id: CanvasCardId, stamp: CanvasRasterMemoryStamp): void;
  /** 关闭画布前调用：趁内核还在，把还没写的画面读回来；写盘在后台继续。 */
  disconnect(): void;
}
