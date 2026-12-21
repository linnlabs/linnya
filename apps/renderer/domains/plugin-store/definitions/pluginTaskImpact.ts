/** 停用任务插件会影响多少内容。由 app 层从总览取数，商店不认识任务来源。 */
export interface PluginTaskImpact {
  readonly tables: number;
  readonly waiting: number;
}

/** 没有任务表时为 null；读不到时抛错。 */
export type ReadPluginTaskImpact = () => Promise<PluginTaskImpact | null>;
