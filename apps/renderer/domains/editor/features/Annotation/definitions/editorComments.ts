import type { ComputedRef, InjectionKey, Ref, WritableComputedRef } from 'vue'
import type { DocumentCommentFailureCode, DocumentCommentQuote, DocumentCommentThread } from '@app/schemas'
import type { CommentAgentDirectory, CommentAgentRunStates, DocumentCommentsController } from '@/domains/comments'
import type { AnnotationTarget } from '../functions/resolveAnnotationTarget'
import type { CommentSurface } from './commentSurface'

/** 正在写、还没写进正文的评论。一份文档同时只有一条。 */
export interface CommentDraft {
  /** 写进正文后沿用，标记的位置因此不用重新找。 */
  readonly id: string
  readonly blockId: string
  readonly quote: DocumentCommentQuote | null
  readonly body: string
  readonly error: DocumentCommentFailureCode | null
}

/** 当前 Editor 的评论在正文旁的显示状态，列、弹出卡片和段落图标共用。 */
export interface EditorComments {
  readonly controller: ComputedRef<DocumentCommentsController | null>
  /** 能把评论交给谁；外层窗格没有提供时没有 @。 */
  readonly agents: ComputedRef<CommentAgentDirectory | undefined>
  /** 各条讨论交给 Agent 之后的样子，与右侧列表是同一份。 */
  readonly agentRuns: ComputedRef<CommentAgentRunStates | undefined>
  readonly surface: ComputedRef<CommentSurface>
  /** 评论列挂在哪；外层窗格挂进页面以后才有。 */
  readonly layer: Readonly<Ref<HTMLElement | null>>
  readonly columnWidth: Readonly<Ref<number>>
  /** 每段未解决的评论，按文字先后；没有的段落不在里面。 */
  readonly threadsByBlock: ComputedRef<ReadonlyMap<string, readonly DocumentCommentThread[]>>
  readonly activeThreadId: WritableComputedRef<string | null>
  /** 正在看或正在写的那一段。 */
  readonly heldBlockId: ComputedRef<string | null>
  readonly draft: ComputedRef<CommentDraft | null>
  /** 正在写的这条在所在段落里排第几。 */
  readonly draftIndex: ComputedRef<number>
  /** 鼠标停着的标记或卡片，两边互相加深。 */
  readonly hoveredThreadIds: ComputedRef<ReadonlySet<string>>
  /** 弹出卡片开在哪一段。 */
  readonly popoverBlockId: ComputedRef<string | null>
  /** 弹出卡片对齐的图标；还没挂上（例如正在滚过去）时为 null。 */
  readonly popoverAnchor: ComputedRef<HTMLElement | null>
  setHoveredThread(threadId: string | null): void
  /** 在这里写一条评论；正在写的那条先收尾。返回草稿编号，段落不在时返回 null。 */
  startDraft(target: AnnotationTarget): string | null
  writeDraft(body: string): void
  submitDraft(): void
  cancelDraft(): void
  /** 按下段落右侧的图标。 */
  activateHandle(blockId: string): void
  closePopover(): void
  /** 图标挂载时登记自己，返回注销函数。 */
  registerHandle(blockId: string, element: HTMLElement): () => void
}

export const EDITOR_COMMENTS_KEY: InjectionKey<EditorComments> = Symbol('EDITOR_COMMENTS_KEY')
