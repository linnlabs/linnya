import { useLocalization } from '@app/localization';
import { WORKBENCH_MESSAGE_FALLBACKS } from '../definitions/workbenchMessageCatalog';
import type { WorkbenchMessageResolver } from '../definitions/workbenchMessages';
import { ensureWorkbenchLocalizationRegistered } from '../orchestration/ensureWorkbenchLocalizationRegistered';

export function useWorkbenchLocalization() {
  ensureWorkbenchLocalizationRegistered();
  const { currentLocale, message } = useLocalization();
  const workbenchMessage: WorkbenchMessageResolver = (key, params) =>
    message(key, WORKBENCH_MESSAGE_FALLBACKS[key], params);
  return { currentLocale, workbenchMessage };
}
