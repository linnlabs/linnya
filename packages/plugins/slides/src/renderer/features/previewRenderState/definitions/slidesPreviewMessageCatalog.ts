import type {
  MessageCatalogContribution,
  MessageParams,
} from '@app/localization';

export type SlidesPreviewMessageKey =
  | 'slides.preview.error.presentationRendering'
  | 'slides.preview.error.slideRendering'
  | 'slides.preview.empty.noSlides'
  | 'slides.preview.error.compileFailed'
  | 'slides.preview.error.compileGuidance'
  | 'slides.preview.action.recheck'
  | 'slides.preview.action.retry'
  | 'slides.preview.empty.noPreview'
  | 'slides.preview.empty.noDocumentTitle'
  | 'slides.preview.empty.noDocumentDescription';

export type SlidesPreviewMessageResolver = (
  key: SlidesPreviewMessageKey,
  params?: MessageParams,
) => string;

export const SLIDES_PREVIEW_MESSAGE_FALLBACKS = {
  'slides.preview.error.presentationRendering': '演示文稿渲染失败',
  'slides.preview.error.slideRendering': '幻灯片渲染失败',
  'slides.preview.empty.noSlides': '暂无幻灯片',
  'slides.preview.error.compileFailed': '演示文稿编译失败',
  'slides.preview.error.compileGuidance': '请让 AI 修复源码后重新编译。',
  'slides.preview.action.recheck': '重新检查',
  'slides.preview.action.retry': '重试',
  'slides.preview.empty.noPreview': '无预览数据',
  'slides.preview.empty.noDocumentTitle': '未打开演示文稿',
  'slides.preview.empty.noDocumentDescription': '请从左侧文件树或最近访问中打开一个演示文稿。',
} as const satisfies Readonly<Record<SlidesPreviewMessageKey, string>>;

const SLIDES_PREVIEW_EN_US_MESSAGES = {
  'slides.preview.error.presentationRendering': 'Presentation rendering failed',
  'slides.preview.error.slideRendering': 'Slide rendering failed',
  'slides.preview.empty.noSlides': 'No slides',
  'slides.preview.error.compileFailed': 'Presentation compilation failed',
  'slides.preview.error.compileGuidance': 'Ask AI to fix the source, then recompile.',
  'slides.preview.action.recheck': 'Check again',
  'slides.preview.action.retry': 'Retry',
  'slides.preview.empty.noPreview': 'No preview data',
  'slides.preview.empty.noDocumentTitle': 'No presentation open',
  'slides.preview.empty.noDocumentDescription': 'Open a presentation from the file tree or from recent items.',
} as const satisfies Readonly<Record<SlidesPreviewMessageKey, string>>;

export const SLIDES_PREVIEW_MESSAGE_CATALOG: MessageCatalogContribution = {
  // owner 必须全局唯一：同名 owner 后注册的会整张顶掉先注册的文案表。
  owner: 'slides-preview-render-state',
  catalogs: {
    'zh-CN': SLIDES_PREVIEW_MESSAGE_FALLBACKS,
    'en-US': SLIDES_PREVIEW_EN_US_MESSAGES,
  },
};
