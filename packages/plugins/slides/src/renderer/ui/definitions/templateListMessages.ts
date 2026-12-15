import type { MessageCatalogContribution } from '@app/localization';

export const TEMPLATE_LIST_FALLBACKS = {
  'slides.templates.title': '模板',
  'slides.templates.loading': '正在加载模板',
  'slides.templates.retry': '重试',
  'slides.templates.empty': '暂无模板',
  'slides.templates.emptyDescription': '可以通过导入 PPTX 模板逐步丰富模板库',
  'slides.templates.meta': '创建于 {date} · 使用 {count} 次',
  'slides.templates.loadFailed': '加载模板失败',
  'slides.templates.unknownTime': '未知时间',
} as const;

export const TEMPLATE_LIST_MESSAGES: MessageCatalogContribution = {
  owner: 'slides-templates',
  catalogs: {
    'zh-CN': TEMPLATE_LIST_FALLBACKS,
    'en-US': {
      'slides.templates.title': 'Templates',
      'slides.templates.loading': 'Loading templates',
      'slides.templates.retry': 'Retry',
      'slides.templates.empty': 'No templates yet',
      'slides.templates.emptyDescription': 'Import PPTX templates to build up the library',
      'slides.templates.meta': 'Created {date} · Uses: {count}',
      'slides.templates.loadFailed': 'Failed to load templates',
      'slides.templates.unknownTime': 'Unknown time',
    },
  },
};
