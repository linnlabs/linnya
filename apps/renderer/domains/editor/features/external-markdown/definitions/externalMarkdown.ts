/** 复制给外部应用的文字与 Linnya 内部原样内容之间的差异；“Markdown 原文”弹窗逐项说明。 */
export interface ExternalMarkdownSummary {
  /** 选中的根块数。 */
  readonly blocks: number
  /** 按“接受后”写出的待审块数。 */
  readonly pendingBlocks: number
  /** 写成本机文件路径的图片数。 */
  readonly images: number
  /** 找不到本机文件、没有写出的图片数。 */
  readonly missingImages: number
  /** 没有带出的批注条数。 */
  readonly annotations: number
}

/** 图片地址到本机文件路径；null 表示查过、没有文件；undefined 表示还没查到。 */
export type ImageFileLookup = (src: string) => string | null | undefined
