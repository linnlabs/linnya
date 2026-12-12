import { CORE_CLI_EXTERNAL_ALLOWED_SUBCOMMANDS } from '@app/schemas/linnya-commands';
import type { ConversationExternalSender } from '@app/schemas';
import type { CommandRunPermissionSnapshotV1 } from '@app/schemas/commands';
import type { ActionActor } from 'src/domains/action-ledger';

import type { PluginCliBridgeFailureCode } from '../../plugin-cli-shell-bridge';

export { CORE_CLI_EXTERNAL_ALLOWED_SUBCOMMANDS };

export type CoreCliExternalAllowedSubcommand = (typeof CORE_CLI_EXTERNAL_ALLOWED_SUBCOMMANDS)[number];

export interface CoreCliToolInvocationRequest {
  readonly conversationId: string;
  readonly agentRunId: string;
  readonly toolCallId: string;
  readonly argv: readonly string[];
  readonly permission: CommandRunPermissionSnapshotV1;
  readonly actionActor?: ActionActor;
  readonly signal?: AbortSignal;
}

export type CoreCliToolInvocationResult =
  | {
      readonly status: 'completed';
      readonly exitCode: number;
      readonly stdout: string;
      readonly stderr: string;
    }
  | {
      readonly status: 'rejected';
      readonly code: PluginCliBridgeFailureCode;
      readonly exitCode: number;
      readonly message: string;
    };

/** core_cli 工具只拿到这个窄端口，不直接接触数据库、Shell 桥或会话目录准入。 */
export interface CoreCliToolRuntimePort {
  invoke(request: CoreCliToolInvocationRequest): Promise<CoreCliToolInvocationResult>;
}

/** 未知异常只在宿主日志留身份与阶段，工具结果仅返回关联号。 */
export interface CoreCliToolDiagnosticPort {
  recordUnexpectedFailure(input: {
    readonly correlationId: string;
    readonly stage: string;
    readonly conversationId: string;
    readonly agentRunId: string;
    readonly toolCallId: string;
    readonly invocationId?: string;
    readonly error: unknown;
  }): void;
}

export type CoreCliToolExternalSenderReader = (agentRunId: string) => ConversationExternalSender | null;
