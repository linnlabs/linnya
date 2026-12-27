import type { MessageCatalogContribution } from '@app/localization';

export const SLIDES_CONTRIBUTION_FALLBACKS = {
  'slides.contribution.documentLabel': '演示文稿',
  'slides.contribution.createLabel': '新建演示文稿',
  'slides.contribution.defaultName': '未命名演示文稿',
  'slides.contribution.agentChoiceAria': '制作和修改演示文稿。',
  'slides.contribution.referenceLabel': '幻灯片引用',
} as const;

export const SLIDES_CONTRIBUTION_MESSAGES: MessageCatalogContribution = {
  owner: 'slides-contribution',
  catalogs: {
    'zh-CN': SLIDES_CONTRIBUTION_FALLBACKS,
    'en-US': {
      'slides.contribution.documentLabel': 'Presentation',
      'slides.contribution.createLabel': 'New presentation',
      'slides.contribution.defaultName': 'Untitled presentation',
      'slides.contribution.agentChoiceAria': 'Create and edit presentations.',
      'slides.contribution.referenceLabel': 'Slide reference',
    },
  },
};
