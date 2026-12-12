import {
  PluginDocumentSvgAssetError,
  type PluginDocumentSvgAsset,
  type PluginDocumentSvgAssetRuntimePort,
} from '@plugin/backend/documentSvgAsset';
import type { SvgGraphicOwnedAssetRef, SvgGraphicResolvedAsset } from '@plugin/slides/shared/svgGraphic';
import {
  createPresentationBuildFailure,
  PresentationBuildFailureError,
  type PresentationBuildFailureCode,
} from '../../presentationBuildFailure';
import type {
  PresentationSvgGraphicAssetReaderPort,
  SvgGraphicAssetReadContext,
  SvgGraphicOwnershipContext,
} from '../definitions/presentationSvgGraphicBinding';

export interface PresentationSvgGraphicAssetReaderDependencies {
  readonly documentSvgAssets: Pick<PluginDocumentSvgAssetRuntimePort, 'readOwnedSvg'>;
}

export function failSvgOwnership(code: PresentationBuildFailureCode, summary: string): never {
  throw new PresentationBuildFailureError(createPresentationBuildFailure({ code, summary }));
}

export function requireDocumentId(
  context: SvgGraphicOwnershipContext | SvgGraphicAssetReadContext | undefined
): string {
  const documentId = context?.documentId?.trim() ?? '';
  if (!documentId) {
    failSvgOwnership(
      'slides.environment.workspace_unavailable',
      'Slides SVG Graphic ownership requires a presentation document id.'
    );
  }
  return documentId;
}

function assertAssetMatchesRef(
  asset: PluginDocumentSvgAsset,
  ref: SvgGraphicOwnedAssetRef
): void {
  if (
    asset.assetId !== ref.assetId
    || asset.sha256 !== ref.contentHash
    || asset.byteLength !== ref.byteLength
  ) {
    failSvgOwnership(
      'slides.svg.binding_conflict',
      'The managed SVG Graphic conflicts with the presentation asset reference.'
    );
  }
}

export async function runDocumentSvgOperation<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof PresentationBuildFailureError) throw error;
    if (!(error instanceof PluginDocumentSvgAssetError)) {
      failSvgOwnership(
        'slides.svg.store_unavailable',
        'The managed SVG Graphic asset runtime is unavailable.'
      );
    }
    switch (error.failure) {
      case 'invalid_canonical_content':
      case 'managed_asset_integrity_failed':
      case 'storage_conflict':
        failSvgOwnership(
          'slides.svg.binding_conflict',
          'The presentation SVG Graphic binding conflicts with managed asset facts.'
        );
      case 'content_limit_exceeded':
        failSvgOwnership(
          'slides.svg.resource_limit_exceeded',
          'The SVG Graphic exceeds the managed asset content budget.'
        );
      case 'asset_not_owned':
        failSvgOwnership(
          'slides.svg.ownership_denied',
          'The managed SVG Graphic is not owned by this presentation.'
        );
      case 'managed_asset_unavailable':
      case 'store_unavailable':
        failSvgOwnership(
          'slides.svg.store_unavailable',
          'The managed SVG Graphic store is unavailable.'
        );
    }
  }
}

export function createReadOnlyPresentationSvgGraphicAssetResolver(
  dependencies: PresentationSvgGraphicAssetReaderDependencies
): PresentationSvgGraphicAssetReaderPort {
  return {
    async resolveSvgGraphicAsset(ref, context): Promise<SvgGraphicResolvedAsset> {
      const documentId = requireDocumentId(context);
      const asset = await runDocumentSvgOperation(() =>
        dependencies.documentSvgAssets.readOwnedSvg({ documentId, assetId: ref.assetId })
      );
      assertAssetMatchesRef(asset, ref);
      return {
        ...ref,
        canonicalSvg: asset.canonicalSvg,
      };
    },
  };
}
