import { SCHEDULED_TASK_CONCURRENCY_DEFAULT, ScheduledTaskSettingsSchema } from '@app/schemas/scheduled-tasks';
import { createProfileSettingsFile } from '../profile-settings/createProfileSettingsFile';

export function createScheduledTaskSettings(file: string) {
  return createProfileSettingsFile({
    file,
    schema: ScheduledTaskSettingsSchema,
    defaults: { max_concurrent_runs: SCHEDULED_TASK_CONCURRENCY_DEFAULT },
  });
}
