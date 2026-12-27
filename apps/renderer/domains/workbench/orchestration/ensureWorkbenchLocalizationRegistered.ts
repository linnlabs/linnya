import { registerMessageCatalogs, unregisterMessageCatalogOwner } from '@app/localization';
import { WORKBENCH_MESSAGE_CATALOG } from '../definitions/workbenchMessageCatalog';

let registered = false;

import.meta.hot?.dispose(() => {
  unregisterMessageCatalogOwner(WORKBENCH_MESSAGE_CATALOG.owner);
  registered = false;
});

export function ensureWorkbenchLocalizationRegistered(): void {
  if (registered) return;
  registerMessageCatalogs(WORKBENCH_MESSAGE_CATALOG);
  registered = true;
}
