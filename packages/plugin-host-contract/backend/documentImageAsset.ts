import type { DocumentImageAsset, DocumentImageIdentity } from '@app/schemas';
export type PluginDocumentImageAsset = DocumentImageAsset;
export type PluginDocumentImageMediaType = DocumentImageAsset['mediaType'];

export interface PluginDocumentImageAssetRuntimePort {
  /** 准备受管字节与媒体事实，不建立文档归属；归属由调用方提交事务登记。 */
  prepareImageBytes(input: { readonly documentId: string; readonly bytes: Uint8Array }): Promise<PluginDocumentImageAsset>;
  adoptLocalImage(input: {
    readonly documentId: string;
    readonly sourcePath: string;
    readonly usageHint: string;
  }): Promise<PluginDocumentImageAsset>;
  adoptImageBytes(input: {
    readonly fileName?: string;
    readonly documentId: string;
    readonly bytes: Uint8Array;
    readonly usageHint: string;
  }): Promise<PluginDocumentImageAsset>;
  /** 只取文档已接管的不可变媒体事实。实际读取像素时仍校验字节。 */
  describeOwnedImage(input: { readonly documentId: string; readonly assetId: string }): Promise<DocumentImageIdentity>;
  readOwnedImage(input: {
    readonly documentId: string;
    readonly assetId: string;
  }): Promise<PluginDocumentImageAsset>;
}

export type PluginDocumentImageAssetFailure =
  | 'asset_not_owned'
  | 'local_source_missing'
  | 'local_source_not_file'
  | 'local_source_unreadable'
  | 'invalid_media'
  | 'media_limit_exceeded'
  | 'managed_asset_unavailable'
  | 'managed_asset_integrity_failed'
  | 'storage_conflict'
  | 'store_unavailable';

/** 插件只能消费这一安全失败合同，不能依赖宿主 domain 的异常类。 */
export class PluginDocumentImageAssetError extends Error {
  readonly name = 'PluginDocumentImageAssetError';

  constructor(readonly failure: PluginDocumentImageAssetFailure) {
    super(`Plugin document image asset failed: ${failure}`);
  }
}

/**
 * 受管资产文件所在的数据根。数据库只存相对数据根的地址，换库不换根就会到别处找文件。
 * 只给没有宿主路径事实的独立进程用（例如只读打开另一套数据库的独立 CLI），由该进程按它打开的库给出；
 * App 内调用省略，沿用当前运行域的数据根。
 */
export interface PluginDocumentAssetStorageRoot {
  readonly appDataRoot: string;
}

/**
 * 以当前 workspace 数据库装配文档图片接管端口。
 *
 * 参数保持 opaque，插件不能依赖宿主 SQLite 实现；宿主会验证实际数据库能力。
 */
export declare function createDocumentImageAssetRuntime(
  databaseValue: unknown,
  storage?: PluginDocumentAssetStorageRoot
): PluginDocumentImageAssetRuntimePort;
/** dry-run使用与正式图片准入相同的产品预算，不建立资源或归属。 */
export declare function readDocumentImageAssetLimits(): { readonly maxImageBytes: number; readonly maxImagePixels: number };
