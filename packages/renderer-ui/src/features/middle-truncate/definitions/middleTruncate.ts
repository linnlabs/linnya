/** 名称按中间截断时拆出的两段：前段可被省略号截短，尾段始终完整显示。两段按顺序拼接等于原文。 */
export interface MiddleTruncateParts {
  readonly head: string;
  readonly tail: string;
}

export interface MiddleTruncateTextProps {
  /** 完整名称。组件只负责显示，完整文字的悬停提示由调用方按自己的语义给出。 */
  readonly text: string;
}
