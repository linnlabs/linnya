import type { InboxReceipt } from '@app/schemas/inbox';
import type { DataEntryResult, ModelPurposeSnapshot } from '@app/schemas';
import type { CommandExecutionIdentity, CommandLaunchSnapshotV1 } from '@app/schemas/commands';
import type { ShellCommandExecutionScope } from '../../../adapters/commands/shell-runtime';
import type { BackendPluginCliStagedFile } from '@linnya/plugin-host-contract/backend/pluginCli';

export interface PluginCliConversationInputSession {
  /** 相对路径或 `conversation:/…`，都指会话工作目录里的文件。 */
  stage(filePath: string): Promise<BackendPluginCliStagedFile>;
  close(): Promise<void>;
}

export interface PluginCliShellBridgeRuntime {
  openDataEntry(submit: (input: unknown) => DataEntryResult, receive?: (body: unknown) => InboxReceipt): {
    readonly environment: Readonly<Record<string, string>>;
    close(): void;
  };
  prepareExecution(launch: CommandLaunchSnapshotV1, modelPurposeSnapshot?: ModelPurposeSnapshot): ShellCommandExecutionScope;
  closeAndWait(): Promise<void>;
}

export type PluginCliBridgeUnexpectedFailureStage =
  | 'read_request'
  | 'parse_request'
  | 'resolve_plugin'
  | 'prepare'
  | 'validate_access'
  | 'execute'
  | 'project_result'
  | 'write_response';

/** App Host 拥有的内部诊断端口；不能把 error 或 stack 投影到 bridge 协议。 */
export interface PluginCliBridgeDiagnosticPort {
  recordUnexpectedFailure(input: {
    readonly correlationId: string;
    readonly stage: PluginCliBridgeUnexpectedFailureStage;
    readonly identity: CommandExecutionIdentity;
    readonly pluginId?: string;
    readonly invocationId?: string;
    readonly error: unknown;
  }): void;
}
