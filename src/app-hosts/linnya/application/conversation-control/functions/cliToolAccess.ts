import {
  CONVERSATION_CONTROL_CORE_CLI_TOOL_NAME,
  CONVERSATION_CONTROL_PLUGIN_CLI_TOOL_NAME,
  CONVERSATION_CONTROL_WORKSPACE_TOOL_NAMES,
  type ConversationControlToolName,
  type ConversationControlToolsRequest,
} from '@app/schemas';
import { ConversationControlError } from '../definitions/conversationControlError';

const CLI_DEFAULT_TOOLS: readonly ConversationControlToolName[] = [
  ...CONVERSATION_CONTROL_WORKSPACE_TOOL_NAMES,
  CONVERSATION_CONTROL_PLUGIN_CLI_TOOL_NAME,
  CONVERSATION_CONTROL_CORE_CLI_TOOL_NAME,
  'tool_output_read',
];

export function selectCliTools(webEnabled: boolean): readonly ConversationControlToolName[] {
  return webEnabled
    ? [...CLI_DEFAULT_TOOLS, 'web_search', 'web_read', 'image_search']
    : CLI_DEFAULT_TOOLS;
}

export function formatCliToolDescription(name: ConversationControlToolName, description: string): string {
  if (name === 'read_file') {
    // CLI 直接接收图片，临时文件路径只存在于命令行回执，不能写进 Agent 的通用工具说明。
    return `${description}\nThe CLI requires no chat model. By default, tools call saves images and PDF pages rendered with view="page_image" to temporary files and returns their local paths and dimensions in attachment_files.`;
  }
  if (name === 'web_search') {
    return `${description}\nCLI access: only ordinary search is available. Omit deep_search or set it to false.`;
  }
  if (name === 'tool_output_read') {
    return `${description}\nUse --conversation from the original receipt. With Web off, only verified read_file output from the same conversation and tool instance is available.`;
  }
  return description;
}

export function assertOfflineCliToolOutputAllowed(source: string | null): void {
  if (source !== 'read_file') {
    throw new ConversationControlError(
      'capability_unavailable',
      'With Web off, tool_output_read requires verified read_file output from the same conversation and tool instance. Check --conversation and blob_id against the original receipt.',
    );
  }
}

export function assertCliToolAvailable(name: ConversationControlToolName, webEnabled: boolean): void {
  if (!selectCliTools(webEnabled).includes(name)) {
    throw new ConversationControlError(
      'capability_unavailable',
      `CLI ${name} is disabled. Run linnya tools web on to enable Web access for this Host session.`,
    );
  }
}

export function assertCliToolCallAllowed(
  request: Extract<ConversationControlToolsRequest, { action: 'call' }>,
  webEnabled: boolean,
): void {
  assertCliToolAvailable(request.tool_name, webEnabled);
  // 外部 Agent 自己负责调查循环；避免无模型调用的 CLI 入口暗中启动付费子运行。
  if (request.tool_name === 'web_search' && request.args.deep_search === true) {
    throw new ConversationControlError(
      'invalid_request',
      'CLI web_search supports ordinary search only. Omit deep_search or set it to false; deep_search=true starts a Linnya model-backed child run.',
    );
  }
  if (request.tool_name === 'tool_output_read' && !request.conversation_id) {
    throw new ConversationControlError(
      'invalid_request',
      'tool_output_read requires --conversation from the original tool receipt. --project alone cannot identify the original conversation.',
    );
  }
}
