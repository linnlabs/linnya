import type { MessageCatalogContribution, MessageParams } from '@app/localization';

export const PRESENTATION_EXPORT_FALLBACKS = {
  'slides.export.menu.tooltip': '更多菜单',
  'slides.export.menu.ariaLabel': '演示文稿菜单',
  'slides.export.pptx.title': '导出为 PPTX',
  'slides.export.images.title': '导出为图片',
  'slides.export.pptx.filterName': 'PowerPoint 演示文稿',
  'slides.export.images.filterName': 'PNG 图片压缩包',
  'slides.export.confirm': '导出',
  'slides.export.exporting': '导出中…',
  'slides.export.cancel': '取消',
  'slides.export.pptx.description': '导出后仍可在 PowerPoint 中编辑文字、形状和图表。',
  'slides.export.pptx.chartsAsImages': '将图表转换为图片',
  'slides.export.pptx.chartsAsImagesHint': '保持与 Linnya 预览时的一致性；转换后图表不可编辑，图片使用透明背景。',
  'slides.export.images.description': '所有页面将导出为 PNG，并按页码顺序放入一个 ZIP 文件。',
  'slides.export.images.resolution': '分辨率',
  'slides.export.images.standard': '标准',
  'slides.export.images.highDefinition': '高清',
  'slides.export.images.pixelSize': '{width} × {height} 像素',
  'slides.export.images.pixelWidth': '{width} 像素宽',
  'slides.export.images.progressLabel': '图片导出进度',
  'slides.export.images.preparing': '正在准备页面…',
  'slides.export.images.saving': '页面已生成，正在保存…',
  'slides.export.images.progress': '已完成 {completed} / {total} 页',
  'slides.export.notice.exported': '已导出 {fileName}',
  'slides.export.notice.failed': '导出失败：{reason}',
  'slides.export.notice.failedUnexpected': '导出失败，原因见导出窗口。',
  'slides.export.error.unexpected': '导出失败，请重试。若持续失败，可复制下方错误日志并反馈。',
} as const;

export type PresentationExportMessageKey = keyof typeof PRESENTATION_EXPORT_FALLBACKS;

export type PresentationExportMessageResolver = (
  key: PresentationExportMessageKey,
  params?: MessageParams,
) => string;

export const PRESENTATION_EXPORT_MESSAGES: MessageCatalogContribution = {
  owner: 'slides-presentation-export',
  catalogs: {
    'zh-CN': PRESENTATION_EXPORT_FALLBACKS,
    'en-US': {
      'slides.export.menu.tooltip': 'More options',
      'slides.export.menu.ariaLabel': 'Presentation menu',
      'slides.export.pptx.title': 'Export as PPTX',
      'slides.export.images.title': 'Export as images',
      'slides.export.pptx.filterName': 'PowerPoint presentation',
      'slides.export.images.filterName': 'ZIP archive of PNG images',
      'slides.export.confirm': 'Export',
      'slides.export.exporting': 'Exporting…',
      'slides.export.cancel': 'Cancel',
      'slides.export.pptx.description': 'Text, shapes and charts stay editable in PowerPoint.',
      'slides.export.pptx.chartsAsImages': 'Convert charts to images',
      'slides.export.pptx.chartsAsImagesHint': 'Keeps charts identical to the Linnya preview. Converted charts cannot be edited; images use a transparent background.',
      'slides.export.images.description': 'Every slide is exported as a PNG and packed into one ZIP file in slide order.',
      'slides.export.images.resolution': 'Resolution',
      'slides.export.images.standard': 'Standard',
      'slides.export.images.highDefinition': 'High definition',
      'slides.export.images.pixelSize': '{width} × {height} px',
      'slides.export.images.pixelWidth': '{width} px wide',
      'slides.export.images.progressLabel': 'Image export progress',
      'slides.export.images.preparing': 'Preparing slides…',
      'slides.export.images.saving': 'Slides rendered, saving…',
      'slides.export.images.progress': '{completed} of {total} slides done',
      'slides.export.notice.exported': 'Exported {fileName}',
      'slides.export.notice.failed': 'Export failed: {reason}',
      'slides.export.notice.failedUnexpected': 'Export failed. See the export window for details.',
      'slides.export.error.unexpected': 'Export failed. Try again; if the failure persists, copy the error log below to report it.',
    },
  },
};
