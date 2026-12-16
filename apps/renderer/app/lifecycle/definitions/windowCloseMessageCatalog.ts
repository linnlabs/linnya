import type { MessageCatalogContribution } from '@app/localization';

export const WINDOW_CLOSE_MESSAGE_FALLBACKS = {
  'windowClose.exit.title': '退出 Linnya',
  'windowClose.running.commands': '正在运行的命令会停止。',
  'windowClose.running.scheduled': '{count} 个正在运行的定时任务会中断。',
  'windowClose.running.commandsAndScheduled': '正在运行的命令会停止，{count} 个定时任务会中断。',
  'windowClose.running.confirm': '停止并退出',
  'windowClose.unknown.message': '无法确认是否有任务正在运行，退出将停止所有运行中的任务。',
  'windowClose.saveFailed.title': '部分修改未能保存',
  'windowClose.saveFailed.message': '继续操作将丢失未保存的修改。',
  'windowClose.confirm.exit': '仍要退出',
  'windowClose.confirm.restartUpdate': '仍要重启更新',
  'windowClose.cancel': '返回',
} as const satisfies Readonly<Record<string, string>>;

export type WindowCloseMessageKey = keyof typeof WINDOW_CLOSE_MESSAGE_FALLBACKS;

export const WINDOW_CLOSE_MESSAGE_CATALOG: MessageCatalogContribution = {
  owner: 'app-window-close',
  catalogs: {
    'zh-CN': WINDOW_CLOSE_MESSAGE_FALLBACKS,
    'en-US': {
      'windowClose.exit.title': 'Quit Linnya',
      'windowClose.running.commands': 'Running commands will be stopped.',
      'windowClose.running.scheduled': 'Scheduled tasks that will be interrupted: {count}.',
      'windowClose.running.commandsAndScheduled': 'Running commands will be stopped. Scheduled tasks that will be interrupted: {count}.',
      'windowClose.running.confirm': 'Stop and quit',
      'windowClose.unknown.message': 'Could not verify whether tasks are running. Quitting stops any running tasks.',
      'windowClose.saveFailed.title': 'Some changes were not saved',
      'windowClose.saveFailed.message': 'Continuing will discard unsaved changes.',
      'windowClose.confirm.exit': 'Quit anyway',
      'windowClose.confirm.restartUpdate': 'Restart anyway',
      'windowClose.cancel': 'Go back',
    } satisfies Readonly<Record<WindowCloseMessageKey, string>>,
  },
};
