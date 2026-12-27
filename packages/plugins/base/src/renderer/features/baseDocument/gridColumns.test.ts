import { describe, expect, it } from 'vitest';
import { layoutSchema, type BaseLayout } from '../../../shared/features/baseDocument/layout';
import type { BaseView } from '../../../shared/definitions/view';
import { BASE_GRID_DEFAULT_COLUMN_WIDTH } from '../grid';
import { gridColumns } from './gridColumns';

/**
 * 列宽：视图里存了宽度就照用；没存的按类型和当前显示格式推导，不写进视图，所以换格式会跟着变，
 * 用户拖过的列换格式不动。内容短的类型可以比默认窄，但列头要放得下图标、列名和菜单按钮。
 */
function layout(columns: BaseLayout['columns'], view: Partial<BaseView>): { layout: BaseLayout; view: BaseView } {
  const parsed = layoutSchema.parse({
    formatVersion: 2,
    revision: 1,
    columns,
    views: [
      {
        id: 'v1',
        name: '表格',
        type: 'grid',
        visibleColumns: columns.map(c => ({ columnId: c.columnId })),
        filter: { kind: 'all', terms: [] },
        order: { hasSort: false, sorts: [] },
        group: null,
        rowHeight: 36,
        ...view,
      },
    ],
  });
  return { layout: parsed, view: parsed.views[0] };
}

function widths(input: { layout: BaseLayout; view: BaseView }) {
  const { columns, hiddenColumns } = gridColumns(
    input.layout,
    input.layout.columns.filter(c => input.view.visibleColumns.some(v => v.columnId === c.columnId)),
    input.view
  );
  return Object.fromEntries(
    [...columns, ...hiddenColumns].map(c => [c.id, { width: c.width, stored: c.storedWidth }])
  );
}

describe('grid column widths', () => {
  it('widens a column without a saved width when its format gets longer, and keeps a dragged width', () => {
    const columns = (timeFormat: '24h' | '12h'): BaseLayout['columns'] => [
      { columnId: 'title', type: 'text', label: '标题' },
      { columnId: 'due', type: 'datetime', label: '截止', settings: { dateFormat: 'long', timeFormat } },
      { columnId: 'start', type: 'datetime', label: '开始', settings: { dateFormat: 'long', timeFormat } },
    ];
    const visibleColumns = [{ columnId: 'title' }, { columnId: 'due' }, { columnId: 'start', width: 150 }];

    const before = widths(layout(columns('24h'), { visibleColumns }));
    const after = widths(layout(columns('12h'), { visibleColumns }));

    expect(before.title).toEqual({ width: BASE_GRID_DEFAULT_COLUMN_WIDTH, stored: undefined });
    // “2026年12月28日 下午 12:30”在 13px 字体下要 189：选 12 小时后这一列跟着变宽，放得下。
    expect(before.due.width).toBeGreaterThan(BASE_GRID_DEFAULT_COLUMN_WIDTH);
    expect(after.due.width).toBeGreaterThanOrEqual(189);
    expect(after.due.stored).toBeUndefined();
    // 用户拖成 150 的列，换格式也不动。
    expect(before.start).toEqual({ width: 150, stored: 150 });
    expect(after.start).toEqual({ width: 150, stored: 150 });
  });

  it('derives widths from each format that changes how long the cell text is', () => {
    const result = widths(
      layout(
        [
          { columnId: 'title', type: 'text', label: '标题' },
          { columnId: 'plainNumber', type: 'number', label: '数量' },
          {
            columnId: 'hours',
            type: 'number',
            label: '工时',
            settings: { prefix: '约 ', suffix: ' 小时', decimalPlaces: 2, useGrouping: true },
          },
          { columnId: 'rating5', type: 'rating', label: '评分' },
          { columnId: 'rating10', type: 'rating', label: '满意度', settings: { ratingMax: 10 } },
          { columnId: 'rule', type: 'recurrence', label: '周期' },
          { columnId: 'fullUrl', type: 'url', label: '链接' },
          { columnId: 'domain', type: 'url', label: '站点', settings: { urlDisplay: 'domain' } },
        ],
        {}
      )
    );
    // “约 12,345,678.00 小时”在 13px 字体下约 133，连格子内边距要 154。
    expect(result.hours.width).toBeGreaterThanOrEqual(154);
    expect(result.plainNumber.width).toBe(BASE_GRID_DEFAULT_COLUMN_WIDTH);
    // 评分每个图标占 18：5 颗 108、10 颗 198。
    expect(result.rating5.width).toBe(108);
    expect(result.rating10.width).toBe(198);
    // “每周一、三、五 09:00”连周期图标要 173。
    expect(result.rule.width).toBeGreaterThanOrEqual(173);
    expect(result.fullUrl.width).toBeGreaterThan(result.domain.width);
  });

  it('makes short columns narrower than the default but leaves room for the header icon, name and menu', () => {
    const result = widths(
      layout(
        [
          { columnId: 'title', type: 'text', label: '标题' },
          { columnId: 'done', type: 'checkbox', label: '完成' },
          { columnId: 'checkboxEn', type: 'checkbox', label: 'Checkbox' },
          { columnId: 'serial', type: 'autonumber', label: '自动编号', settings: { prefix: 'HT-', digits: 4 } },
          { columnId: 'longSerial', type: 'autonumber', label: '编号', settings: { prefix: 'TASK-', digits: 8 } },
          { columnId: 'ratio', type: 'percent', label: '完成率' },
          { columnId: 'longName', type: 'checkbox', label: '这一列的名字特别特别长' },
        ],
        {}
      )
    );
    // 列头实测：内边距、图标、间距和菜单按钮共 62，再加列名（“完成”24、“Checkbox”58、“自动编号”48）。
    expect(result.done.width).toBeLessThan(BASE_GRID_DEFAULT_COLUMN_WIDTH);
    expect(result.done.width).toBeGreaterThanOrEqual(62 + 24);
    expect(result.checkboxEn.width).toBeGreaterThanOrEqual(62 + 58);
    expect(result.serial.width).toBeGreaterThanOrEqual(62 + 48);
    expect(result.serial.width).toBeLessThan(BASE_GRID_DEFAULT_COLUMN_WIDTH);
    // “TASK-00000012”要 121。
    expect(result.longSerial.width).toBeGreaterThanOrEqual(121);
    expect(result.ratio.width).toBeLessThan(BASE_GRID_DEFAULT_COLUMN_WIDTH);
    // 列名再长也只撑到默认宽。
    expect(result.longName.width).toBe(BASE_GRID_DEFAULT_COLUMN_WIDTH);
  });

  it('restores a hidden column at the width saved when it was hidden', () => {
    const result = widths(
      layout(
        [
          { columnId: 'title', type: 'text', label: '标题' },
          { columnId: 'note', type: 'text', label: '备注' },
          { columnId: 'phone', type: 'phone', label: '电话' },
        ],
        {
          visibleColumns: [{ columnId: 'title' }],
          columnSlots: [{ columnId: 'title' }, { columnId: 'note', width: 260 }, { columnId: 'phone' }],
        }
      )
    );
    expect(result.note).toEqual({ width: 260, stored: 260 });
    expect(result.phone.stored).toBeUndefined();
  });
});

describe('grid column option projection', () => {
  it('maps task status triage markers to the triage category once for every display surface', () => {
    const { layout: parsed } = layout(
      [
        { columnId: 'title', type: 'text', label: '标题' },
        {
          columnId: 'status',
          type: 'status',
          label: '任务状态',
          taskRole: 'status',
          unclaimableOptionIds: ['triage'],
          options: [
            { id: 'triage', name: '待分诊', category: 'todo', color: 'gray' },
            { id: 'todo', name: '待办', category: 'todo', color: 'blue' },
            { id: 'doing', name: '进行中', category: 'doing', color: 'orange' },
          ],
        },
        {
          columnId: 'plain',
          type: 'status',
          label: '阶段',
          options: [{ id: 'a', name: '阶段一', category: 'todo', color: 'gray' }],
        },
      ],
      {}
    );
    const projected = gridColumns(parsed, parsed.columns).columns;
    const status = projected.find(column => column.id === 'status')!;
    expect(status.options?.map(option => [option.name, option.category])).toEqual([
      ['待分诊', 'triage'],
      ['待办', 'todo'],
      ['进行中', 'doing'],
    ]);
    expect(status.unclaimableOptionIds).toEqual(['triage']);
    expect(projected.find(column => column.id === 'plain')?.options?.[0]?.category).toBe('todo');
  });

  it('projects ingestSource independently from agentLock and without forcing column readonly', () => {
    const { layout: parsed } = layout(
      [
        { columnId: 'title', type: 'text', label: '商品名称' },
        {
          columnId: 'stock',
          type: 'number',
          label: '实时库存',
          ingestSource: {
            sourceId: 'src_wms',
            sourceLabel: '仓库同步',
            locked: true,
            active: true,
          },
        },
        {
          columnId: 'cost',
          type: 'number',
          label: '成本价',
          agentEditable: false,
          ingestSource: {
            sourceId: 'src_wms',
            sourceLabel: '仓库同步',
            locked: false,
            active: false,
          },
        },
      ],
      {}
    );
    const projected = gridColumns(parsed, parsed.columns).columns;
    const stock = projected.find(col => col.id === 'stock');
    const cost = projected.find(col => col.id === 'cost');
    expect(stock?.ingestSource).toEqual({
      sourceId: 'src_wms',
      sourceLabel: '仓库同步',
      locked: true,
      active: true,
    });
    expect(stock?.readonly).toBeUndefined();
    expect(stock?.agentLock).toBeUndefined();
    expect(cost?.agentLock).toBe('setting');
    expect(cost?.ingestSource).toEqual({
      sourceId: 'src_wms',
      sourceLabel: '仓库同步',
      locked: false,
      active: false,
    });
  });
});
