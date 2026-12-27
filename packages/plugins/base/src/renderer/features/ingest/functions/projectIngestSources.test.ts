import type {
  BaseIngestBatchReceipt,
  BaseIngestColumnLockView,
  BaseIngestRuleView,
} from '@plugin/base/shared';
import { describe, expect, it } from 'vitest';
import {
  projectIngestSources,
  resolveSelectedIngestSourceId,
} from './projectIngestSources';

function makeRule(overrides: Partial<BaseIngestRuleView> & { ruleId: string; sourceId: string }): BaseIngestRuleView {
  return {
    tableId: 'tbl_1',
    name: overrides.ruleId,
    mode: 'upsert',
    status: 'enabled',
    revision: 1,
    matchFieldId: 'c_sku',
    matchFieldLabel: '商品编号',
    matchReadOnly: false,
    writableFieldIds: ['c_sku', 'c_stock'],
    columns: [
      { fieldId: 'c_sku', label: '商品编号', available: true, locked: true, lockActive: true },
      { fieldId: 'c_stock', label: '实时库存', available: true, locked: true, lockActive: true },
    ],
    invalidFieldIds: [],
    createdAt: 1000,
    updatedAt: 2000,
    ...overrides,
  };
}

function makeBatch(
  overrides: Partial<BaseIngestBatchReceipt> & { batchId: string; sourceId: string; ruleId: string }
): BaseIngestBatchReceipt {
  const { batchId, sourceId, ruleId, committedAt, provenance, ...rest } = overrides;
  return {
    tableId: 'tbl_1',
    batchId,
    mode: 'upsert',
    status: 'committed',
    noData: false,
    committedAt: committedAt ?? 3000,
    provenance: {
      sourceId,
      ...(provenance?.sourceLabel ? { sourceLabel: provenance.sourceLabel } : {}),
      ruleId,
      ruleName: provenance?.ruleName ?? '同步规则',
      ruleRevision: 1,
      callerKind: provenance?.callerKind ?? 'external',
      conversationId: null,
      agentRunId: null,
      agentId: null,
      ...(provenance?.externalSender ? { externalSender: provenance.externalSender } : {}),
    },
    totalRows: 3,
    committed: 3,
    createdCount: 1,
    updatedCount: 2,
    changedCount: 2,
    unchangedCount: 0,
    receipts: [],
    ...rest,
  };
}

describe('projectIngestSources', () => {
  it('按 sourceId 聚合真实规则、列锁与批次，并按状态权重排序', () => {
    const rules: readonly BaseIngestRuleView[] = [
      makeRule({
        ruleId: 'r_old',
        name: '旧来源规则',
        sourceId: 'src_legacy',
        sourceLabel: '旧表同步',
        status: 'unbound',
        updatedAt: 500,
      }),
      makeRule({
        ruleId: 'r_paused',
        name: '价格同步',
        sourceId: 'src_price',
        sourceLabel: '价格中心',
        status: 'paused',
        updatedAt: 1500,
      }),
      makeRule({
        ruleId: 'r_enabled',
        name: '库存增量',
        sourceId: 'src_wms',
        sourceLabel: '仓库同步',
        status: 'enabled',
        updatedAt: 2500,
      }),
      makeRule({
        ruleId: 'r_draft',
        name: '库存全量草稿',
        sourceId: 'src_wms',
        sourceLabel: '仓库同步',
        status: 'draft',
        updatedAt: 2800,
      }),
    ];

    const columnLocks: readonly BaseIngestColumnLockView[] = [
      {
        fieldId: 'c_stock',
        label: '实时库存',
        sourceId: 'src_wms',
        sourceLabel: '仓库同步',
        locked: true,
        active: true,
      },
      {
        fieldId: 'c_price',
        label: '售价',
        sourceId: 'src_price',
        sourceLabel: '价格中心',
        locked: false,
        active: false,
      },
    ];

    const batches: readonly BaseIngestBatchReceipt[] = [
      makeBatch({ batchId: 'b_1', sourceId: 'src_wms', ruleId: 'r_enabled', committedAt: 1000 }),
      makeBatch({ batchId: 'b_2', sourceId: 'src_wms', ruleId: 'r_enabled', committedAt: 4000 }),
      makeBatch({
        batchId: 'b_legacy',
        sourceId: 'src_legacy',
        ruleId: 'r_old',
        committedAt: 800,
      }),
    ];

    const groups = projectIngestSources({ rules, columnLocks, batches });
    expect(groups.map(g => [g.sourceId, g.status, g.isBound, g.enabledRuleCount])).toEqual([
      ['src_wms', 'enabled', true, 1],
      ['src_price', 'paused', true, 0],
      ['src_legacy', 'unbound', false, 0],
    ]);

    // 启用规则排在草稿前，批次按 committedAt 倒序。
    expect(groups[0].rules.map(r => r.ruleId)).toEqual(['r_enabled', 'r_draft']);
    expect(groups[0].batches.map(b => b.batchId)).toEqual(['b_2', 'b_1']);
    expect(groups[0].columnLocks.map(l => l.fieldId)).toEqual(['c_stock']);

    // 定位选择：命中偏好来源时优先选中，缺省回退首个来源。
    expect(resolveSelectedIngestSourceId(groups, 'src_price')).toBe('src_price');
    expect(resolveSelectedIngestSourceId(groups, 'src_missing')).toBe('src_wms');
    expect(resolveSelectedIngestSourceId([], 'src_wms')).toBeNull();
  });
});
