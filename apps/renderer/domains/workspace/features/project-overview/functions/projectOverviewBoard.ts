import type { ProjectOverviewField } from '@app/schemas';
import type { ProjectOverviewRow } from '../definitions/projectOverview';

export type BoardLaneCategory = NonNullable<ProjectOverviewField['options'][number]['category']>;
export type BoardLaneStage = 'unset' | 'todo' | 'in-progress' | 'review' | 'done' | 'canceled';

const CATEGORY_STAGE: Readonly<Record<BoardLaneCategory, BoardLaneStage>> = {
  todo: 'todo',
  doing: 'in-progress',
  review: 'review',
  done: 'done',
  canceled: 'canceled',
};

const DONE_STAGE_RE = /已完成|完成|已完|已读|归档|通过|已解决|\b(done|complete|completed|finished|closed|resolved|archived|read)\b/i;
const IN_PROGRESS_STAGE_RE = /进行中|处理中|在读|审核中|开发中|草稿|\b(doing|in[ _-]?progress|active|wip|review|working|reading)\b/i;
const TODO_STAGE_RE = /待办|待处理|待读|未开始|计划|\b(todo|backlog|queued|planned|pending|open)\b/i;

function stageFromName(name: string): BoardLaneStage | null {
  const trimmed = name.trim();
  if (DONE_STAGE_RE.test(trimmed)) return 'done';
  if (IN_PROGRESS_STAGE_RE.test(trimmed)) return 'in-progress';
  if (TODO_STAGE_RE.test(trimmed)) return 'todo';
  return null;
}

/**
 * 看板整组列头的阶段图标：先判断字段整体是不是状态字段——任一可选列带类别，
 * 或名称能对上现有状态词。是状态字段才画图标：未填列为中性空圈，有类别的按类别
 * （改名不影响图标），没有类别的先按名称、再按列位置推断；不是状态字段时所有列
 * （包括未填）都没有图标。
 */
export function resolveBoardLaneStages(
  lanes: readonly Pick<ProjectOverviewBoardLane, 'key' | 'name' | 'category'>[],
): readonly (BoardLaneStage | null)[] {
  const selectable = lanes.filter(lane => lane.key !== null);
  const isStatusField = selectable.some(lane => lane.category !== null || stageFromName(lane.name) !== null);
  if (!isStatusField) return lanes.map(() => null);
  const totalSelectable = selectable.length;
  let selectableIndex = 0;
  return lanes.map(lane => {
    if (lane.key === null) return 'unset';
    const index = selectableIndex;
    selectableIndex += 1;
    if (lane.category !== null) return CATEGORY_STAGE[lane.category];
    const stageByName = stageFromName(lane.name);
    if (stageByName !== null) return stageByName;
    if (totalSelectable >= 2) {
      if (index === totalSelectable - 1) return 'done';
      if (index > 0) return 'in-progress';
    }
    return 'todo';
  });
}

export interface ProjectOverviewBoardLane {
  /** 选项 ID；没填的一列为 null。 */
  readonly key: string | null;
  readonly name: string;
  /** 选项类别；没填的一列和没有类别的旧选项为 null。 */
  readonly category: BoardLaneCategory | null;
  readonly rows: readonly ProjectOverviewRow[];
}

/** 看板只能按单选字段分列：拖到哪一列就是把值改成哪个选项，一份文档只在一列里。 */
export function isBoardGroupField(field: ProjectOverviewField): boolean {
  return field.value_type === 'select' && !field.readonly;
}

/**
 * 按单选字段分列，列序同选项顺序，没填的单独一列放最后。标签不带这个字段的文档不在看板里
 * （拖进去也写不了），计入 `excluded`。值指向已删除的选项时算没填。行内顺序沿用传入的排序。
 */
export function groupProjectOverviewBoard(
  rows: readonly ProjectOverviewRow[],
  field: ProjectOverviewField,
  unsetName: string,
  overrides: ReadonlyMap<string, string | null> = new Map(),
): { readonly lanes: readonly ProjectOverviewBoardLane[]; readonly excluded: number } {
  const byOption = new Map<string | null, ProjectOverviewRow[]>([
    ...field.options.map(option => [option.id, []] as [string, ProjectOverviewRow[]]),
    [null, []],
  ]);
  let excluded = 0;
  for (const row of rows) {
    if (!row.fieldIds.includes(field.id)) {
      excluded += 1;
      continue;
    }
    byOption.get(boardCardOptionId(row, field, overrides))?.push(row);
  }
  return {
    lanes: [
      ...field.options.map(option => ({
        key: option.id, name: option.name, category: option.category, rows: byOption.get(option.id) ?? [],
      })),
      { key: null, name: unsetName, category: null, rows: byOption.get(null) ?? [] },
    ],
    excluded,
  };
}

/**
 * 卡片当前落在哪个选项：界面上刚挪过、还没读到新值的以挪动为准（见 useProjectOverviewBoardOverrides）；
 * 值指向已删除的选项时算没填，返回 null。看板分列与预览抽屉里的字段值都按这一条判断，两处不会各说各话。
 */
export function boardCardOptionId(
  row: ProjectOverviewRow,
  field: ProjectOverviewField,
  overrides: ReadonlyMap<string, string | null>,
): string | null {
  const raw = overrides.has(row.documentId) ? overrides.get(row.documentId) : row.fieldValues[field.id];
  return typeof raw === 'string' && field.options.some(option => option.id === raw) ? raw : null;
}

/**
 * 看板“分列”菜单里的字段：可写的单选字段，且本项目至少一份文档的标签带有它
 * （按全部文档判断，不受当前筛选影响）；当前已选中的字段即使没有文档用到也保留，
 * 不自动换掉用户存的设置。
 */
export function availableBoardGroupFields(
  fields: readonly ProjectOverviewField[],
  currentId: string | null,
  rows: readonly ProjectOverviewRow[],
): readonly ProjectOverviewField[] {
  const used = new Set(rows.flatMap(row => row.fieldIds));
  return fields.filter(field => isBoardGroupField(field) && (field.id === currentId || used.has(field.id)));
}

/**
 * 切到看板时按哪个字段分列：当前选的字段仍可分列就沿用；否则先选本项目文档实际用到的
 * 单选字段；都没有时为 null（看板显示空状态）。
 */
export function chooseBoardGroupFieldId(
  groupFields: readonly ProjectOverviewField[],
  currentId: string | null,
  rows: readonly ProjectOverviewRow[],
): string | null {
  const used = new Set(rows.flatMap(row => row.fieldIds));
  return groupFields.find(field => field.id === currentId)?.id
    ?? groupFields.find(field => used.has(field.id))?.id
    ?? null;
}

/** 每一列都没有卡片：看板整体是空的（例如筛选后的文档都没有这个字段）。 */
export function isProjectOverviewBoardEmpty(lanes: readonly ProjectOverviewBoardLane[]): boolean {
  return lanes.every(lane => lane.rows.length === 0);
}

/** 卡片上的其他字段，如“作者 Chen · 2025”：最多两项，跳过分列字段、网址和未勾选。 */
export function boardCardFieldsText(
  row: ProjectOverviewRow,
  fields: readonly ProjectOverviewField[],
  groupBy: string,
  limit = 2,
): string {
  const parts: string[] = [];
  for (const id of row.fieldIds) {
    if (parts.length >= limit) break;
    if (id === groupBy) continue;
    const field = fields.find(candidate => candidate.id === id);
    const value = row.fieldValues[id];
    if (!field || value === undefined || value === null || field.value_type === 'url') continue;
    const option = (optionId: unknown) => field.options.find(candidate => candidate.id === optionId)?.name ?? String(optionId);
    if (field.value_type === 'checkbox') {
      if (value === true) parts.push(field.name);
      continue;
    }
    if (field.value_type === 'select') parts.push(`${field.name} ${option(value)}`);
    else if (Array.isArray(value)) parts.push(`${field.name} ${value.map(option).join('、')}`);
    else parts.push(`${field.name} ${String(value)}`);
  }
  return parts.join(' · ');
}
