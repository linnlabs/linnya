import { describe, expect, it } from 'vitest';
import type { BaseCsvIssue, BaseCsvPreview, BaseCsvSkippedRow } from '../../../shared/definitions/csv';
import { CSV_MESSAGES_EN, CSV_MESSAGES_ZH, type CsvMessageKey } from './csvMessages';
import {
  csvCountParts,
  csvCountSummaryText,
  csvImportCounts,
  csvImportFailureText,
  csvIssueKey,
  csvIssueText,
  csvMapping,
  csvMatchTargets,
  csvPreviewCounts,
  csvSkippedIssues,
  csvSkippedRowCount,
  csvUnlistedIssueCount,
  type CsvIssueFormatContext,
} from './csvPresentation';

function makeContext(locale: 'zh' | 'en', types: Record<string, string> = {}): CsvIssueFormatContext {
  const dict = locale === 'zh' ? CSV_MESSAGES_ZH : CSV_MESSAGES_EN;
  return {
    text(key: CsvMessageKey, params?: Readonly<Record<string, string | number>>) {
      const template = dict[key];
      if (!params) return template;
      return template.replace(/\{(\w+)\}/g, (_, name: string) =>
        Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : `{${name}}`
      );
    },
    columnTypeLabel: name => types[name],
    formatTime: timestamp => (locale === 'zh' ? `T-${timestamp}` : `at-${timestamp}`),
  };
}

function makePreview(overrides: Partial<BaseCsvPreview> = {}): BaseCsvPreview {
  return {
    revision: 1,
    targets: [
      { fieldId: 'code', label: '编号', type: 'text', unique: true },
      { fieldId: 'title', label: '标题', type: 'text', unique: false },
      { fieldId: 'count', label: '字数', type: 'number', unique: false },
      { fieldId: 'serial', label: '序号', type: 'number', unique: true },
      { fieldId: 'unmapped', label: '未映射', type: 'text', unique: true },
    ],
    count: 8,
    columns: [
      { name: '编号', fieldId: 'code', type: 'text', action: 'match', plainPercentCells: 0 },
      { name: '标题', fieldId: 'title', type: 'text', action: 'match', plainPercentCells: 0 },
      { name: '字数', fieldId: 'count', type: 'number', action: 'match', plainPercentCells: 0 },
      { name: '序号', fieldId: 'serial', type: 'number', action: 'match', plainPercentCells: 0 },
    ],
    sample: [],
    invalidCells: 0,
    issues: [],
    ...overrides,
  };
}

describe('csvMatchTargets and csvMapping', () => {
  it('只列出已映射到的普通文本列和开启不允许重复的列', () => {
    const initial = makePreview();
    expect(csvMatchTargets(initial, {}).map(t => t.fieldId)).toEqual(['code', 'title', 'serial']);
    // 跳过某列或改映到别的列后，候选列表同步变化。
    expect(csvMatchTargets(initial, { 编号: 'skip', 字数: 'field:unmapped' }).map(t => t.fieldId)).toEqual([
      'title',
      'serial',
      'unmapped',
    ]);
  });

  it('csvMapping 仅在指定匹配列时附带 match', () => {
    expect(csvMapping({}, {}, makePreview(), null)).not.toHaveProperty('match');
    expect(csvMapping({}, {}, makePreview(), 'code')).toMatchObject({ match: 'code' });
  });
});

describe('counts and truncation', () => {
  it('统计只显示非零项，且跳过的行数以后端计数为准而非 20 条样本', () => {
    const zh = makeContext('zh');
    const en = makeContext('en');

    const mixed = csvPreviewCounts(
      makePreview({ count: 8, createdCount: 3, updatedCount: 2, conflictCount: 3 })
    );
    expect(mixed).toEqual({ total: 8, created: 3, updated: 2, skipped: 3 });
    expect(csvCountSummaryText(mixed, zh.text, 'preview')).toBe('8 条记录 · 新增 3 · 更新 2 · 跳过 3');
    expect(csvCountSummaryText(mixed, en.text, 'preview')).toBe('8 records · Add 3 · Update 2 · Skip 3');

    const allSkipped = csvPreviewCounts(
      makePreview({
        count: 26,
        createdCount: 0,
        updatedCount: 0,
        conflictCount: 26,
        invalidCells: 26,
        issuesTotal: 52,
        issues: Array.from({ length: 20 }, (_, i) => ({
          row: i + 2,
          column: '编号',
          code: 'unique_conflict',
          reason: 'raw',
        })),
      })
    );
    expect(allSkipped).toEqual({ total: 26, created: 0, updated: 0, skipped: 26 });
    expect(csvCountSummaryText(allSkipped, zh.text, 'preview')).toBe('26 条记录 · 跳过 26');
    expect(csvCountSummaryText(allSkipped, en.text, 'preview')).toBe('26 records · Skip 26');

    const appendOnly = csvPreviewCounts(
      makePreview({ count: 26, conflictCount: 24, invalidCells: 24, issuesTotal: 24 })
    );
    expect(appendOnly).toEqual({ total: 26, created: 2, updated: 0, skipped: 24 });
    expect(csvCountSummaryText(appendOnly, zh.text, 'preview')).toBe('26 条记录 · 新增 2 · 跳过 24');

    const zero = csvCountParts({ total: 0, created: 0, updated: 0, skipped: 0 }, zh.text, 'preview');
    expect(zero).toEqual({ total: '0 条记录', items: [] });

    const single = csvCountSummaryText(
      { total: 1, created: 0, updated: 1, skipped: 0 },
      en.text,
      'result'
    );
    expect(single).toBe('1 record · Updated 1');
  });

  it('导入完成后的统计同样按新增、更新、跳过展示并省略零项', () => {
    const zh = makeContext('zh');
    const en = makeContext('en');
    const matched = csvImportCounts({
      total: 8,
      committed: 5,
      createdCount: 3,
      updatedCount: 2,
      skipped: [{ row: 3, reason: 'r' }, { row: 7, reason: 'r' }, { row: 8, reason: 'r' }],
    });
    expect(csvCountSummaryText(matched, zh.text, 'result')).toBe('8 条记录 · 新增 3 · 更新 2 · 跳过 3');
    expect(csvCountSummaryText(matched, en.text, 'result')).toBe('8 records · Added 3 · Updated 2 · Skipped 3');

    const append = csvImportCounts({
      total: 5,
      committed: 4,
      skipped: [{ row: 2, reason: 'r' }],
    });
    expect(csvCountSummaryText(append, zh.text, 'result')).toBe('5 条记录 · 新增 4 · 跳过 1');
  });

  it('未列出问题数取 issuesTotal 减 issues.length，不被同格多原因干扰', () => {
    const preview = makePreview({
      count: 26,
      conflictCount: 26,
      invalidCells: 26,
      issuesTotal: 52,
      issues: Array.from({ length: 20 }, (_, i) => ({
        row: Math.floor(i / 2) + 2,
        column: '编号',
        code: 'unique_conflict',
        reason: 'raw',
      })),
    });
    expect(csvSkippedRowCount(preview)).toBe(26);
    expect(csvUnlistedIssueCount(preview)).toBe(32);
  });
});

describe('skipped flattening and list keys', () => {
  it('skipped[].issues 存在时只遍历 issues，不重复顶层，且同格多原因 key 互异', () => {
    const first: BaseCsvIssue = {
      row: 3,
      column: '编号',
      code: 'unique_conflict',
      reason: 'raw1',
      records: [{ rowId: 'row_secret_1', title: '第一章' }],
    };
    const second: BaseCsvIssue = {
      row: 3,
      column: '编号',
      code: 'unique_conflict',
      reason: 'raw2',
      line: 5,
    };
    const skipped: readonly BaseCsvSkippedRow[] = [
      { row: 2, column: '字数', code: 'invalid_cell', value: '四千', reason: 'raw0' },
      { ...first, reason: 'raw1；raw2', issues: [first, second] },
      { row: 9, reason: 'legacy without column' },
    ];
    const flat = csvSkippedIssues(skipped);
    expect(flat).toHaveLength(4);
    expect(flat[1]).toBe(first);
    expect(flat[2]).toBe(second);
    const keys = flat.map((item, idx) => csvIssueKey(item, idx));
    expect(new Set(keys).size).toBe(4);
  });
});

describe('csvIssueText covers every backend row code without leaking IDs or raw reason', () => {
  const secretId = 'row_internal_9f8e7d';
  const secretConv = 'conv_internal_1a2b3c';

  it('覆盖全部 13 个错误码与无码兜底（中英文）', () => {
    const zh = makeContext('zh', { 字数: '数字', 日期: '日期' });
    const en = makeContext('en', { 字数: 'Number', 日期: 'Date' });

    const cases: readonly {
      name: string;
      issue: BaseCsvSkippedRow;
      zhContains: readonly string[];
      enContains: readonly string[];
    }[] = [
      {
        name: 'invalid_match_value',
        issue: { row: 7, column: '编号', value: '', code: 'invalid_match_value', reason: secretId },
        zhContains: ['第 7 行 · 编号', '编号为空，无法匹配。'],
        enContains: ['Line 7 · 编号', 'is empty and cannot be matched.'],
      },
      {
        name: 'duplicate_match_value',
        issue: {
          row: 3,
          column: '编号',
          value: 'B-003',
          matchValue: 'B-003',
          line: 8,
          code: 'duplicate_match_value',
          reason: secretId,
        },
        zhContains: ['第 3 行 · 编号', '「B-003」与第 8 行重复，请合并后再导入。'],
        enContains: ['Line 3 · 编号', '“B-003” duplicates line 8.'],
      },
      {
        name: 'ambiguous_match with untitled record',
        issue: {
          row: 2,
          column: '编号',
          value: 'B-002',
          code: 'ambiguous_match',
          records: [
            { rowId: secretId, title: '第一章' },
            { rowId: `${secretId}_2`, title: null },
          ],
          reason: `含 ID ${secretId}`,
        },
        zhContains: ['第 2 行 · 编号', '「B-002」对应多条记录：“第一章”、“未命名记录”'],
        enContains: ['Line 2 · 编号', '“B-002” matches multiple records: “第一章”, “Untitled record”'],
      },
      {
        name: 'unique_conflict occupied record',
        issue: {
          row: 2,
          column: '编号',
          value: 'B-001',
          code: 'unique_conflict',
          records: [{ rowId: secretId, title: null }],
          reason: `含 ID ${secretId}`,
        },
        zhContains: ['第 2 行 · 编号', '该值已用于“未命名记录”，此列不允许重复。'],
        enContains: ['Line 2 · 编号', 'Already used by “Untitled record”. This column does not allow duplicates.'],
      },
      {
        name: 'unique_conflict duplicate line',
        issue: { row: 5, column: '编号', value: 'A01', line: 3, code: 'unique_conflict', reason: secretId },
        zhContains: ['第 5 行 · 编号', '与第 3 行的值相同，此列不允许重复。'],
        enContains: ['Line 5 · 编号', 'Same value as line 3. This column does not allow duplicates.'],
      },
      {
        name: 'invalid_cell with column type',
        issue: { row: 9, column: '字数', value: '四千', code: 'invalid_cell', reason: `RAW_${secretId}` },
        zhContains: ['第 9 行 · 字数', '「四千」不符合数字列格式，请修改后再导入。'],
        enContains: ['Line 9 · 字数', '“四千” is not a valid Number value.'],
      },
      {
        name: 'agent_edit_disabled',
        issue: { row: 4, column: '验收', code: 'agent_edit_disabled', reason: secretId },
        zhContains: ['第 4 行 · 验收', '此列不允许 Agent 编辑'],
        enContains: ['Line 4 · 验收', 'Agents cannot edit this column.'],
      },
      {
        name: 'already_claimed named agent + conversation + time',
        issue: {
          row: 3,
          column: '状态',
          code: 'already_claimed',
          records: [{ rowId: secretId, title: '稿件甲' }],
          claim: {
            kind: 'claimed',
            agentLabel: '写作 Agent',
            conversationId: secretConv,
            conversationTitle: '润色第一章',
            at: 1700000000000,
          },
          reason: `RAW ${secretConv} ${secretId}`,
        },
        zhContains: ['第 3 行 · 状态', '“稿件甲”', '写作 Agent（对话“润色第一章”）', 'T-1700000000000'],
        enContains: ['Line 3 · 状态', '“稿件甲”', '写作 Agent in conversation “润色第一章”', 'at-1700000000000'],
      },
      {
        name: 'already_claimed external terminal whose conversation title already starts with its name',
        issue: {
          row: 4,
          column: '状态',
          code: 'already_claimed',
          records: [{ rowId: secretId, title: '稿件乙' }],
          claim: {
            kind: 'claimed',
            agentLabel: '外部终端甲',
            conversationId: secretConv,
            conversationTitle: '外部终端甲 · 2026-01-02 03:04',
            at: null,
          },
          reason: secretConv,
        },
        zhContains: ['对话“外部终端甲 · 2026-01-02 03:04”'],
        enContains: ['conversation “外部终端甲 · 2026-01-02 03:04”'],
      },
      {
        name: 'already_claimed anonymous claimant and untitled record',
        issue: {
          row: 6,
          column: '状态',
          code: 'already_claimed',
          records: [{ rowId: secretId, title: null }],
          claim: {
            kind: 'claimed',
            agentLabel: null,
            conversationId: secretConv,
            conversationTitle: null,
            at: null,
          },
          reason: secretConv,
        },
        zhContains: ['“未命名记录”', '其他对话'],
        enContains: ['“Untitled record”', 'another conversation'],
      },
      {
        name: 'approval_required',
        issue: {
          row: 5,
          column: '状态',
          code: 'approval_required',
          records: [{ rowId: secretId, title: '终稿审核' }],
          reason: secretId,
        },
        zhContains: ['“终稿审核”', '仅用户才能确认完成'],
        enContains: ['“终稿审核”', 'Only a user can mark'],
      },
      {
        name: 'task_action_required',
        issue: {
          row: 4,
          column: '状态',
          code: 'task_action_required',
          records: [{ rowId: secretId, title: '稿件乙' }],
          reason: secretId,
        },
        zhContains: ['“稿件乙”', '任务状态不可清空'],
        enContains: ['“稿件乙”', 'cannot be cleared'],
      },
      {
        name: 'not_claimant',
        issue: {
          row: 8,
          column: '状态',
          code: 'not_claimant',
          records: [{ rowId: secretId, title: '稿件丙' }],
          reason: secretId,
        },
        zhContains: ['“稿件丙”', '另一条执行线持有'],
        enContains: ['“稿件丙”', 'another execution line'],
      },
      {
        name: 'user_interface_required',
        issue: {
          row: 2,
          column: '状态',
          code: 'user_interface_required',
          records: [{ rowId: secretId, title: '稿件甲' }],
          reason: secretId,
        },
        zhContains: ['第 2 行 · 状态', '“稿件甲”', '结束当前领取', '先在表格状态格中确认更改'],
        enContains: ['Line 2 · 状态', '“稿件甲”', 'end its active claim', 'Confirm the change in the table status cell first'],
      },
      {
        name: 'missing_status_option',
        issue: { row: 2, column: '状态', code: 'missing_status_option', reason: secretId },
        zhContains: ['缺少待办类别的选项'],
        enContains: ['has no To Do option'],
      },
      {
        name: 'generated_column_readonly',
        issue: { row: 2, column: '摘要', code: 'generated_column_readonly', reason: secretId },
        zhContains: ['此列为生成列，不支持直接导入'],
        enContains: ['Generated columns cannot be imported directly.'],
      },
      {
        name: 'legacy row without code or column',
        issue: { row: 11, reason: `旧错误含ID ${secretId}` },
        zhContains: ['第 11 行：', '该记录无法导入'],
        enContains: ['Line 11:', 'This record cannot be imported.'],
      },
    ];

    for (const item of cases) {
      const zhText = csvIssueText(item.issue, zh);
      const enText = csvIssueText(item.issue, en);
      for (const expected of item.zhContains) expect(zhText, `${item.name} zh`).toContain(expected);
      for (const expected of item.enContains) expect(enText, `${item.name} en`).toContain(expected);
      expect(zhText, `${item.name} zh leak`).not.toContain(secretId);
      expect(zhText, `${item.name} zh leak conv`).not.toContain(secretConv);
      expect(zhText, `${item.name} zh wording`).not.toContain('方可');
      expect(enText, `${item.name} en leak`).not.toContain(secretId);
      expect(enText, `${item.name} en leak conv`).not.toContain(secretConv);
    }
  });

  it('导入整次失败携带已知行级码时按本地化文案展示，不暴露后端原文', () => {
    const zh = makeContext('zh');
    const en = makeContext('en');
    const failure = {
      committed: 0,
      total: 4,
      code: 'user_interface_required',
      failedRow: 3,
      message: `原始消息 ${secretId}`,
    };
    expect(csvImportFailureText(failure, zh)).toContain('第 3 行：');
    expect(csvImportFailureText(failure, zh)).toContain('结束当前领取');
    expect(csvImportFailureText(failure, zh)).not.toContain(secretId);
    expect(csvImportFailureText(failure, en)).toContain('Line 3:');
    expect(csvImportFailureText(failure, en)).toContain('end its active claim');
  });
});
