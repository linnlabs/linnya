import type {
  AnyExtension,
  JSONContent,
  MarkdownParseHelpers,
  MarkdownRendererHelpers,
  MarkdownToken,
} from '@tiptap/core';
import CodeBlock from '@tiptap/extension-code-block';
import {
  createInlineSentinel,
  createInlineSentinelPrefix,
  isGuardedInlineMark,
  resolveInlineSentinels,
  withInlineMarkSentinels,
} from './portableInlineSyntax';

function longestCharRun(text: string, ch: string): number {
  let max = 0;
  let current = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === ch) {
      current += 1;
      if (current > max) max = current;
    } else {
      current = 0;
    }
  }
  return max;
}

/**
 * 按 CommonMark §6.1 规则生成安全行内代码围栏：
 * 当代码文本自身含反引号或首尾空白时，使用长于正文最长反引号串的围栏并按规则补单空格，
 * 避免上游固定单反引号写出导致二次读回破坏代码内容或外溢空格。
 */
export function formatMarkdownCodespan(content: string): string {
  const maxTicks = longestCharRun(content, '`');
  const fence = '`'.repeat(maxTicks + 1);
  const startsOrEndsWithTick = content.startsWith('`') || content.endsWith('`');
  const startsAndEndsWithSpace =
    content.length >= 2 &&
    content.startsWith(' ') &&
    content.endsWith(' ') &&
    content.trim().length > 0;
  if (startsOrEndsWithTick || startsAndEndsWithSpace) {
    return `${fence} ${content} ${fence}`;
  }
  return `${fence}${content}${fence}`;
}

function isCodeMark(mark: NonNullable<JSONContent['marks']>[number]): boolean {
  return mark.type === 'code';
}

function outerMarksKey(node: JSONContent): string {
  const outer = (node.marks ?? [])
    .filter(mark => !isCodeMark(mark))
    .map(mark => `${mark.type}:${JSON.stringify(mark.attrs ?? null)}`)
    .sort();
  return outer.join('|');
}

function needsCustomCodespanRendering(
  node: JSONContent,
  index: number,
  siblings: readonly JSONContent[],
): boolean {
  if (node.type !== 'text' || typeof node.text !== 'string' || !Array.isArray(node.marks)) {
    return false;
  }
  if (!node.marks.some(isCodeMark)) return false;
  if (node.text.includes('`') || node.text.trim().length === 0) return true;
  // 上游按标记跨度排序时会把跨多段的 `code` 放外层、把仅覆盖一段的 `bold`/`link` 放进反引号内
  // （如 `` `static `**`from`**`(...)` `` 被写成 `` `static **from**(...)` ``）；
  // 与相邻 `code` 节点外层标记不同时，各自收口为独立代码围栏再由外层标记包裹。
  const key = outerMarksKey(node);
  const prev = index > 0 ? siblings[index - 1] : undefined;
  const next = index + 1 < siblings.length ? siblings[index + 1] : undefined;
  const prevDiffCode =
    prev !== undefined && Boolean(prev.marks?.some(isCodeMark)) && outerMarksKey(prev) !== key;
  const nextDiffCode =
    next !== undefined && Boolean(next.marks?.some(isCodeMark)) && outerMarksKey(next) !== key;
  return prevDiffCode || nextDiffCode;
}

function renderCodeBlockMarkdown(node: JSONContent, helpers: MarkdownRendererHelpers): string {
  const language = typeof node.attrs?.language === 'string' ? node.attrs.language : '';
  const body = Array.isArray(node.content) && node.content.length > 0
    ? helpers.renderChildren(node.content)
    : '';
  // info string 含反引号时改用波浪线围栏；否则反引号长度严格大于正文中最长反引号串，防止嵌套 Markdown 代码块断裂。
  const useTilde = language.includes('`');
  const fenceChar = useTilde ? '~' : '`';
  const fenceLength = Math.max(3, longestCharRun(body, fenceChar) + 1);
  const fence = fenceChar.repeat(fenceLength);
  if (!body) return `${fence}${language}\n\n${fence}`;
  return `${fence}${language}\n${body}\n${fence}`;
}

function parsePortableCodeBlock(
  token: MarkdownToken,
  helpers: MarkdownParseHelpers,
): JSONContent | JSONContent[] {
  if (token.type !== 'code') return [];
  const language = typeof token.lang === 'string' && token.lang.length > 0 ? token.lang : null;
  const text = typeof token.text === 'string' ? token.text : '';
  // 上游 CodeBlock 只接受 raw.startsWith('```'|'~~~') 或 indented，会静默丢弃 CommonMark 允许的 1~3 格缩进围栏代码块。
  return helpers.createNode(
    'codeBlock',
    { language },
    text.length > 0 ? [helpers.createTextNode(text)] : [],
  );
}

function needsGuardedInlineRendering(content: readonly JSONContent[]): boolean {
  return content.some(
    (node, index) =>
      needsCustomCodespanRendering(node, index, content) ||
      node.type === 'inlineMath' ||
      Boolean(node.marks?.some(isGuardedInlineMark)),
  );
}

/**
 * 统一渲染段落、标题、列表项、任务项与表格单元格中的行内子节点：
 * - 含反引号、首尾空白或外层标记不一致的行内代码按 CommonMark §6.1 生成安全围栏；
 * - 行内公式与强调/下划线/无色高亮/上下标先用无冲突哨兵占住边界，等相邻文本与代码围栏就位后，
 *   再按与分词器共用的同一套边界函数决定输出短写法还是显式形态，避免短写法写出后读不回来。
 */
export function renderPortableInlineChildren(
  content: readonly JSONContent[],
  helpers: MarkdownRendererHelpers,
): string {
  if (!needsGuardedInlineRendering(content)) {
    return helpers.renderChildren([...content]);
  }
  const prefix = createInlineSentinelPrefix(content);
  const codeReplacements = new Map<string, string>();
  const mathLatexById = new Map<string, string>();

  const rewritten = content.map((node, index) => {
    if (node.type === 'inlineMath') {
      const latex: unknown = node.attrs?.latex;
      if (typeof latex !== 'string') throw new Error('markdown_math_source_invalid');
      const id = String(mathLatexById.size);
      mathLatexById.set(id, latex);
      const placeholder = createInlineSentinel(prefix, `M${id}`);
      return node.marks && node.marks.length > 0
        ? { type: 'text', text: placeholder, marks: node.marks }
        : { type: 'text', text: placeholder };
    }
    if (!needsCustomCodespanRendering(node, index, content) || typeof node.text !== 'string') {
      return node;
    }
    const placeholder = createInlineSentinel(prefix, `C${codeReplacements.size}`);
    codeReplacements.set(placeholder, formatMarkdownCodespan(node.text));
    const remainingMarks = (node.marks ?? []).filter(mark => !isCodeMark(mark));
    return remainingMarks.length > 0
      ? { ...node, text: placeholder, marks: remainingMarks }
      : { type: 'text', text: placeholder };
  });

  const rendered = withInlineMarkSentinels(prefix, () => helpers.renderChildren(rewritten));
  return resolveInlineSentinels(rendered, prefix, codeReplacements, mathLatexById);
}

export const PortableCodeBlock = CodeBlock.extend({
  markdownTokenName: 'code',
  parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
    return parsePortableCodeBlock(token, helpers);
  },
  renderMarkdown(node: JSONContent, helpers: MarkdownRendererHelpers) {
    return renderCodeBlockMarkdown(node, helpers);
  },
});

/**
 * 确保宿主替换同名 `codeBlock` 交互呈现扩展（如高亮 NodeView）后，仍共用本包唯一的代码块解析与写出规则。
 */
export function configurePortableCodeBlock(extension: AnyExtension): AnyExtension {
  if (extension.type === 'node' && extension.name === 'codeBlock') {
    return extension.configure().extend({
      markdownTokenName: 'code',
      parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
        return parsePortableCodeBlock(token, helpers);
      },
      renderMarkdown(node: JSONContent, helpers: MarkdownRendererHelpers) {
        return renderCodeBlockMarkdown(node, helpers);
      },
    });
  }
  return extension;
}

/**
 * 调整上游 StarterKit 自带的 Code mark：
 * - 上游默认 `excludes: '_'` 会排斥 link/bold/italic/strike，解析 `` [`foo`](url) `` 或 `` **`foo`** `` 时抛 RangeError；
 *   改为仅排斥自身重复（`excludes: 'code'`），使便携 schema 与 Workspace schema 对同一段行内代码产生一致的 marks。
 * - `@tiptap/markdown` 按扩展 rank 从外到内套标记（priority 越低越靠内）；默认 `code` 在 `italic`/`strike` 之前，
 *   把 priority 降到 50 可保证反引号始终位于最内层，不把外层语法包进反引号。
 */
export function configurePortableInlineCode(extension: AnyExtension): AnyExtension {
  if (extension.type === 'mark' && extension.name === 'code') {
    return extension.configure().extend({
      excludes: 'code',
      priority: 50,
    });
  }
  if (extension.type === 'extension' && typeof extension.config.addExtensions === 'function') {
    return extension.configure().extend({
      addExtensions() {
        const children = this.parent?.() ?? [];
        return children.map(child => configurePortableInlineCode(child));
      },
    });
  }
  return extension;
}
