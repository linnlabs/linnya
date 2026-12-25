import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeHostFileLocatorInput, parseFileLocator } from '@app/schemas/file-locator';
import type {
  PluginDocumentImageAsset,
  PluginDocumentImageAssetRuntimePort,
} from '@plugin/backend/documentImageAsset';
import { PluginDocumentImageAssetError } from '@plugin/backend/documentImageAsset';
import type { ImageSourceRef } from '@plugin/slides/shared';
import type {
  BrushArtworkGeneratorPort,
  ImageSourceResolveContext,
  ImageSourceResolverPort,
} from '@plugin/slides/backend-engine-core';
import { createBrushArtworkMaterializationIdentity } from '../../../engine/brushArtwork';
import {
  formatBrushArtworkFailureReason,
  normalizeBrushArtworkIntent,
  resolveBrushArtworkPixelSize,
  type BrushArtworkIntent,
  type BrushArtworkPixelSize,
  type BrushArtworkSourceRef,
} from '@plugin/slides/shared/brushArtwork';
import type { PluginConversationFilePathResolverPort } from '@linnya/plugin-host-contract/backend/workspaceRuntime';
import type {
  PresentationImageBinding,
  PresentationImageBindingReaderPort,
  PresentationImageBindingRepositoryPort,
} from '../definitions/presentationImageBinding';
import { SLIDES_IMAGE_USAGE_HINT } from '../definitions/presentationImageBinding';
import {
  createPresentationBuildFailure,
  PresentationBuildFailureError,
  projectInternalError,
  type PresentationBuildFailureCode,
  type PresentationFailureLogger,
} from '../../presentationBuildFailure';

const CONVERSATION_ROOT_ENV = 'LINNYA_CONVERSATION_ROOT';

export interface ConversationAwarePresentationImageSourceResolver extends ImageSourceResolverPort {
  bindConversationFilePathResolver(resolver: PluginConversationFilePathResolverPort): void;
}

export interface PresentationImageSourceResolverDependencies {
  readonly bindingRepository: PresentationImageBindingRepositoryPort;
  readonly documentImageAssets: PluginDocumentImageAssetRuntimePort;
  readonly conversationFilePathResolver?: PluginConversationFilePathResolverPort;
  readonly brushArtworkGenerator?: BrushArtworkGeneratorPort;
  /** Brush 生成失败的完整原因按 referenceId 记在这里；公开报错只给第几页第几幅与关联号。 */
  readonly failureLogger?: PresentationFailureLogger;
}

export interface ReadOnlyPresentationImageSourceResolverDependencies {
  readonly bindingReader: PresentationImageBindingReaderPort;
  readonly documentImageAssets: Pick<PluginDocumentImageAssetRuntimePort, 'readOwnedImage'>;
}

interface LocalImageCandidate {
  readonly sourceIdentity: string;
  readonly resolveSourcePath: () => Promise<string>;
}

interface DataUriImageCandidate {
  readonly sourceIdentity: string;
  readonly bytes: Uint8Array;
}

interface BrushArtworkCandidate extends BrushArtworkPixelSize {
  readonly intent: BrushArtworkIntent;
  readonly sourceIdentity: string;
}

function resolveBrushArtworkCandidate(
  source: BrushArtworkSourceRef,
  context: ImageSourceResolveContext | undefined,
): BrushArtworkCandidate {
  const targetSize = context?.targetSizeInches;
  if (!targetSize) {
    failImageResolution(
      'slides.brush.invalid_intent',
      'Brush artwork requires a resolved image width and height.',
    );
  }
  try {
    const intent = normalizeBrushArtworkIntent(source);
    const pixelSize = resolveBrushArtworkPixelSize(intent, targetSize);
    return {
      intent,
      ...pixelSize,
      sourceIdentity: createBrushArtworkMaterializationIdentity({ intent, ...pixelSize }),
    };
  } catch (error) {
    failImageResolution(
      'slides.brush.invalid_intent',
      `${describeBrushArtwork(context)} is invalid: ${formatBrushArtworkFailureReason(error)}`,
    );
  }
}

/**
 * 报错开头说清是哪一幅：有位置时写“第几页第几幅 Brush”（遍历时按页计数），没有时只说 Brush 画。
 * 整稿有十几幅画时，作者靠它直接定位，不用逐幅删掉来试。
 */
function describeBrushArtwork(context: ImageSourceResolveContext | undefined): string {
  const location = context?.location;
  return location
    ? `Brush artwork ${location.ordinalOfKind} on slide ${location.slideNumber}`
    : 'The Slides Brush artwork';
}

function requireDocumentId(context?: ImageSourceResolveContext): string {
  const documentId = context?.documentId?.trim();
  if (!documentId) {
    failImageResolution(
      'slides.environment.workspace_unavailable',
      'Slides image resolution requires a presentation document id.'
    );
  }
  return documentId;
}

function resolveConversationRelativeImagePath(value: string): string | null {
  const conversationRoot = process.env[CONVERSATION_ROOT_ENV]?.trim();
  if (!conversationRoot || path.isAbsolute(value)) return null;

  const root = path.resolve(conversationRoot);
  const candidate = path.resolve(root, value);
  const relative = path.relative(root, candidate);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    failImageResolution(
      'slides.asset.local_source_unavailable',
      'The conversation image path escapes the admitted conversation workspace.'
    );
  }
  return candidate;
}

function decodeImageDataUri(dataUri: string): DataUriImageCandidate {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/u.exec(dataUri);
  if (!match) {
    failImageResolution(
      'slides.asset.invalid_media',
      'Slides image data URI must use a media type and base64 encoding.'
    );
  }
  const payload = match[2].replace(/\s/gu, '');
  const bytes = Buffer.from(payload, 'base64');
  const canonicalPayload = bytes.toString('base64').replace(/=+$/u, '');
  if (bytes.byteLength === 0 || canonicalPayload !== payload.replace(/=+$/u, '')) {
    failImageResolution(
      'slides.asset.invalid_media',
      'Slides image data URI contains invalid base64 bytes.'
    );
  }
  return {
    sourceIdentity: `data_uri:${createHash('sha256').update(bytes).digest('hex')}`,
    bytes,
  };
}

function toDataUriRef(asset: PluginDocumentImageAsset): ImageSourceRef {
  return { kind: 'data_uri', dataUri: asset.dataUri };
}

function resolveGeneratedCandidate(
  assetId: string,
  context: ImageSourceResolveContext | undefined,
  conversationFilePathResolver: PluginConversationFilePathResolverPort | undefined
): LocalImageCandidate {
  if (path.isAbsolute(assetId)) {
    const sourcePath = path.resolve(assetId);
    return {
      sourceIdentity: `local_path:${sourcePath}`,
      resolveSourcePath: async () => sourcePath,
    };
  }

  if (assetId.includes(':')) {
    let locator: ReturnType<typeof parseFileLocator>;
    try {
      locator = parseFileLocator(normalizeHostFileLocatorInput(assetId));
    } catch {
      failImageResolution(
        'slides.asset.local_source_unavailable',
        'The image source locator is invalid.'
      );
    }
    if (locator.kind === 'file') {
      const sourcePath = fileURLToPath(locator.url);
      return {
        sourceIdentity: `file:${locator.locator}`,
        resolveSourcePath: async () => sourcePath,
      };
    }
    if (locator.kind !== 'conversation') {
      failImageResolution(
        'slides.asset.local_source_unavailable',
        'Slides images accept local file or conversation locators, not a Workspace document locator.'
      );
    }
    return {
      sourceIdentity: `conversation:${locator.relativePath}`,
      resolveSourcePath: () =>
        resolveConversationImagePath(locator.relativePath, context, conversationFilePathResolver),
    };
  }

  return {
    sourceIdentity: `conversation:${assetId}`,
    resolveSourcePath: () =>
      resolveConversationImagePath(assetId, context, conversationFilePathResolver),
  };
}

type ImageCandidate =
  | ({ kind: 'file' } & LocalImageCandidate)
  | ({ kind: 'bytes' } & DataUriImageCandidate)
  | ({ kind: 'brush' } & BrushArtworkCandidate)
  | { kind: 'owned'; sourceIdentity: string };

/** 同一来源在编辑视图、导出与历史重放中必须命中同一归属。此处只识别来源，不打开文件。 */
function identifyImage(source: ImageSourceRef, context?: ImageSourceResolveContext,
  resolver?: PluginConversationFilePathResolverPort): ImageCandidate {
  switch (source.kind) {
    case 'external_url':
      failImageResolution('slides.asset.external_url_not_supported', 'Slides does not use remote image URLs.');
    case 'document_asset':
      return { kind: 'owned', sourceIdentity: `document_asset:${source.assetId}` };
    case 'data_uri':
      return { kind: 'bytes', ...decodeImageDataUri(source.dataUri) };
    case 'brush_artwork':
      return { kind: 'brush', ...resolveBrushArtworkCandidate(source, context) };
    case 'local_path': {
      if (!path.isAbsolute(source.path)) {
        failImageResolution('slides.asset.local_source_unavailable', 'Slides local_path image references must use an absolute path.');
      }
      const sourcePath = path.resolve(source.path);
      return { kind: 'file', sourceIdentity: `local_path:${sourcePath}`, resolveSourcePath: async () => sourcePath };
    }
    case 'generated_asset':
      return { kind: 'file', ...resolveGeneratedCandidate(source.assetId, context, resolver) };
  }
}

async function readBoundImage(
  dependencies: {
    readonly bindingReader: PresentationImageBindingReaderPort;
    readonly documentImageAssets: Pick<PluginDocumentImageAssetRuntimePort, 'readOwnedImage'>;
  },
  input: {
    readonly presentationId: string;
    readonly sourceIdentity: string;
  }
): Promise<PluginDocumentImageAsset | null> {
  const binding = findBinding(dependencies.bindingReader, input);
  if (!binding) return null;
  return runDocumentImageOperation(() =>
    dependencies.documentImageAssets.readOwnedImage({
      documentId: input.presentationId,
      assetId: binding.assetId,
    })
  );
}

function findBinding(
  reader: PresentationImageBindingReaderPort,
  input: { readonly presentationId: string; readonly sourceIdentity: string },
): PresentationImageBinding | null {
  try {
    return reader.find(input);
  } catch {
    failImageResolution(
      'slides.asset.binding_conflict',
      'The presentation image binding could not be read.'
    );
  }
}

export function createPresentationImageSourceResolver(
  dependencies: PresentationImageSourceResolverDependencies
): ConversationAwarePresentationImageSourceResolver {
  let conversationFilePathResolver = dependencies.conversationFilePathResolver;

  async function bindAdoptedImage(input: {
    readonly presentationId: string;
    readonly sourceIdentity: string;
    readonly adopted: PluginDocumentImageAsset;
  }): Promise<PluginDocumentImageAsset> {
    let binding: PresentationImageBinding;
    try {
      binding = dependencies.bindingRepository.bind({
        presentationId: input.presentationId,
        sourceIdentity: input.sourceIdentity,
        assetId: input.adopted.assetId,
      });
    } catch {
      failImageResolution(
        'slides.asset.binding_conflict',
        'The presentation image binding could not be committed.'
      );
    }
    if (binding.assetId === input.adopted.assetId) return input.adopted;
    return runDocumentImageOperation(() =>
      dependencies.documentImageAssets.readOwnedImage({
        documentId: input.presentationId,
        assetId: binding.assetId,
      })
    );
  }

  async function adoptLocalCandidate(documentId: string, candidate: LocalImageCandidate) {
    let sourcePath: string;
    try {
      sourcePath = await candidate.resolveSourcePath();
    } catch (error) {
      // Resolver 自己已经给出的 build failure（例如 conversation admission 缺失）
      // 必须原样保留；这里只把未分类的物理路径异常归入 source unavailable。
      if (error instanceof PresentationBuildFailureError) throw error;
      failImageResolution(
        'slides.asset.local_source_unavailable',
        'The referenced local image could not be resolved.'
      );
    }
    return runDocumentImageOperation(() => dependencies.documentImageAssets.adoptLocalImage({
      documentId, sourcePath, usageHint: SLIDES_IMAGE_USAGE_HINT,
    }));
  }

  async function generateBrushBytes(
    presentationId: string, candidate: BrushArtworkCandidate, context?: ImageSourceResolveContext,
  ) {
    if (!dependencies.brushArtworkGenerator) {
      failImageResolution(
        'slides.brush.render_failed',
        'The Slides Brush artwork generator is unavailable.',
      );
    }
    let generated;
    try {
      generated = await dependencies.brushArtworkGenerator.generateBrushArtwork({
        requestId: candidate.sourceIdentity,
        intent: candidate.intent,
        widthPx: candidate.widthPx,
        heightPx: candidate.heightPx,
      });
    } catch (error) {
      // 原因来自 Brush worker（上游报错、编码失败）或隐藏 worker（超时、未就绪），属于未知执行异常：
      // 按 Slides 构建失败的约定，原文只进宿主日志，公开报错给第几页第几幅与同一个 referenceId。
      const referenceId = randomUUID();
      dependencies.failureLogger?.error('slides.brush.render_failed', {
        referenceId,
        presentationId,
        slideNumber: context?.location?.slideNumber ?? null,
        brushArtworkOrdinal: context?.location?.ordinalOfKind ?? null,
        widthPx: candidate.widthPx,
        heightPx: candidate.heightPx,
        error: projectInternalError(error),
      });
      failImageResolution(
        'slides.brush.render_failed',
        `${describeBrushArtwork(context)} could not be rendered.`,
        referenceId,
      );
    }
    return generated.bytes;
  }

  return {
    async describeImageSource(source, context) {
      const { sourceIdentity } = identifyImage(source, context, conversationFilePathResolver);
      const presentationId = requireDocumentId(context);
      const binding = findBinding(dependencies.bindingRepository, { presentationId, sourceIdentity });
      if (!binding) return null;
      return runDocumentImageOperation(() => dependencies.documentImageAssets.describeOwnedImage({
        documentId: presentationId, assetId: binding.assetId,
      }));
    },
    bindConversationFilePathResolver(resolver): void {
      conversationFilePathResolver = resolver;
    },
    async resolveImageSource(source, context): Promise<ImageSourceRef> {
      const candidate = identifyImage(source, context, conversationFilePathResolver);
      const presentationId = requireDocumentId(context);
      const { sourceIdentity } = candidate;
      const bound = await readBoundImage({
        bindingReader: dependencies.bindingRepository, documentImageAssets: dependencies.documentImageAssets,
      }, { presentationId, sourceIdentity });
      if (bound) return toDataUriRef(bound);
      if (candidate.kind === 'owned') {
        failImageResolution('slides.asset.local_source_unavailable', 'The inserted image is no longer owned by this document.');
      }
      let adopted: PluginDocumentImageAsset;
      if (candidate.kind === 'file') {
        adopted = await adoptLocalCandidate(presentationId, candidate);
      } else {
        const bytes = candidate.kind === 'bytes' ? candidate.bytes : await generateBrushBytes(presentationId, candidate, context);
        adopted = await runDocumentImageOperation(() => dependencies.documentImageAssets.adoptImageBytes({
          documentId: presentationId, bytes, usageHint: SLIDES_IMAGE_USAGE_HINT,
        }));
      }
      return toDataUriRef(await bindAdoptedImage({ presentationId, sourceIdentity, adopted }));
    },
  };
}

/**
 * 独立 CLI 的历史重放解析器。
 *
 * 它只读取已接管的图片；旧 revision 中已经自包含的 data URI 可以直接使用，但不会补写
 * ownership 或 binding。依赖外部文件的旧源码必须先在可写的应用流程中完成接管。
 */
export function createReadOnlyPresentationImageSourceResolver(
  dependencies: ReadOnlyPresentationImageSourceResolverDependencies
): ImageSourceResolverPort {
  return {
    async resolveImageSource(source, context): Promise<ImageSourceRef> {
      const { sourceIdentity } = identifyImage(source, context);
      const presentationId = requireDocumentId(context);
      const bound = await readBoundImage(dependencies, { presentationId, sourceIdentity });
      if (bound) return toDataUriRef(bound);
      if (source.kind === 'data_uri') return source;
      failImageResolution('slides.asset.local_source_unavailable',
        'This historical image depends on a local source that has not been adopted by the presentation.');
    },
  };
}

async function resolveConversationImagePath(
  relativePath: string,
  context: ImageSourceResolveContext | undefined,
  resolver: PluginConversationFilePathResolverPort | undefined
): Promise<string> {
  if (resolver && context?.conversationId) {
    return resolver.resolveRelativePath({
      conversationId: context.conversationId,
      relativePath,
    });
  }
  const sourcePath = resolveConversationRelativeImagePath(relativePath);
  if (sourcePath) return sourcePath;
  failImageResolution(
    'slides.environment.workspace_unavailable',
    'No conversation file resolver is available for the referenced image.'
  );
}

function failImageResolution(code: PresentationBuildFailureCode, summary: string, referenceId?: string): never {
  throw new PresentationBuildFailureError(
    createPresentationBuildFailure({ code, summary, ...(referenceId ? { referenceId } : {}) }),
  );
}

async function runDocumentImageOperation<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof PresentationBuildFailureError) throw error;
    if (!(error instanceof PluginDocumentImageAssetError)) {
      failImageResolution(
        'slides.asset.store_unavailable',
        'The managed image asset runtime is unavailable.'
      );
    }
    switch (error.failure) {
      case 'local_source_missing':
      case 'local_source_not_file':
      case 'local_source_unreadable':
        failImageResolution(
          'slides.asset.local_source_unavailable',
          'The referenced local image is missing, not a file, or unreadable.'
        );
      case 'invalid_media':
      case 'media_limit_exceeded':
        failImageResolution(
          'slides.asset.invalid_media',
          'The referenced image is invalid, unsupported, or exceeds the configured media limits.'
        );
      case 'asset_not_owned':
        failImageResolution(
          'slides.asset.ownership_denied',
          'The managed image is not owned by this presentation.'
        );
      case 'managed_asset_integrity_failed':
      case 'storage_conflict':
        failImageResolution(
          'slides.asset.binding_conflict',
          'The presentation image binding conflicts with managed asset facts.'
        );
      case 'managed_asset_unavailable':
      case 'store_unavailable':
        failImageResolution(
          'slides.asset.store_unavailable',
          'The managed image store is unavailable.'
        );
    }
  }
}
