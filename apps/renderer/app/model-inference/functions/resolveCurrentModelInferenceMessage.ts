import { getActivePinia } from 'pinia';
import {
  DEFAULT_LINNYA_LOCALE,
  FALLBACK_LINNYA_LOCALE,
  resolveLocalizedText,
  resolveRegisteredMessage,
  useLocalizationStore,
  type MessageParams,
} from '@app/localization';
import {
  MODEL_INFERENCE_MESSAGE_FALLBACKS,
  type ModelInferenceMessageKey,
} from '../definitions/modelInferenceMessageCatalog';

export function resolveCurrentModelInferenceMessage(
  key: ModelInferenceMessageKey,
  params?: MessageParams,
): string {
  const localizationStore = getActivePinia() ? useLocalizationStore() : null;

  return resolveLocalizedText(
    params === undefined
      ? { key, fallback: MODEL_INFERENCE_MESSAGE_FALLBACKS[key] }
      : { key, fallback: MODEL_INFERENCE_MESSAGE_FALLBACKS[key], params },
    {
      locale: localizationStore?.currentLocale ?? DEFAULT_LINNYA_LOCALE,
      fallbackLocale: localizationStore?.fallbackLocale ?? FALLBACK_LINNYA_LOCALE,
      resolveMessage: resolveRegisteredMessage,
    },
  );
}
