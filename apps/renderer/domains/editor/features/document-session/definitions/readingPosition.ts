/** 正文里的一个位置，按所在根块记：文档前面增删了内容，仍能回到同一处。 */
export interface ReadingBlockPoint {
  readonly blockId: string;
  /** 相对根块起点的位置差，超出这一块时截到块尾。 */
  readonly offset: number;
}

/** 离开一篇文档时的阅读位置，回到这篇时恢复。 */
export interface ReadingPosition {
  /** 视口顶端所在的根块，以及视口顶端落在这一块顶端以下多少像素。 */
  readonly topBlockId: string;
  readonly topOffsetPx: number;
  /** 只记录离开时的版次和估高采用的排版条件，不持有旧文档或逐块测量。 */
  readonly placeholder?: {
    readonly height: number;
    readonly layout: string | undefined;
    readonly versionNumber: number;
  };
  readonly selection: {
    readonly type: 'text' | 'node';
    readonly anchor: ReadingBlockPoint;
    readonly head: ReadingBlockPoint;
  } | null;
}
