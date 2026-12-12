// 只读回放只核验已接管的资产。不要从创建入口转出，否则会在独立 CLI 中初始化 XML 解析器。
export {
  createReadOnlyPresentationSvgGraphicAssetResolver,
  type PresentationSvgGraphicAssetReaderDependencies,
} from './orchestration/documentSvgAssets';
