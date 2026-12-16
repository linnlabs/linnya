import type { MessageCatalogContribution } from '@app/localization';

export const BACKEND_HEALTH_MESSAGE_FALLBACKS = {
  'backendHealth.restarting': '后台服务意外停止，正在重新启动…',
  'backendHealth.stopped': '后台服务反复停止，已暂停自动重启。',
  'backendHealth.unresponsive': '后台服务已 15 秒无响应，可能正在处理大量内容。',
  'backendHealth.actions.restart': '重新启动',
  'backendHealth.actions.restartBackend': '重新启动后台服务',
  'backendHealth.actions.openLogFolder': '查看日志',
  'backendHealth.restartConfirm.title': '重新启动后台服务',
  'backendHealth.restartConfirm.message': 'Linnya 将关闭并重新启动。运行中的对话会被中断，重启后可继续；已保存的内容不受影响。',
  'backendHealth.restartFailed': '未能重新启动，请退出 Linnya 后重新打开。',
} as const satisfies Readonly<Record<string, string>>;

export type BackendHealthMessageKey = keyof typeof BACKEND_HEALTH_MESSAGE_FALLBACKS;

export const BACKEND_HEALTH_MESSAGE_CATALOG: MessageCatalogContribution = {
  owner: 'app-backend-health',
  catalogs: {
    'zh-CN': BACKEND_HEALTH_MESSAGE_FALLBACKS,
    'en-US': {
      'backendHealth.restarting': 'The background service stopped unexpectedly. Restarting…',
      'backendHealth.stopped': 'The background service stopped repeatedly, so automatic restart is paused.',
      'backendHealth.unresponsive': 'The background service has not responded for 15 seconds. It may be processing a large amount of content.',
      'backendHealth.actions.restart': 'Restart',
      'backendHealth.actions.restartBackend': 'Restart background service',
      'backendHealth.actions.openLogFolder': 'View logs',
      'backendHealth.restartConfirm.title': 'Restart background service',
      'backendHealth.restartConfirm.message': 'Linnya will close and restart. Running conversations will be interrupted and can be resumed afterward. Saved content is not affected.',
      'backendHealth.restartFailed': 'Could not restart. Quit Linnya and launch it again.',
    },
  },
};
