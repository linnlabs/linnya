import { registerMessageCatalogs, unregisterMessageCatalogOwner } from '@app/localization';
import { SCHEDULED_TASK_RUNTIME_MESSAGE_CATALOG } from '../definitions/scheduledTaskRuntimeMessageCatalog';

let registered = false;

import.meta.hot?.dispose(() => {
  unregisterMessageCatalogOwner(SCHEDULED_TASK_RUNTIME_MESSAGE_CATALOG.owner);
  registered = false;
});

/** 只注册常驻首屏所需的定时任务文案（通知、状态、运行原因、卡片），不把整页表单文案带入首屏。 */
export function ensureScheduledTasksRuntimeLocalizationRegistered(): void {
  if (registered) return;
  registerMessageCatalogs(SCHEDULED_TASK_RUNTIME_MESSAGE_CATALOG);
  registered = true;
}
