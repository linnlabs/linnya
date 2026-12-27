import {
  ACTIVITY_FIELDS, DEFAULT_DISPLAY, NEED_FIELDS, PROJECT_FIELDS, OverviewDisplaySchema,
  type OverviewDisplay, type OverviewPage,
} from '../definitions/overviewDisplay';

export function normalizeOverviewDisplay(saved: unknown): OverviewDisplay {
  const result = OverviewDisplaySchema.safeParse(saved);
  return result.success ? result.data : DEFAULT_DISPLAY;
}

export function initialOverviewPage(display: OverviewDisplay): OverviewPage {
  return display.start === 'last' ? display.last : display.start;
}

/** 启动页、上次看的页和时间线的长短都不属于当前页的显示设置，恢复默认时不动它们。 */
export function hasCustomDisplay(display: OverviewDisplay, page: OverviewPage): boolean {
  if (page === 'inbox') return false;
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
