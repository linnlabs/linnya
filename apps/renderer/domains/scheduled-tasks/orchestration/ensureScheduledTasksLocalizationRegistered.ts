import { registerMessageCatalogs, unregisterMessageCatalogOwner } from '@app/localization';
import { SCHEDULED_TASK_MESSAGE_CATALOG } from '../definitions/scheduledTaskMessageCatalog';
import { ensureScheduledTasksRuntimeLocalizationRegistered } from './ensureScheduledTasksRuntimeLocalizationRegistered';

let registered = false;

import.meta.hot?.dispose(() => {
  unregisterMessageCatalogOwner(SCHEDULED_TASK_MESSAGE_CATALOG.owner);
  registered = false;
});

export function ensureScheduledTasksLocalizationRegistered(): void {
  ensureScheduledTasksRuntimeLocalizationRegistered();
  if (registered) return;
  registerMessageCatalogs(SCHEDULED_TASK_MESSAGE_CATALOG);
  registered = true;
}
