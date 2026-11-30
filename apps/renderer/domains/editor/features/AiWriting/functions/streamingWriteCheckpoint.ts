import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import type { StreamingStateSnapshot } from '../../../extensions/clipboard/markdown/StreamingMarkdownCommands'

/** 一次 AI 写作开始时的样子：模型重试撤回正文时回到这里重新写。 */
export interface StreamingWriteCheckpoint {
  readonly doc: ProseMirrorNode
  readonly streamingState: StreamingStateSnapshot
}

/**
 * 把文档换回写作开始时的样子，只替换两份文档之间变化的那一段，其余节点原样保留。
 * 不按插入位置推算范围：首个分片会填进空块、之后的块接在根块后面，各种插入路径都由比对统一覆盖。
 * 写作期间用户若在别处同时编辑，那处修改落在比对范围内时也会一并换回；流式插入位置本来就不随并发编辑映射，这里不另作处理。
 * 返回 null 表示文档没有变化（作废的那次尝试还没写进任何内容）。
 */
export function buildStreamRevertTransaction(state: EditorState, startDoc: ProseMirrorNode): Transaction | null {
  const start = startDoc.content.findDiffStart(state.doc.content)
  if (start === null) return null
  const end = startDoc.content.findDiffEnd(state.doc.content)
  if (!end) return null
  let endA = end.a
  let endB = end.b
  // 内容有重复时首尾比对会交叉（例如原文结尾和新写的开头相同），按 ProseMirror 读取 DOM 变更的做法把结尾挪到起点之后。
  const overlap = start - Math.min(endA, endB)
  if (overlap > 0) {
    endA += overlap
    endB += overlap
  }
  return state.tr
    .replace(start, endB, startDoc.slice(start, endA))
    // 作废的文字和撤回它的这一步都不该出现在撤销记录里：撤销重试后的内容就回到写作开始时。
    .setMeta('addToHistory', false)
}
