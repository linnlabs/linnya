import type { DataEntryResult } from '@app/schemas/data-entry';
import type { InboxField, InboxRule, InboxWork } from '@app/schemas/inbox';
import type {
  InboxRegistrationErrorCode,
  InboxRegistrationProjectOption,
  InboxRegistrationTone,
} from '../definitions/inboxRegistration';
import type {
  InboxRegistrationMessageKey,
  InboxRegistrationMessageResolver,
} from '../definitions/inboxRegistrationMessageCatalog';

export interface InboxRegistrationBadgePresentation {
  readonly text: string;
  readonly tone: InboxRegistrationTone;
}

export interface InboxRegistrationReceiptPresentation {
  readonly tone: InboxRegistrationTone;
  readonly label: string;
  readonly destination: string | null;
  readonly detail: string;
  readonly issuesText: string | null;
  readonly committedAt: number | null;
}

const RULE_STATE_PRESENTATION: Readonly<Record<InboxRule['state'], {
  readonly key: InboxRegistrationMessageKey;
  readonly tone: InboxRegistrationTone;
}>> = {
  draft: { key: 'inboxRegistration.rules.state.draft', tone: 'muted' },
  enabled: { key: 'inboxRegistration.rules.state.enabled', tone: 'success' },
  paused: { key: 'inboxRegistration.rules.state.paused', tone: 'warning' },
  removed: { key: 'inboxRegistration.rules.state.removed', tone: 'muted' },
};

const WORK_STATE_PRESENTATION: Readonly<Record<InboxWork['state'], {
  readonly key: InboxRegistrationMessageKey;
  readonly tone: InboxRegistrationTone;
}>> = {
  queued: { key: 'inboxRegistration.works.state.queued', tone: 'muted' },
  running: { key: 'inboxRegistration.works.state.running', tone: 'progress' },
  committed: { key: 'inboxRegistration.works.state.committed', tone: 'success' },
  rejected: { key: 'inboxRegistration.works.state.rejected', tone: 'error' },
  uncertain: { key: 'inboxRegistration.works.state.uncertain', tone: 'warning' },
  verified: { key: 'inboxRegistration.works.state.verified', tone: 'success' },
  dismissed: { key: 'inboxRegistration.works.state.dismissed', tone: 'muted' },
  cancelled: { key: 'inboxRegistration.works.state.cancelled', tone: 'muted' },
};

const FIELD_LABEL_KEYS: Readonly<Record<InboxField, InboxRegistrationMessageKey>> = {
  id: 'inboxRegistration.field.id',
  title: 'inboxRegistration.field.title',
  summary: 'inboxRegistration.field.summary',
  sender: 'inboxRegistration.field.sender',
  url: 'inboxRegistration.field.url',
  source: 'inboxRegistration.field.source',
  external_id: 'inboxRegistration.field.external_id',
  occurred_at: 'inboxRegistration.field.occurred_at',
};

const ERROR_CODE_KEYS: Readonly<Record<InboxRegistrationErrorCode, InboxRegistrationMessageKey>> = {
  project_unavailable: 'inboxRegistration.error.project_unavailable',
  conflict: 'inboxRegistration.error.conflict',
  invalid_sample: 'inboxRegistration.error.invalid_sample',
  invalid_cursor: 'inboxRegistration.error.invalid_cursor',
  duplicate: 'inboxRegistration.error.duplicate',
  preview_required: 'inboxRegistration.error.preview_required',
  retry_unavailable: 'inboxRegistration.error.retry_unavailable',
};

export function presentRuleState(
  state: InboxRule['state'],
  message: InboxRegistrationMessageResolver,
): InboxRegistrationBadgePresentation {
  const entry = RULE_STATE_PRESENTATION[state];
  return { text: message(entry.key), tone: entry.tone };
}

export function presentWorkState(
  state: InboxWork['state'],
  message: InboxRegistrationMessageResolver,
): InboxRegistrationBadgePresentation {
  const entry = WORK_STATE_PRESENTATION[state];
  return { text: message(entry.key), tone: entry.tone };
}

export function presentInboxFieldLabel(
  field: InboxField,
  message: InboxRegistrationMessageResolver,
): string {
  return message(FIELD_LABEL_KEYS[field]);
}

export function presentAutomationErrorCode(
  code: InboxRegistrationErrorCode,
  message: InboxRegistrationMessageResolver,
): string {
  return message(ERROR_CODE_KEYS[code]);
}

/** 将接收方正式 `DataEntryResult` 投影为可读的目标、增改计数与状态说明，不自行臆测未确认写入。 */
export function presentDataEntryResult(
  result: DataEntryResult,
  fallback: { readonly targetId?: string; readonly ruleId?: string },
  message: InboxRegistrationMessageResolver,
): InboxRegistrationReceiptPresentation {
  if (result.status === 'unconfirmed') {
    return {
      tone: 'warning',
      label: message('inboxRegistration.receipt.unconfirmed'),
      destination: null,
      detail: message('inboxRegistration.receipt.unconfirmedNote'),
      issuesText: null,
      committedAt: null,
    };
  }
  if (result.status === 'rejected') {
    return {
      tone: 'error',
      label: message('inboxRegistration.receipt.rejected', { code: result.code }),
      destination: null,
      detail: result.message,
      issuesText: null,
      committedAt: null,
    };
  }

  const target = result.targetName?.trim() || fallback.targetId || result.sourceId;
  const rule = result.ruleName || fallback.ruleId || '';
  const destination = rule
    ? message('inboxRegistration.receipt.destination', { target, rule })
    : target;
  const counts = message('inboxRegistration.receipt.counts', {
    added: result.createdCount,
    changed: result.changedCount,
    same: result.unchangedCount,
  });

  if (result.status === 'preview') {
    return {
      tone: result.canCommit ? 'accent' : 'warning',
      label: message('inboxRegistration.receipt.preview'),
      destination,
      detail: result.message ? `${counts} · ${result.message}` : counts,
      issuesText: result.issuesTotal > 0
        ? message('inboxRegistration.receipt.issues', { count: result.issuesTotal })
        : null,
      committedAt: null,
    };
  }

  if (result.replayed) {
    return {
      tone: 'neutral',
      label: message('inboxRegistration.receipt.replayed'),
      destination,
      detail: message('inboxRegistration.receipt.replayNote'),
      issuesText: null,
      committedAt: result.committedAt,
    };
  }

  const labelKey: InboxRegistrationMessageKey = result.createdCount > 0 || result.changedCount > 0
    ? 'inboxRegistration.receipt.committed'
    : result.unchangedCount > 0
      ? 'inboxRegistration.receipt.unchanged'
      : 'inboxRegistration.receipt.empty';
  return {
    tone: 'success',
    label: message(labelKey),
    destination,
    detail: counts,
    issuesText: null,
    committedAt: result.committedAt,
  };
}

/** 结合当前项目已知规则表解析规则显示名称，找不到时回退到规则 ID。 */
export function resolveRuleDisplayName(
  subscriptionId: string,
  rules: readonly Pick<InboxRule, 'id' | 'name'>[],
): string {
  return rules.find(rule => rule.id === subscriptionId)?.name ?? subscriptionId;
}

/** 结合页面装配层传入的项目表解析项目名称，未命名或已删除项目回退到兜底文案。 */
export function resolveProjectDisplayName(
  projectId: string | null,
  projects: readonly InboxRegistrationProjectOption[],
  untitledLabel: string,
): string {
  if (!projectId) return untitledLabel;
  const found = projects.find(project => project.id === projectId);
  const trimmed = found?.name.trim() ?? '';
  return trimmed.length > 0 ? trimmed : untitledLabel;
}
