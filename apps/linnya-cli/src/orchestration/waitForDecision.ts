import { sleep as wait } from '@linnya/foundation';
import type { ConversationControlDecision, ConversationControlDecisionsResponse } from '@app/schemas';
import { LinnyaCliError, type ConversationControlClient, type ConversationControlConnectionPort } from '../definitions/cli';

/** 用户通常隔几分钟到几天才答复，几秒的延迟察觉不到，也不必更频繁地唤醒 App。 */
const POLL_INTERVAL_MS = 3000;

/** App 退出、重启或暂时没有响应。其余错误说明命令本身不成立，等下去不会变好。 */
function isDisconnected(error: unknown): boolean {
  return error instanceof LinnyaCliError
    && (error.code === 'app_not_running' || error.code === 'stale_connection' || error.code === 'transport_failure');
}

export interface DecisionWaitOutcome {
  readonly response: ConversationControlDecisionsResponse;
  readonly answered: boolean;
}

/**
 * 一直等到这张卡有结果才返回，让外部 Agent 把它放到后台：命令结束就是“用户答复了”的通知。
 * 第一次读取必须成功，编号写错或 App 没开时当场报错。之后 App 关闭只当作还没答复，
 * 用户隔天重开 Linnya 再决定是正常情况。
 */
export async function waitForDecision(input: {
  readonly id: string;
  readonly client: ConversationControlClient;
  readonly connection: ConversationControlConnectionPort;
  readonly sleep?: (durationMs: number) => Promise<void>;
}): Promise<DecisionWaitOutcome> {
  const sleep = input.sleep ?? wait;
  const read = async (client: ConversationControlClient): Promise<ConversationControlDecisionsResponse> => {
    const response = await client.execute({ schema_version: 1, command: 'decisions', action: 'read_external', id: input.id });
    if (response.command !== 'decisions') throw new LinnyaCliError('protocol_incompatible', 'Expected a decision card', false, 'decisions');
    return response;
  };
  let client: ConversationControlClient | null = input.client;
  let response = await read(client);
  while (isPending(response.decision)) {
    await sleep(POLL_INTERVAL_MS);
    try {
      // 重启后的 App 换了端口和令牌，旧连接不会恢复，须重新读取连接文件。
      client ??= await input.connection.connect();
      response = await read(client);
    } catch (error: unknown) {
      if (!isDisconnected(error)) throw error;
      client = null;
    }
  }
  return { response, answered: response.decision.status === 'answered' };
}

function isPending(decision: ConversationControlDecision): boolean {
  return decision.status === 'open';
}
