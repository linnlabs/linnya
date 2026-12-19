/**
 * 插件向宿主说明项目里的工作项：有多少、各到哪一步、哪些等用户动手。
 *
 * 宿主只负责汇总显示和跳转，不知道工作项存在哪、规则是什么；什么算“等用户处理”由插件沿用自己的规则，
 * 宿主不另算一遍。
 */
export interface ProjectWorkItemCounts {
  readonly triage: number;
  readonly todo: number;
  readonly doing: number;
  readonly review: number;
  readonly done: number;
  /** 说不清属于哪一步的。各项相加等于未取消的总数；已取消的不计。 */
  readonly uncategorized: number;
}

/** 等用户动手的一项。 */
export interface ProjectWorkItemNeed {
  readonly recordId: string;
  /** 工作项所在的文档；宿主打开它并定位到这条记录。 */
  readonly documentId: string;
  readonly title: string | null;
  /** review：等验收；returned：退回给用户；unclaimed：标着进行中但没有人在做。 */
  readonly cause: 'review' | 'returned' | 'unclaimed';
  /** 最近一次交付或退回写下的说明。 */
  readonly note: string | null;
  /** 从什么时候开始等，Unix 毫秒；用来把等得久的排在前面。 */
  readonly since: number;
}

export type ProjectWorkItems =
  /** 这个项目没有这个插件的工作项来源；与“有来源但一项都没有”不同。 */
  | { readonly projectId: string; readonly state: 'no_source' }
  | {
      readonly projectId: string;
      readonly state: 'ready';
      /** 汇总了几个来源，例如几份文档。 */
      readonly sourceCount: number;
      readonly counts: ProjectWorkItemCounts;
      readonly needs: readonly ProjectWorkItemNeed[];
    };

export interface ProjectWorkItemContribution {
  /**
   * 一次给出多个项目的结果，每个项目恰好一条。宿主会在界面打开和数据变化时反复调用，只读、不产生写入。
   * 读不出来就抛错，宿主会显示“未读取”；不要用空结果冒充没有。
   */
  read(projectIds: readonly string[]): readonly ProjectWorkItems[] | Promise<readonly ProjectWorkItems[]>;
}
