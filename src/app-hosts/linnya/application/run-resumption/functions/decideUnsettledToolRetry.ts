import type { UnsettledToolRetryPolicy } from '../definitions/toolResultReceipts';
import { canRetryRegisteredProductTool } from '../../../plugin-registry/registeredContributions';

// 只包含已知无外部写入的读取，以及由持久 child owner 保证原身份的嵌入调用。
// 这不是工具参数幂等缓存；重复读取允许得到新内容，未知写入绝不据名称相似而推断安全。
const replayableTools = new Set([
  'list_files',
  'read_file',
  'grep',
  'tool_output_read',
  'web_search',
  'search_web',
  'assemble_web_sources',
  'web_read',
  'image_search',
  'task_read',
  'skill',
  'subagent',
  'subrun_batch',
]);

/** 没有结果凭据时才询问当前授权。判定不读取断点，也不执行工具。 */
export const decideUnsettledToolRetry: UnsettledToolRetryPolicy = name => {
  if (replayableTools.has(name) || canRetryRegisteredProductTool(name)) return { kind: 'retry' };
  return { kind: 'blocked', reason: `The result of ${name} is unknown; owner reconciliation is required` };
};
