import fs from 'node:fs/promises';
import type Database from 'better-sqlite3';
import type { MarkdownImageFiles, MarkdownImageFilesRequest } from '@app/schemas';
import { resolveAssetStoragePath } from 'src/domains/assets/shared/asset-storage-path';
import { isPathInsideRoot } from 'src/shared/filesystem/managedPath';
import {
  MediaInvalidFilePathError,
  MediaPathNotAllowedError,
} from 'src/features/system/media/definitions/mediaErrors';
import { resolveDocImageInputPath } from 'src/features/system/media/functions/resolveDocImageInputPath';

const ASSET_IMAGE_LOCATOR = /^media:\/\/load\/asset-image\/([A-Za-z0-9_-]+)$/u;
const DOC_IMAGE_LOCATOR = /^media:\/\/load\/doc-image\/([A-Za-z0-9_-]+)$/u;

function decodeLocator(encoded: string): string {
  return Buffer.from(encoded, 'base64url').toString('utf8');
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/**
 * 复制给外部应用时把图片写成本机文件路径（用户 2026-12-06 确认的规则）。
 *
 * 这是“绝对路径不回 Renderer”的一个有意例外：路径会写进用户自己复制的文字里，本就要给用户看。
 * 范围收窄到界面本来就能显示的图片：受管资产须仍被某篇文档持有（与 asset-image 协议同一准入），
 * 手动插入的图片须在文档媒体目录内（与 doc-image 协议同一准入）。其他来源一律 null，不 fetch、不猜路径。
 */
export async function resolveMarkdownImageFiles(
  input: MarkdownImageFilesRequest,
  deps: { readonly db: Database.Database; readonly appDataRoot: string; readonly contentRoot: string },
): Promise<MarkdownImageFiles> {
  const owned = deps.db.prepare<[string], { found: number }>(
    'SELECT 1 AS found FROM document_asset_links WHERE asset_id = ? LIMIT 1',
  );
  const asset = deps.db.prepare<[string], { storage_status: string; local_path: string | null }>(
    'SELECT storage_status, local_path FROM assets WHERE id = ?',
  );
  async function resolveAsset(assetId: string): Promise<string | null> {
    if (!owned.get(assetId)) return null;
    const row = asset.get(assetId);
    if (!row || row.storage_status !== 'local' || !row.local_path) return null;
    const localPath = resolveAssetStoragePath(deps.appDataRoot, row.local_path);
    try {
      const realPath = await fs.realpath(localPath);
      // 账本路径越出受管目录说明数据被改坏，照实报错，不当成“找不到文件”。
      if (!isPathInsideRoot(await fs.realpath(deps.contentRoot), realPath)) {
        throw new Error('Managed image path escapes the content root');
      }
      return realPath;
    } catch (error) {
      if (isMissingFile(error)) return null;
      throw error;
    }
  }

  async function resolveDocImage(relativePath: string): Promise<string | null> {
    try {
      return await resolveDocImageInputPath(relativePath);
    } catch (error) {
      // 文件已删、或地址不在媒体目录内（界面同样显示不出来）：都没有可写出的文件。
      if (isMissingFile(error) || error instanceof MediaInvalidFilePathError || error instanceof MediaPathNotAllowedError) {
        return null;
      }
      throw error;
    }
  }

  const files: MarkdownImageFiles['files'] = [];
  for (const src of new Set(input.sources)) {
    const assetLocator = ASSET_IMAGE_LOCATOR.exec(src);
    const docLocator = DOC_IMAGE_LOCATOR.exec(src);
    const path = assetLocator
      ? await resolveAsset(decodeLocator(assetLocator[1]))
      : docLocator
        ? await resolveDocImage(decodeLocator(docLocator[1]))
        : null;
    files.push({ src, path });
  }
  return { files };
}
