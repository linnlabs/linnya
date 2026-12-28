import { describe, expect, it } from 'vitest';
import type { DataEntryResult } from '@app/schemas/data-entry';
import type { InboxItem, InboxRule, InboxWork } from '@app/schemas/inbox';
import {
  INBOX_REGISTRATION_MESSAGE_CATALOG,
  INBOX_REGISTRATION_MESSAGE_FALLBACKS,
  type InboxRegistrationMessageResolver,
} from '../definitions/inboxRegistrationMessageCatalog';
import type {
  InboxRegistrationDraftForm,
  InboxRegistrationPreviewSnapshot,
} from '../definitions/inboxRegistration';
import {
  presentAutomationErrorCode,
  presentDataEntryResult,
  presentRuleState,
  presentWorkState,
} from '../functions/inboxRegistrationPresentation';
import {
  buildRuleSpecFromDraft,
  canPauseRegistrationRule,
  canPreviewRegistrationRule,
  doesSampleMatchRule,
  getAllowedWorkActions,
  isActiveRegistrationRule,
  isPreviewValidForEnable,
  isStateConflictErrorCode,
} from '../functions/inboxRegistrationRules';

const message: InboxRegistrationMessageResolver = (key, params) => {
  let template: string = INBOX_REGISTRATION_MESSAGE_FALLBACKS[key];
  if (!params) return template;
  for (const [paramKey, value] of Object.entries(params)) {
    template = template.replaceAll(`{${paramKey}}`, String(value));
  }
  return template;
};

const SAMPLE_ITEM: InboxItem = {
  id: 'item-1',
  project_id: 'proj-1',
  source: 'email',
  account: 'ops@example.com',
  external_id: 'ext-1',
  direction: 'incoming',
  title: '三月对账单',
  sender: 'billing@vendor.com',
  summary: '附件含明细',
  url: 'https://example.com/mail/1',
  occurred_at: 1_700_000_000_000,
  received_at: 1_700_000_001_000,
  read_at: null,
  handled_at: null,
  conversation_id: null,
  delivery: 'none',
};

const BASE_RULE: InboxRule = {
  id: 'sub-1',
  project_id: 'proj-1',
  name: '账单登记',
  source: 'email',
  account: 'ops@example.com',
  plugin_id: 'sheets',
  target_id: 'sheet-1',
  rule_id: 'rule-append',
  mappings: [{ from: 'title', to: '标题' }],
  state: 'draft',
  version: 2,
  created_at: 1_700_000_002_000,
};

function makeDraftForm(overrides?: Partial<InboxRegistrationDraftForm>): InboxRegistrationDraftForm {
  return {
    name: '  账单登记  ',
    pluginId: ' sheets ',
    targetId: ' sheet-1 ',
    ruleId: ' rule-append ',
    mappings: [
      { key: 1, from: 'title', to: ' 标题 ' },
      { key: 2, from: 'sender', to: '发件人' },
    ],
    ...overrides,
  };
}

describe('inboxRegistrationRules', () => {
  it('derives source and account strictly from sample item and validates mappings', () => {
    const built = buildRuleSpecFromDraft(SAMPLE_ITEM, makeDraftForm(), message);
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.spec).toEqual({
        name: '账单登记',
        source: 'email',
        account: 'ops@example.com',
        plugin_id: 'sheets',
        target_id: 'sheet-1',
        rule_id: 'rule-append',
        mappings: [
          { from: 'title', to: '标题' },
          { from: 'sender', to: '发件人' },
        ],
      });
    }

    expect(buildRuleSpecFromDraft(null, makeDraftForm(), message).ok).toBe(false);
    expect(buildRuleSpecFromDraft(SAMPLE_ITEM, makeDraftForm({ name: '   ' }), message).ok).toBe(false);
    expect(buildRuleSpecFromDraft(SAMPLE_ITEM, makeDraftForm({ pluginId: '' }), message).ok).toBe(false);
    expect(buildRuleSpecFromDraft(SAMPLE_ITEM, makeDraftForm({ targetId: '' }), message).ok).toBe(false);
    expect(buildRuleSpecFromDraft(SAMPLE_ITEM, makeDraftForm({ ruleId: '' }), message).ok).toBe(false);
    expect(buildRuleSpecFromDraft(SAMPLE_ITEM, makeDraftForm({ mappings: [] }), message).ok).toBe(false);

    const duplicate = buildRuleSpecFromDraft(
      SAMPLE_ITEM,
      makeDraftForm({
        mappings: [
          { key: 1, from: 'title', to: '标题' },
          { key: 2, from: 'summary', to: ' 标题 ' },
        ],
      }),
      message,
    );
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.error).toContain('标题');
    }
  });

  it('enforces preview validity and invalidates on sample, rule, version, or project switch', () => {
    const previewResult: Extract<DataEntryResult, { status: 'preview' }> = {
      status: 'preview',
      targetName: '账单表',
      ruleName: '追加行',
      sourceId: 'src-1',
      createdCount: 1,
      changedCount: 0,
      unchangedCount: 0,
      canCommit: true,
      issuesTotal: 0,
    };
    const preview: InboxRegistrationPreviewSnapshot = {
      projectId: 'proj-1',
      subscriptionId: 'sub-1',
      version: 2,
      itemId: 'item-1',
      binding: 'binding-abc',
      alsoDelivers: true,
      result: previewResult,
    };

    expect(isPreviewValidForEnable(preview, { projectId: 'proj-1', rule: BASE_RULE, itemId: 'item-1' })).toBe(true);
    expect(isPreviewValidForEnable(preview, { projectId: 'proj-1', rule: { ...BASE_RULE, state: 'paused' }, itemId: 'item-1' })).toBe(true);

    // 切换样本、规则、版本或项目后立即失效。
    expect(isPreviewValidForEnable(preview, { projectId: 'proj-1', rule: BASE_RULE, itemId: 'item-2' })).toBe(false);
    expect(isPreviewValidForEnable(preview, { projectId: 'proj-1', rule: { ...BASE_RULE, version: 3 }, itemId: 'item-1' })).toBe(false);
    expect(isPreviewValidForEnable(preview, { projectId: 'proj-1', rule: { ...BASE_RULE, id: 'sub-2' }, itemId: 'item-1' })).toBe(false);
    expect(isPreviewValidForEnable(preview, { projectId: 'proj-2', rule: BASE_RULE, itemId: 'item-1' })).toBe(false);
    expect(isPreviewValidForEnable(preview, { projectId: 'proj-1', rule: { ...BASE_RULE, state: 'enabled' }, itemId: 'item-1' })).toBe(false);

    // 缺少 binding 或不可提交时禁止启用。
    expect(isPreviewValidForEnable({ ...preview, binding: null }, { projectId: 'proj-1', rule: BASE_RULE, itemId: 'item-1' })).toBe(false);
    expect(
      isPreviewValidForEnable(
        {
          ...preview,
          result: { ...previewResult, canCommit: false, issuesTotal: 0 },
        },
        { projectId: 'proj-1', rule: BASE_RULE, itemId: 'item-1' },
      ),
    ).toBe(false);
  });

  it('restricts work actions strictly: uncertain -> check/verify/dismiss, rejected -> retry, others -> none', () => {
    const states: readonly InboxWork['state'][] = [
      'queued', 'running', 'committed', 'rejected', 'uncertain', 'verified', 'dismissed', 'cancelled',
    ];
    const allowedByState = Object.fromEntries(
      states.map(state => [state, getAllowedWorkActions({ state })]),
    );

    expect(allowedByState.uncertain).toEqual(['check', 'verify', 'dismiss']);
    expect(allowedByState.rejected).toEqual(['retry']);
    expect(allowedByState.queued).toEqual([]);
    expect(allowedByState.running).toEqual([]);
    expect(allowedByState.committed).toEqual([]);
    expect(allowedByState.verified).toEqual([]);
    expect(allowedByState.dismissed).toEqual([]);
    expect(allowedByState.cancelled).toEqual([]);
  });

  it('checks rule state capabilities, sample matching, and conflict error codes', () => {
    expect(isActiveRegistrationRule({ state: 'draft' })).toBe(true);
    expect(isActiveRegistrationRule({ state: 'enabled' })).toBe(true);
    expect(isActiveRegistrationRule({ state: 'paused' })).toBe(true);
    expect(isActiveRegistrationRule({ state: 'removed' })).toBe(false);

    expect(canPreviewRegistrationRule({ state: 'draft' })).toBe(true);
    expect(canPreviewRegistrationRule({ state: 'paused' })).toBe(true);
    expect(canPreviewRegistrationRule({ state: 'enabled' })).toBe(false);

    expect(canPauseRegistrationRule({ state: 'enabled' })).toBe(true);
    expect(canPauseRegistrationRule({ state: 'draft' })).toBe(false);
    expect(canPauseRegistrationRule({ state: 'paused' })).toBe(false);

    expect(doesSampleMatchRule(SAMPLE_ITEM, BASE_RULE)).toBe(true);
    expect(doesSampleMatchRule({ source: 'email', account: 'other@example.com' }, BASE_RULE)).toBe(false);

    expect(isStateConflictErrorCode('conflict')).toBe(true);
    expect(isStateConflictErrorCode('retry_unavailable')).toBe(true);
    expect(isStateConflictErrorCode('duplicate')).toBe(false);
  });

  it('formats DataEntryResult receipts and keeps zh-CN and en-US message catalogs aligned', () => {
    const committed: DataEntryResult = {
      status: 'committed',
      targetName: '账单表',
      ruleName: '按单号更新',
      sourceId: 'src-1',
      createdCount: 1,
      changedCount: 2,
      unchangedCount: 0,
      committedAt: 1_700_000_003_000,
      replayed: false,
    };
    const committedView = presentDataEntryResult(committed, {}, message);
    expect(committedView.tone).toBe('success');
    expect(committedView.destination).toBe('账单表 · 按单号更新');
    expect(committedView.detail).toContain('新增 1 行');

    const unconfirmedView = presentDataEntryResult({ status: 'unconfirmed' }, {}, message);
    expect(unconfirmedView.tone).toBe('warning');

    const rejectedView = presentDataEntryResult({ status: 'rejected', code: 'schema_mismatch', message: '缺少金额列' }, {}, message);
    expect(rejectedView.tone).toBe('error');
    expect(rejectedView.detail).toBe('缺少金额列');

    expect(presentRuleState('enabled', message).tone).toBe('success');
    expect(presentWorkState('uncertain', message).tone).toBe('warning');
    expect(presentAutomationErrorCode('conflict', message)).toContain('已自动刷新');

    const zhKeys = Object.keys(INBOX_REGISTRATION_MESSAGE_CATALOG.catalogs['zh-CN'] ?? {}).sort();
    const enKeys = Object.keys(INBOX_REGISTRATION_MESSAGE_CATALOG.catalogs['en-US'] ?? {}).sort();
    expect(enKeys).toEqual(zhKeys);
  });
});
