import type { AnnotationTarget } from '../functions/resolveAnnotationTarget'

/**
 * 用户要写批注（选中工具条、段落图标、段落菜单、快捷键、卡片里的“再写一条”）时的统一入口。
 *
 * 同一处可以有很多条批注，总是新写一条。正在写的那条先按“离开”收尾，写了一半的内容不丢；
 * 卡片模式下批注被收起，所以写之前打开该段的卡片。
 */
export interface RequestAnnotationInput {
  readonly target: AnnotationTarget
  /** 收尾正在写的批注：有内容就保存，空的取消。 */
  readonly settlePending: () => void
  /** 新建一条草稿（startCreatingAnnotation），返回草稿 ID，失败返回 null。 */
  readonly createDraft: (target: AnnotationTarget) => Promise<string | null>
  /** 卡片模式下打开某段卡片；列模式下不做事（由批注摆法状态决定）。 */
  readonly revealBlock: (blockId: string) => void
}

/** 返回新建草稿的 ID；创建失败时返回 null。 */
export async function requestAnnotation(input: RequestAnnotationInput): Promise<string | null> {
  input.settlePending()
  const annotationId = await input.createDraft(input.target)
  if (annotationId) input.revealBlock(input.target.blockId)
  return annotationId
}
