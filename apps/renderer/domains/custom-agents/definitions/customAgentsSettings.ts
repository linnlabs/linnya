/** “我的 Agent”设置页的身份；导航条目与跨域打开入口共用。 */
export const CUSTOM_AGENTS_SETTINGS_TAB_ID = 'custom-agents';

/** 从别处打开这一页时带的参数。 */
export type CustomAgentsSettingsEntry = {
  /** 列表先按这个项目筛选；null 显示全部。 */
  readonly projectId: string | null;
  /** 直接打开这个 Agent 的编辑页；null 停在列表。 */
  readonly agentId: string | null;
};
