/** 够说清现状，又不会把整篇长文搬上首页。按整块截断，不切断表格、列表和代码。 */
const MAX_CHARACTERS = 1200;

const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * 取文档最上面一段：跳过开头的文档属性和标题，从第一段正文取到下一个标题之前。
 * 项目叙述习惯把现状写在最前面，下面才是分节的细节。
 */
export function takeLeadingSection(markdown: string): string {
  const lines = withoutFrontMatter(markdown.split(/\r?\n/));
  const blocks: string[][] = [];
  let current: string[] = [];
  let fence: string | null = null;
  const flush = (): void => {
    if (current.length > 0) blocks.push(current);
    current = [];
  };
  for (const line of lines) {
    const marker = FENCE.exec(line)?.[1] ?? null;
    if (fence === null && HEADING.test(line)) {
      flush();
      if (blocks.length > 0) break;
      continue;
    }
    if (fence === null && line.trim() === '') {
      flush();
      continue;
    }
    current.push(line);
    if (marker !== null) fence = fence === null ? marker : marker.startsWith(fence) ? null : fence;
  }
  flush();
  const taken: string[] = [];
  let length = 0;
  for (const block of blocks) {
    const text = block.join('\n');
    if (taken.length > 0 && length + text.length > MAX_CHARACTERS) break;
    taken.push(text);
    length += text.length;
  }
  return taken.join('\n\n');
}

function withoutFrontMatter(lines: readonly string[]): readonly string[] {
  if (lines[0] !== '---') return lines;
  const end = lines.indexOf('---', 1);
  return end === -1 ? lines : lines.slice(end + 1);
}
