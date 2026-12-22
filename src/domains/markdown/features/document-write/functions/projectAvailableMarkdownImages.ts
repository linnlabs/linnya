import { MarkdownImageCaptionSchema } from '@app/schemas';
import { isRecord } from '@linnya/foundation';
import type { WasmBlockEventLike, WasmContentFragmentLike } from '../../normalization';

/**
 * 用户点按钮保存的正文没有机会按报错改写，所以在严格准入之前先把收不进来的图片换成文字或链接。
 * 只处理解析器给出的图片片段，不改写 Markdown 文字：代码里的图片语法不是图片片段，自然不受影响。
 */
interface ParsedImage {
  readonly src: string;
  readonly caption: string;
  readonly title: string;
  readonly marks: WasmContentFragmentLike['marks'];
}

function readImage(value: { readonly attrs?: unknown; readonly marks?: unknown }): ParsedImage {
  const attrs = isRecord(value.attrs) ? value.attrs : {};
  const read = (key: string) => (typeof attrs[key] === 'string' ? attrs[key] : '');
  return {
    src: read('src'),
    // 题注必须是单行；换行只是源文本折行，不能因此丢掉一张能收的图。
    caption: read('caption').replace(/\s*[\r\n]+\s*/gu, ' '),
    title: read('title'),
    marks: Array.isArray(value.marks) ? value.marks : [],
  };
}

function isAdoptable(image: ParsedImage): boolean {
  return (
    image.src.startsWith('conversation:/') &&
    MarkdownImageCaptionSchema.safeParse(image.caption).success
  );
}

function isRemote(src: string): boolean {
  return /^https?:\/\//iu.test(src) && URL.canParse(src);
}

function fileName(src: string): string {
  const [location = ''] = src.split(/[?#;]/u, 1);
  return location.slice(location.lastIndexOf('/') + 1);
}

/** 网络图片留成可点开的链接（徽章保留外层链接），其他来源只留说明文字；没有说明时用网址或文件名。 */
function toTextFragment(image: ParsedImage): WasmContentFragmentLike {
  const marks = image.marks ?? [];
  if (!isRemote(image.src)) {
    return { type: 'text', text: image.caption || fileName(image.src), marks };
  }
  return {
    type: 'text',
    text: image.caption || image.src,
    marks: marks.some(mark => mark.type === 'link')
      ? marks
      : [...marks, { type: 'link', attrs: { href: image.src } }],
  };
}

/** 图片独立成块后，紧挨着它的空白和换行已由块边界表达。 */
function trimRun(run: readonly WasmContentFragmentLike[]): WasmContentFragmentLike[] {
  const result = [...run];
  const trimEdge = (index: () => number, trim: (text: string) => string) => {
    while (result.length > 0) {
      const fragment = result[index()];
      if (fragment.type === 'text' && !fragment.marks?.some(mark => mark.type === 'code')) {
        const text = trim(fragment.text ?? '');
        if (text) {
          result[index()] = { ...fragment, text };
          return;
        }
      } else if (fragment.type !== 'hardBreak') {
        return;
      }
      result.splice(index(), 1);
    }
  };
  trimEdge(() => 0, text => text.trimStart());
  trimEdge(() => result.length - 1, text => text.trimEnd());
  return result;
}

/** 可以独立成块的图片来源，去重。表格里的图片不能成块，不列入，免得接管了却没有文档持有。 */
export function listAdoptableMarkdownImageSources(
  events: readonly WasmBlockEventLike[]
): readonly string[] {
  const images = events.flatMap(event =>
    event.block_type === 'ImageBlock'
      ? [readImage(event)]
      : (event.structured_content ?? [])
          .filter(fragment => fragment.type === 'image')
          .map(fragment => readImage(fragment))
  );
  return [...new Set(images.filter(isAdoptable).map(image => image.src))];
}

/**
 * 与网页粘贴的分块一致：可用的图片独立成块，文字在图片处断开；第一段文字保留原来的块，
 * 之后的文字另起段落（引用仍是引用）。表格粘贴会拆散整张表，所以表格里的图片只留文字。
 */
export function projectAvailableMarkdownImages(
  events: readonly WasmBlockEventLike[],
  available: ReadonlySet<string>
): { readonly events: WasmBlockEventLike[]; readonly omittedImageCount: number } {
  let omittedImageCount = 0;
  const omit = (image: ParsedImage) => {
    omittedImageCount += 1;
    return toTextFragment(image);
  };
  const toImageBlock = ({ src, caption, title }: ParsedImage): WasmBlockEventLike => ({
    block_type: 'ImageBlock',
    attrs: { src, caption, title },
  });
  const isAvailable = (image: ParsedImage) => isAdoptable(image) && available.has(image.src);

  const omitNested = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(omitNested);
    if (!isRecord(value)) return value;
    if (value.type === 'image') return omit(readImage(value));
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, omitNested(item)]));
  };

  const projectInline = (
    event: WasmBlockEventLike,
    content: readonly WasmContentFragmentLike[]
  ): WasmBlockEventLike[] => {
    const blocks: WasmBlockEventLike[] = [];
    let run: WasmContentFragmentLike[] = [];
    let ownBlockWritten = false;
    const flush = () => {
      const structured_content = trimRun(run);
      run = [];
      if (structured_content.length === 0) return;
      blocks.push(
        ownBlockWritten && event.block_type !== 'QuoteBlock'
          ? { block_type: 'BaseBlock', structured_content }
          : { ...event, structured_content, raw_content_fallback: null }
      );
      ownBlockWritten = true;
    };
    for (const fragment of content) {
      if (fragment.type !== 'image') {
        run.push(fragment);
        continue;
      }
      const image = readImage(fragment);
      if (!isAvailable(image)) {
        run.push(omit(image));
        continue;
      }
      flush();
      blocks.push(toImageBlock(image));
    }
    flush();
    return blocks;
  };

  const projected = events.flatMap(event => {
    if (event.block_type === 'ImageBlock') {
      const image = readImage(event);
      return isAvailable(image)
        ? [toImageBlock(image)]
        : [{ block_type: 'BaseBlock', structured_content: [omit(image)] }];
    }
    if (event.block_type === 'TableBlock') return [{ ...event, attrs: omitNested(event.attrs) }];
    const content = event.structured_content ?? [];
    return content.some(fragment => fragment.type === 'image')
      ? projectInline(event, content)
      : [event];
  });
  return { events: projected, omittedImageCount };
}
