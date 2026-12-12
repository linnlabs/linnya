import {
  ConversationToolMessageMetadataSchema,
  SubagentPresentationArgsSchema,
  SubagentResultSchema,
  WebSearchArgsSchema,
  WebSearchResultSchema,
} from '@app/schemas';
import { expect, it } from 'vitest';
import { buildToolResultFromMessage } from '../../../services/message/tool/buildToolResultFromMessage';
import { createConversationVisualRowFixtureMessages } from './createConversationVisualRowFixtureMessages';

it('visual-row 夹具用当前工具消息合同构造搜索卡和子任务卡', () => {
  const tools = createConversationVisualRowFixtureMessages().filter(message => message.type === 'tool_calls');
  expect(tools.map(tool => tool.metadata.tool_name)).toEqual(['web_search', 'subagent']);

  for (const tool of tools) {
    const metadata = ConversationToolMessageMetadataSchema.parse(tool.metadata);
    const result = buildToolResultFromMessage(tool.content, metadata);
    if (metadata.tool_name === 'web_search') {
      const args = WebSearchArgsSchema.parse(metadata.args);
      expect(WebSearchResultSchema.parse(result).data.query).toBe(args.query);
    } else {
      const args = SubagentPresentationArgsSchema.parse(metadata.args);
      expect(SubagentResultSchema.parse(result).data.description).toBe(args.description);
    }
  }
});
