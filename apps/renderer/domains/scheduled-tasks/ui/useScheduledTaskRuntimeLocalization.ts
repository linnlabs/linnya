import { useLocalization, type MessageParams } from '@app/localization';
import {
  SCHEDULED_TASK_RUNTIME_MESSAGE_FALLBACKS,
  type ScheduledTaskRuntimeMessageKey,
} from '../definitions/scheduledTaskRuntimeMessageCatalog';
import { ensureScheduledTasksRuntimeLocalizationRegistered } from '../orchestration/ensureScheduledTasksRuntimeLocalizationRegistered';

export function useScheduledTaskRuntimeLocalization() {
  ensureScheduledTasksRuntimeLocalizationRegistered();
  const { currentLocale, message } = useLocalization();
  function scheduledTaskMessage(key: ScheduledTaskRuntimeMessageKey, params?: MessageParams): string {
    return message(key, SCHEDULED_TASK_RUNTIME_MESSAGE_FALLBACKS[key], params);
  }
  return { currentLocale, scheduledTaskMessage };
}
