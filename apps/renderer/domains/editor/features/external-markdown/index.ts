// 复制给外部应用的 Markdown：剪贴板与“Markdown 原文”弹窗共用同一投影。
export { readExternalMarkdown, sliceRoots, type ExternalProjection } from './orchestration/readExternalMarkdown'
export { collectImageSources, ensureImageFiles } from './orchestration/imageFileCache'
export { openMarkdownSourceDialog } from './orchestration/openMarkdownSourceDialog'
export type { ExternalMarkdownSummary } from './definitions/externalMarkdown'
