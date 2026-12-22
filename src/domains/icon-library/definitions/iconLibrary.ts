import type { IconLibraryItem, IconLibraryMediaType } from '@app/schemas/icon-library';
import type { IconPreviewFile, IconPreviewRendererPort, IconPreviewResult } from './iconPreview';

/** SVG 原文件上限；位图的字节与像素上限由组合处传入仓内统一常量。 */
export const ICON_LIBRARY_SVG_MAX_BYTES = 256 * 1024;
/** 位图入库后的最大边长；图标只用于小尺寸展示。 */
export const ICON_LIBRARY_BITMAP_MAX_EDGE = 256;

/** 导入时按内容识别出的来源格式；位图来自 `detectSupportedImageMediaType`。 */
export type IconSourceFormat = 'svg' | 'image/png' | 'image/jpeg' | 'image/webp';

export interface IconLibraryUnsupportedFormatFailure {
  readonly status: 'failed';
  readonly code: 'unsupported_format';
}

export interface IconLibraryTooLargeFailure {
  readonly status: 'failed';
  readonly code: 'too_large';
  /** 超过的字节上限：SVG 为本域规则，位图为组合处传入的仓内统一上限。 */
  readonly limitBytes: number;
}

/** 文件不大但像素过多，例如高压缩的超大图；与字节超限分开，界面才能说对原因。 */
export interface IconLibraryTooManyPixelsFailure {
  readonly status: 'failed';
  readonly code: 'too_many_pixels';
  readonly limitPixels: number;
}

export interface IconLibraryUnreadableFailure {
  readonly status: 'failed';
  readonly code: 'unreadable';
}

export interface IconLibraryNotFoundFailure {
  readonly status: 'failed';
  readonly code: 'not_found';
}

export type IconLibraryFailure =
  | IconLibraryUnsupportedFormatFailure
  | IconLibraryTooLargeFailure
  | IconLibraryTooManyPixelsFailure
  | IconLibraryUnreadableFailure
  | IconLibraryNotFoundFailure;

export type IconLibraryItemResult =
  | { readonly status: 'ok'; readonly item: IconLibraryItem }
  | IconLibraryFailure;

export type IconLibraryContentResult =
  | {
      readonly status: 'ok';
      readonly mediaType: IconLibraryMediaType;
      readonly tintable: boolean;
      readonly bytes: Uint8Array;
    }
  | IconLibraryFailure;

export interface ImportIconInput {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export interface RenameIconInput {
  readonly id: string;
  readonly name: string;
}

export interface RemoveIconInput {
  readonly id: string;
}

export interface IconLibrary {
  /** 处理完图片字节后再在一个写事务里查重并保存。 */
  import(input: ImportIconInput): Promise<IconLibraryItemResult>;
  rename(input: RenameIconInput): IconLibraryItemResult;
  /** 只写 `removedAt`，内容保留给已经引用它的 Agent 继续显示。 */
  remove(input: RemoveIconInput): IconLibraryItemResult;
  /** 只返回未移除的条目，最新的在前。 */
  list(): readonly IconLibraryItem[];
  /** 包括已移除的条目。 */
  read(id: string): IconLibraryItemResult;
  /** 包括已移除的条目。 */
  readContent(id: string): IconLibraryContentResult;
  /** 按导入规则校验并合成一张对照图；不读写数据库。 */
  preview(files: readonly IconPreviewFile[]): Promise<IconPreviewResult>;
}

export interface IconImageProcessingRequest {
  readonly bytes: Uint8Array;
  readonly format: IconSourceFormat;
  readonly maxBitmapPixels: number;
}

export type IconImageProcessingResult =
  | {
      readonly status: 'ok';
      readonly mediaType: 'image/svg+xml';
      readonly tintable: boolean;
    }
  | {
      readonly status: 'ok';
      readonly mediaType: 'image/png';
      readonly content: Uint8Array;
      readonly tintable: boolean;
    }
  | IconLibraryUnreadableFailure
  | IconLibraryTooManyPixelsFailure;

/** 图片处理端口由 infrastructure 用 sharp 实现，规则仍在 functions/orchestration。 */
export interface IconImageProcessorPort {
  process(request: IconImageProcessingRequest): Promise<IconImageProcessingResult>;
}

export interface StoredIconLibraryItem {
  readonly item: IconLibraryItem;
  readonly contentSha256: string;
}

export interface StoredIconLibraryContent extends StoredIconLibraryItem {
  readonly content: Uint8Array;
}

export interface IconLibraryItemWriteRecord extends StoredIconLibraryItem {
  readonly content: Uint8Array;
}

/** 同步存取端口；查重与保存由编排放在同一个写事务里。 */
export interface IconLibraryStorePort {
  writeTransaction<T>(operation: () => T): T;
  readItem(id: string): StoredIconLibraryItem | null;
  readContent(id: string): StoredIconLibraryContent | null;
  findByContentSha256(sha256: string): StoredIconLibraryItem | null;
  listActiveItems(): readonly StoredIconLibraryItem[];
  insertItem(record: IconLibraryItemWriteRecord): void;
  updateName(id: string, name: string): void;
  markRemoved(id: string, removedAt: number): void;
  restoreItem(id: string, name: string): void;
}

export interface IconLibraryOptions {
  /** 位图字节上限，由组合处传入仓内统一常量。 */
  readonly maxBitmapBytes: number;
  /** 位图像素上限，由组合处传入仓内统一常量。 */
  readonly maxBitmapPixels: number;
  readonly now: () => number;
  readonly newId?: () => string;
}

export interface IconLibraryDependencies extends IconLibraryOptions {
  readonly store: IconLibraryStorePort;
  readonly imageProcessor: IconImageProcessorPort;
  readonly previewRenderer: IconPreviewRendererPort;
}
