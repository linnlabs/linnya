import {
  CoreCliToolDisplayArgsSchema,
  CoreCliToolStructuredResultSchema,
  PluginCliToolDisplayArgsSchema,
  PluginCliToolStructuredResultSchema,
  formatCliCommandName,
  type PluginCliToolDisplayArgs,
} from '@app/schemas';

import type {
  ToolCompactStepProjector,
  ToolPresentationProjection,
  ToolPresentationProjectorInput,
  ToolTitleDescriptor,
} from '../../types';
import {
  createConversationToolLocalizedTextDescriptor,
  createConversationToolTitleDescriptor,
} from '../../functions/createConversationToolTitleDescriptor';
import type { PluginCliPresentationData } from '../definitions/pluginCliPresentation';

function projectCommandPresentation(input: {
  readonly status: ToolPresentationProjectorInput['status'];
  readonly sourceToolName: string;
  readonly executable: string | undefined;
  readonly argv: readonly string[] | undefined;
  readonly runningUnknownKey:
    | 'conversation.tool.pluginCli.runningUnknown'
    | 'conversation.tool.coreCli.runningUnknown';
  readonly completedOutput?: {
    readonly executable: string;
    readonly argv: readonly string[];
    readonly stdout: string;
    readonly stderr: string;
  };
}): ToolPresentationProjection<PluginCliPresentationData> {
  if (input.status !== 'success' || !input.completedOutput) {
    const command = input.executable && input.argv ? formatCliCommandName(input.executable, input.argv) : undefined;
    const commandLine = input.executable && input.argv ? formatCommandLine(input.executable, input.argv) : undefined;
    const data: PluginCliPresentationData = { kind: 'lifecycle', ...(commandLine ? { commandLine } : {}) };
    if (input.status === 'error') {
      // 失败时最需要看的是带参数的完整命令（例如是哪个演示稿），所以内容区在通用错误原因之后接着显示命令行；
      // 参数读不出时没有命令行可显示，内容区收起，免得错误原因下面多出一块空白。
      return {
        data,
        title: projectFailedTitle(command, input.sourceToolName),
        ...(commandLine ? {} : { hideContent: true }),
      };
    }
    return {
      data,
      title: command
        ? createConversationToolTitleDescriptor('conversation.tool.pluginCli.running', { command })
        : createConversationToolTitleDescriptor(input.runningUnknownKey),
    };
  }
  const { executable, argv, stdout, stderr } = input.completedOutput;
  return {
    data: {
      kind: 'completed',
      commandLine: formatCommandLine(executable, argv),
      output: formatOutput(stdout, stderr),
    },
    title: createConversationToolTitleDescriptor('conversation.tool.pluginCli.completed', {
      command: formatCliCommandName(executable, argv),
    }),
  };
}

/**
 * 失败卡默认标题写的是工具名（plugin_cli · 执行失败），一串失败里分不出哪条是 render、哪条是 export，
 * 所以换成和成功卡一样的命令短名。参数读不出时没有命令可写，保持通用失败标题原样。
 */
function projectFailedTitle(command: string | undefined, sourceToolName: string): ToolTitleDescriptor {
  return command
    ? createConversationToolTitleDescriptor('conversation.tool.pluginCli.failed', { command })
    : createConversationToolTitleDescriptor('conversation.tool.error.title', { toolName: sourceToolName });
}

export function projectPluginCliPresentation(
  input: ToolPresentationProjectorInput,
): ToolPresentationProjection<PluginCliPresentationData> {
  const args = readPluginDisplayArgs(input.args);
  if (input.status !== 'success') {
    return projectCommandPresentation({
      status: input.status,
      sourceToolName: input.sourceToolName,
      executable: args ? `linnya-${args.plugin_id}` : undefined,
      argv: args?.argv,
      runningUnknownKey: 'conversation.tool.pluginCli.runningUnknown',
    });
  }
  const { data } = PluginCliToolStructuredResultSchema.parse(input.result);
  return projectCommandPresentation({
    status: input.status,
    sourceToolName: input.sourceToolName,
    executable: `linnya-${data.plugin_id}`,
    argv: data.argv,
    runningUnknownKey: 'conversation.tool.pluginCli.runningUnknown',
    completedOutput: {
      executable: `linnya-${data.plugin_id}`,
      argv: data.argv,
      stdout: data.stdout,
      stderr: data.stderr,
    },
  });
}

export const projectPluginCliCompactStep: ToolCompactStepProjector = input => {
  const args = readPluginDisplayArgs(input.args);
  return {
    title: args
      ? createConversationToolLocalizedTextDescriptor('conversation.tool.pluginCli.compact', {
          command: formatCliCommandName(`linnya-${args.plugin_id}`, args.argv),
        })
      : createConversationToolLocalizedTextDescriptor('conversation.tool.pluginCli.runningUnknown'),
  };
};

export function projectCoreCliPresentation(
  input: ToolPresentationProjectorInput,
): ToolPresentationProjection<PluginCliPresentationData> {
  const parsedArgs = CoreCliToolDisplayArgsSchema.safeParse(input.args);
  const argv = parsedArgs.success ? parsedArgs.data.argv : undefined;
  if (input.status !== 'success') {
    return projectCommandPresentation({
      status: input.status,
      sourceToolName: input.sourceToolName,
      executable: 'linnya',
      argv,
      runningUnknownKey: 'conversation.tool.coreCli.runningUnknown',
    });
  }
  const { data } = CoreCliToolStructuredResultSchema.parse(input.result);
  return projectCommandPresentation({
    status: input.status,
    sourceToolName: input.sourceToolName,
    executable: 'linnya',
    argv: data.argv,
    runningUnknownKey: 'conversation.tool.coreCli.runningUnknown',
    completedOutput: {
      executable: 'linnya',
      argv: data.argv,
      stdout: data.stdout,
      stderr: data.stderr,
    },
  });
}

export const projectCoreCliCompactStep: ToolCompactStepProjector = input => {
  const parsedArgs = CoreCliToolDisplayArgsSchema.safeParse(input.args);
  return {
    title: parsedArgs.success
      ? createConversationToolLocalizedTextDescriptor('conversation.tool.coreCli.compact', {
          command: formatCliCommandName('linnya', parsedArgs.data.argv),
        })
      : createConversationToolLocalizedTextDescriptor('conversation.tool.coreCli.runningUnknown'),
  };
};

function readPluginDisplayArgs(value: unknown): PluginCliToolDisplayArgs | undefined {
  const parsed = PluginCliToolDisplayArgsSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function formatCommandLine(executable: string, argv: readonly string[]): string {
  return [executable, ...argv.map(quoteArgument)].join(' ');
}

// 只为显示：带空白、引号等字符的参数加引号，让命令行能看出参数边界。
function quoteArgument(token: string): string {
  return token === '' || /[\s"'\\$`]/u.test(token) ? JSON.stringify(token) : token;
}

/**
 * stdout 是单行紧凑 JSON 报告时缩进成多行，说明文字（例如 --help）原样显示。
 */
function formatOutput(stdout: string, stderr: string): string {
  const report = parseJson(stdout);
  const formatted = report === undefined ? stdout.trimEnd() : JSON.stringify(report, null, 2);
  return [formatted, stderr.trimEnd()].filter(text => text.length > 0).join('\n\n');
}

function parseJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch (error: unknown) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}
