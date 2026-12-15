import { useLocalization } from '@app/localization';
import {
  PRESENTATION_EXPORT_FALLBACKS,
  type PresentationExportMessageResolver,
} from '../definitions/presentationExportMessages';

export function usePresentationExportMessages(): PresentationExportMessageResolver {
  const localization = useLocalization();
  return (key, params) => localization.message(key, PRESENTATION_EXPORT_FALLBACKS[key], params);
}
