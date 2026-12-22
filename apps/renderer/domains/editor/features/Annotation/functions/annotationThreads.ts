import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import {
  excerptDocumentCommentText,
  sortPlacedCommentThreads,
  toCommentThread,
  type DocumentCommentThread,
  type MarkdownAnnotation,
} from '@app/schemas'
import { describeBlockName, readBlockText } from '@linnya/markdown-document-core/block-text'
import type { AnnotationAnchor, AnnotationAnchors } from '../definitions/annotationAnchor'
import { readRootId } from './annotationAnchors'
import { readRootAnnotations } from './annotationDocumentState'
import { readBaselineText } from './displayedBlockText'

/** 只剩开头一截也算改动：指不准时宁可说“原文已改动”。 */
function isCurrent(annotation: MarkdownAnnotation, anchor: AnnotationAnchor | undefined): boolean {
  return !annotation.quote || Boolean(anchor?.range && anchor.intact)
}

/** 待确认新增的段落在正文里还是空的，摘录取它将要写入的文字，与后端列出时一致。 */
function excerptRoot(root: ProseMirrorNode): string | null {
  return excerptDocumentCommentText(readBaselineText(root)?.text ?? null)
    ?? excerptDocumentCommentText(readBlockText(root))
}

interface RootThreads {
  readonly node: ProseMirrorNode
  /** 每条批注找不找得到原文；跨段的批注会因为别的段落变化而变，不能只看这一段。 */
  readonly current: readonly boolean[]
  readonly threads: readonly DocumentCommentThread[]
}

export type AnnotationThreadReader = (doc: ProseMirrorNode, anchors: AnnotationAnchors) => readonly DocumentCommentThread[]

/**
 * 把正文里的批注读成讨论，顺序与 `linnya comments list` 一致。
 *
 * 每次按键都会调用，所以按根块记着上次的结果：没变的段落沿用原来的对象，全部没变时返回同一个数组，
 * 界面据此判断要不要更新。
 */
export function createAnnotationThreadReader(): AnnotationThreadReader {
  let cache = new Map<string, RootThreads>()
  let latest: readonly DocumentCommentThread[] = []

  const readRoot = (
    node: ProseMirrorNode, position: number, blockId: string, anchors: AnnotationAnchors, current: readonly boolean[],
  ): readonly DocumentCommentThread[] => {
    const previous = new Map(cache.get(blockId)?.threads.map(thread => [thread.id, thread]))
    const label = describeBlockName(node)
    const annotations = readRootAnnotations(node)
    // 只有批注整段的才显示段落开头的文字。
    const excerpt = annotations.every(annotation => annotation.quote) ? null : excerptRoot(node)
    return sortPlacedCommentThreads(annotations.map((annotation, index) => {
      const thread: DocumentCommentThread = {
        ...toCommentThread({ blockId, label, annotation }, excerpt),
        anchor: current[index] ? 'current' : 'changed',
      }
      const before = previous.get(annotation.id)
      const range = anchors.get(annotation.id)?.range
      return {
        thread: before && JSON.stringify(before) === JSON.stringify(thread) ? before : thread,
        order: 0,
        start: range ? range.from - position : 0,
      }
    }))
  }

  return (doc, anchors) => {
    const next = new Map<string, RootThreads>()
    const threads: DocumentCommentThread[] = []
    doc.forEach((node, position) => {
      const blockId = readRootId(node)
      const annotations = readRootAnnotations(node)
      if (blockId === null || annotations.length === 0) return
      const current = annotations.map(annotation => isCurrent(annotation, anchors.get(annotation.id)))
      const known = cache.get(blockId)
      const root = known?.node === node && known.current.every((value, index) => value === current[index])
        ? known : { node, current, threads: readRoot(node, position, blockId, anchors, current) }
      next.set(blockId, root)
      threads.push(...root.threads)
    })
    cache = next
    if (threads.length !== latest.length || threads.some((thread, index) => thread !== latest[index])) latest = threads
    return latest
  }
}
