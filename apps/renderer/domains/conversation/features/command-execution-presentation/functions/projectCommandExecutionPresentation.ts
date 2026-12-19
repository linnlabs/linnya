import {
  ProcessToolArgumentsV1Schema,
  ProcessToolStructuredResultSchema,
  CommandProcessHandleSchema,
  ShellCommandDescriptionSchema,
  ShellToolArgumentsV1Schema,
  ShellToolStructuredResultSchema,
  type CommandOutputIncompleteReason,
  type CommandOutputStore,
  type CommandProcessHandle,
  type CommandToolOutputDisplay,
  type ProcessToolStructuredResult,
  type ShellToolStructuredResult,
} from '@app/schemas/commands';
import type {
  ToolCompactStepPresentation,
  ToolCompactStepProjectorInput,
  ToolPresentationProjection,
  ToolPresentationProjectorInput,
  ToolTitleDescriptor,
} from '@linnya/plugin-host-contract/renderer/toolUi';

import type {
  CommandExecutionOutcome,
  CommandExecutionOutputState,
  CommandExecutionPresentationData,
  CommandExecutionLifecyclePresentationData,
  ProcessCommandExecutionPresentationData,
  ShellCommandExecutionPresentationData,
} from '../definitions/commandExecutionPresentation';
import { resolveCommandExecutionOutcome } from './resolveCommandExecutionOutcome';
import { isRecord } from '../../../utils/typeGuards';
import { createConversationToolLocalizedTextDescriptor } from '../../../ui/tools/functions/createConversationToolTitleDescriptor';

const PROCESS_COMPACT_TITLE_KEYS = {
  poll: 'conversation.tool.command.compact.process.poll',
  wait: 'conversation.tool.command.compact.process.wait',
  cancel: 'conversation.tool.command.compact.process.cancel',
  write: 'conversation.tool.command.compact.process.write',
  submit: 'conversation.tool.command.compact.process.submit',
  eof: 'conversation.tool.command.compact.process.eof',
  resize: 'conversation.tool.command.compact.process.resize',
} as const;

function projectShellCompactTitle(args: Pick<ShellArguments, 'command' | 'description'>) {
  if (args.description !== undefined) {
    return createConversationToolLocalizedTextDescriptor(
      'conversation.tool.command.compact.description',
      { description: args.description },
    );
  }
  return createConversationToolLocalizedTextDescriptor(
    'conversation.tool.command.compact.shell',
    { command: args.command },
  );
}

export function projectCommandExecutionCompactStep(
  input: ToolCompactStepProjectorInput,
): ToolCompactStepPresentation {
  if (input.sourceToolName === 'shell' && input.uiKey === 'shell') {
    if (input.status === 'error') {
      const description = readShellLifecycleArguments(input.args)?.description;
      return {
        title: description
          ? createConversationToolLocalizedTextDescriptor('conversation.tool.command.descriptionFailed', { description })
          : createConversationToolLocalizedTextDescriptor('conversation.tool.command.failed'),
      };
    }
    if (input.status === 'loading') {
      const lifecycleArgs = readShellLifecycleArguments(input.args);
      return {
        title: lifecycleArgs
          ? projectShellCompactTitle(lifecycleArgs)
          : createConversationToolLocalizedTextDescriptor(
              'conversation.tool.command.running',
            ),
      };
    }
    const args = ShellToolArgumentsV1Schema.parse(input.args);
    ShellToolStructuredResultSchema.parse(input.result);
    return { title: projectShellCompactTitle(args) };
  }
  if (input.sourceToolName === 'process' && input.uiKey === 'process') {
    if (input.status === 'error') {
      return {
        title: createConversationToolLocalizedTextDescriptor(
          'conversation.tool.command.failed',
        ),
      };
    }
    if (input.status === 'loading') {
      const action = readProcessCompactAction(input.args);
      return {
        title: action
          ? createConversationToolLocalizedTextDescriptor(PROCESS_COMPACT_TITLE_KEYS[action])
          : createConversationToolLocalizedTextDescriptor(
              'conversation.tool.command.running',
            ),
      };
    }
    const args = ProcessToolArgumentsV1Schema.parse(input.args);
    ProcessToolStructuredResultSchema.parse(input.result);
    return {
      title: createConversationToolLocalizedTextDescriptor(
        PROCESS_COMPACT_TITLE_KEYS[args.action.type],
      ),
    };
  }
  throw new Error(
    `Unsupported command compact step: source=${input.sourceToolName}, uiKey=${input.uiKey}`,
  );
}

function readProcessCompactAction(
  value: unknown,
): keyof typeof PROCESS_COMPACT_TITLE_KEYS | undefined {
  if (!isRecord(value) || !isRecord(value['action'])) return undefined;
  const type = value['action']['type'];
  if (typeof type !== 'string' || !isProcessCompactAction(type)) return undefined;
  return type;
}

function isProcessCompactAction(
  value: string,
): value is keyof typeof PROCESS_COMPACT_TITLE_KEYS {
  return Object.prototype.hasOwnProperty.call(PROCESS_COMPACT_TITLE_KEYS, value);
}

interface ShellArguments {
  readonly command: string;
  readonly description?: string;
  readonly cwd?: string;
  readonly interactive: boolean;
}

interface ProcessArguments {
  readonly processHandle: CommandProcessHandle;
  readonly action: string;
}

function readShellArguments(value: unknown): ShellArguments {
  const args = readShellLifecycleArguments(value);
  if (!args) throw new Error('shell 工具展示缺少有效参数');
  return args;
}

function readShellLifecycleArguments(value: unknown): ShellArguments | undefined {
  const args = isRecord(value) ? value : null;
  if (!args || typeof args['command'] !== 'string' || args['command'].trim().length === 0) {
    return undefined;
  }
  const description = ShellCommandDescriptionSchema.parse(args['description']);
  const cwd = args['cwd'];
  const interactive = args['interactive'];
  if (cwd !== undefined && typeof cwd !== 'string') {
    return undefined;
  }
  if (interactive !== undefined && typeof interactive !== 'boolean') {
    return undefined;
  }
  return {
    command: args['command'],
    ...(description === undefined ? {} : { description }),
    ...(cwd ? { cwd } : {}),
    interactive: interactive === true,
  };
}

function readProcessArguments(value: unknown): ProcessArguments {
  const args = readProcessLifecycleArguments(value);
  if (!args) throw new Error('process 工具展示缺少有效参数');
  return args;
}

function readProcessLifecycleArguments(value: unknown): ProcessArguments | undefined {
  const args = isRecord(value) ? value : null;
  const action = isRecord(args?.['action']) ? args['action'] : null;
  if (!args || typeof args['process_handle'] !== 'string' || !action) {
    return undefined;
  }
  if (typeof action['type'] !== 'string') {
    return undefined;
  }
  const processHandle = CommandProcessHandleSchema.safeParse(args['process_handle']);
  if (!processHandle.success) return undefined;
  return {
    processHandle: processHandle.data,
    action: action['type'],
  };
}

function projectLifecycle(
  source: 'shell' | 'process',
  status: 'loading' | 'error',
  toolCallId: string | undefined
): CommandExecutionLifecyclePresentationData {
  return {
    kind: 'command_execution_lifecycle',
    source,
    state: status === 'loading' ? 'starting' : 'failed',
    toolCallId,
    observation: '',
    incomplete: false,
    incompleteReasons: [],
  };
}

function readIncompleteReasons(
  display: CommandToolOutputDisplay | undefined
): readonly CommandOutputIncompleteReason[] {
  if (!display) return [];
  if (display.incompleteReasons) return display.incompleteReasons;
  // 旧 durable row 没有显式 reasons，但这两个字段本身就是稳定事实。兼容投影只做
  // 一一对应，不读取正文猜测，也不把旧消息创建时间冒充执行时间。
  const reasons: CommandOutputIncompleteReason[] = [];
  if (display.coverage === 'omitted') reasons.push('retained_window_omitted');
  if (display.textProjection === 'failed') reasons.push('text_projection_failed');
  return reasons;
}

function isIncomplete(display: CommandToolOutputDisplay | undefined): boolean {
  return readIncompleteReasons(display).length > 0;
}

/**
 * 按 Host 的结构化字段投影输出可用状态：
 * - 新记录直接消费 display.hasOutput；
 * - 终态无 display 说明观察窗口读取不可用（Host 会给 Agent 写入占位说明）；
 * - 旧持久化终态记录可从 command_output_store 的 not_created 状态判断无输出。
 * 绝不通过匹配英文文本来判断。
 */
function projectCommandOutputState(input: {
  readonly display?: CommandToolOutputDisplay;
  readonly commandOutputStore?: CommandOutputStore;
  readonly isCompleted: boolean;
}): CommandExecutionOutputState {
  if (input.display?.hasOutput === false) return 'empty';
  if (input.display?.hasOutput === true) return 'present';
  if (input.isCompleted && !input.display) return 'unavailable';
  const store = input.commandOutputStore;
  if (store) {
    if (
      store.mode === 'pipe' &&
      store.stdout.status === 'not_created' &&
      store.stderr.status === 'not_created'
    ) {
      return 'empty';
    }
    if (store.mode === 'pty' && store.terminal.status === 'not_created') {
      return 'empty';
    }
  }
  return 'present';
}

function projectShellResult(
  args: ShellArguments,
  result: ShellToolStructuredResult,
  toolCallId: string | undefined
): ShellCommandExecutionPresentationData {
  const data = result.data;
  if (data.status === 'running') {
    return {
      kind: 'command_execution',
      source: 'shell',
      state: 'running',
      toolCallId,
      command: args.command,
      ...(args.description ? { description: args.description } : {}),
      ...(args.cwd ? { cwd: args.cwd } : {}),
      interactive: args.interactive,
      processHandle: data.processHandle,
      nextCursor: data.nextCursor,
      observation: data.presentationText,
      outputState: projectCommandOutputState({ display: data.display, isCompleted: false }),
      display: data.display,
      ...(data.presentation ? { executionFacts: data.presentation } : {}),
      incomplete: isIncomplete(data.display),
      incompleteReasons: readIncompleteReasons(data.display),
    };
  }
  if (data.status === 'completed') {
    return {
      kind: 'command_execution',
      source: 'shell',
      state: 'completed',
      toolCallId,
      command: args.command,
      ...(args.description ? { description: args.description } : {}),
      ...(args.cwd ? { cwd: args.cwd } : {}),
      interactive: args.interactive,
      observation: data.presentationText,
      outputState: projectCommandOutputState({
        display: data.display,
        commandOutputStore: data.command_output_store,
        isCompleted: true,
      }),
      ...(data.display ? { display: data.display } : {}),
      ...(data.presentation ? { executionFacts: data.presentation } : {}),
      terminal: data.terminal,
      incomplete: isIncomplete(data.display),
      incompleteReasons: readIncompleteReasons(data.display),
    };
  }
  return {
    kind: 'command_execution',
    source: 'shell',
    state: 'rejected',
    toolCallId,
    command: args.command,
    ...(args.description ? { description: args.description } : {}),
    ...(args.cwd ? { cwd: args.cwd } : {}),
    interactive: args.interactive,
    observation: data.presentationText,
    rejectionCode: data.code,
    incomplete: false,
    incompleteReasons: [],
  };
}

function projectFailedShellResult(
  args: ShellArguments,
  toolCallId: string | undefined
): ShellCommandExecutionPresentationData {
  return {
    kind: 'command_execution',
    source: 'shell',
    state: 'failed',
    toolCallId,
    command: args.command,
    ...(args.description ? { description: args.description } : {}),
    ...(args.cwd ? { cwd: args.cwd } : {}),
    interactive: args.interactive,
    observation: '',
    incomplete: false,
    incompleteReasons: [],
  };
}

function projectProcessResult(
  args: ProcessArguments,
  result: ProcessToolStructuredResult
): ProcessCommandExecutionPresentationData {
  const data = result.data;
  if (data.status === 'running') {
    return {
      kind: 'command_execution',
      source: 'process',
      effect: 'observation',
      state: 'running',
      processHandle: args.processHandle,
      action: args.action,
      nextCursor: data.nextCursor,
      observation: data.presentationText,
      outputState: projectCommandOutputState({ display: data.display, isCompleted: false }),
      display: data.display,
      ...(data.presentation ? { executionFacts: data.presentation } : {}),
      incomplete: isIncomplete(data.display),
      incompleteReasons: readIncompleteReasons(data.display),
    };
  }
  if (data.status === 'completed') {
    return {
      kind: 'command_execution',
      source: 'process',
      effect: 'observation',
      state: 'completed',
      processHandle: args.processHandle,
      action: args.action,
      observation: data.presentationText,
      outputState: projectCommandOutputState({
        display: data.display,
        commandOutputStore: data.command_output_store,
        isCompleted: true,
      }),
      ...(data.display ? { display: data.display } : {}),
      ...(data.presentation ? { executionFacts: data.presentation } : {}),
      terminal: data.terminal,
      incomplete: isIncomplete(data.display),
      incompleteReasons: readIncompleteReasons(data.display),
    };
  }
  if (data.status === 'accepted') {
    return {
      kind: 'command_execution',
      source: 'process',
      effect: 'control_accepted',
      state: 'running',
      processHandle: args.processHandle,
      action: args.action,
      observation: data.presentationText,
      ...(data.audit_status ? { auditStatus: data.audit_status } : {}),
      incomplete: false,
      incompleteReasons: [],
    };
  }
  return {
    kind: 'command_execution',
    source: 'process',
    effect: 'rejected',
    state: 'rejected',
    processHandle: args.processHandle,
    action: args.action,
    observation: data.presentationText,
    rejectionCode: data.code,
    ...(data.audit_status ? { auditStatus: data.audit_status } : {}),
    incomplete: false,
    incompleteReasons: [],
  };
}

function projectFailedProcessResult(
  args: ProcessArguments
): ProcessCommandExecutionPresentationData {
  return {
    kind: 'command_execution',
    source: 'process',
    effect: 'failed',
    state: 'failed',
    processHandle: args.processHandle,
    action: args.action,
    observation: '',
    incomplete: false,
    incompleteReasons: [],
  };
}

export function resolveCommandDescriptionFallback(
  template: string,
  description: string,
): string {
  return template.replace('{description}', () => description);
}

const COMMAND_TITLE_BY_OUTCOME = {
  starting: {
    key: 'conversation.tool.command.starting',
    shellKey: 'conversation.tool.command.shellStarting',
    descriptionKey: 'conversation.tool.command.descriptionStarting',
    fallback: 'Preparing command',
    descriptionFallback: 'Preparing: {description}',
  },
  running: {
    key: 'conversation.tool.command.running',
    shellKey: 'conversation.tool.command.shellRunning',
    descriptionKey: 'conversation.tool.command.descriptionRunning',
    fallback: 'Running command',
    descriptionFallback: 'In progress: {description}',
  },
  // 完成态标题不带前缀：非零退出码的命令也归入 completed，标题不能声称成功。
  completed: {
    key: 'conversation.tool.command.completed',
    shellKey: 'conversation.tool.command.shellCompleted',
    descriptionKey: 'conversation.tool.command.descriptionCompleted',
    fallback: 'Command completed',
    descriptionFallback: '{description}',
  },
  // 标题只说命令运行过；退出码写在卡片底部的状态里。
  exited_nonzero: {
    key: 'conversation.tool.command.completed',
    shellKey: 'conversation.tool.command.shellCompleted',
    descriptionKey: 'conversation.tool.command.descriptionCompleted',
    fallback: 'Command completed',
    descriptionFallback: '{description}',
  },
  rejected: {
    key: 'conversation.tool.command.rejected',
    shellKey: 'conversation.tool.command.shellRejected',
    descriptionKey: 'conversation.tool.command.descriptionRejected',
    fallback: 'Command rejected',
    descriptionFallback: 'Did not run: {description}',
  },
  failed: {
    key: 'conversation.tool.command.failed',
    shellKey: 'conversation.tool.command.shellFailed',
    descriptionKey: 'conversation.tool.command.descriptionFailed',
    fallback: 'Command failed',
    descriptionFallback: 'Failed: {description}',
  },
  cancelled: {
    key: 'conversation.tool.command.cancelled',
    shellKey: 'conversation.tool.command.shellCancelled',
    descriptionKey: 'conversation.tool.command.descriptionCancelled',
    fallback: 'Command cancelled',
    descriptionFallback: 'Cancelled: {description}',
  },
  timed_out: {
    key: 'conversation.tool.command.timedOut',
    shellKey: 'conversation.tool.command.shellTimedOut',
    descriptionKey: 'conversation.tool.command.descriptionTimedOut',
    fallback: 'Command timed out',
    descriptionFallback: 'Timed out: {description}',
  },
  stopped: {
    key: 'conversation.tool.command.stopped',
    shellKey: 'conversation.tool.command.shellStopped',
    descriptionKey: 'conversation.tool.command.descriptionStopped',
    fallback: 'Command stopped',
    descriptionFallback: 'Stopped: {description}',
  },
} as const satisfies Record<
  CommandExecutionOutcome,
  {
    readonly key: string;
    readonly shellKey: string;
    readonly descriptionKey: string;
    readonly fallback: string;
    readonly descriptionFallback: string;
  }
>;

export function projectCommandExecutionTitle(
  data: CommandExecutionPresentationData,
): ToolTitleDescriptor {
  const { key, shellKey, descriptionKey, fallback, descriptionFallback } =
    COMMAND_TITLE_BY_OUTCOME[resolveCommandExecutionOutcome(data)];
  if (data.source !== 'shell' || data.kind === 'command_execution_lifecycle') {
    return { text: { key, fallback } } as const;
  }
  if (data.description !== undefined) {
    return {
      text: {
        key: descriptionKey,
        fallback: resolveCommandDescriptionFallback(descriptionFallback, data.description),
        params: { description: data.description },
      },
    } as const;
  }
  return {
    text: {
      key: shellKey,
      fallback: `${fallback}: ${data.command}`,
      params: { command: data.command },
    },
  } as const;
}

export function projectCommandExecutionPresentation(
  input: ToolPresentationProjectorInput
): ToolPresentationProjection<CommandExecutionPresentationData> {
  if (input.sourceToolName === 'shell') {
    if (input.status !== 'success') {
      const args = readShellLifecycleArguments(input.args);
      const data = !args
        ? projectLifecycle('shell', input.status, input.toolCallId)
        : input.status === 'loading'
          ? {
              kind: 'command_execution' as const,
              source: 'shell' as const,
              state: 'starting' as const,
              toolCallId: input.toolCallId,
              command: args.command,
              ...(args.description ? { description: args.description } : {}),
              ...(args.cwd ? { cwd: args.cwd } : {}),
              interactive: args.interactive,
              observation: '',
              incomplete: false,
              incompleteReasons: [],
            }
          : projectFailedShellResult(args, input.toolCallId);
      return { data, title: projectCommandExecutionTitle(data) };
    }
    const args = readShellArguments(input.args);
    const data = projectShellResult(
      args,
      ShellToolStructuredResultSchema.parse(input.result),
      input.toolCallId
    );
    return { data, title: projectCommandExecutionTitle(data) };
  }
  if (input.sourceToolName !== 'process') {
    throw new Error(`命令展示不能处理工具: ${input.sourceToolName}`);
  }
  if (input.status !== 'success') {
    const args = readProcessLifecycleArguments(input.args);
    const data = !args
      ? projectLifecycle('process', input.status, input.toolCallId)
      : input.status === 'loading'
        ? {
            kind: 'command_execution' as const,
            source: 'process' as const,
            effect: 'pending' as const,
            state: 'running' as const,
            processHandle: args.processHandle,
            action: args.action,
            observation: '',
            incomplete: false,
            incompleteReasons: [],
          }
        : projectFailedProcessResult(args);
    return { data, title: projectCommandExecutionTitle(data) };
  }
  const args = readProcessArguments(input.args);
  const data = projectProcessResult(args, ProcessToolStructuredResultSchema.parse(input.result));
  return { data, title: projectCommandExecutionTitle(data) };
}
