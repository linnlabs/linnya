import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import '../definitions/annotationEditorEvents'
import type { AnnotationAnchor, AnnotationAnchors } from '../definitions/annotationAnchor'

interface AnnotationMarks {
  readonly emphasized: ReadonlySet<string>
  readonly decorations: DecorationSet
}

const annotationMarksKey = new PluginKey<AnnotationMarks>('annotationMarks')

const MARK_CLASS = 'annotation-mark'
const NO_IDS: ReadonlySet<string> = new Set()

/** 换一批要加深的标记；没有变化时返回 null。 */
export function emphasizeAnnotationMarks(state: EditorState, ids: ReadonlySet<string>): Transaction | null {
  const current = annotationMarksKey.getState(state)?.emphasized
  if (!current || (current.size === ids.size && [...ids].every(id => current.has(id)))) return null
  return state.tr.setMeta(annotationMarksKey, ids).setMeta('addToHistory', false)
}

/** 已解决、已删除、原文找不到的不画。 */
function isDrawn(anchor: AnnotationAnchor | undefined): anchor is AnnotationAnchor & { range: NonNullable<AnnotationAnchor['range']> } {
  return !!anchor?.range && anchor.attached && !anchor.resolved
}

function drawMark(anchor: AnnotationAnchor, emphasized: ReadonlySet<string>): Decoration[] {
  if (!isDrawn(anchor)) return []
  return [Decoration.inline(anchor.range.from, anchor.range.to, {
    // 指定标签名后每条批注各有一层元素，底色才会在重叠处自然叠深；只给类名会合并成同一层。
    nodeName: 'span',
    class: emphasized.has(anchor.id) ? `${MARK_CLASS} is-active` : MARK_CLASS,
    'data-annotation-id': anchor.id,
  }, { annotationId: anchor.id })]
}

/** 映射算不出来的变化：找回、丢失、缩短后接回、解决、随段落删掉又回来。 */
function needsRedraw(before: AnnotationAnchor | undefined, after: AnnotationAnchor | undefined): boolean {
  return isDrawn(before) !== isDrawn(after) || before?.earlier !== after?.earlier
}

function readMarkIds(target: EventTarget | null, root: HTMLElement): string[] {
  const ids: string[] = []
  let element = target instanceof Element ? target.closest<HTMLElement>(`.${MARK_CLASS}`) : null
  while (element && root.contains(element)) {
    if (element.dataset.annotationId) ids.push(element.dataset.annotationId)
    element = element.parentElement?.closest<HTMLElement>(`.${MARK_CLASS}`) ?? null
  }
  return ids
}

/**
 * 在正文上画批注标记，并把点击、悬停交给界面。
 *
 * 位置来自同一扩展里排在前面的跟踪插件。普通打字时装饰随事务平移，只有变了的那几条重画：
 * 批注多的长文每次按键都整份重建会拖慢输入。
 */
export function createAnnotationMarkPlugin(
  editor: Editor,
  readAnchors: (state: EditorState) => AnnotationAnchors,
): Plugin<AnnotationMarks> {
  const redraw = (decorations: DecorationSet, state: EditorState, ids: readonly string[], emphasized: ReadonlySet<string>) => {
    if (ids.length === 0) return decorations
    const anchors = readAnchors(state)
    const stale = decorations.find(undefined, undefined, spec => ids.includes(spec.annotationId))
    return decorations.remove(stale).add(state.doc, ids.flatMap(id => {
      const anchor = anchors.get(id)
      return anchor ? drawMark(anchor, emphasized) : []
    }))
  }
  let hovered = ''

  return new Plugin<AnnotationMarks>({
    key: annotationMarksKey,
    state: {
      init: (_config, state) => ({
        emphasized: NO_IDS,
        decorations: DecorationSet.create(state.doc, [...readAnchors(state).values()].flatMap(anchor => drawMark(anchor, NO_IDS))),
      }),
      apply: (transaction, marks, before, after) => {
        const emphasized: ReadonlySet<string> = transaction.getMeta(annotationMarksKey) ?? marks.emphasized
        const oldAnchors = readAnchors(before)
        const anchors = readAnchors(after)
        if (!transaction.docChanged && anchors === oldAnchors && emphasized === marks.emphasized) return marks
        const changed = [...new Set([...oldAnchors.keys(), ...anchors.keys()])].filter(id => (
          needsRedraw(oldAnchors.get(id), anchors.get(id)) || emphasized.has(id) !== marks.emphasized.has(id)
        ))
        const mapped = transaction.docChanged
          ? marks.decorations.map(new Mapping([...transaction.mapping.maps]), transaction.doc) : marks.decorations
        return { emphasized, decorations: redraw(mapped, after, changed, emphasized) }
      },
    },
    props: {
      decorations: state => annotationMarksKey.getState(state)?.decorations,
      handleDOMEvents: {
        // 不用 handleClick：表格会先接管单元格里的点击，后面的插件收不到。光标照常落在点到的位置。
        click: (view, event) => {
          // 从标记上拖选文字，松手时也有 click，这时用户是在选字。
          // 看浏览器的选区：编辑器状态里的选区稍后才更新，此刻还是点之前选着的那几个字。
          if (view.dom.ownerDocument.getSelection()?.isCollapsed !== false) {
            editor.emit('annotationMarkOpen', { annotationIds: readMarkIds(event.target, view.dom) })
          }
          return false
        },
        mouseover: (view, event) => {
          const annotationIds = readMarkIds(event.target, view.dom)
          const next = annotationIds.join()
          if (next !== hovered) {
            hovered = next
            editor.emit('annotationMarkHover', { annotationIds })
          }
          return false
        },
        mouseleave: () => {
          if (hovered) {
            hovered = ''
            editor.emit('annotationMarkHover', { annotationIds: [] })
          }
          return false
        },
      },
    },
  })
}
