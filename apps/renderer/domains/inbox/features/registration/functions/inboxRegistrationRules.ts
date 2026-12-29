import {
  InboxRuleSpecSchema,
  type InboxItem,
  type InboxRule,
  type InboxRuleSpec,
  type InboxWork,
} from '@app/schemas/inbox';
import {
  INBOX_REGISTRATION_MAX_ID_LENGTH,
  INBOX_REGISTRATION_MAX_MAPPINGS,
  type InboxRegistrationDraftForm,
  type InboxRegistrationErrorCode,
  type InboxRegistrationPreviewSnapshot,
  type InboxRegistrationWorkAction,
} from '../definitions/inboxRegistration';
import type { InboxRegistrationMessageResolver } from '../definitions/inboxRegistrationMessageCatalog';

/** 已删除规则不再展示在可管理规则列表中，但保留于名称查找以回显历史运行记录。 */
export function isActiveRegistrationRule(rule: Pick<InboxRule, 'state'>): boolean {
  return rule.state !== 'removed';
}

/** 只有草稿与已暂停规则允许运行预览并确认启用；已启用规则须先暂停。 */
export function canPreviewRegistrationRule(rule: Pick<InboxRule, 'state'>): boolean {
  return rule.state === 'draft' || rule.state === 'paused';
}

/** 只有已启用规则允许暂停。 */
export function canPauseRegistrationRule(rule: Pick<InboxRule, 'state'>): boolean {
  return rule.state === 'enabled';
}

/**
 * 严格约束单条运行记录的允许动作：
 * - uncertain 仅允许 check（查询回执）、verify（人工确认）、dismiss（不再处理），禁止 retry；
 * - rejected 仅允许 retry；
 * - 其余状态不允许执行任何变更动作。
 */
export function getAllowedWorkActions(work: Pick<InboxWork, 'state'>): readonly InboxRegistrationWorkAction[] {
  if (work.state === 'uncertain') {
    return ['check', 'verify', 'dismiss'];
  }
  if (work.state === 'rejected') {
    return ['retry'];
  }
  return [];
}

/** 预览样本必须与规则的来源及账号一致，避免拿无关来件误导预览结果。 */
export function doesSampleMatchRule(
  item: Pick<InboxItem, 'source' | 'account'>,
  rule: Pick<InboxRule, 'source' | 'account'>,
): boolean {
  return item.source === rule.source && item.account === rule.account;
}

export type DraftSpecBuildResult =
  | { readonly ok: true; readonly spec: InboxRuleSpec }
  | { readonly ok: false; readonly error: string };

/**
 * 从样本原件与草稿表单构造正式的 `InboxRuleSpec`。
 * source 与 account 强制由样本原件决定，防止界面拼造不存在的来源或账号。
 */
export function buildRuleSpecFromDraft(
  sample: Pick<InboxItem, 'source' | 'account'> | null,
  form: InboxRegistrationDraftForm,
  message: InboxRegistrationMessageResolver,
): DraftSpecBuildResult {
  if (!sample) {
    return { ok: false, error: message('inboxRegistration.draft.validation.sampleRequired') };
  }

  const name = form.name.trim();
  if (!name) {
    return { ok: false, error: message('inboxRegistration.draft.validation.nameRequired') };
  }
  const pluginId = form.pluginId.trim();
  if (!pluginId) {
    return { ok: false, error: message('inboxRegistration.draft.validation.pluginIdRequired') };
  }
  const targetId = form.targetId.trim();
  if (!targetId) {
    return { ok: false, error: message('inboxRegistration.draft.validation.targetIdRequired') };
  }
  const ruleId = form.ruleId.trim();
  if (!ruleId) {
    return { ok: false, error: message('inboxRegistration.draft.validation.ruleIdRequired') };
  }

  if (
    name.length > INBOX_REGISTRATION_MAX_ID_LENGTH
    || pluginId.length > INBOX_REGISTRATION_MAX_ID_LENGTH
    || targetId.length > INBOX_REGISTRATION_MAX_ID_LENGTH
    || ruleId.length > INBOX_REGISTRATION_MAX_ID_LENGTH
  ) {
    return { ok: false, error: message('inboxRegistration.draft.validation.fieldTooLong') };
  }

  if (form.mappings.length === 0) {
    return { ok: false, error: message('inboxRegistration.draft.validation.mappingRequired') };
  }
  if (form.mappings.length > INBOX_REGISTRATION_MAX_MAPPINGS) {
    return { ok: false, error: message('inboxRegistration.draft.validation.mappingLimit') };
  }

  const seenColumns = new Set<string>();
  const mappings: Array<{ from: InboxRuleSpec['mappings'][number]['from']; to: string }> = [];
  for (const row of form.mappings) {
    const column = row.to.trim();
    if (!column) {
      return { ok: false, error: message('inboxRegistration.draft.validation.mappingColumnRequired') };
    }
    if (column.length > INBOX_REGISTRATION_MAX_ID_LENGTH) {
      return { ok: false, error: message('inboxRegistration.draft.validation.fieldTooLong') };
    }
    if (seenColumns.has(column)) {
      return {
        ok: false,
        error: message('inboxRegistration.draft.validation.mappingColumnDuplicate', { column }),
      };
    }
    seenColumns.add(column);
    mappings.push({ from: row.from, to: column });
  }

  const parsed = InboxRuleSpecSchema.safeParse({
    name,
    source: sample.source,
    account: sample.account,
    plugin_id: pluginId,
    target_id: targetId,
    rule_id: ruleId,
    mappings,
  });
  if (!parsed.success) {
    return { ok: false, error: message('inboxRegistration.draft.validation.fieldTooLong') };
  }
  return { ok: true, spec: parsed.data };
}

/**
 * 校验当前预览快照是否仍可用于本次启用：
 * 项目、规则 ID、规则版本、样本 ID 必须完全一致，且接收方返回了可提交预览与有效 binding。
 */
export function isPreviewValidForEnable(
  preview: InboxRegistrationPreviewSnapshot | null,
  target: {
    readonly projectId: string;
    readonly rule: Pick<InboxRule, 'id' | 'version' | 'state'>;
    readonly itemId: string | null;
  },
): preview is InboxRegistrationPreviewSnapshot & { readonly binding: string } {
  if (!preview || !target.itemId) return false;
  if (!canPreviewRegistrationRule(target.rule)) return false;
  if (preview.projectId !== target.projectId) return false;
  if (preview.subscriptionId !== target.rule.id) return false;
  if (preview.version !== target.rule.version) return false;
  if (preview.itemId !== target.itemId) return false;
  if (preview.binding === null || preview.binding.trim().length === 0) return false;
  return preview.result.status === 'preview' && preview.result.canCommit;
}

/** 判断后端错误码是否代表规则版本或运行状态冲突，需要刷新当前项目数据。 */
export function isStateConflictErrorCode(code: InboxRegistrationErrorCode): boolean {
  return code === 'conflict' || code === 'retry_unavailable';
}

/** 合并规则更新：同 ID 原地替换，新规则插到前面，保持列表即时响应。 */
export function upsertRegistrationRule(
  existing: readonly InboxRule[],
  incoming: InboxRule,
): readonly InboxRule[] {
  const index = existing.findIndex(rule => rule.id === incoming.id);
  if (index === -1) {
    return [incoming, ...existing];
  }
  return existing.map(rule => (rule.id === incoming.id ? incoming : rule));
}

/** 合并单条运行更新：同 ID 原地替换，避免丢弃已展开的分页历史。 */
export function upsertRegistrationWork(
  existing: readonly InboxWork[],
  incoming: InboxWork,
): readonly InboxWork[] {
  const index = existing.findIndex(work => work.id === incoming.id);
  if (index === -1) {
    return [incoming, ...existing];
  }
  return existing.map(work => (work.id === incoming.id ? incoming : work));
}

/** 追加分页运行记录并按 ID 去重，同 ID 使用较新的快照替换。 */
export function mergeUniqueRegistrationWorks(
  existing: readonly InboxWork[],
  incoming: readonly InboxWork[],
): readonly InboxWork[] {
  if (incoming.length === 0) return existing;
  const indexById = new Map<string, number>();
  const result = [...existing];
  for (let i = 0; i < result.length; i += 1) {
    indexById.set(result[i].id, i);
  }
  for (const work of incoming) {
    const existingIndex = indexById.get(work.id);
    if (existingIndex === undefined) {
      indexById.set(work.id, result.length);
      result.push(work);
    } else {
      result[existingIndex] = work;
    }
  }
  return result;
}

/** 追加分页样本原件并按 ID 去重。 */
export function mergeUniqueInboxSamples(
  existing: readonly InboxItem[],
  incoming: readonly InboxItem[],
): readonly InboxItem[] {
  if (incoming.length === 0) return existing;
  const indexById = new Map<string, number>();
  const result = [...existing];
  for (let i = 0; i < result.length; i += 1) {
    indexById.set(result[i].id, i);
  }
  for (const item of incoming) {
    const existingIndex = indexById.get(item.id);
    if (existingIndex === undefined) {
      indexById.set(item.id, result.length);
      result.push(item);
    } else {
      result[existingIndex] = item;
    }
  }
  return result;
}
