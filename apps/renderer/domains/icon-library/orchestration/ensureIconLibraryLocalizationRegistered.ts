import { registerMessageCatalogs, unregisterMessageCatalogOwner } from '@app/localization';
import { ICON_LIBRARY_MESSAGE_CATALOG } from '../definitions/iconLibraryMessageCatalog';

let registered = false;

import.meta.hot?.dispose(() => {
  unregisterMessageCatalogOwner(ICON_LIBRARY_MESSAGE_CATALOG.owner);
  registered = false;
});

/** 按需注册选图标浮层文案表，幂等；不进入首屏启动路径。 */
export function ensureIconLibraryLocalizationRegistered(): void {
  if (registered) return;
  registerMessageCatalogs(ICON_LIBRARY_MESSAGE_CATALOG);
  registered = true;
}
