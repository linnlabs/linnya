/**
 * 用户要给某段写批注（段落图标、段落菜单“添加批注”、快捷键）时的统一入口。
 *
 * 中文说明：三个入口原来各自判断“这段已经有批注就不新建”，快捷键还留着“以后聚焦到已有批注”的 TODO。
 * 现在规则只在这里：已有批注（含正在写的草稿）不重复新建——列模式下批注就在正文旁边，
 * 卡片模式下批注被收起，改为打开该段卡片；没有批注时新建草稿，卡片模式下草稿也在卡片里写。
 */

export interface RequestBlockAnnotationInput {
  readonly blockId: string
  readonly getAnnotationsByBlockId: (blockId: string) => readonly unknown[]
  /** 新建一条草稿（startCreatingAnnotation），返回草稿 ID，失败返回 null。 */
  readonly createDraft: (blockId: string) => Promise<string | null>
  /** 卡片模式下打开某段卡片；列模式下不做事（由批注摆法状态决定）。 */
  readonly revealBlock: (blockId: string) => void
}

/** 返回新建草稿的 ID；没有新建（已有批注或创建失败）时返回 null。 */
export async function requestBlockAnnotation(input: RequestBlockAnnotationInput): Promise<string | null> {
  if (input.getAnnotationsByBlockId(input.blockId).length > 0) {
    input.revealBlock(input.blockId)
    return null
  }
  const annotationId = await input.createDraft(input.blockId)
  if (annotationId) input.revealBlock(input.blockId)
  return annotationId
}
