import type { MessageCatalogContribution } from '@app/localization';

export const SOURCE_SELECTION_FALLBACKS = {
  'slides.aiPrompt.placeholder': '输入修改说明...',
  'slides.aiPrompt.cancel': '取消',
  'slides.aiPrompt.send': '发送给 AI',
  'slides.aiPrompt.oneElement': '1 个元素',
  'slides.aiPrompt.elementCount': '{count} 个元素',
} as const;

export const SOURCE_SELECTION_MESSAGES: MessageCatalogContribution = {
  owner: 'slides-source-selection',
  catalogs: {
    'zh-CN': SOURCE_SELECTION_FALLBACKS,
    'en-US': {
      'slides.aiPrompt.placeholder': 'Describe the desired changes...',
      'slides.aiPrompt.cancel': 'Cancel',
      'slides.aiPrompt.send': 'Send to AI',
      'slides.aiPrompt.oneElement': '1 element',
      'slides.aiPrompt.elementCount': '{count} elements',
    },
  },
};
