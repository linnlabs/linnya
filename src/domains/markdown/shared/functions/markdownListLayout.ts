export interface MarkdownListItem {
  readonly level: number;
  /** 含分隔空格。任务框是行内正文，不计入标记宽度。 */
  readonly marker: string;
}

export interface MarkdownListLayout extends MarkdownListItem {
  readonly indent: string;
  readonly contentIndent: string;
}

export function markdownListItem(attrs: Readonly<Record<string, unknown>>): MarkdownListItem {
  const { level, listType, start, marker } = attrs;
  const number = typeof start === 'number' && Number.isFinite(start) ? Math.max(0, Math.floor(start)) : 1;
  return {
    level: typeof level === 'number' && Number.isFinite(level) ? Math.max(0, Math.floor(level)) : 0,
    marker: listType === 'ordered'
      ? `${number}${marker === ')' ? ')' : '.'} `
      : `${marker === '+' || marker === '*' ? marker : '-'} `,
  };
}

/** 每次投影独享父项栈。按实际出现的层级回退，跳级时不补虚构的父项。 */
export function createMarkdownListLayout() {
  const parents: MarkdownListLayout[] = [];
  return {
    reset() { parents.length = 0; },
    next(item: MarkdownListItem): MarkdownListLayout {
      while (parents.length && parents[parents.length - 1].level >= item.level) parents.pop();
      const parent = parents[parents.length - 1];
      // 独立复制的深层首项没有父标记，仍按原来的每级两格输出。
      const indent = parent?.contentIndent ?? '  '.repeat(item.level);
      const layout = { ...item, indent, contentIndent: indent + ' '.repeat(item.marker.length) };
      parents.push(layout);
      return layout;
    },
  };
}

/** 只处理同一项的行内文字，独立的段落和代码块不推断归属。 */
export function indentMarkdownListContinuation(text: string, layout: MarkdownListLayout): string {
  return text.replace(/\r?\n(?=[^\r\n])/g, `\n${layout.contentIndent}`);
}

/** 批注属于已知的根块。顶格写出会关闭父容器，使后面的子项变成独立块。 */
export function indentMarkdownListComment(text: string, layout?: MarkdownListLayout): string {
  return layout ? layout.contentIndent + indentMarkdownListContinuation(text, layout) : text;
}

/** 只移动整项的外层缩进，保留正文、批注相对于本项标记的列数。 */
export function reindentMarkdownListItem(text: string, indent: string): string {
  const original = text.slice(0, text.length - text.trimStart().length);
  if (original === indent) return text;
  return text.split('\n').map(line => line && line.startsWith(original)
    ? indent + line.slice(original.length) : line).join('\n');
}
