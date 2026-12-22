import { MarkdownImageAttrsSchema } from '@app/schemas';
import {
  listAdoptableMarkdownImageSources,
  projectAdmissibleMarkdownBlocks,
  projectAvailableMarkdownImages,
} from '@linnya/markdown-document-core/block-event-admission';
import {
  importMarkdownToDocJson,
  parseMarkdownToBlocksInNode,
  type MarkdownDocJson,
} from '../../normalization';
import {
  adoptMarkdownImageSource,
  type AdoptedMarkdownImageSource,
} from '../functions/adoptMarkdownImageSource';

/** 图片本身收不进来时返回 null；存储或数据库故障必须抛出，不能当成“这张图没有”。 */
export type AdmitAvailableMarkdownImage = (
  locator: string
) => Promise<AdoptedMarkdownImageSource | null>;

/**
 * 用户把回答另存为文档：能收的图片成为文档图片，收不进来的留下文字或链接；写错的图表等不合格的块
 * 按原文留成代码块。正文不因其中一块失败。
 * Agent 与 CLI 写文件不走这里，仍由严格准入报错，让写作者自己改正。
 */
export async function buildMarkdownDocumentFromAnswer(params: {
  readonly markdown: string;
  readonly admitImage: AdmitAvailableMarkdownImage;
}): Promise<{ readonly document: MarkdownDocJson | null; readonly omittedImageCount: number }> {
  const parsed = projectAdmissibleMarkdownBlocks(await parseMarkdownToBlocksInNode(params.markdown));
  const sources = new Map<string, AdoptedMarkdownImageSource>();
  for (const locator of listAdoptableMarkdownImageSources(parsed)) {
    const source = await params.admitImage(locator);
    if (source) sources.set(locator, source);
  }
  const { events, omittedImageCount } = projectAvailableMarkdownImages(
    parsed,
    new Set(sources.keys())
  );
  const { docJson: document } = await importMarkdownToDocJson(params.markdown, async () => events);
  for (const root of document?.content ?? []) {
    const node = root.content?.[0];
    if (node?.type !== 'imageBlock') continue;
    const input = MarkdownImageAttrsSchema.parse(node.attrs);
    const source = sources.get(input.src);
    if (!source) throw new Error('图片来源没有接管，不能写入文档。');
    node.attrs = adoptMarkdownImageSource({ input, source, id: input.id });
  }
  return { document, omittedImageCount };
}
