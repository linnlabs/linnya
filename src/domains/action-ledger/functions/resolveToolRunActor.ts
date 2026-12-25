import type { ActionActor, ActionRunActor } from '../definitions/actionLedger';

/** 工具执行时由 Host 注入的运行身份；模型参数和 owner 都不能提供这些值。 */
export interface ToolRunIdentity {
  readonly runId?: string;
  readonly rootRunId?: string;
  readonly parentRunId?: string;
  readonly conversationId?: string;
  readonly parentToolCallId?: string;
}

/**
 * 从工具上下文得出执行者。没有运行编号的上下文不是 Agent 运行（只出现在测试装配里），不入账。
 * 子运行必须带根运行：嵌套子运行只知道直接父运行，缺根时无法归到用户的这次请求。
 */
export function resolveToolRunActor(identity: ToolRunIdentity): ActionRunActor | undefined {
  const { runId, rootRunId, parentRunId } = identity;
  if (!runId) return undefined;
  const conversationId = identity.conversationId ?? null;
  const toolCallId = identity.parentToolCallId ?? null;
  if (!parentRunId) {
    if (rootRunId !== undefined && rootRunId !== runId) {
      throw new Error(`运行 ${runId} 没有父运行，却带着另一个根运行 ${rootRunId}`);
    }
    return { kind: 'run', runId, rootRunId: runId, parentRunId: null, conversationId, toolCallId };
  }
  if (!rootRunId) throw new Error(`子运行 ${runId} 缺少根运行身份，不能记入行动账本`);
  if (rootRunId === runId) throw new Error(`子运行 ${runId} 不能以自己为根运行`);
  return { kind: 'subrun', runId, rootRunId, parentRunId, conversationId, toolCallId };
}

/**
 * 工具写入记到谁名下。运行里的写入记为运行，只有一种例外：外部控制桥（Linnya CLI）接纳的那次原始 Host 工具调用。
 * 那次运行没有模型，写入的是 CLI 的调用方，记为 external 并带上运行身份。
 * 同一入口发起的模型运行（CLI send）里，模型自己的工具调用仍记为运行；
 * 界面发起的 Host 工具调用（表格填充等）入口身份是 user，也仍记为运行。
 * 文件工具与外部终端运行的 linnya 命令共用这一条规则。
 */
export function resolveToolWriteActor(input: {
  readonly identity: ToolRunIdentity;
  /** Host 入口绑定的执行者；没有运行编号的上下文（只在测试装配里）按它记。 */
  readonly entry: ActionActor | undefined;
  /** 入口接纳的那次原始 Host 工具调用；不是 Host 入口发起的运行没有。 */
  readonly entryHostToolCallId: string | undefined;
}): ActionActor | undefined {
  const run = resolveToolRunActor(input.identity);
  if (!run) return input.entry;
  const isEntryHostCall = run.kind === 'run'
    && input.entryHostToolCallId !== undefined
    && input.entryHostToolCallId === input.identity.parentToolCallId;
  return input.entry?.kind === 'external' && isEntryHostCall ? { kind: 'external', run } : run;
}
