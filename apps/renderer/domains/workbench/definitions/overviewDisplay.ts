import { z } from 'zod';

/** 页签和启动页选项共用这份顺序，只登记已经能打开的页面（合并来件后保留三页）。 */
export const OVERVIEW_PAGES = ['needs', 'projects', 'activity'] as const;
export const START_PAGES = [...OVERVIEW_PAGES, 'last'] as const;
export const NEED_SORTS = ['priority', 'oldest', 'newest'] as const;
export const NEED_GROUPS = ['none', 'project', 'kind'] as const;
export const PROJECT_SORTS = ['risk', 'recent', 'due', 'name'] as const;
export const PROJECT_VIEWS = ['list', 'cards'] as const;
export const ACTIVITY_VIEWS = ['timeline', 'log'] as const;
/** 时间线一屏看多长。清单一直往前读，没有这一项。 */
export const ACTIVITY_SCALES = ['day', 'week', 'month', 'year'] as const;
export const ACTIVITY_FIELDS = ['step', 'outputs', 'ended'] as const;
export const NEED_FIELDS = ['note', 'project', 'kind', 'wait'] as const;
export const PROJECT_FIELDS = ['headline', 'count', 'due', 'updated', 'running', 'needs'] as const;

// 每个选项分别校验。升级时认不出的排序回到默认，用户选过的其他列仍然保留。
const needFields = z.object({
  note: z.boolean().catch(true),
  project: z.boolean().catch(true),
  kind: z.boolean().catch(true),
  wait: z.boolean().catch(true),
});
const needs = z.object({
  sort: z.enum(NEED_SORTS).catch('priority'),
  group: z.enum(NEED_GROUPS).catch('none'),
  fields: needFields.catch(() => needFields.parse({})),
});
const projectFields = z.object({
  headline: z.boolean().catch(true),
  count: z.boolean().catch(true),
  due: z.boolean().catch(true),
  updated: z.boolean().catch(false),
  running: z.boolean().catch(false),
  needs: z.boolean().catch(false),
});
const projects = z.object({
  view: z.enum(PROJECT_VIEWS).catch('list'),
  sort: z.enum(PROJECT_SORTS).catch('risk'),
  fields: projectFields.catch(() => projectFields.parse({})),
});
const activityFields = z.object({
  step: z.boolean().catch(true),
  outputs: z.boolean().catch(true),
  ended: z.boolean().catch(true),
});
const activity = z.object({
  view: z.enum(ACTIVITY_VIEWS).catch('timeline'),
  fields: activityFields.catch(() => activityFields.parse({})),
});

export const OverviewDisplaySchema = z.object({
  start: z.enum(START_PAGES).catch('needs'),
  last: z.enum(OVERVIEW_PAGES).catch('needs'),
  scale: z.enum(ACTIVITY_SCALES).catch('day'),
  needs: needs.catch(() => needs.parse({ fields: {} })),
  activity: activity.catch(() => activity.parse({ fields: {} })),
  projects: projects.catch(() => projects.parse({ fields: {} })),
});
export type OverviewDisplay = z.infer<typeof OverviewDisplaySchema>;
export type OverviewPage = typeof OVERVIEW_PAGES[number];
export type ActivityScale = typeof ACTIVITY_SCALES[number];
export const DEFAULT_DISPLAY = OverviewDisplaySchema.parse({});
