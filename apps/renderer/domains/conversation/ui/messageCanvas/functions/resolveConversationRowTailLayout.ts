export interface ConversationRowTailLayoutInput {
  readonly isTurnEnd: boolean;
  readonly isLastRow: boolean;
  readonly hasAnswerActions: boolean;
  readonly trailingStatusActive: boolean;
  /** 本轮结束后查到改过的文档；没有回答的轮次（停止、失败）也要列出来。 */
  readonly hasRunDocumentChanges?: boolean;
}

export interface ConversationRowTailLayout {
  readonly ownsTailRegion: boolean;
  readonly ownsTrailingStatus: boolean;
  /** 列出本轮改过的文档（尾注与展开的清单）。 */
  readonly ownsRunDocumentChanges: boolean;
}

/**
 * 回答操作与生成等待共享同一块尾部几何；等待状态只能由主画布最后一行拥有。
 * 纯函数让虚拟画布和普通 Subrun 画布保持同一条边界规则。
 *
 * 状态行和改动尾注都占首行左侧。状态行还在（运行已暂停、等回答或等批准）时运行没有结束，
 * 改动尾注是“本轮结束后”的内容，等状态行释放后再出现；两者不同时显示，否则会叠在一起。
 */
export function resolveConversationRowTailLayout(
  input: ConversationRowTailLayoutInput,
): ConversationRowTailLayout {
  const ownsTrailingStatus = input.isTurnEnd
    && input.isLastRow
    && input.trailingStatusActive;
  return {
    ownsTailRegion: input.isTurnEnd
      && (input.hasAnswerActions || ownsTrailingStatus || input.hasRunDocumentChanges === true),
    ownsTrailingStatus,
    ownsRunDocumentChanges: input.isTurnEnd
      && input.hasRunDocumentChanges === true
      && !ownsTrailingStatus,
  };
}
