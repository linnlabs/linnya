import type { MessageCatalogContribution } from '@app/localization';

export const DOCUMENT_RUNTIME_FALLBACKS = {
  'slides.documentRuntime.error.viewVersionMismatch': 'Slides 预览与后台版本不一致。请完全退出当前开发实例并重新启动，再打开文稿。',
  'slides.documentRuntime.error.readFailed': '文稿打开失败，请重试。若持续失败，可复制下方错误日志并反馈。',
} as const;

export type DocumentRuntimeMessageKey = keyof typeof DOCUMENT_RUNTIME_FALLBACKS;

export const DOCUMENT_RUNTIME_MESSAGES: MessageCatalogContribution = {
  owner: 'slides-document-runtime',
  catalogs: {
    'zh-CN': DOCUMENT_RUNTIME_FALLBACKS,
    'en-US': {
      'slides.documentRuntime.error.viewVersionMismatch': 'The Slides preview and backend versions do not match. Quit this development instance completely, start it again, then reopen the presentation.',
      'slides.documentRuntime.error.readFailed': 'Unable to open the presentation. Try again; if the failure persists, copy the error log below to report it.',
    },
  },
};
