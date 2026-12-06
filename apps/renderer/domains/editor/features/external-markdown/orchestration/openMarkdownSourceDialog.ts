import type { Editor } from '@tiptap/core'
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { useNotificationStore } from '@/app/notification'
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage'
import { showMarkdownSourceDialog } from '../store/markdownSourceDialogStore'
import { collectImageSources, ensureImageFiles } from './imageFileCache'
import { readExternalMarkdown, sliceRoots } from './readExternalMarkdown'

/**
 * 从块菜单打开时，若当前选区跨了好几个块且包含这一块，就看整个选区；否则只看这一块。
 * 这样“选中几段 → 块菜单 → 查看 Markdown 原文”与直接复制得到的是同一段文字。
 */
function readTargetSlice(editor: Editor, rootBlockPos: number, rootBlockNode: ProseMirrorNode): Slice {
  const { selection } = editor.state
  const rootEnd = rootBlockPos + rootBlockNode.nodeSize
  const coversRoot = !selection.empty && selection.from <= rootBlockPos + 1 && selection.to >= rootEnd - 1
  if (coversRoot) {
    const content = selection.content()
    if (content.content.childCount > 1 && sliceRoots(content).every(node => node.type.name === 'rootBlock')) return content
  }
  return new Slice(Fragment.from(rootBlockNode), 0, 0)
}

export async function openMarkdownSourceDialog(editor: Editor, rootBlockPos: number, rootBlockNode: ProseMirrorNode): Promise<void> {
  const slice = readTargetSlice(editor, rootBlockPos, rootBlockNode)
  try {
    // 弹窗可以等：先把图片路径查齐，显示的就是复制时真正写出的文字。
    await ensureImageFiles(editor, collectImageSources(sliceRoots(slice)))
    const projection = readExternalMarkdown(editor, slice)
    showMarkdownSourceDialog(projection.markdown, projection.summary)
  } catch (error) {
    console.error('[MarkdownSource] 读取 Markdown 原文失败', { rootBlockId: rootBlockNode.attrs.id, error })
    useNotificationStore().show(resolveCurrentEditorMessage('editor.markdownSource.openFailed'), 'error')
  }
}
