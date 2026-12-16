import type { Editor } from '@tiptap/core'
import type { StreamingStateSnapshot } from '../StreamingMarkdownCommands'

/** 解析器输出由队列校验。仅在收尾、有正文写入且光标仍跟随写作起点时返回最后的插入位置。 */
export function processQueue(
  editor: Editor,
  pluginState: StreamingStateSnapshot,
  events: readonly unknown[],
  options?: { finalize?: boolean; errorOccurred?: boolean },
): number | null | undefined
