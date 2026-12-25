import type { AgentSkillScope, AgentSkillTarget } from '@app/schemas/agent-skill';
import type { SharedLinnyaCommandName } from '@app/schemas/linnya-commands';
import type {
  ConversationControlCapability,
  ConversationControlConnectionContext,
  ConversationControlCommandRequest,
  ConversationControlCommandResponse,
  ConversationControlConnectionDescriptor,
  ConversationControlErrorCode,
  ConversationControlHandshakeResponse,
  ConversationControlStatusRequest,
  ConversationControlStopRequest,
  ConversationControlToolsRequest,
} from '@app/schemas';
import packageManifest from '../../package.json';

export const LINNYA_CLI_VERSION = packageManifest.version;

declare const __LINNYA_CLI_BUILD_ID__: string | undefined;
export const LINNYA_CLI_BUILD_ID = typeof __LINNYA_CLI_BUILD_ID__ === 'undefined'
  ? 'source' : __LINNYA_CLI_BUILD_ID__;

export const LINNYA_CLI_EXIT = {
  success: 0,
  usage: 2,
  connection: 3,
  protocol: 4,
  unauthorized: 5,
  conflict: 6,
  unavailable: 7,
  internal: 8,
  /** 这一步只有用户本人能做（例如批准命令）；应转告用户，而不是重试。 */
  needsUser: 9,
} as const;

export type ConversationControlSuccessResponse = Extract<
  ConversationControlCommandResponse,
  { readonly ok: true }
>;

export interface LinnyaCliIo {
  readonly write: (text: string) => void;
  readonly writeError: (text: string) => void;
}

export interface LinnyaCliRuntimeIdentity {
  readonly pid: number;
  readonly applicationVersion: string;
  readonly apiPort: number;
  readonly databaseReady: true;
}

export interface LinnyaCliRuntimeLauncherPort {
  run(input: {
    /** 整套数据工作区的物理目录。Project 管理只操作已连接 Backend 内的项目记录。 */
    readonly workspaceDirectory?: string;
    readonly apiPort: number;
    readonly qdrantPort: number;
    /** 放行外部命令行代批命令；只对这一次启动的运行时生效。 */
    readonly allowExternalCommandApproval: boolean;
    readonly onReady: (identity: LinnyaCliRuntimeIdentity) => void;
  }): Promise<void>;
}

export interface ConversationControlClient {
  readonly descriptor: ConversationControlConnectionDescriptor;
  readonly handshake: ConversationControlHandshakeResponse;
  execute(
    request: ConversationControlCommandRequest,
    options?: { readonly timeoutMs: number } | { readonly remainingMs: number },
  ): Promise<ConversationControlSuccessResponse>;
}

export interface ConversationControlConnectionPort {
  connect(): Promise<ConversationControlClient>;
}

/** 请 Host 调用一次工具并等到结果。 */
export interface ToolCallInvocation {
  readonly request: Extract<ConversationControlToolsRequest, { action: 'call' }>;
  readonly intervalMs: number;
  readonly timeoutMs: number;
  readonly pretty: boolean;
}

export type LinnyaCliInvocation =
  | { readonly kind: 'help' }
  | { readonly kind: 'shared-command-help'; readonly command: SharedLinnyaCommandName }
  | ({ readonly kind: 'shared-command' } & ToolCallInvocation)
  | { readonly kind: 'version' }
  | { readonly kind: 'skill-write'; readonly name: string; readonly path: string;
      readonly file: string; readonly create: boolean; readonly pretty: boolean }
  | { readonly kind: 'doctor'; readonly pretty: boolean }
  | { readonly kind: 'agent-setup-skill' }
  | { readonly kind: 'agent-setup-install'; readonly target: AgentSkillTarget;
      readonly scope: AgentSkillScope; readonly pretty: boolean }
  | {
      readonly kind: 'runtime-start';
      readonly workspaceDirectory?: string;
      readonly apiPort: number;
      readonly qdrantPort: number;
      readonly allowExternalCommandApproval: boolean;
      readonly pretty: boolean;
    }
  | {
      readonly kind: 'stop';
      readonly request: ConversationControlStopRequest;
      readonly timeoutMs: number;
      readonly pretty: boolean;
    }
  | {
      readonly kind: 'resume';
      readonly conversationId: string;
      readonly runId: string;
      readonly timeoutMs: number;
      readonly pretty: boolean;
    }
  | {
      readonly kind: 'command';
      readonly request: Exclude<
        ConversationControlCommandRequest,
        | ConversationControlStatusRequest
        | ConversationControlStopRequest
        | Extract<ConversationControlCommandRequest, { command: 'resume' }>
        | Extract<ConversationControlToolsRequest, { action: 'call' }>
      >;
      readonly pretty: boolean;
    }
  | {
      readonly kind: 'status';
      readonly request: ConversationControlStatusRequest;
      readonly watch: boolean;
      readonly intervalMs: number;
      readonly timeoutMs: number;
      readonly pretty: boolean;
    }
  | ({ readonly kind: 'tool-call'; readonly omitArgs: boolean } & ToolCallInvocation);

export class LinnyaCliError extends Error {
  connection?: ConversationControlConnectionContext;
  constructor(
    readonly code: ConversationControlErrorCode,
    message: string,
    readonly retryable = false,
    readonly command?: ConversationControlCommandRequest['command'],
  ) {
    super(message);
    this.name = 'LinnyaCliError';
  }
}

/** 仅客户端自身的请求计时器可以触发，服务端错误仍按原协议处理。 */
export class RequestTimeout extends LinnyaCliError {}

export function describeUnavailableCapability(capability: ConversationControlCapability): string {
  if (capability === 'audit' || capability === 'audit_level') return '生产环境不提供审计';
  return `The running Linnya App does not provide the ${capability} capability`;
}

export function requireCapability(
  capabilities: readonly string[],
  command: ConversationControlCommandRequest['command'],
): void {
  if (capabilities.includes(command)) return;
  throw new LinnyaCliError(
    'capability_unavailable',
    describeUnavailableCapability(command),
    false,
    command,
  );
}
