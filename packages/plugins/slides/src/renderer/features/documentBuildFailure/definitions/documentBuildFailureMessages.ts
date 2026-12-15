import type { MessageCatalogContribution } from '@app/localization';

export const DOCUMENT_BUILD_FAILURE_FALLBACKS = {
  'slides.buildFailureLog.title': '错误日志',
  'slides.buildFailureLog.copy': '复制错误日志',
  'slides.buildFailureLog.copied': '已复制错误日志',
  'slides.buildFailureLog.copyFailed': '复制错误日志失败',
} as const;

export const DOCUMENT_BUILD_FAILURE_MESSAGES: MessageCatalogContribution = {
  owner: 'slides-build-failure',
  catalogs: {
    'zh-CN': DOCUMENT_BUILD_FAILURE_FALLBACKS,
    'en-US': {
      'slides.buildFailureLog.title': 'Error log',
      'slides.buildFailureLog.copy': 'Copy error log',
      'slides.buildFailureLog.copied': 'Error log copied',
      'slides.buildFailureLog.copyFailed': 'Failed to copy error log',
    },
  },
};
