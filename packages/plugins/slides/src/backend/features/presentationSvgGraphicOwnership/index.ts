export type {
  ConversationAwarePresentationSvgGraphicOwnerPort,
  PresentationSvgGraphicBinding,
  PresentationSvgGraphicBindingReaderPort,
  PresentationSvgGraphicBindingRepositoryPort,
  PresentationSvgGraphicAssetReaderPort,
  PresentationSvgGraphicOwnerPort,
  SvgGraphicAssetReadContext,
  SvgGraphicOwnershipContext,
} from './definitions/presentationSvgGraphicBinding';
export { PresentationSvgGraphicBindingRepository } from './infrastructure/sqlite/PresentationSvgGraphicBindingRepository';
export {
  createPresentationSvgGraphicOwner,
  createReadOnlyPresentationSvgGraphicOwner,
  type PresentationSvgGraphicOwnerDependencies,
} from './orchestration/createPresentationSvgGraphicOwner';
export {
  createReadOnlyPresentationSvgGraphicAssetResolver,
  type PresentationSvgGraphicAssetReaderDependencies,
} from './assetReader';
export { SLIDES_SVG_USAGE_HINT } from './definitions/presentationSvgGraphicBinding';
