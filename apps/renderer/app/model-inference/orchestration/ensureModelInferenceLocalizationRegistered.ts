import { registerMessageCatalogs } from '@app/localization';
import { MODEL_INFERENCE_MESSAGE_CATALOG } from '../definitions/modelInferenceMessageCatalog';

let registered = false;

export function ensureModelInferenceLocalizationRegistered(): void {
  if (registered) return;
  registerMessageCatalogs(MODEL_INFERENCE_MESSAGE_CATALOG);
  registered = true;
}
