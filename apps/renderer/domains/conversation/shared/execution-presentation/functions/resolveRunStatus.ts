import type { ToolLocalizedTextDescriptor, ToolUiActivity } from '@linnya/plugin-host-contract/renderer/toolUi';
import type { ConversationMessageKey } from '../../../definitions/conversationMessages';
import type { InteractiveRunStatus } from '../../../features/interactive-run';
import type { BaseMessage, ToolCallMessage } from '../../../types';
import { isTurnRootMessage } from '../../../functions/isTurnRootMessage';
import {
  RUN_STATUS_LONG_THOUGHT_MS,
  RUN_STATUS_MIN_DWELL_MS,
  type RunStatusLabel,
  type RunStatusMotion,
  type RunStatusSignal,
  type RunStatusText,
  type ToolStatusFacts,
} from '../definitions/runStatus';

export interface RunStatusSignalInput {
  readonly runStatus: InteractiveRunStatus;
  /** 当前执行身份；重试通知只有属于同一次执行时才算“正在重试”。 */
  readonly executionId: string | undefined;
  /** 本对话有命令正在等用户批准（命令审批投影里 awaiting_reply）。 */
  readonly awaitingApproval: boolean;
  /** 本次运行已加载的消息，按时间线顺序；调用方已按 run_id 过滤。 */
  readonly runMessages: readonly BaseMessage[];
  readonly now: number;
  /** 工具类别与专用文字由工具 owner 在 ToolUiConfig 声明，这里只读取，不维护工具名映射。 */
  readonly resolveToolStatus: (message: ToolCallMessage) => ToolStatusFacts | null;
}

/**
 * 从运行事实推出状态行信号。优先级从“球在用户这边”到“正在做什么”：
 * 暂停 > 等回答 > 等批准 > 整理上下文 > 重试 > 工具 owner 开始的一段工作 > 最后一条消息说明的进展。
 */
export function resolveRunStatusSignal(input: RunStatusSignalInput): RunStatusSignal {
  // 暂停收尾、停止收尾都已不再产生进展，和已暂停一样静止显示。
  if (input.runStatus === 'paused' || input.runStatus === 'pausing' || input.runStatus === 'cancelling') {
    return { kind: 'paused' };
  }
  if (input.runStatus === 'awaiting_user') return { kind: 'awaiting_answer' };
  if (input.awaitingApproval) return { kind: 'awaiting_approval' };
  // 摘要进度不一定是最后一条消息（摘要期间可能还有通知），只要仍在摘要就以它为准。
  if (input.runMessages.some(message => (
    message.type === 'summarization_progress' && message.metadata.summary.status === 'summarizing'
  ))) {
    return { kind: 'compacting' };
  }

  const progress = input.runMessages.filter(isRunProgressMessage);
  const last = progress[progress.length - 1];
  if (!last) return { kind: 'starting' };
  if (isCurrentRetry(last, input.executionId)) return { kind: 'retrying' };

  const heldText = resolveHeldToolText(progress, input.resolveToolStatus);
  if (heldText) return { kind: 'tool_owned', text: heldText };

  switch (last.type) {
    case 'user_input':
      // 刚发出，或运行中途插话刚送达：模型正在读新的输入。
      return { kind: 'starting' };
    case 'execution_notice':
      // 本次执行的重试已在上面判断；旧执行留下的重试通知不代表现在还在重试。
      return { kind: 'working' };
    case 'thought':
      return last.metadata.is_complete
        ? { kind: 'working' }
        : { kind: 'thinking', thoughtMs: Math.max(0, input.now - last.metadata.thought_started_at) };
    case 'final_answer':
    case 'partial_answer':
    case 'tool_preamble':
      // 回答正文流式输出时还分不清它最后是叙述还是最终回答，统一说“正在写回答”。
      return last.metadata.is_complete ? { kind: 'working' } : { kind: 'answering' };
    case 'tool_calls':
      return resolveTrailingToolSignal(progress, input.resolveToolStatus);
    case 'history_summary':
    case 'summarization_progress':
      return { kind: 'working' };
  }
}

type RunProgressMessage = Exclude<BaseMessage, { type: 'context_injection' | 'client_notice' | 'command_permission_change' }>;

/** 系统通知、本地通知与命令档位变更不是运行进展，不能改变状态文字。 */
function isRunProgressMessage(message: BaseMessage): message is RunProgressMessage {
  return message.type !== 'context_injection' && message.type !== 'client_notice' && message.type !== 'command_permission_change';
}

/** 只有属于本次执行、还在等待或重试中的通知才算“正在重试”。 */
function isCurrentRetry(message: RunProgressMessage, executionId: string | undefined): boolean {
  if (message.type !== 'execution_notice') return false;
  const retry = message.metadata.retry;
  return retry !== undefined
    && (retry.status === 'waiting' || retry.status === 'retrying')
    && message.metadata.execution_id === executionId;
}

/**
 * 工具 owner 用 `runStatus.holdUntil` 开始的一段工作（例如从找灵感到提交计划）：从该工具开始，
 * 到 holdUntil 里的某个工具开始为止，状态行一直说这段工作，不随中间的思考和别的工具换文字。
 * 按时间线顺序扫一遍：先看是否结束了正在进行的一段，再看是否开始新的一段。
 * 长运行里开始这段工作的消息可能不在已加载窗口中，这时按普通规则显示。
 */
function resolveHeldToolText(
  progress: readonly RunProgressMessage[],
  resolveToolStatus: RunStatusSignalInput['resolveToolStatus'],
): ToolLocalizedTextDescriptor | null {
  let held: { readonly text: ToolLocalizedTextDescriptor; readonly until: readonly string[] } | null = null;
  for (const message of progress) {
    if (message.type !== 'tool_calls') continue;
    const facts = resolveToolStatus(message);
    if (!facts) continue;
    if (held?.until.includes(facts.uiKey)) held = null;
    const holdUntil = facts.runStatus?.holdUntil;
    if (facts.runStatus && holdUntil) held = { text: facts.runStatus.text, until: holdUntil };
  }
  return held?.text ?? null;
}

/**
 * 并行工具会连续出现多条 tool_calls；只要末尾这一批里还有在跑的，就说最后开始的那个在做什么，
 * 全部返回后模型还没输出下一步时说“正在分析结果”。
 */
function resolveTrailingToolSignal(
  progress: readonly RunProgressMessage[],
  resolveToolStatus: RunStatusSignalInput['resolveToolStatus'],
): RunStatusSignal {
  for (let index = progress.length - 1; index >= 0; index -= 1) {
    const message = progress[index];
    if (message?.type !== 'tool_calls') break;
    if (message.metadata.status === 'loading') {
      const facts = resolveToolStatus(message);
      return facts?.runStatus
        ? { kind: 'tool_owned', text: facts.runStatus.text }
        : { kind: 'tool', activity: facts?.activity };
    }
  }
  return { kind: 'after_tool' };
}

function conversationText(key: ConversationMessageKey, motion: RunStatusMotion = 'sway'): RunStatusText {
  return { label: { source: 'conversation', key }, motion };
}

const TOOL_TEXT: Readonly<Record<ToolUiActivity, RunStatusText>> = {
  search: conversationText('conversation.runStatus.search'),
  read: conversationText('conversation.runStatus.read'),
  edit: conversationText('conversation.runStatus.edit'),
  command: conversationText('conversation.runStatus.command'),
  delegate: conversationText('conversation.runStatus.delegate'),
  plan: conversationText('conversation.runStatus.plan'),
  image: conversationText('conversation.runStatus.image'),
};

const WORKING_TEXT = conversationText('conversation.runStatus.working');

/** 信号 → 文字与图标动态的唯一映射；没有声明类别的工具落到“努力工作中”。 */
export function resolveRunStatusText(signal: RunStatusSignal): RunStatusText {
  switch (signal.kind) {
    case 'starting':
      return conversationText('conversation.runStatus.starting');
    case 'thinking':
      return conversationText(signal.thoughtMs >= RUN_STATUS_LONG_THOUGHT_MS
        ? 'conversation.runStatus.thinkingHard'
        : 'conversation.runStatus.thinking');
    case 'tool':
      return signal.activity ? TOOL_TEXT[signal.activity] : WORKING_TEXT;
    case 'tool_owned':
      return { label: { source: 'tool', text: signal.text }, motion: 'sway' };
    case 'after_tool':
      return conversationText('conversation.runStatus.reviewingResults');
    case 'answering':
      return conversationText('conversation.runStatus.answering');
    case 'working':
      return WORKING_TEXT;
    case 'awaiting_answer':
      return conversationText('conversation.runStatus.awaitingAnswer', 'still');
    case 'awaiting_approval':
      return conversationText('conversation.runStatus.awaitingApproval', 'still');
    case 'compacting':
      return conversationText('conversation.runStatus.compacting');
    case 'retrying':
      return conversationText('conversation.runStatus.retrying');
    case 'paused':
      return conversationText('conversation.runStatus.paused', 'still');
  }
}

/** 同一句话才算没换：工具文字按 key 与参数比较，语言切换不算换文字。 */
function isSameRunStatusLabel(left: RunStatusLabel, right: RunStatusLabel): boolean {
  if (left.source === 'conversation') return right.source === 'conversation' && left.key === right.key;
  if (right.source === 'conversation') return false;
  return left.text.key === right.text.key
    && JSON.stringify(left.text.params ?? {}) === JSON.stringify(right.text.params ?? {});
}

export interface DisplayedRunStatus {
  readonly text: RunStatusText;
  readonly shownAt: number;
}

/**
 * 文字至少停留 2 秒再换。例外是“球在用户这边”的静止状态（暂停、等回答、等批准）进出：
 * 它们回应用户刚做的操作或需要用户马上处理，延迟显示会让人以为没生效。
 */
export function advanceDisplayedRunStatus(
  current: DisplayedRunStatus | null,
  next: RunStatusText,
  now: number,
): DisplayedRunStatus {
  if (!current) return { text: next, shownAt: now };
  if (isSameRunStatusLabel(current.text.label, next.label)) return current;
  const involvesUser = current.text.motion === 'still' || next.motion === 'still';
  if (!involvesUser && now - current.shownAt < RUN_STATUS_MIN_DWELL_MS) return current;
  return { text: next, shownAt: now };
}

/**
 * 本轮已用时长：从触发本轮的用户消息算起，暂停期间不计。
 * `runningSince` 为空表示计时停着；暂停前累计的时长留在 `accumulatedMs`。
 */
export interface RunWorkClock {
  readonly accumulatedMs: number;
  readonly runningSince: number | null;
}

export function createRunWorkClock(input: {
  readonly startedAt: number;
  readonly now: number;
  readonly ticking: boolean;
}): RunWorkClock {
  return input.ticking
    ? { accumulatedMs: 0, runningSince: input.startedAt }
    : { accumulatedMs: Math.max(0, input.now - input.startedAt), runningSince: null };
}

export function setRunWorkClockTicking(clock: RunWorkClock, ticking: boolean, now: number): RunWorkClock {
  if (ticking && clock.runningSince === null) return { ...clock, runningSince: now };
  if (!ticking && clock.runningSince !== null) {
    return { accumulatedMs: readRunWorkClock(clock, now), runningSince: null };
  }
  return clock;
}

export function readRunWorkClock(clock: RunWorkClock, now: number): number {
  return clock.accumulatedMs + (clock.runningSince === null ? 0 : Math.max(0, now - clock.runningSince));
}

/**
 * 本轮的开始时间：开启本轮的消息（用户消息，或叫醒运行的系统提醒）。长运行里它可能不在已加载的
 * 消息窗口中，这时只能从本轮最早加载的一条消息算起，时长会偏短。还没有任何带本轮身份的消息时
 * （刚发出、还没拿到运行身份）返回 null，由调用方从现在开始计时：此时最后一条开启轮次的消息可能还是上一轮的。
 */
export function resolveRunStartedAt(
  messages: readonly BaseMessage[],
  isRunMessage: (message: BaseMessage) => boolean,
): number | null {
  let turnRootAt: number | null = null;
  let earliestRunMessageAt: number | null = null;
  for (const message of messages) {
    if (isTurnRootMessage(message)) turnRootAt = message.timestamp;
    if (earliestRunMessageAt === null && isRunMessage(message)) earliestRunMessageAt = message.timestamp;
  }
  if (earliestRunMessageAt === null) return null;
  return turnRootAt !== null && turnRootAt <= earliestRunMessageAt ? turnRootAt : earliestRunMessageAt;
}
