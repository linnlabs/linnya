import type Database from 'better-sqlite3';
import type { BackendPluginCliResult } from '@linnya/plugin-host-contract/backend';
import type { SemanticSchemaOperation } from '@app/schemas';
import type { LinnyaCommandEnvironment } from '@app/schemas/linnya-commands';
import type { ActionActor } from 'src/domains/action-ledger';
import { SemanticLayerError } from '@app/schemas/semantic-field-values';
import {
  applySemanticSchemaOperation,
  previewSemanticSchemaOperation,
  undoSemanticSchemaChange,
} from '../../semantic-schema/orchestration/manageSemanticSchema';
import type { SchemaManageOperation } from '../functions/parseSemanticCommands';
import {
  formatSchemaApplied,
  formatSchemaPreview,
  schemaChangeText,
} from '../functions/formatSchemaChanges';
import { formatSemanticError, projectOption } from '../functions/formatSemantic';

export type SchemaCliWork =
  | {
      kind: 'manage';
      operation: SchemaManageOperation;
      resolved: SemanticSchemaOperation;
      confirmed: boolean;
      /** 从哪个入口来的，决定回执里的撤回命令怎么写。 */
      environment: LinnyaCommandEnvironment;
    }
  | { kind: 'undo'; changeId: string };

export interface SchemaCliExecution {
  cli(
    command: SchemaCliWork,
    projectId: string | null,
    actor: ActionActor,
    signal: AbortSignal
  ): Promise<BackendPluginCliResult>;
  write<T>(operation: () => T, signal?: AbortSignal): Promise<T>;
}

/** 两个执行位置共用确认、预览、项目范围与错误格式。工作线程只接收已经过命令入口解析的操作。 */
export function executeSchemaCliWork(
  db: Database.Database,
  projectId: string | null,
  command: SchemaCliWork,
  check?: () => void
): BackendPluginCliResult {
  try {
    let stdout: string;
    if (command.kind === 'undo') {
      const { change, savedFiltersSkipped } = undoSemanticSchemaChange(db, command.changeId, check);
      const skipped = savedFiltersSkipped
        ? `；${savedFiltersSkipped} 个保存的筛选之后又被改过，没有恢复`
        : '';
      stdout = `已撤回：${schemaChangeText(change.summary)}${skipped}。\n`;
    } else if (command.confirmed) {
      stdout = formatSchemaApplied(
        applySemanticSchemaOperation(db, command.resolved, undefined, check),
        projectOption(command.environment, projectId)
      );
    } else {
      stdout = formatSchemaPreview(
        command.operation,
        previewSemanticSchemaOperation(db, command.resolved),
        projectId
      );
    }
    return { exitCode: 0, stdout, stderr: '' };
  } catch (error) {
    if (!(error instanceof SemanticLayerError)) throw error;
    return { exitCode: 1, stdout: '', stderr: formatSemanticError(error).trimEnd() + '\n' };
  }
}
