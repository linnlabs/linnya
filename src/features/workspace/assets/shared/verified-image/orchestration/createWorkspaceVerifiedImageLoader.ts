import { promises as fsp } from 'node:fs';
import type Database from 'better-sqlite3';
import {
  WorkspaceVerifiedImageError,
  type VerifiedWorkspaceImage,
  type WorkspaceVerifiedImageExpectation,
  type WorkspaceVerifiedImageFailure,
  type WorkspaceVerifiedImageLoaderPort,
  type WorkspaceVerifiedImageRequest,
  type WorkspaceVerifiedImageStorage,
} from '../definitions/workspaceVerifiedImage';
import {
  inspectStoredImageIdentity,
  ImageInspectionError,
  type SupportedImageMediaType,
} from 'src/shared/media/image-inspection';
import { isPathInsideRoot } from 'src/shared/filesystem/managedPath';
import { MediaPathNotAllowedError, MediaPathNotFileError } from 'src/features/system/media/definitions/mediaErrors';
import { resolveManagedReadPath } from 'src/features/system/media/functions/resolveManagedReadPath';
import { resolveAssetStoragePath } from 'src/domains/assets/shared/asset-storage-path';

interface WorkspaceAssetImageRow {
  readonly id: string;
  readonly media_type: string | null;
  readonly size_bytes: number | null;
  readonly width_px: number | null;
  readonly height_px: number | null;
  readonly sha256: string | null;
  readonly storage_status: string;
  readonly local_path: string | null;
}

interface WorkspaceImageLedgerIdentity extends WorkspaceVerifiedImageExpectation {
  readonly storagePath: string;
}

function fail(
  request: WorkspaceVerifiedImageRequest,
  requestIndex: number,
  code: 'unavailable' | 'integrity_failed',
  failure: WorkspaceVerifiedImageFailure,
): never {
  throw new WorkspaceVerifiedImageError(code, failure, request.assetId, requestIndex);
}

function isSupportedImageMediaType(value: string): value is SupportedImageMediaType {
  return value === 'image/jpeg' || value === 'image/png' || value === 'image/webp';
}

function readLedgerIdentity(
  row: WorkspaceAssetImageRow,
  request: WorkspaceVerifiedImageRequest,
  requestIndex: number,
): WorkspaceImageLedgerIdentity {
  const mediaType = row.media_type;
  const byteLength = row.size_bytes;
  const width = row.width_px;
  const height = row.height_px;
  const sha256 = row.sha256;
  if (
    typeof mediaType !== 'string'
    || !isSupportedImageMediaType(mediaType)
    || typeof byteLength !== 'number'
    || !Number.isSafeInteger(byteLength)
    || byteLength <= 0
    || typeof width !== 'number'
    || !Number.isSafeInteger(width)
    || width <= 0
    || typeof height !== 'number'
    || !Number.isSafeInteger(height)
    || height <= 0
    || typeof sha256 !== 'string'
    || !/^[a-f0-9]{64}$/.test(sha256)
  ) {
    fail(request, requestIndex, 'integrity_failed', 'ledger_incomplete');
  }
  if (!row.local_path) {
    fail(request, requestIndex, 'unavailable', 'file_missing');
  }
  return { mediaType, byteLength, width, height, sha256, storagePath: row.local_path };
}

function assertExpectedIdentity(
  actual: WorkspaceVerifiedImageExpectation,
  request: WorkspaceVerifiedImageRequest,
  requestIndex: number,
): void {
  const { expected } = request;
  if (!expected) return;
  if (
    expected.mediaType !== actual.mediaType
    || expected.byteLength !== actual.byteLength
    || expected.width !== actual.width
    || expected.height !== actual.height
    || expected.sha256 !== actual.sha256
  ) {
    fail(request, requestIndex, 'integrity_failed', 'durable_ref_mismatch');
  }
}

async function loadImage(params: {
  readonly request: WorkspaceVerifiedImageRequest;
  readonly requestIndex: number;
  readonly row: WorkspaceAssetImageRow | undefined;
  readonly storage: WorkspaceVerifiedImageStorage;
  readonly maxImagePixels: number;
}): Promise<VerifiedWorkspaceImage> {
  const { request, requestIndex, row, storage } = params;
  if (!row) {
    fail(request, requestIndex, 'unavailable', 'asset_not_found');
  }
  if (row.storage_status !== 'local') {
    fail(request, requestIndex, 'unavailable', 'asset_not_local');
  }

  const ledger = readLedgerIdentity(row, request, requestIndex);
  assertExpectedIdentity(ledger, request, requestIndex);

  // 整个 AppData 不能充当当前数据库的内容目录。
  if (!isPathInsideRoot(storage.appDataRoot, storage.contentRoot)) {
    fail(request, requestIndex, 'integrity_failed', 'managed_path_escape');
  }
  let localPath: string;
  try {
    localPath = resolveAssetStoragePath(storage.appDataRoot, ledger.storagePath);
  } catch {
    fail(request, requestIndex, 'integrity_failed', 'managed_path_escape');
  }
  let fileRealPath: string;
  let fileStat;
  try {
    // 从 AppData 开始逐段核对，连 content 自身也不能先跟随链接。后续只访问核准的地址。
    fileRealPath = await resolveManagedReadPath(localPath, {
      roots: [storage.appDataRoot],
      privateDirectory: storage.contentRoot,
      rejectFileSymlink: true,
    });
    fileStat = await fsp.lstat(fileRealPath);
  } catch (error) {
    if (error instanceof MediaPathNotAllowedError) {
      fail(request, requestIndex, 'integrity_failed', 'managed_path_escape');
    }
    if (error instanceof MediaPathNotFileError) {
      fail(request, requestIndex, 'unavailable', 'file_not_regular');
    }
    fail(request, requestIndex, 'unavailable', 'file_missing');
  }
  if (!fileStat.isFile()) {
    fail(request, requestIndex, 'unavailable', 'file_not_regular');
  }
  if (fileStat.size !== ledger.byteLength) {
    fail(request, requestIndex, 'integrity_failed', 'byte_length_mismatch');
  }

  let bytes: Buffer;
  try {
    bytes = await fsp.readFile(fileRealPath);
  } catch {
    fail(request, requestIndex, 'unavailable', 'file_missing');
  }

  let inspected;
  try {
    inspected = await inspectStoredImageIdentity({
      bytes,
      maxImagePixels: params.maxImagePixels,
    });
  } catch (error) {
    if (error instanceof ImageInspectionError) {
      fail(request, requestIndex, 'integrity_failed', 'image_decode_failed');
    }
    throw error;
  }

  if (inspected.byteLength !== ledger.byteLength) {
    fail(request, requestIndex, 'integrity_failed', 'byte_length_mismatch');
  }
  if (inspected.sha256 !== ledger.sha256) {
    fail(request, requestIndex, 'integrity_failed', 'hash_mismatch');
  }
  if (inspected.mediaType !== ledger.mediaType) {
    fail(request, requestIndex, 'integrity_failed', 'media_type_mismatch');
  }
  if (inspected.width !== ledger.width || inspected.height !== ledger.height) {
    fail(request, requestIndex, 'integrity_failed', 'dimensions_mismatch');
  }

  return {
    assetId: request.assetId,
    mediaType: inspected.mediaType,
    byteLength: inspected.byteLength,
    width: inspected.width,
    height: inspected.height,
    displayWidth: inspected.displayWidth,
    displayHeight: inspected.displayHeight,
    sha256: inspected.sha256,
    bytes,
  };
}

export function createWorkspaceVerifiedImageLoader(params: {
  readonly db: Database.Database;
  readonly storage: WorkspaceVerifiedImageStorage;
  readonly maxImagePixels: number;
}): WorkspaceVerifiedImageLoaderPort & {
  describeImage(assetId: string): import('@app/schemas').DocumentImageIdentity;
} {
  if (!Number.isSafeInteger(params.maxImagePixels) || params.maxImagePixels <= 0) {
    throw new Error('maxImagePixels must be a positive safe integer');
  }
  const getAsset = params.db.prepare<[string], WorkspaceAssetImageRow>(`
    SELECT id, media_type, size_bytes, width_px, height_px, sha256,
           storage_status, local_path
    FROM assets
    WHERE id = ?
  `);

  return {
    describeImage(assetId) {
      const request = { assetId };
      const row = getAsset.get(assetId);
      if (!row) fail(request, 0, 'unavailable', 'asset_not_found');
      if (row.storage_status !== 'local') fail(request, 0, 'unavailable', 'asset_not_local');
      const { width, height, mediaType, sha256 } = readLedgerIdentity(row, request, 0);
      return { assetId, width, height, mediaType, sha256 };
    },
    async loadImages(requests): Promise<readonly VerifiedWorkspaceImage[]> {
      const resolved: VerifiedWorkspaceImage[] = [];
      // 用户消息和工具结果可以引用同一资产。快照只属于这次物化，下一轮必须重新验盘。
      const snapshots = new Map<string, VerifiedWorkspaceImage>();
      for (const [requestIndex, request] of requests.entries()) {
        const snapshot = request.expected && snapshots.get(request.assetId);
        if (snapshot) {
          assertExpectedIdentity(snapshot, request, requestIndex);
          resolved.push(snapshot);
          continue;
        }
        const image = await loadImage({
          request,
          requestIndex,
          row: getAsset.get(request.assetId),
          storage: params.storage,
          maxImagePixels: params.maxImagePixels,
        });
        if (request.expected) snapshots.set(request.assetId, image);
        resolved.push(image);
      }
      return resolved;
    },
  };
}
