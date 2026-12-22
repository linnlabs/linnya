import { MarkdownImageAttrsSchema, type MarkdownImageAttrs } from '@app/schemas';

/** Host 接管一张图片后交回的事实；领域不知道它原来在哪个目录。 */
export interface AdoptedMarkdownImageSource {
  readonly src: string;
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
}

/** 把已接管的来源填进一个图片出现位置。Agent 写文件和回答另存共用，两条入口得到的图片事实一致。 */
export function adoptMarkdownImageSource(params: {
  readonly input: MarkdownImageAttrs;
  readonly source: AdoptedMarkdownImageSource;
  readonly id: string;
}): MarkdownImageAttrs {
  return MarkdownImageAttrsSchema.parse({
    ...params.input,
    ...params.source,
    id: params.id,
    alt: params.input.caption,
    uploadedAt: Date.now(),
  });
}
