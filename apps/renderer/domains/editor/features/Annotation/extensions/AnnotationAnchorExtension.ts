import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import type { DocumentCommentQuote, DocumentCommentThread, MarkdownAnnotation } from '@app/schemas'
import { EDITOR_EPHEMERAL_TRANSACTION_META } from '../../../core/transactions/editorTransactionMeta'
import type { AnnotationAnchors, AnnotationDraftAnchor } from '../definitions/annotationAnchor'
import {
  createAnnotationAnchors,
  forgetDraftAnchor,
  isHistoryTransaction,
  trackDraftAnchor,
  updateAnnotationAnchors,
} from '../functions/annotationAnchors'
import {
  carryAnnotationLedger,
  createAnnotationLedger,
  recordStoredThreads,
  settleAnnotationsAfterHistory,
  updateAnnotationLedger,
  type AnnotationLedger,
} from '../functions/annotationLedger'
import { captureDisplayedQuote } from '../functions/annotationQuote'
import { moveAnnotationsWithText } from '../functions/moveAnnotationsWithText'
import { createAnnotationMarkPlugin } from './annotationMarkPlugin'

type AnchorCommand =
  | { readonly type: 'track-draft'; readonly draft: AnnotationDraftAnchor }
  | { readonly type: 'forget-draft'; readonly id: string }

const annotationAnchorKey = new PluginKey<AnnotationAnchors>('annotationAnchor')

const annotationLedgerKey = new PluginKey<AnnotationLedger>('annotationLedger')

const NO_ANCHORS: AnnotationAnchors = new Map()

/** 每条带原文的批注现在对应哪几个字；编辑器没有装这个扩展时（例如只读预览）为空。 */
export function readAnnotationAnchors(state: EditorState): AnnotationAnchors {
  return annotationAnchorKey.getState(state) ?? NO_ANCHORS
}

/** 这份文档打开以来有过的一条批注，最新的样子和最后所在的段落；随段落剪走、删掉的仍然记着。没有过时返回 null。 */
export function readKnownAnnotation(
  state: EditorState, id: string,
): { readonly blockId: string; readonly annotation: MarkdownAnnotation; readonly removed: boolean } | null {
  return annotationLedgerKey.getState(state)?.get(id) ?? null
}

/** 段落没了的评论在评论表里改过以后记进账本，不动正文；没有变化时返回 null。 */
export function recordStoredAnnotations(
  state: EditorState, changes: ReadonlyMap<string, DocumentCommentThread | null>,
): Transaction | null {
  const ledger = annotationLedgerKey.getState(state)
  const next = ledger && recordStoredThreads(ledger, changes)
  return !next || next === ledger ? null : state.tr.setMeta(annotationLedgerKey, next).setMeta('addToHistory', false)
}

/** 同一份文档重装正文时用：新的编辑器状态接着用原来的账本。 */
export function carryKnownAnnotations(transaction: Transaction, previousState: EditorState): Transaction {
  const previous = annotationLedgerKey.getState(previousState)
  return previous ? transaction.setMeta(annotationLedgerKey, carryAnnotationLedger(previous, transaction.doc)) : transaction
}

/** 按现在的正文重新记下这条批注说的字；原文已经找不到时返回登记时的那份。 */
export function readAnchoredQuote(state: EditorState, id: string): DocumentCommentQuote | null {
  const anchor = readAnnotationAnchors(state).get(id)
  if (!anchor) return null
  return (anchor.range && anchor.intact ? captureDisplayedQuote(state.doc, anchor.range) : null) ?? anchor.quote
}

function commandTransaction(state: EditorState, command: AnchorCommand): Transaction {
  // 只改编辑器里的运行态，不是用户编辑，不进撤销历史。
  return state.tr.setMeta(annotationAnchorKey, command).setMeta('addToHistory', false)
}

export function trackAnnotationDraft(state: EditorState, draft: AnnotationDraftAnchor): Transaction {
  return commandTransaction(state, { type: 'track-draft', draft })
}

export function forgetAnnotationDraft(state: EditorState, id: string): Transaction {
  return commandTransaction(state, { type: 'forget-draft', id })
}

/** 只有用户编辑才会拆合段落；显示修订、同步远端和装载文档时批注归属由文档本身决定。 */
function isUserEdit(transaction: Transaction): boolean {
  return transaction.docChanged && !transaction.getMeta('internal')
    && !transaction.getMeta(EDITOR_EPHEMERAL_TRANSACTION_META)
}

/**
 * 跟踪每条批注说的那几个字现在在哪里。
 *
 * 打开时按存着的原文找回，之后随每次编辑映射，不写文档；保存前才由文档会话把变了的原文写回去。
 * 正文上的标记读这里的位置，所以放在一起，跟踪在前。
 * 撤销、重做之后先把评论改回最新的样子，再按文字搬到所在的段落，所以记账的插件排在最前。
 */
export const AnnotationAnchorExtension = Extension.create({
  name: 'annotationAnchor',

  addProseMirrorPlugins() {
    return [
      new Plugin<AnnotationLedger>({
        key: annotationLedgerKey,
        state: {
          init: (_config, state) => createAnnotationLedger(state.doc),
          apply: (transaction, ledger, oldState) => {
            const replaced: AnnotationLedger | undefined = transaction.getMeta(annotationLedgerKey)
            if (replaced) return replaced
            return transaction.docChanged ? updateAnnotationLedger(ledger, transaction, oldState.doc) : ledger
          },
        },
        appendTransaction: (transactions, _oldState, newState) => {
          const ledger = annotationLedgerKey.getState(newState)
          return ledger && transactions.some(isHistoryTransaction) ? settleAnnotationsAfterHistory(newState, ledger) : null
        },
      }),
      new Plugin<AnnotationAnchors>({
        key: annotationAnchorKey,
        state: {
          init: (_config, state) => createAnnotationAnchors(state.doc),
          apply: (transaction, anchors, oldState) => {
            const moved = transaction.docChanged && transaction.doc !== oldState.doc
              ? updateAnnotationAnchors(anchors, transaction, oldState.doc) : anchors
            const command: AnchorCommand | undefined = transaction.getMeta(annotationAnchorKey)
            if (!command) return moved
            return command.type === 'track-draft'
              ? trackDraftAnchor(moved, transaction.doc, command.draft) : forgetDraftAnchor(moved, command.id)
          },
        },
        appendTransaction: (transactions, oldState, newState) => (
          transactions.some(isUserEdit)
            ? moveAnnotationsWithText(transactions, oldState.doc, newState, readAnnotationAnchors(newState)) : null
        ),
      }),
      createAnnotationMarkPlugin(this.editor, readAnnotationAnchors),
    ]
  },
})
