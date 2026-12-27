import { CONVERSATION_CONTROL_SCHEMA_VERSION, type ConversationControlCommandRequest } from '@app/schemas';
import { LinnyaCliError, type ConversationControlClient, type ToolMessage } from '../definitions/cli';
import { pollConversation } from './pollConversation';
import { watchConversationStatus } from './watchConversationStatus';

/** 从请求发出时起算的一段等待；接纳、状态和结果共用同一时限。 */
export interface HostWait {
  readonly startedAt: number;
  readonly intervalMs: number;
  readonly timeoutMs: number;
  readonly now: () => number;
  readonly sleep: (durationMs: number) => Promise<void>;
}

/**
 * 等 Host 已接纳的一次工具运行结束，返回它的工具卡；工具执行本身仍完全归 ToolNode。
 * 运行终态与消息投影是两个独立的持久记录，因此终态后还需短暂等待工具卡投影完成。
 */
export async function waitForToolMessage({ client, command, toolName, receipt, wait }: {
  readonly client: ConversationControlClient;
  /** 出错时标明是哪类请求。 */
  readonly command: ConversationControlCommandRequest['command'];
  readonly toolName: string;
  readonly receipt: { readonly conversation_id: string; readonly run_id: string };
  readonly wait: HostWait;
}): Promise<ToolMessage> {
  const terminal = await watchConversationStatus({
    client,
    request: {
      schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
      command: 'status',
      conversation_id: receipt.conversation_id,
      expected_run_id: receipt.run_id,
    },
    writeFrame: () => undefined,
    ...wait,
  });
  if (terminal?.status === 'cancelled') {
    // 取消是预期的结局，调用方要能和内部错误分开处理。能否重新发起沿用 Host 对这次取消给出的
    // recoverable，消息保留取消原因（例如插件正在安装或升级，请重新发起）。
    throw new LinnyaCliError(
      'run_cancelled',
      terminal.error?.message ?? 'Tool run was cancelled',
      terminal.error?.recoverable ?? false,
      command,
    );
  }
  if (!terminal || terminal.status !== 'completed') {
    throw new LinnyaCliError(
      'internal_error',
      terminal?.error?.message ?? `Tool run ended as ${terminal?.status ?? 'missing'}`,
      false,
      command,
    );
  }

  for await (const response of pollConversation({
    client,
    deadline: wait.startedAt + wait.timeoutMs,
    request: {
      schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
      command: 'messages',
      conversation_id: receipt.conversation_id,
      window: 'tail',
      limit: 200,
    },
    ...wait,
  })) {
    if (response.command !== 'messages') {
      throw new LinnyaCliError('protocol_incompatible', 'Tool result query returned another response type', false, command);
    }
    if (response.status !== 'ready') continue;
    const matches = response.messages.filter((message): message is ToolMessage => (
      message.run_id === receipt.run_id
      && message.message_type === 'tool_calls'
      && message.payload.tool_name === toolName
      && message.payload.status !== 'loading'
    ));
    if (matches.length > 1) {
      throw new LinnyaCliError(
        'internal_error',
        `Tool run ${receipt.run_id} produced multiple terminal tool results`,
        false,
        command,
      );
    }
    if (matches[0]) return matches[0];
  }
  throw new LinnyaCliError(
    'result_unavailable',
    `Tool result projection timed out after ${wait.timeoutMs}ms`,
    true,
    command,
  );
}
