import type { MessageCatalogContribution } from '@app/localization';

export const ELEMENT_AI_EDIT_FALLBACKS = {
  'slides.elementAiEdit.error.noDocument': '当前没有打开的演示文稿，无法发送点选编辑。',
  'slides.elementAiEdit.error.noTarget': '请先选中至少一个可编辑元素。',
  'slides.elementAiEdit.error.noConversation': '无法创建演示文稿 AI 对话，请重新打开侧边栏后再试。',
  'slides.elementAiEdit.error.draftPresent': '当前 deck.js 有未修复草稿。请先让 AI 修复草稿，再继续点选编辑。',
  'slides.elementAiEdit.error.sendFailed': '点选编辑发送失败。',
  'slides.elementAiEdit.error.missingSourceContext': '点选编辑缺少精确源码上下文。请刷新演示文稿后重新选择元素再发送。',
} as const;

export const ELEMENT_AI_EDIT_MESSAGES: MessageCatalogContribution = {
  owner: 'slides-element-ai-edit',
  catalogs: {
    'zh-CN': ELEMENT_AI_EDIT_FALLBACKS,
    'en-US': {
      'slides.elementAiEdit.error.noDocument': 'No presentation is open, so the selection edit cannot be sent.',
      'slides.elementAiEdit.error.noTarget': 'Select at least one editable element first.',
      'slides.elementAiEdit.error.noConversation': 'Could not start a presentation AI conversation. Reopen the sidebar and try again.',
      'slides.elementAiEdit.error.draftPresent': 'deck.js has an unresolved draft. Ask AI to fix the draft before editing a selection.',
      'slides.elementAiEdit.error.sendFailed': 'Failed to send the selection edit.',
      'slides.elementAiEdit.error.missingSourceContext': 'The selection edit is missing its exact source context. Refresh the presentation, select the element again and resend.',
    },
  },
};
