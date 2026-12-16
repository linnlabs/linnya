import { createHash } from 'node:crypto';
import fs from 'node:fs';
import type Database from 'better-sqlite3';
import sharp from 'sharp';
import { expect, vi } from 'vitest';
import { Logger } from '@plugin/backend/workspaceRuntime';
import { sleep } from '@linnya/foundation';
import { createPptCoordinator, type PptCoordinator } from '@plugin/slides/backend-coordinator';
import type { PluginDocumentImageAsset, PluginDocumentImageAssetRuntimePort } from '@plugin/backend/documentImageAsset';
import type { PluginDocumentSvgAsset, PluginDocumentSvgAssetRuntimePort } from '@plugin/backend/documentSvgAsset';
import { PRESENTATION_DOCUMENT_SCHEMAS } from '../../persistence/schemas/presentation.schema';
import { PRESENTATION_HISTORY_SCHEMAS } from '../../features/presentationSourceHistory/definitions/presentationHistorySchema';
import { PRESENTATION_IMAGE_BINDING_SCHEMAS } from '../../persistence/schemas/presentationImageBinding.schema';
import { PRESENTATION_SVG_GRAPHIC_BINDING_SCHEMAS } from '../../persistence/schemas/presentationSvgGraphicBinding.schema';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema.js';
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema.js';
import { WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/node-text-snapshot.schema.js';
import { createInProcessPresentationBuildExecution } from '../../features/presentationBuildExecution';

/** 1×1 透明 PNG：图片字节只用来走通接管流程，检查看的是几何、文字与颜色。 */
export const ONE_BY_ONE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+P+/HgAFeAL+zE9p4QAAAABJRU5ErkJggg==',
  'base64',
);

// 维护失败只写诊断，不会让写稿请求失败。按套件检查，才能抓到前一个用例迟到的维护。
export function watchHistoryMaintenanceFailures(): () => void {
  const errors = vi.spyOn(Logger.prototype, 'error');
  return () => {
    const failures = errors.mock.calls.filter(([message]) => message === 'slides.history.maintenance_failed');
    errors.mockRestore();
    expect(failures).toEqual([]);
  };
}

export async function disposeTestPptCoordinator(coordinator: PptCoordinator | undefined): Promise<void> {
  // 直接装配的 coordinator 不在插件停用清单里，夹具要在关库前取消待执行维护并等在途维护结束。
  await coordinator?.history?.dispose();
  // 文档更新通知另走下一轮事件循环，发布时仍会回读已提交的版本。
  await sleep(0);
}

/** 建稿、改稿、回读和版本历史用到的全部表。 */
export function installPresentationSchemas(db: Database.Database): void {
  for (const ddl of [
    ...CORE_SCHEMAS,
    ...ASSET_LEDGER_SCHEMAS,
    ...WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS,
    ...PRESENTATION_DOCUMENT_SCHEMAS,
    ...PRESENTATION_IMAGE_BINDING_SCHEMAS,
    ...PRESENTATION_SVG_GRAPHIC_BINDING_SCHEMAS,
    ...PRESENTATION_HISTORY_SCHEMAS,
  ]) {
    db.exec(ddl);
  }
}

/**
 * 走 Agent 写稿的真实链路（write → 编译 → 接管图片与 SVG → 入库 → inspect），只把文件与资产存储换成内存实现：
 * 对话目录里的任何图片都解析到同一张占位 PNG，SVG 接管后原样保存。
 */
export function createAgentPathCoordinator(db: Database.Database, placeholderImagePath: string) {
  const images = new Map<string, PluginDocumentImageAsset>();
  const svgs = new Map<string, PluginDocumentSvgAsset>();
  const documentImageAssetRuntime: PluginDocumentImageAssetRuntimePort = {
    async prepareImageBytes(input) {
      return remember(images, await imageAsset(`image-${images.size + 1}`, Buffer.from(input.bytes)));
    },
    async adoptLocalImage(input) {
      return remember(images, await imageAsset(`image-${images.size + 1}`, fs.readFileSync(input.sourcePath)));
    },
    async adoptImageBytes(input) {
      return remember(images, await imageAsset(`image-${images.size + 1}`, Buffer.from(input.bytes)));
    },
    async describeOwnedImage(input) {
      const image = images.get(input.assetId);
      if (!image) throw new Error('Missing test image');
      return image;
    },
    async readOwnedImage(input) {
      const asset = images.get(input.assetId);
      if (!asset) throw new Error(`test image not found: ${input.assetId}`);
      return asset;
    },
  };
  const documentSvgAssetRuntime: PluginDocumentSvgAssetRuntimePort = {
    async adoptCanonicalSvg(input) {
      return remember(svgs, {
        assetId: `svg-${svgs.size + 1}`,
        mediaType: 'image/svg+xml' as const,
        byteLength: Buffer.byteLength(input.canonicalSvg, 'utf8'),
        sha256: input.contentHash,
        canonicalSvg: input.canonicalSvg,
      });
    },
    async readOwnedSvg(input) {
      const asset = svgs.get(input.assetId);
      if (!asset) throw new Error(`test svg not found: ${input.assetId}`);
      return asset;
    },
  };
  return createPptCoordinator(db, {
    buildExecution: createInProcessPresentationBuildExecution(),
    documentImageAssetRuntime,
    documentSvgAssetRuntime,
    conversationFilePathResolver: { resolveRelativePath: async () => placeholderImagePath },
    svgGraphicFallbackRasterizer: {
      async rasterizeSvgGraphic() {
        return { pngBytes: ONE_BY_ONE_PNG, widthPx: 1, heightPx: 1 };
      },
    },
    // 测试进程没有 Chromium，和无头 CLI 一样：照片、图表上的字不画底图、不判对比度。
    async renderTextBackdropPixels() {
      throw Object.assign(new Error('Chromium hidden workers require Linnya Desktop.'), { code: 'hidden_worker_unavailable' });
    },
    // 真实 Brush 在 Renderer 的 WebGL Worker 里画，测试进程里没有：生成一张同像素尺寸的背景色 PNG，
    // 接管、binding 和清晰度检查照常按真实尺寸走。
    brushArtworkGenerator: {
      async generateBrushArtwork(request) {
        const png = await sharp({
          create: { width: request.widthPx, height: request.heightPx, channels: 3, background: request.intent.backgroundColor },
        }).png().toBuffer();
        return { bytes: new Uint8Array(png), widthPx: request.widthPx, heightPx: request.heightPx };
      },
    },
  });
}

function remember<T extends { readonly assetId: string }>(store: Map<string, T>, asset: T): T {
  store.set(asset.assetId, asset);
  return asset;
}

/** 接管后的资产带真实像素尺寸，清晰度等检查按它计算。 */
async function imageAsset(assetId: string, bytes: Buffer): Promise<PluginDocumentImageAsset> {
  const { width, height } = await sharp(bytes).metadata();
  if (width == null || height == null) throw new Error(`test image ${assetId} 读不出尺寸`);
  return {
    assetId,
    mediaType: 'image/png',
    byteLength: bytes.byteLength,
    width,
    height,
    displayWidth: width, displayHeight: height,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    dataUri: `data:image/png;base64,${bytes.toString('base64')}`,
  };
}
