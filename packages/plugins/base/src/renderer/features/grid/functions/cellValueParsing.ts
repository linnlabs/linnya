import { isRecord } from '@linnya/foundation';
import type { RecurrenceDraft } from '@linnya/renderer-ui';
import {
  isSemanticCalendarDate,
  parseSemanticCalendarDay,
  parseSemanticCheckbox,
  parseSemanticNumber,
  semanticInstantMillis,
  type JsonValue,
} from '@app/schemas';
import {
  SCHEDULED_TASK_HOURLY_INTERVALS,
  ScheduledTaskScheduleSchema,
  type ScheduledTaskSchedule,
} from '@app/schemas/scheduled-tasks';
import type { BaseColumnOption, BaseColumnTypeId } from '@plugin/base/shared';
import type { GridCellParseResult } from '../definitions/cellEditorRegistry';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { GridOptionColor } from './gridColumnMenu';

const LIST_SEPARATOR = /[,，、;；]/;
const LOCAL_DATETIME_PATTERN =
  /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

export interface ParsedRelationTarget {
  readonly kind: 'record' | 'document';
  readonly id: string;
}

export interface ParsedRelationValue {
  readonly kind: 'relation';
  readonly targets: readonly ParsedRelationTarget[];
}

export interface ParsedAssetsValue {
  readonly kind: 'assets';
  readonly assetIds: readonly string[];
  readonly selectedAssetId: string | null;
}

export type ParsedActorIdentity =
  | { readonly kind: 'user' | 'agent'; readonly id: string }
  | { readonly kind: 'external' };

export interface ParsedActorValue {
  readonly kind: 'actor';
  readonly actor: ParsedActorIdentity;
}

export type BaseRecurrenceHourlyInterval = (typeof SCHEDULED_TASK_HOURLY_INTERVALS)[number];
export type BaseRecurrenceDraft = RecurrenceDraft<BaseRecurrenceHourlyInterval>;

export interface RelationDisplayChip {
  readonly label: string;
  readonly inTrash: boolean;
}

export interface OptionColorTokenPair {
  readonly bg: string;
  readonly text: string;
  readonly dot: string;
}

const OPTION_COLOR_TOKENS: Readonly<Record<GridOptionColor, OptionColorTokenPair>> = {
  gray: {
    bg: 'var(--block-bg-gray, var(--base-option-bg-gray))',
    text: 'var(--block-text-gray, var(--base-option-text-gray))',
    dot: 'var(--block-text-gray, var(--base-option-text-gray))',
  },
  slate: {
    bg: 'var(--block-bg-slate, var(--base-option-bg-slate))',
    text: 'var(--block-text-slate, var(--base-option-text-slate))',
    dot: 'var(--block-text-slate, var(--base-option-text-slate))',
  },
  brown: {
    bg: 'var(--block-bg-brown, var(--base-option-bg-brown))',
    text: 'var(--block-text-brown, var(--base-option-text-brown))',
    dot: 'var(--block-text-brown, var(--base-option-text-brown))',
  },
  orange: {
    bg: 'var(--block-bg-orange, var(--base-option-bg-orange))',
    text: 'var(--block-text-orange, var(--base-option-text-orange))',
    dot: 'var(--block-text-orange, var(--base-option-text-orange))',
  },
  yellow: {
    bg: 'var(--block-bg-yellow, var(--base-option-bg-yellow))',
    text: 'var(--block-text-yellow, var(--base-option-text-yellow))',
    dot: 'var(--block-text-yellow, var(--base-option-text-yellow))',
  },
  green: {
    bg: 'var(--block-bg-green, var(--base-option-bg-green))',
    text: 'var(--block-text-green, var(--base-option-text-green))',
    dot: 'var(--block-text-green, var(--base-option-text-green))',
  },
  mint: {
    bg: 'var(--block-bg-mint, var(--base-option-bg-mint))',
    text: 'var(--block-text-mint, var(--base-option-text-mint))',
    dot: 'var(--block-text-mint, var(--base-option-text-mint))',
  },
  teal: {
    bg: 'var(--block-bg-teal, var(--base-option-bg-teal))',
    text: 'var(--block-text-teal, var(--base-option-text-teal))',
    dot: 'var(--block-text-teal, var(--base-option-text-teal))',
  },
  lime: {
    bg: 'var(--block-bg-lime, var(--base-option-bg-lime))',
    text: 'var(--block-text-lime, var(--base-option-text-lime))',
    dot: 'var(--block-text-lime, var(--base-option-text-lime))',
  },
  blue: {
    bg: 'var(--block-bg-blue, var(--base-option-bg-blue))',
    text: 'var(--block-text-blue, var(--base-option-text-blue))',
    dot: 'var(--block-text-blue, var(--base-option-text-blue))',
  },
  indigo: {
    bg: 'var(--block-bg-indigo, var(--base-option-bg-indigo))',
    text: 'var(--block-text-indigo, var(--base-option-text-indigo))',
    dot: 'var(--block-text-indigo, var(--base-option-text-indigo))',
  },
  purple: {
    bg: 'var(--block-bg-purple, var(--base-option-bg-purple))',
    text: 'var(--block-text-purple, var(--base-option-text-purple))',
    dot: 'var(--block-text-purple, var(--base-option-text-purple))',
  },
  pink: {
    bg: 'var(--block-bg-pink, var(--base-option-bg-pink))',
    text: 'var(--block-text-pink, var(--base-option-text-pink))',
    dot: 'var(--block-text-pink, var(--base-option-text-pink))',
  },
  red: {
    bg: 'var(--block-bg-red, var(--base-option-bg-red))',
    text: 'var(--block-text-red, var(--base-option-text-red))',
    dot: 'var(--block-text-red, var(--base-option-text-red))',
  },
  crimson: {
    bg: 'var(--block-bg-crimson, var(--base-option-bg-crimson))',
    text: 'var(--block-text-crimson, var(--base-option-text-crimson))',
    dot: 'var(--block-text-crimson, var(--base-option-text-crimson))',
  },
};

export function resolveOptionColorTokens(
  color: BaseColumnOption['color']
): OptionColorTokenPair {
  if (color && Object.prototype.hasOwnProperty.call(OPTION_COLOR_TOKENS, color)) {
    return OPTION_COLOR_TOKENS[color];
  }
  return OPTION_COLOR_TOKENS.gray;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatTimezoneOffset(offsetMinutesWest: number): string {
  const eastMinutes = -offsetMinutesWest;
  const sign = eastMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(eastMinutes);
  return `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}

/** 将本地 Date 格式化为带时区偏移的 ISO 时刻（通过 `semanticInstantMillis` 校验）。 */
export function formatLocalIsoInstant(date: Date): string {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const mm = pad2(date.getMinutes());
  const ss = pad2(date.getSeconds());
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}${formatTimezoneOffset(date.getTimezoneOffset())}`;
}

export function formatCalendarDateFromDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseCalendarDateToLocalDate(value: string | null | undefined): Date | null {
  if (!value || !isSemanticCalendarDate(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function parseInstantToLocalDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const ms = semanticInstantMillis(value);
  if (ms === null) return null;
  return new Date(ms);
}

export function formatDateTimeDisplay(value: JsonValue | undefined): string {
  if (typeof value !== 'string' || value.length === 0) return '';
  const ms = semanticInstantMillis(value);
  if (ms === null) return value;
  const d = new Date(ms);
  return `${formatCalendarDateFromDate(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 使用 `@app/schemas` 的 `parseSemanticNumber` 校验数字（支持千分位与安全整数/精度检查）。 */
export function parseNumberCellInput(draft: string): GridCellParseResult {
  const trimmed = draft.trim();
  if (trimmed === '') return { ok: true, value: null };
  const parsed = parseSemanticNumber(trimmed);
  if (parsed === undefined) {
    return { ok: false, message: 'base.grid.invalidNumber' };
  }
  return { ok: true, value: parsed };
}

/** 使用 `@app/schemas` 的 `parseSemanticCalendarDay` 与 `semanticInstantMillis` 解析日期。 */
export function parseDateCellInput(draft: string): GridCellParseResult {
  const trimmed = draft.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (semanticInstantMillis(trimmed) !== null) {
    return { ok: true, value: trimmed.slice(0, 10) };
  }
  const day = parseSemanticCalendarDay(trimmed);
  if (!day) {
    return { ok: false, message: 'base.grid.validation.invalidDate' };
  }
  return { ok: true, value: day };
}

/**
 * 解析日期时间：
 * 1. 已是带时区偏移的 ISO 时刻（`semanticInstantMillis` 合法）则原样保留；
 * 2. 支持 `YYYY-MM-DD HH:mm[:ss]`（含 `/`、`.`、`年月日`）并附带当地时区偏移；
 * 3. 纯日期（`parseSemanticCalendarDay` 合法）按当地零点附带时区偏移（与 `convertSemanticValue` 一致）。
 */
export function parseDateTimeCellInput(draft: string): GridCellParseResult {
  const trimmed = draft.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (semanticInstantMillis(trimmed) !== null) {
    return { ok: true, value: trimmed };
  }
  const dtMatch = LOCAL_DATETIME_PATTERN.exec(trimmed);
  if (dtMatch) {
    const day = `${dtMatch[1]}-${dtMatch[2].padStart(2, '0')}-${dtMatch[3].padStart(2, '0')}`;
    const hour = Number(dtMatch[4]);
    const minute = Number(dtMatch[5]);
    const second = dtMatch[6] !== undefined ? Number(dtMatch[6]) : 0;
    const msPart = dtMatch[7] !== undefined ? `.${dtMatch[7]}` : '';
    if (!isSemanticCalendarDate(day) || hour > 23 || minute > 59 || second > 59) {
      return { ok: false, message: 'base.grid.validation.invalidDateTime' };
    }
    const localDate = new Date(`${day}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}`);
    const iso = `${day}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}${msPart}${formatTimezoneOffset(localDate.getTimezoneOffset())}`;
    if (semanticInstantMillis(iso) !== null) {
      return { ok: true, value: iso };
    }
  }
  const onlyDay = parseSemanticCalendarDay(trimmed);
  if (onlyDay) {
    const localMidnight = new Date(`${onlyDay}T00:00:00`);
    const iso = `${onlyDay}T00:00:00${formatTimezoneOffset(localMidnight.getTimezoneOffset())}`;
    if (semanticInstantMillis(iso) !== null) {
      return { ok: true, value: iso };
    }
  }
  return { ok: false, message: 'base.grid.validation.invalidDateTime' };
}

/** 使用 `@app/schemas` 的 `parseSemanticCheckbox` 解析勾选值。 */
export function parseCheckboxCellInput(draft: string): GridCellParseResult {
  const trimmed = draft.trim();
  if (trimmed === '') return { ok: true, value: null };
  const parsed = parseSemanticCheckbox(trimmed);
  if (parsed === undefined) {
    return { ok: false, message: 'base.grid.validation.invalidCheckbox' };
  }
  return { ok: true, value: parsed };
}

/** 与后端 `scalarColumns.url` 一致：要求带协议且通过 `URL.canParse`。 */
export function parseUrlCellInput(draft: string): GridCellParseResult {
  const trimmed = draft.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (!URL.canParse(trimmed)) {
    return { ok: false, message: 'base.grid.validation.invalidUrl' };
  }
  return { ok: true, value: trimmed };
}

/** 只对 http/https/mailto 链接渲染可点击跳转，避免 javascript: 等危险协议执行。 */
export function isSafeClickableUrl(value: JsonValue | undefined): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

function foldOptionKey(text: string): string {
  return text.normalize('NFKC').trim().toLowerCase();
}

export function findOptionByIdOrName(
  options: readonly BaseColumnOption[] | undefined,
  token: string
): BaseColumnOption | undefined {
  if (!options || options.length === 0) return undefined;
  const trimmed = token.trim();
  const byId = options.find(opt => opt.id !== undefined && opt.id === trimmed);
  if (byId) return byId;
  const folded = foldOptionKey(trimmed);
  return options.find(opt => foldOptionKey(opt.name) === folded);
}

export function parseSelectCellInput(
  draft: string,
  options: readonly BaseColumnOption[] | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate
): GridCellParseResult {
  const trimmed = draft.trim();
  if (trimmed === '') return { ok: true, value: null };
  const matched = findOptionByIdOrName(options, trimmed);
  if (!matched || !matched.id) {
    return {
      ok: false,
      message: formatGridMessage(translate, 'base.grid.validation.invalidOption', {
        value: trimmed,
      }),
    };
  }
  return { ok: true, value: matched.id };
}

export function parseMultiSelectCellInput(
  draft: string,
  options: readonly BaseColumnOption[] | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate
): GridCellParseResult {
  const trimmed = draft.trim();
  if (trimmed === '') return { ok: true, value: null };
  const tokens = trimmed
    .split(LIST_SEPARATOR)
    .map(item => item.trim())
    .filter(Boolean);
  if (tokens.length === 0) return { ok: true, value: null };
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const matched = findOptionByIdOrName(options, token);
    if (!matched || !matched.id) {
      return {
        ok: false,
        message: formatGridMessage(translate, 'base.grid.validation.invalidOption', {
          value: token,
        }),
      };
    }
    if (!seen.has(matched.id)) {
      seen.add(matched.id);
      ids.push(matched.id);
    }
  }
  return { ok: true, value: ids };
}

const STRUCTURED_COLUMN_TYPES: ReadonlySet<BaseColumnTypeId> = new Set([
  'relation',
  'image',
  'assignee',
  'recurrence',
]);

export function isStructuredColumnType(typeId: BaseColumnTypeId): boolean {
  return STRUCTURED_COLUMN_TYPES.has(typeId);
}

export function parseStructuredPasteInput(draft: string): GridCellParseResult {
  if (draft.trim() === '') return { ok: true, value: null };
  return { ok: false, message: 'base.grid.validation.structuredPasteUnsupported' };
}

// ---------- 结构化值安全解包与纯操作 ----------

export function parseRelationValue(value: JsonValue | undefined): ParsedRelationValue | null {
  if (!isRecord(value) || value.kind !== 'relation' || !Array.isArray(value.targets)) {
    return null;
  }
  const targets: ParsedRelationTarget[] = [];
  for (const item of value.targets) {
    if (
      isRecord(item) &&
      (item.kind === 'record' || item.kind === 'document') &&
      typeof item.id === 'string' &&
      item.id.length > 0
    ) {
      targets.push({ kind: item.kind, id: item.id });
    }
  }
  return { kind: 'relation', targets };
}

export function buildRelationJsonValue(
  targets: readonly ParsedRelationTarget[]
): JsonValue {
  if (targets.length === 0) return null;
  return {
    kind: 'relation',
    targets: targets.map(t => ({ kind: t.kind, id: t.id })),
  };
}

/** 解析宿主 `presentation[colId].text` 里的关系显示项，识别“已移入回收站”等状态。 */
export function splitRelationPresentationItems(
  presentationText: string | undefined,
  fallbackTargets: readonly ParsedRelationTarget[]
): readonly RelationDisplayChip[] {
  if (presentationText && presentationText.trim().length > 0) {
    return presentationText
      .split('、')
      .map(raw => raw.trim())
      .filter(Boolean)
      .map(label => ({
        label,
        inTrash: label.includes('已移入回收站') || label.includes('目标已删除'),
      }));
  }
  return fallbackTargets.map(target => ({ label: target.id, inTrash: false }));
}

export function parseAssetsValue(value: JsonValue | undefined): ParsedAssetsValue | null {
  if (!isRecord(value) || value.kind !== 'assets' || !Array.isArray(value.assetIds)) {
    return null;
  }
  const assetIds = value.assetIds.filter(
    (item): item is string => typeof item === 'string' && item.length > 0
  );
  const selectedAssetId =
    typeof value.selectedAssetId === 'string' && assetIds.includes(value.selectedAssetId)
      ? value.selectedAssetId
      : null;
  return { kind: 'assets', assetIds, selectedAssetId };
}

export function removeAssetFromValue(
  current: ParsedAssetsValue | null,
  assetId: string
): JsonValue {
  if (!current) return null;
  const remaining = current.assetIds.filter(id => id !== assetId);
  if (remaining.length === 0) return null;
  const selectedAssetId =
    current.selectedAssetId === assetId ? remaining[0] : current.selectedAssetId;
  return { kind: 'assets', assetIds: remaining, selectedAssetId };
}

export function selectAssetInValue(
  current: ParsedAssetsValue | null,
  assetId: string
): JsonValue {
  if (!current || !current.assetIds.includes(assetId)) return null;
  return { kind: 'assets', assetIds: [...current.assetIds], selectedAssetId: assetId };
}

/**
 * 向图片格追加候选资产：去重并保留既有选中封面；空格首次加图时默认选中第一张。
 */
export function appendAssetsToValue(
  current: ParsedAssetsValue | null,
  assetIdsToAdd: readonly string[]
): JsonValue | null {
  const existing = current?.assetIds ?? [];
  const merged = [...existing];
  for (const rawId of assetIdsToAdd) {
    const id = rawId.trim();
    if (!id || merged.includes(id)) continue;
    merged.push(id);
  }
  if (merged.length === 0) return null;
  const preservedSelected =
    current?.selectedAssetId && merged.includes(current.selectedAssetId)
      ? current.selectedAssetId
      : merged[0];
  return { kind: 'assets', assetIds: merged, selectedAssetId: preservedSelected };
}

export function parseActorValue(value: JsonValue | undefined): ParsedActorValue | null {
  if (!isRecord(value) || value.kind !== 'actor' || !isRecord(value.actor)) return null;
  const actor = value.actor;
  if (actor.kind === 'external') {
    return { kind: 'actor', actor: { kind: 'external' } };
  }
  if (
    (actor.kind === 'user' || actor.kind === 'agent') &&
    typeof actor.id === 'string' &&
    actor.id.length > 0
  ) {
    return { kind: 'actor', actor: { kind: actor.kind, id: actor.id } };
  }
  return null;
}

export function buildActorJsonValue(actor: ParsedActorIdentity | null): JsonValue {
  if (!actor) return null;
  return actor.kind === 'external'
    ? { kind: 'actor', actor: { kind: 'external' } }
    : { kind: 'actor', actor: { kind: actor.kind, id: actor.id } };
}

export function actorIdentityKey(actor: ParsedActorIdentity | null): string {
  if (!actor) return '';
  return actor.kind === 'external' ? 'external' : `${actor.kind}:${actor.id}`;
}

function createDefaultRecurrenceDraft(now: Date): BaseRecurrenceDraft {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const isoToday = ((now.getDay() + 6) % 7) + 1;
  return {
    kind: 'daily',
    date: formatCalendarDateFromDate(tomorrow),
    time: '09:00',
    everyHours: 1,
    minute: 0,
    weekdays: [isoToday],
    monthDay: 1,
    expression: '0 9 * * 1-5',
  };
}

function scheduleToRecurrenceDraft(
  schedule: ScheduledTaskSchedule,
  now: Date
): BaseRecurrenceDraft {
  const base = createDefaultRecurrenceDraft(now);
  switch (schedule.kind) {
    case 'once':
      return { ...base, kind: 'once', date: schedule.date, time: schedule.time };
    case 'hourly':
      return {
        ...base,
        kind: 'hourly',
        everyHours: schedule.every_hours,
        minute: schedule.minute,
      };
    case 'daily':
    case 'weekdays':
      return { ...base, kind: schedule.kind, time: schedule.time };
    case 'weekly':
      return { ...base, kind: 'weekly', weekdays: [...schedule.weekdays], time: schedule.time };
    case 'monthly':
      return { ...base, kind: 'monthly', monthDay: schedule.day, time: schedule.time };
    case 'cron':
      return { ...base, kind: 'cron', expression: schedule.expression };
  }
}

/** 将周期列 JSON 值解码为 `@linnya/renderer-ui` `RecurrenceFields` 受控草稿。 */
export function extractRecurrenceDraft(
  value: JsonValue | undefined,
  now: Date = new Date()
): BaseRecurrenceDraft {
  if (!isRecord(value) || value.kind !== 'schedule' || !value.schedule) {
    return createDefaultRecurrenceDraft(now);
  }
  const parsed = ScheduledTaskScheduleSchema.safeParse(value.schedule);
  if (!parsed.success) return createDefaultRecurrenceDraft(now);
  return scheduleToRecurrenceDraft(parsed.data, now);
}

/** 将 `RecurrenceFields` 草稿转换为周期列标准 JSON 值。 */
export function buildScheduleValueFromRecurrenceDraft(draft: BaseRecurrenceDraft): JsonValue {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(draft.time) ? draft.time : '09:00';
  let schedule: ScheduledTaskSchedule;
  switch (draft.kind) {
    case 'once':
      schedule = {
        kind: 'once',
        date: isSemanticCalendarDate(draft.date)
          ? draft.date
          : formatCalendarDateFromDate(new Date()),
        time,
      };
      break;
    case 'hourly':
      schedule = {
        kind: 'hourly',
        every_hours: SCHEDULED_TASK_HOURLY_INTERVALS.includes(draft.everyHours)
          ? draft.everyHours
          : 1,
        minute: Math.min(59, Math.max(0, Math.floor(draft.minute))),
      };
      break;
    case 'daily':
      schedule = { kind: 'daily', time };
      break;
    case 'weekdays':
      schedule = { kind: 'weekdays', time };
      break;
    case 'weekly': {
      const sorted = Array.from(new Set(draft.weekdays.filter(d => d >= 1 && d <= 7))).sort(
        (a, b) => a - b
      );
      schedule = { kind: 'weekly', weekdays: sorted.length > 0 ? sorted : [1], time };
      break;
    }
    case 'monthly':
      schedule = { kind: 'monthly', day: draft.monthDay, time };
      break;
    case 'cron': {
      const expr = draft.expression.trim().replace(/\s+/gu, ' ');
      schedule = { kind: 'cron', expression: expr || '0 9 * * 1-5' };
      break;
    }
  }
  return { kind: 'schedule', schedule, nextAt: null };
}
