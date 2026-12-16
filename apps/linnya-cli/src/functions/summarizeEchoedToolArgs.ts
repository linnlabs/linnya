import { isRecord } from '@linnya/foundation';
import type { ConversationUiMessage, JsonRecord } from '@app/schemas';
import { z } from 'zod';

const EchoedInputFilesSchema = z.array(z.object({ name: z.string(), text: z.string() }).strict());

/**
 * `tools call` 回显工具入参时，`input_files[].text` 换成 UTF-8 字节数。
 *
 * 为什么：`--input-file` 读进来的整份文件（例如几百 KB 的操作批次）原样打印会淹没终端和调用方 Agent 的上下文，
 * 调用方本来就有这份文件；文件名和字节数足以核对交的是哪一份。只影响这次 CLI 输出，App 历史里的工具卡不变。
 * 形状不对的 input_files 是工具会拒绝的入参，原样保留作为错误证据。
 */
export function summarizeEchoedToolArgs(args: JsonRecord): JsonRecord {
  const inputFiles = EchoedInputFilesSchema.safeParse(args.input_files);
  if (!inputFiles.success) return args;
  return {
    ...args,
    input_files: inputFiles.data.map(file => ({
      name: file.name,
      bytes: Buffer.byteLength(file.text, 'utf8'),
    })),
  };
}

/** 只裁剪终端回显。历史卡片靠 argv 显示命令，文本结果供对话使用，均保留原件。 */
export function printedToolMessage(
  tool: Extract<ConversationUiMessage, { message_type: 'tool_calls' }>,
  omitArgs: boolean,
) {
  const { payload, content } = tool;
  const { args, data, tool_name } = payload;
  const compact = omitArgs && (tool_name === 'plugin_cli' || tool_name === 'core_cli');
  const command = compact && isRecord(data) ? data : undefined;
  const repeated = compact && (
    content === payload.error ||
    (typeof command?.stdout === 'string' && content === command.stdout.trimEnd())
  );
  return {
    ...tool,
    content: repeated ? undefined : content,
    payload: {
      ...payload,
      args: omitArgs || !args ? undefined : summarizeEchoedToolArgs(args),
      data: command ? { ...command, argv: undefined } : data,
    },
  };
}
