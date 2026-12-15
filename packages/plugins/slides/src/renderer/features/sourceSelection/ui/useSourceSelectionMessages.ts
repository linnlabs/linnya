import { useLocalization, type MessageParams } from '@app/localization';
import { SOURCE_SELECTION_FALLBACKS } from '../definitions/sourceSelectionMessages';

export function useSourceSelectionMessages() {
  const localization = useLocalization();
  return (key: keyof typeof SOURCE_SELECTION_FALLBACKS, params?: MessageParams): string =>
    localization.message(key, SOURCE_SELECTION_FALLBACKS[key], params);
}
