import {
  ScheduledCommandSchema,
  type ScheduledCommand,
  type ScheduledTaskAgent,
  type ScheduledTaskCreateRequest,
  type ScheduledTaskMissedPolicy,
  type ScheduledTaskSchedule,
  type ScheduledTaskUpdateRequest,
} from '@app/schemas/scheduled-tasks';
import type { CommandPermissionLevel } from '@app/schemas/commands';
import type { ScheduledTaskMessageKey, ScheduledTaskMessageResolver } from '../definitions/scheduledTaskMessages';

export type TaskExecutionMode = 'agent' | 'command';

export const COMMAND_TIMEOUT_MIN_SECONDS = 1;
export const COMMAND_TIMEOUT_MAX_SECONDS = 600;
export const COMMAND_TIMEOUT_DEFAULT_SECONDS = 60;
export const COMMAND_DEFAULT_CWD = '.';

export interface CommandArgDraft {
  readonly id: number;
  readonly value: string;
}

export interface CommandDraft {
  readonly program: string;
  readonly entry: string;
  readonly cwd: string;
  readonly args: readonly CommandArgDraft[];
  readonly timeoutSeconds: number | string;
}

export interface CommandDraftErrors {
  readonly program?: ScheduledTaskMessageKey;
  readonly entry?: ScheduledTaskMessageKey;
  readonly cwd?: ScheduledTaskMessageKey;
  readonly args?: ScheduledTaskMessageKey;
  readonly timeoutSeconds?: ScheduledTaskMessageKey;
}

export type CommandDraftValidation =
  | { readonly ok: true; readonly command: ScheduledCommand }
  | { readonly ok: false; readonly errors: CommandDraftErrors; readonly hasDetailsError: boolean };

/** 从现有命令合同或默认值建立表单草稿，逐项保留参数原始边界。 */
export function createCommandDraft(
  command: ScheduledCommand | undefined,
  nextId: () => number,
): CommandDraft {
  if (!command) {
    return {
      program: '',
      entry: '',
      cwd: COMMAND_DEFAULT_CWD,
      args: [],
      timeoutSeconds: COMMAND_TIMEOUT_DEFAULT_SECONDS,
    };
  }
  return {
    program: command.program,
    entry: command.entry ?? '',
    cwd: command.cwd,
    args: command.args.map(value => ({ id: nextId(), value })),
    timeoutSeconds: command.timeout_seconds,
  };
}

export function parseCommandTimeoutSeconds(value: number | string): number | null {
  if (typeof value === 'number') {
    return Number.isInteger(value)
      && value >= COMMAND_TIMEOUT_MIN_SECONDS
      && value <= COMMAND_TIMEOUT_MAX_SECONDS
      ? value
      : null;
  }
  const trimmed = value.trim();
  if (!/^\d+$/u.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed)
    && parsed >= COMMAND_TIMEOUT_MIN_SECONDS
    && parsed <= COMMAND_TIMEOUT_MAX_SECONDS
    ? parsed
    : null;
}

/** 校验本地命令草稿并生成严格符合合同的 ScheduledCommand；独立参数不做裁剪或拆分。 */
export function validateCommandDraft(draft: CommandDraft): CommandDraftValidation {
  let programError: ScheduledTaskMessageKey | undefined;
  let entryError: ScheduledTaskMessageKey | undefined;
  let cwdError: ScheduledTaskMessageKey | undefined;
  let argsError: ScheduledTaskMessageKey | undefined;
  let timeoutError: ScheduledTaskMessageKey | undefined;

  const program = draft.program.trim();
  if (!program) programError = 'scheduledTasks.editor.commandProgramRequired';
  else if (program.includes('\0')) programError = 'scheduledTasks.editor.commandInvalidNullByte';

  const entry = draft.entry.trim();
  if (entry.includes('\0')) entryError = 'scheduledTasks.editor.commandInvalidNullByte';

  const cwd = draft.cwd.trim();
  if (!cwd) cwdError = 'scheduledTasks.editor.commandCwdRequired';
  else if (cwd.includes('\0')) cwdError = 'scheduledTasks.editor.commandInvalidNullByte';

  if (draft.args.some(arg => arg.value.includes('\0'))) {
    argsError = 'scheduledTasks.editor.commandInvalidNullByte';
  }

  const timeoutSeconds = parseCommandTimeoutSeconds(draft.timeoutSeconds);
  if (timeoutSeconds === null) {
    timeoutError = 'scheduledTasks.editor.commandTimeoutInvalid';
  }

  if (programError || entryError || cwdError || argsError || timeoutError || timeoutSeconds === null) {
    return {
      ok: false,
      errors: {
        ...(programError ? { program: programError } : {}),
        ...(entryError ? { entry: entryError } : {}),
        ...(cwdError ? { cwd: cwdError } : {}),
        ...(argsError ? { args: argsError } : {}),
        ...(timeoutError ? { timeoutSeconds: timeoutError } : {}),
      },
      hasDetailsError: Boolean(cwdError || argsError || timeoutError),
    };
  }

  const candidate: ScheduledCommand = {
    program,
    ...(entry ? { entry } : {}),
    cwd,
    args: draft.args.map(arg => arg.value),
    timeout_seconds: timeoutSeconds,
  };
  const parsed = ScheduledCommandSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      errors: { program: 'scheduledTasks.editor.commandProgramRequired' },
      hasDetailsError: false,
    };
  }
  return { ok: true, command: parsed.data };
}

interface CommonSaveFields {
  readonly name: string;
  readonly schedule: ScheduledTaskSchedule;
  readonly missedPolicy: ScheduledTaskMissedPolicy;
  readonly permissionLevel: CommandPermissionLevel;
}

export type ScheduledTaskSaveInput =
  | (CommonSaveFields & {
    readonly mode: 'agent';
    readonly prompt: string;
    readonly agent: ScheduledTaskAgent;
    readonly modelConfigId: string | null;
  })
  | (CommonSaveFields & {
    readonly mode: 'command';
    readonly command: ScheduledCommand;
    readonly watchFolder?: boolean;
  });

export function buildScheduledTaskCreatePayload(
  projectId: string,
  input: ScheduledTaskSaveInput,
): ScheduledTaskCreateRequest {
  if (input.mode === 'command') {
    return {
      project_id: projectId,
      name: input.name,
      command: input.command,
      schedule: input.schedule,
      missed_policy: input.missedPolicy,
      permission_level: input.permissionLevel,
      ...(input.watchFolder !== undefined ? { watch_folder: input.watchFolder } : {}),
    };
  }
  return {
    project_id: projectId,
    name: input.name,
    prompt: input.prompt,
    agent: input.agent,
    model_config_id: input.modelConfigId,
    schedule: input.schedule,
    missed_policy: input.missedPolicy,
    permission_level: input.permissionLevel,
  };
}

export function buildScheduledTaskUpdatePayload(
  taskId: string,
  expectedRevision: number,
  input: ScheduledTaskSaveInput,
): ScheduledTaskUpdateRequest {
  if (input.mode === 'command') {
    return {
      task_id: taskId,
      expected_revision: expectedRevision,
      name: input.name,
      command: input.command,
      schedule: input.schedule,
      missed_policy: input.missedPolicy,
      permission_level: input.permissionLevel,
      ...(input.watchFolder !== undefined ? { watch_folder: input.watchFolder } : {}),
    };
  }
  return {
    task_id: taskId,
    expected_revision: expectedRevision,
    name: input.name,
    prompt: input.prompt,
    agent: input.agent,
    model_config_id: input.modelConfigId,
    schedule: input.schedule,
    missed_policy: input.missedPolicy,
    permission_level: input.permissionLevel,
  };
}

/** 仅用于只读展示：包含空白、引号或为空的独立参数加上引号，避免视觉上看不出参数边界。 */
export function formatCommandArgForDisplay(arg: string): string {
  if (arg === '') return '""';
  return /[\s"'\\]/u.test(arg) ? JSON.stringify(arg) : arg;
}

export function formatCommandTarget(command: Pick<ScheduledCommand, 'program' | 'entry'>): string {
  const program = formatCommandArgForDisplay(command.program);
  return command.entry ? program + ' ' + formatCommandArgForDisplay(command.entry) : program;
}

export function formatCommandLine(command: Pick<ScheduledCommand, 'program' | 'entry' | 'args'>): string {
  return [
    formatCommandTarget(command),
    ...command.args.map(formatCommandArgForDisplay),
  ].join(' ');
}

export function summarizeCommandDetails(
  draft: CommandDraft,
  message: ScheduledTaskMessageResolver,
): string {
  const parts: string[] = [];
  if (draft.args.length > 0) {
    parts.push(message('scheduledTasks.editor.commandDetailsSummaryArgs', { count: draft.args.length }));
  }
  const cwd = draft.cwd.trim();
  if (cwd) {
    parts.push(message('scheduledTasks.editor.commandDetailsSummaryDir', { cwd }));
  }
  const timeout = parseCommandTimeoutSeconds(draft.timeoutSeconds);
  if (timeout !== null) {
    parts.push(message('scheduledTasks.editor.commandDetailsSummaryTimeout', { seconds: timeout }));
  }
  return parts.join(' · ');
}
