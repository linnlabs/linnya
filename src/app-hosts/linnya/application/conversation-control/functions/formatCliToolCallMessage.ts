import { LINNYA_COMMAND_TOOL_NAME, LinnyaCommandToolDisplayArgsSchema, formatLinnyaCommandName } from '@app/schemas';
import type { ConversationControlRunnableToolName } from '../definitions/conversationControlUseCase';

/**
 * 外部命令行直接调用工具时，留在对话里的那条用户消息写什么。
 *
 * 文件类工具写工具名。直接运行的命令写命令与子命令：工具名对看对话的人没有信息量，
 * 连续几条都一样，分不出哪条是 render、哪条是 export。短名规则与工具卡标题共用（`formatLinnyaCommandName`）。
 */
export function formatCliToolCallMessage(
  toolName: ConversationControlRunnableToolName,
  args: Readonly<Record<string, unknown>>,
): string {
  if (toolName !== LINNYA_COMMAND_TOOL_NAME) return `CLI 调用工具：${toolName}`;
  const { argv } = LinnyaCommandToolDisplayArgsSchema.parse(args);
  return `CLI 运行命令：${formatLinnyaCommandName(argv)}`;
}
