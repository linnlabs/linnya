import { isRecord } from '@linnya/foundation';
import {
  ACTIVITY_FIELDS, DEFAULT_DISPLAY, NEED_FIELDS, PROJECT_FIELDS, OverviewDisplaySchema,
  type OverviewDisplay, type OverviewPage,
} from '../definitions/overviewDisplay';

const LEGACY_INBOX_PAGE = 'inbox';

export interface InitialOverviewEntry {
  readonly page: OverviewPage;
  /** 旧偏好启动页或“上次页面”落在已合并的 inbox 时为 true，首次进入迁到「等你处理 · 来件」。 */
  readonly filterIncoming: boolean;
  /** 本机存储里仍留着旧值 `inbox` 时为 true，进入总览后顺手回写新结构。 */
  readonly migratedLegacyInbox: boolean;
}

/**
 * 识别旧版独立 `inbox` 偏好并在新枚举解析之前完成迁移，避免旧值被 schema `.catch` 悄悄吃掉，
 * 同时保留项目、工作记录、排序、分组和显示字段偏好。
 */
function migrateLegacyInboxPreference(saved: unknown): {
  readonly sanitized: unknown;
  readonly startWasInbox: boolean;
  readonly lastWasInbox: boolean;
} {
  if (!isRecord(saved)) {
    return { sanitized: saved, startWasInbox: false, lastWasInbox: false };
  }
  const startWasInbox = saved.start === LEGACY_INBOX_PAGE;
  const lastWasInbox = saved.last === LEGACY_INBOX_PAGE;
  if (!startWasInbox && !lastWasInbox) {
    return { sanitized: saved, startWasInbox: false, lastWasInbox: false };
  }
  return {
    sanitized: {
      ...saved,
      ...(startWasInbox ? { start: 'needs' } : {}),
      ...(lastWasInbox ? { last: 'needs' } : {}),
    },
    startWasInbox,
    lastWasInbox,
  };
}

export function normalizeOverviewDisplay(saved: unknown): OverviewDisplay {
  const { sanitized } = migrateLegacyInboxPreference(saved);
  const result = OverviewDisplaySchema.safeParse(sanitized);
  return result.success ? result.data : DEFAULT_DISPLAY;
}

export function initialOverviewPage(display: OverviewDisplay): OverviewPage {
  return display.start === 'last' ? display.last : display.start;
}

/** 在解析新三页枚举之前识别旧 `inbox` 偏好，决定首屏页面与是否默认筛到「来件」。 */
export function resolveInitialOverviewEntry(saved: unknown): InitialOverviewEntry {
  const { sanitized, startWasInbox, lastWasInbox } = migrateLegacyInboxPreference(saved);
  const parsed = OverviewDisplaySchema.safeParse(sanitized);
  const display = parsed.success ? parsed.data : DEFAULT_DISPLAY;
  const rawStart = isRecord(saved) ? saved.start : undefined;
  const filterIncoming = startWasInbox || (rawStart === 'last' && lastWasInbox);
  return {
    page: filterIncoming ? 'needs' : initialOverviewPage(display),
    filterIncoming,
    migratedLegacyInbox: startWasInbox || lastWasInbox,
  };
}

/** 启动页、上次看的页和时间线的长短都不属于当前页的显示设置，恢复默认时不动它们。 */
export function hasCustomDisplay(display: OverviewDisplay, page: OverviewPage): boolean {
  if (page === 'needs') {
    const { sort, group, fields } = display.needs;
    const defaults = DEFAULT_DISPLAY.needs;
    return sort !== defaults.sort || group !== defaults.group
      || NEED_FIELDS.some(key => fields[key] !== defaults.fields[key]);
  }
  if (page === 'activity') {
    const { view, fields } = display.activity;
    const defaults = DEFAULT_DISPLAY.activity;
    return view !== defaults.view || ACTIVITY_FIELDS.some(key => fields[key] !== defaults.fields[key]);
  }
  const { sort, view, fields } = display.projects;
  const defaults = DEFAULT_DISPLAY.projects;
  return sort !== defaults.sort || view !== defaults.view
    || PROJECT_FIELDS.some(key => fields[key] !== defaults.fields[key]);
}
