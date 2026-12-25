import { formatLinnyaCommandName } from '@app/schemas';
import * as z from 'zod';

import type {
  ToolCompactStepProjector,
  ToolPresentationProjection,
  ToolPresentationProjectorInput,
} from '../../types';
import {
  createConversationToolLocalizedTextDescriptor,
  createConversationToolTitleDescriptor,
} from '../../functions/createConversationToolTitleDescriptor';
import type { LinnyaCommandPresentationData } from '../definitions/linnyaCommandPresentation';

/** `plugin_id` 只在旧记录里有：那时插件名不写在 argv 里。旧记录也按现在的写法显示。 */
const CommandWordsSchema = z.object({ plugin_id: z.string().optional(), argv: z.array(z.string()) });
const CommandResultSchema = z.object({ data: CommandWordsSchema.extend({ stdout: z.string(), stderr: z.string() }) });

function toArgv({ plugin_id: pluginId, argv }: z.infer<typeof CommandWordsSchema>): readonly string[] {
  return pluginId === undefined ? argv : [pluginId, ...argv];
}

export function projectLinnyaCommandPresentation(
  input: ToolPresentationProjectorInput,
): ToolPresentationProjection<LinnyaCommandPresentationData> {
  if (input.status === 'success') {
    const { data } = CommandResultSchema.parse(input.result);
    const argv = toArgv(data);
    return {
      data: { kind: 'completed', commandLine: formatCommandLine(argv), output: formatOutput(data.stdout, data.stderr) },
      title: createConversationToolTitleDescriptor('conversation.tool.linnyaCommand.completed', {
        command: formatLinnyaCommandName(argv),
      }),
    };
  }
  const argv = readArgv(input.args);
  const failed = input.status === 'error';
  if (!argv) {
    return {
      data: { kind: 'lifecycle' },
      title: failed
        ? createConversationToolTitleDescriptor('conversation.tool.error.title', { toolName: input.sourceToolName })
        : createConversationToolTitleDescriptor('conversation.tool.linnyaCommand.runningUnknown'),
      // 没有命令行可显示，内容区收起，免得错误原因下面多出一块空白。
      ...(failed ? { hideContent: true } : {}),
    };
  }
  // 失败时最需要看的是带参数的完整命令（例如是哪个演示稿），所以内容区在通用错误原因之后接着显示命令行。
  return {
    data: { kind: 'lifecycle', commandLine: formatCommandLine(argv) },
    title: createConversationToolTitleDescriptor(
      failed ? 'conversation.tool.linnyaCommand.failed' : 'conversation.tool.linnyaCommand.running',
      { command: formatLinnyaCommandName(argv) },
    ),
  };
}

export const projectLinnyaCommandCompactStep: ToolCompactStepProjector = input => {
  const argv = readArgv(input.args);
  return {
    title: argv
      ? createConversationToolLocalizedTextDescriptor('conversation.tool.linnyaCommand.compact', {
          command: formatLinnyaCommandName(argv),
        })
      : createConversationToolLocalizedTextDescriptor('conversation.tool.linnyaCommand.runningUnknown'),
  };
};

function readArgv(args: unknown): readonly string[] | undefined {
  const parsed = CommandWordsSchema.safeParse(args);
  return parsed.success ? toArgv(parsed.data) : undefined;
}

function formatCommandLine(argv: readonly string[]): string {
  return ['linnya', ...argv.map(quoteArgument)].join(' ');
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
