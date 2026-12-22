import { useLocalization } from '@app/localization';
import { ICON_LIBRARY_MESSAGE_FALLBACKS } from '../definitions/iconLibraryMessageCatalog';
import type { IconLibraryMessageResolver } from '../definitions/iconLibraryMessages';
import { ensureIconLibraryLocalizationRegistered } from '../orchestration/ensureIconLibraryLocalizationRegistered';

export function useIconLibraryLocalization() {
  ensureIconLibraryLocalizationRegistered();
  const { currentLocale, message } = useLocalization();
  const iconLibraryMessage: IconLibraryMessageResolver = (key, params) =>
    message(key, ICON_LIBRARY_MESSAGE_FALLBACKS[key], params);
  return { currentLocale, iconLibraryMessage };
}
