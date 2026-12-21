/**
 * 插件向宿主说明项目里的工作项：有多少、各到哪一步、哪些等用户动手。
 *
 * 宿主只负责汇总显示、跳转和转交用户的审核，不知道工作项存在哪、规则是什么；什么算“等用户处理”由插件沿用
 * 自己的规则，宿主不另算一遍。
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
  /** review：等验收；returned：退回给用户，由他本人做。没有执行者的任务不是用户待办，不在这里报告。 */
  readonly cause: 'review' | 'returned';
  /** 最近一次交付或退回写下的说明。 */
  readonly note: string | null;
  /** 从什么时候开始等，Unix 毫秒；用来把等得久的排在前面。 */
  readonly since: number;
  /** 这条记录当前的版本；宿主转交审核时原样带回，插件据此拒绝过期的判断。 */
  readonly revision: number;
  /** 最近一次交付的产出文档，只列仍在本项目里的活动文档。不是等验收的、没有产出的为空。 */
  readonly deliverables: readonly ProjectWorkItemDeliverable[];
}

export interface ProjectWorkItemDeliverable {
  readonly documentId: string;
  readonly title: string;
  readonly documentType: string;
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
      /** 截止日期早于 `today`、还没完成也没取消的。没有截止日期的不算。 */
      readonly overdueCount: number;
      /** `today` 起三天内（含当天）到期、还没完成也没取消的，不含已逾期。 */
      readonly dueSoonCount: number;
      /** `completedSince` 之后变为完成、现在仍是完成的。之后只改别的内容不算。 */
      readonly completedCount: number;
      readonly needs: readonly ProjectWorkItemNeed[];
    };

/** “今天”和“最近”由宿主给，几个插件用同一把尺子。 */
export interface ProjectWorkItemPeriod {
  /** 本机时区的今天，`YYYY-MM-DD`。 */
  readonly today: string;
  /** Unix 毫秒。 */
  readonly completedSince: number;
}

/** 用户在宿主界面里对一条等验收的工作项作出的决定。 */
export type ProjectWorkItemReview = {
  readonly projectId: string;
  readonly documentId: string;
  readonly recordId: string;
  readonly revision: number;
  /** 同一次点击的重试带同一个值，插件据此只处理一次。 */
  readonly requestId: string;
} & ({ readonly action: 'approve' } | { readonly action: 'return'; readonly note: string });

export type ProjectWorkItemReviewResult =
  | { readonly kind: 'done' }
  /** 记录已经变了、不在等验收或不存在；宿主会重新读取，让用户看过再决定。 */
  | { readonly kind: 'changed' }
  /** 这个插件没有这份文档；宿主接着问下一个来源。 */
  | { readonly kind: 'not_found' };

/** 一个用户动作一条，重复处理同一行时仍有各自的身份。只给仍能打开的工作项。 */
export interface HandledProjectWorkItem {
  readonly id: string;
  readonly projectId: string;
  readonly documentId: string;
  readonly recordId: string;
  readonly at: number;
  readonly title: string | null;
  readonly outcome: 'approved' | 'returned' | 'reclaimed' | 'cancelled' | 'completed';
  /** 仅用户本人写下的意见，自动说明不在这里。 */
  readonly note: string | null;
}

/** 贡献它的插件要在清单的 `ownedFileTypes` 给对应类型标 `workItems: true`，否则停用后宿主会当成没有任务。 */
export interface ProjectWorkItemContribution {
  /**
   * 全部给定项目合计，按动作时间倒序读取严格早于 before 的记录。
   * 至少取 limit 条，不足则全部返回。与第 limit 条同一毫秒的动作也要全部返回，避免翻页漏掉批量操作。
   */
  readHandled(
    projectIds: readonly string[], before: number, limit: number
  ): readonly HandledProjectWorkItem[] | Promise<readonly HandledProjectWorkItem[]>;
  /**
   * 一次给出多个项目的结果，每个项目恰好一条。宿主会在界面打开和数据变化时反复调用，只读、不产生写入。
   * 读不出来就抛错，宿主会显示“未读取”；不要用空结果冒充没有。
   */
  read(
    projectIds: readonly string[],
    period: ProjectWorkItemPeriod
  ): readonly ProjectWorkItems[] | Promise<readonly ProjectWorkItems[]>;
  /** 以用户身份审核，规则与插件自己界面上的通过、退回相同。 */
  review(input: ProjectWorkItemReview): ProjectWorkItemReviewResult | Promise<ProjectWorkItemReviewResult>;
}
