import type { MessageParams } from '@app/localization';
import type { ScheduledTaskMessageKey } from './scheduledTaskMessageCatalog';
import type { ScheduledTaskRuntimeMessageKey } from './scheduledTaskRuntimeMessageCatalog';

export type { ScheduledTaskMessageKey, ScheduledTaskRuntimeMessageKey };

export type ScheduledTaskMessageResolver = (key: ScheduledTaskMessageKey, params?: MessageParams) => string;
export type ScheduledTaskRuntimeMessageResolver = (key: ScheduledTaskRuntimeMessageKey, params?: MessageParams) => string;
