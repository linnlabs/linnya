import type { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { MarkdownAnnotationsSchema } from '@app/schemas'
import { generateBlockId } from '../../../../shared/utils/idUtils'
import { createMarkdownSerializer } from '../../../../shared/utils/markdownSerializer'
import { getBlockPosIndex } from '../../extensions/position/blockPosIndex'
import { useRevisionStore } from '../../features/Revision/useRevisionStore'
import { blockEventsToRootBlockNodes, collectEditorImageSources, parseMarkdownToBlockEvents } from '../../services/markdownRuntime'

function editableBlock(editor: Editor, rootId: string) {
  if (editor.isDestroyed || !editor.isEditable || useRevisionStore(editor).getCanonicalSession(rootId)) return null
  const pos = getBlockPosIndex(editor.state.doc).get(rootId)
  if (pos === undefined) return null
  const root = editor.state.doc.nodeAt(pos)
  const child = root?.firstChild
  if (!root || child?.type.name !== 'htmlBlock' || typeof child.attrs.source !== 'string') return null
  return { root, child, pos, source: child.attrs.source }
}

/** 返回 null 时不提供源码编辑入口，包括历史和正在审阅的块。 */
export function readHtmlBlockSource(editor: Editor, rootId: string): string | null {
  return editableBlock(editor, rootId)?.source ?? null
}

/**
 * 与粘贴共用正式分块和准入。拆成多个根块仍是一次编辑，首块继承原根块身份、样式和批注。
 * 解析期间别处可继续编辑，原块已变或开始审阅时拒绝过期提交。
 */
export async function commitHtmlBlockSource(editor: Editor, rootId: string, source: string): Promise<boolean> {
  const original = editableBlock(editor, rootId)
  if (!original) return false
  if (source === original.source) return true
  // 四列续行单独解析会变成缩进代码。带上紧邻的真实列表项恢复容器，只替换本次编辑的部分。
  const previous = editor.state.doc.resolve(original.pos).nodeBefore
  const list = previous?.firstChild?.type.name === 'listItemBlock' ? previous : null
  const prefix = list ? `${createMarkdownSerializer().serialize(list)}\n\n` : ''
  const parsed = await parseMarkdownToBlockEvents(prefix + source)
  const current = editableBlock(editor, rootId)
  if (!current || current.child !== original.child) return false
  const { schema, state } = editor
  if (list && (parsed[0]?.block_type !== 'ListItemBlock' || state.doc.resolve(current.pos).nodeBefore !== list)) return false
  const events = list ? parsed.slice(1) : parsed
  const [first, ...rest] = blockEventsToRootBlockNodes(events, schema, {
    imageSources: collectEditorImageSources(state.doc), copyImages: true,
  })
  const content = first?.firstChild ?? schema.nodes.baseBlock.createChecked({ id: generateBlockId() })
  const replacement = content.type === current.child.type
    ? content.type.createChecked({ ...content.attrs, id: current.child.attrs.id }) : content
  const root = current.root.type.createChecked({
    ...current.root.attrs,
    annotations: [
      ...MarkdownAnnotationsSchema.parse(current.root.attrs.annotations ?? []),
      ...MarkdownAnnotationsSchema.parse(first?.attrs.annotations ?? []),
    ],
  }, replacement)
  const tr = closeHistory(state.tr).replaceWith(current.pos, current.pos + current.root.nodeSize, [root, ...rest])
  editor.view.dispatch(tr)
  return true
}
