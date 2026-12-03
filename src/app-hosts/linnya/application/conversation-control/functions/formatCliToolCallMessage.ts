import {
  CONVERSATION_CONTROL_CORE_CLI_TOOL_NAME,
  CONVERSATION_CONTROL_PLUGIN_CLI_TOOL_NAME,
  CoreCliToolDisplayArgsSchema,
  PluginCliToolDisplayArgsSchema,
  formatCliCommandName,
  type ConversationControlToolName,
} from '@app/schemas';

/**
 * 外部命令行直接调用工具时，留在对话里的那条用户消息写什么。
 *
 * 文件类工具写工具名。plugin_cli / core_cli 只是“运行一条命令”的通道，工具名对看对话的人没有信息量：
 * 连续几条都是 plugin_cli，分不出哪条是 render、哪条是 export。所以写实际运行的命令与子命令，
 * 短名规则与工具卡标题共用（`formatCliCommandName`）。
 *
 * 这里只按展示合同读两个字段，不改参数，也不参与准入；参数原样交给工具。调用前参数已通过工具 owner 的
 * 准入（`tools.validateArguments`），读不出是合同被破坏，直接抛出，不退回工具名掩盖。
 */
export function formatCliToolCallMessage(
  toolName: ConversationControlToolName,
  args: Readonly<Record<string, unknown>>,
): string {
  if (toolName === CONVERSATION_CONTROL_PLUGIN_CLI_TOOL_NAME) {
    const { plugin_id, argv } = PluginCliToolDisplayArgsSchema.parse(args);
    return `CLI 运行命令：${formatCliCommandName(`linnya-${plugin_id}`, argv)}`;
  }
  if (toolName === CONVERSATION_CONTROL_CORE_CLI_TOOL_NAME) {
    const { argv } = CoreCliToolDisplayArgsSchema.parse(args);
    return `CLI 运行命令：${formatCliCommandName('linnya', argv)}`;
  }
  return `CLI 调用工具：${toolName}`;
}
