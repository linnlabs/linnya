import type { ModelPurposeSnapshot, SubrunBatchArgs } from '@app/schemas';
import type {
  BeginTableFillWriteSessionInput,
  TableFillInputReference,
  BuildTableFillRowPlansInput,
  TableFillRowPlan,
  TableFillWritePort,
  TableFillWriteSessionOwner,
  TableFillWriteUnitTarget,
} from '@/domains/editor/features/table-fill-write';
import type { TableCellWriteEditor } from '@/domains/editor/blocks/TableBlock/ai/tableCellWriter.js';
import type { InvokeForegroundRunInput } from '@/domains/conversation/services/orchestration/invokeForegroundRun';
import type { ConversationUserInputAdmission } from '@/domains/conversation/features/user-input-admission';
import type { PrepareTableFillRunResult, PreparedTableFillRun } from './tableFillRunCommand';

export interface TableFillWorkflowInput {
  prompt: string;
  editor: TableCellWriteEditor;
  table: {
    initialPos: number;
    rootBlockId: string;
  };
  outputRect: {
    top: number;
    bottom: number;
    left: number;
    right: number;
  };
  activeInputRefs: readonly TableFillInputReference[];
  insertedColumnUndoStep?: BeginTableFillWriteSessionInput['insertedColumnUndoStep'];
  imageGenerationModelId?: string;
  modelPurposeSnapshot?: ModelPurposeSnapshot;
}

export interface TableFillBatchPlan {
  args: SubrunBatchArgs;
  writeTargets: readonly TableFillWriteUnitTarget[];
  unitIds: ReadonlySet<string>;
  unitIdBySubrunId: ReadonlyMap<string, string>;
}

export interface TableFillExecutionStatePort {
  begin(controller: AbortController): void;
  settle(params: {
    controller: AbortController;
    errorMessage: string | null;
  }): void;
}

/** 表格填写在对话里的那次前台运行；登记、收尾和取消由 Conversation 的 interactive-run 负责。 */
export interface TableFillForegroundRunPort {
  /** 上一次填写还没收口时先等它停下，否则后台会拒绝同一对话里的新运行。 */
  settlePrevious(): Promise<void>;
  /** 正常完成时返回；被停止时抛 AbortError。 */
  invoke(input: InvokeForegroundRunInput): Promise<void>;
  /** 按运行编号停下后台；`controller` 是发起时的那一个。 */
  cancel(conversationId: string, controller: AbortController): void;
  /** 停止命令在途：连接还开着，但后到的结果已经不算数。 */
  isStopping(conversationId: string): boolean;
}

export interface ExecuteTableFillRunDependencies {
  executionState: TableFillExecutionStatePort;
  readActiveConversationId(): string | null;
  ensureHistoryTail(conversationId: string): Promise<unknown>;
  prepareRunCommand(params: {
    signal: AbortSignal;
  }): Promise<PrepareTableFillRunResult>;
  createUserInputAdmission(input: {
    readonly run: PreparedTableFillRun;
    readonly prompt: string;
  }): ConversationUserInputAdmission;
  buildRowPlans(input: BuildTableFillRowPlansInput): {
    table: TableFillWorkflowInput['table'];
    rows: readonly TableFillRowPlan[];
  };
  buildBatchPlan(rows: readonly TableFillRowPlan[]): TableFillBatchPlan;
  createSessionId(): string;
  writePort: TableFillWritePort;
  writeSessions: TableFillWriteSessionOwner;
  requestSave(): Promise<void>;
  foregroundRun: TableFillForegroundRunPort;
  resolveProcessingFailureMessage(): string;
}

export interface TableFillWorkflow {
  submit(prompt: string): Promise<void>;
  cancel(): void;
  deactivate(): Promise<void>;
}
