import { guaranteedRetainedToolImageCount } from '@linnlabs/linnkit/context-manager';
import { DEFAULT_TOOL_IMAGE_RETENTION, type RunId, type RuntimeEvent } from '@linnlabs/linnkit/contracts';

/**
 * Linnkit 每次请求只附带最近的工具结果图片（`toolOutput.imageRetention`），更早的会被移出请求。
 * 这里只信“一定还在请求里”的最新几张：落在这个范围外的图再读一次时必须重新附带，
 * 否则模型被告知“已在上下文里”，却再也看不到它。
 *
 * 注意：Linnya 的 Agent 都用框架默认窗口。哪个 Agent 在 contextPolicy 里改了 imageRetention，
 * 这里要改成读该 Agent 的有效策略，不能继续用默认值。
 */
const VISIBLE_TOOL_IMAGE_COUNT = guaranteedRetainedToolImageCount(DEFAULT_TOOL_IMAGE_RETENTION);

/**
 * 只把当前 run 的正式附件事实视为“模型已经见过”。历史轮次、其他 child run
 * 或仅有文件名的输出都不能证明当前模型上下文仍持有相同像素。
 * user_input 图片是任务输入，一直留在请求里；工具结果图片还要落在最新的保留窗口内。
 */
export function hasRunImageAttachment(
  events: ReadonlyArray<RuntimeEvent>,
  runId: RunId,
  sha256: string,
): boolean {
  const inUserInput = events.some(event => (
    event.run_id === runId
    && event.type === 'user_input'
    && event.attachments?.some(attachment => attachment.sha256 === sha256) === true
  ));
  if (inUserInput) return true;

  // 窗口按请求里所有工具图片计数（含仍保留的历史轮次），所以先按事件顺序展开全部工具图片，再取最新的一段。
  const toolImages = events.flatMap(event => (
    event.type === 'tool_output' && event.attachments
      ? event.attachments.map(attachment => ({ runId: event.run_id, sha256: attachment.sha256 }))
      : []
  ));
  return toolImages
    .slice(-VISIBLE_TOOL_IMAGE_COUNT)
    .some(image => image.runId === runId && image.sha256 === sha256);
}
