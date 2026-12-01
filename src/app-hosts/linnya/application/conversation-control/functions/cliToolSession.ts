import {
  ConversationExternalSenderSchema,
  type ConversationExternalSender,
  type ConversationHistoryListItem,
} from '@app/schemas';
import { RUN_EXTERNAL_SENDER_METADATA_KEY } from 'src/domains/action-ledger';
import type { ConversationControlRunRecord } from '../definitions/conversationControlUseCase';
import { blocksForegroundAdmission } from './selectForegroundRun';

/** 同一项目里，距上一次活动不超过这个时长的 CLI 会话继续承接只给项目的工具调用。 */
export const CLI_TOOL_SESSION_IDLE_MS = 30 * 60_000;

/** 一次列出的最近会话数；CLI 会话按最近活动排在前面，超出范围的不再续用。 */
export const CLI_TOOL_SESSION_LOOKUP_LIMIT = 50;

/** 一段可能被续用的 CLI 会话，连同它的运行记录：归属和是否正在运行都从运行记录读。 */
export interface CliToolSessionCandidate {
  readonly conversation: ConversationHistoryListItem;
  readonly runs: readonly ConversationControlRunRecord[];
}

/**
 * 只给项目的 CLI 工具调用可能续用的会话：同项目、由 Linnya CLI 创建、最近活动未超时，按最近活动从新到旧。
 * 还要按执行者再选一次（{@link selectReusableCliToolSession}），那一步要先读各段会话的运行记录。
 */
export function listCliToolSessionCandidates(
  conversations: readonly ConversationHistoryListItem[],
  input: { readonly projectId: string; readonly now: number },
): ConversationHistoryListItem[] {
  return conversations
    .filter(conversation =>
      conversation.origin === 'linnya_cli'
      && conversation.project_id === input.projectId
      && input.now - conversation.last_event_at <= CLI_TOOL_SESSION_IDLE_MS)
    .sort((left, right) => right.last_event_at - left.last_event_at);
}

/**
 * 创建这段 CLI 会话的执行者：会话里最早一次根运行登记时冻结的外部发件人。
 * CLI 会话总是由一次工具调用创建，运行前写好标题，所以它与标题里的调用方名称一致；
 * 之后有人用 `--conversation` 显式接着这段会话调用，也不改变它属于谁。
 * 没有运行记录（建好会话后运行没能启动）时说不清是谁的，返回 undefined，谁都不续用它。
 */
function cliToolSessionCreator(
  runs: readonly ConversationControlRunRecord[],
): ConversationExternalSender | undefined {
  const firstRoot = runs
    .filter(run => run.parentRunId === undefined)
    .reduce<ConversationControlRunRecord | undefined>(
      (earliest, run) => !earliest || run.startedAt < earliest.startedAt ? run : earliest,
      undefined,
    );
  const sender = firstRoot?.metadata?.[RUN_EXTERNAL_SENDER_METADATA_KEY];
  // 这一项只由对话流程登记运行时写入；读到不合格的值说明数据被外部改写，不能当作没有发件人。
  return sender === undefined ? undefined : ConversationExternalSenderSchema.parse(sender);
}

/**
 * 只给项目的 CLI 工具调用续用哪一段会话：候选里由同一个执行者创建的最近一段。
 * “同一个执行者”看调用方自报的名称，都没报名称也算同一个，报了和没报的不混用。
 * 名称是自报的显示标签，这里只用来把不同 Agent 的调用分进各自的会话，不是权限边界：
 * 冒用别人的名称最多是续用到那段会话里，所有准入与审批照常按会话和运行判断。
 * 自己最近那段正在运行时不排队等它，也不并进去，返回 undefined 让调用方新建一段。
 */
export function selectReusableCliToolSession(
  candidates: readonly CliToolSessionCandidate[],
  executorName: string | undefined,
): string | undefined {
  const own = candidates.find(candidate => {
    const creator = cliToolSessionCreator(candidate.runs);
    return creator !== undefined && creator.name === executorName;
  });
  if (!own || own.runs.some(blocksForegroundAdmission)) return undefined;
  return own.conversation.conversation_id;
}

const FALLBACK_CALLER_NAME = 'Linnya CLI';
const SEND_TITLE_MESSAGE_CHARS = 40;

/** 标题开头是谁在调用：调用方自报的名称，没有时用入口名。只用于显示。 */
function callerLabel(executorName: string | undefined): string {
  return executorName ?? FALLBACK_CALLER_NAME;
}

/** 工具调用新建会话的标题：调用方加本机时间，中英文界面都能读。 */
export function formatCliToolSessionTitle(timestamp: number, executorName?: string): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${callerLabel(executorName)} · ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * `send` 新建会话的标题：消息第一行的开头。不带调用方名称：侧栏很窄，名称在前会把能区分
 * 对话的内容挤掉，而谁发的在每条消息上已经标出。外部发起的运行不经过界面的自动起标题，
 * 不给标题就会一直显示数据库默认的 New Chat，用户在侧栏里分不出哪段是哪件事。
 */
export function formatCliSendTitle(message: string): string {
  const firstLine = message.trim().split(/\r?\n/u, 1)[0]?.replace(/\s+/gu, ' ') ?? '';
  const characters = Array.from(firstLine);
  return characters.length > SEND_TITLE_MESSAGE_CHARS
    ? `${characters.slice(0, SEND_TITLE_MESSAGE_CHARS).join('')}…`
    : firstLine;
}
