import {
  mergeAttributes,
  type AnyExtension,
  type JSONContent,
  type MarkdownParseHelpers,
  type MarkdownRendererHelpers,
  type MarkdownToken,
  type MarkdownTokenizer,
  type RenderContext,
} from '@tiptap/core';
import { TaskItem } from '@tiptap/extension-list';
import { Plugin } from '@tiptap/pm/state';
import { isRecord } from '@linnya/foundation';
import { splitInlineTokensIntoBlocks } from './portableImageBlocks';
import {
  guardReadonlyTaskCheckbox,
  READONLY_TASK_CHECKBOX_ATTRIBUTES,
  syncReadonlyTaskCheckbox,
} from '../functions/readonlyTaskCheckbox';

/**
 * 用无副作用的空块级分词器覆盖上游 `OrderedList` / `TaskList` 自带的行扫描分词器：
 * `@tiptap/core` 的 `getExtensionField` 在子类设为 `undefined` 时会继续回退父类配置，
 * 显式提供空分词器可让全部列表统一回落到 marked 标准 CommonMark/GFM `list` 分词。
 */
function createDisabledBlockTokenizer(name: string): MarkdownTokenizer {
  return {
    name,
    level: 'block',
    start: () => -1,
    tokenize: () => undefined,
  };
}

function isEmptyParagraph(node: JSONContent | undefined): boolean {
  return node?.type === 'paragraph' && (!Array.isArray(node.content) || node.content.length === 0);
}

/**
 * 列表项与任务项的 schema 均要求 `paragraph block*`；当首块是图片、标题、代码块或引用等非段落节点时
 * 补一个前置空段，避免 `Node.check()` 抛错，并在写出时还原到列表标记行。
 */
function normalizeListItemBlocks(blocks: readonly JSONContent[]): JSONContent[] {
  if (blocks.length === 0) return [{ type: 'paragraph', content: [] }];
  if (blocks[0].type === 'paragraph') return [...blocks];
  return [{ type: 'paragraph', content: [] }, ...blocks];
}

function isSameLineOrderedListToken(token: MarkdownToken): boolean {
  const nested = Array.isArray(token.tokens) ? token.tokens[0] : undefined;
  return Boolean(
    typeof token.text === 'string' &&
      token.text.length > 0 &&
      Array.isArray(token.tokens) &&
      token.tokens.length === 1 &&
      nested?.type === 'list' &&
      Boolean(nested.ordered) &&
      nested.raw === token.text,
  );
}

/**
 * 清理 marked GFM 任务列表项里的 `checkbox` token：
 * - 任务项（`stripCheckbox: true`）由 `taskItem.attrs.checked` 表达勾选状态，去掉前导 checkbox 避免落成多余文本；
 * - 有序列表里的 `[x]`（`stripCheckbox: false`）无任务节点可承载，还原为普通文本，避免丢失内容。
 */
function normalizeItemCheckboxTokens(
  tokens: readonly MarkdownToken[],
  stripCheckbox: boolean,
): MarkdownToken[] {
  if (tokens.length === 0) return [];
  const first = tokens[0];
  if (first.type === 'checkbox') {
    if (stripCheckbox) return tokens.slice(1);
    const raw = typeof first.raw === 'string' ? first.raw : '';
    return raw ? [{ type: 'text', raw, text: raw }, ...tokens.slice(1)] : tokens.slice(1);
  }
  if (
    (first.type === 'paragraph' || first.type === 'text') &&
    Array.isArray(first.tokens) &&
    first.tokens.length > 0 &&
    first.tokens[0].type === 'checkbox'
  ) {
    const inner = first.tokens;
    const nextInner = stripCheckbox
      ? inner.slice(1)
      : [
          {
            type: 'text',
            raw: typeof inner[0].raw === 'string' ? inner[0].raw : '',
            text: typeof inner[0].raw === 'string' ? inner[0].raw : '',
          },
          ...inner.slice(1),
        ];
    return [{ ...first, tokens: nextInner }, ...tokens.slice(1)];
  }
  return [...tokens];
}

function parsePortableListItemBlocks(
  token: MarkdownToken,
  helpers: MarkdownParseHelpers,
  stripCheckbox: boolean,
): JSONContent[] {
  const wrapParagraph = (content: JSONContent[]) =>
    helpers.createNode('paragraph', undefined, content);
  const parseBlockChildren = helpers.parseBlockChildren ?? helpers.parseChildren;

  if (!stripCheckbox && isSameLineOrderedListToken(token)) {
    const text = typeof token.text === 'string' ? token.text : '';
    const inlineTokens = helpers.tokenizeInline
      ? helpers.tokenizeInline(text)
      : [{ type: 'text', raw: text, text }];
    return normalizeListItemBlocks(
      splitInlineTokensIntoBlocks(inlineTokens, helpers, wrapParagraph),
    );
  }

  const rawTokens = normalizeItemCheckboxTokens(
    Array.isArray(token.tokens) ? token.tokens : [],
    stripCheckbox,
  );
  const blocks: JSONContent[] = [];
  let pendingBlockTokens: MarkdownToken[] = [];
  const flushBlockTokens = () => {
    if (pendingBlockTokens.length === 0) return;
    blocks.push(...parseBlockChildren(pendingBlockTokens));
    pendingBlockTokens = [];
  };

  for (const child of rawTokens) {
    if (child.type === 'text') {
      flushBlockTokens();
      if (Array.isArray(child.tokens) && child.tokens.length > 0) {
        blocks.push(...splitInlineTokensIntoBlocks(child.tokens, helpers, wrapParagraph));
      } else if (typeof child.text === 'string' && child.text.length > 0) {
        blocks.push(wrapParagraph([{ type: 'text', text: child.text }]));
      }
    } else if (child.type === 'checkbox') {
      if (!stripCheckbox && typeof child.raw === 'string' && child.raw.length > 0) {
        flushBlockTokens();
        blocks.push(wrapParagraph([{ type: 'text', text: child.raw }]));
      }
    } else {
      pendingBlockTokens.push(child);
    }
  }
  flushBlockTokens();

  return normalizeListItemBlocks(blocks);
}

function parsePortableListItem(
  token: MarkdownToken,
  helpers: MarkdownParseHelpers,
): JSONContent | JSONContent[] {
  if (token.type !== 'list_item') return [];
  return {
    type: 'listItem',
    content: parsePortableListItemBlocks(token, helpers, false),
  };
}

function parsePortableTaskItem(token: MarkdownToken, helpers: MarkdownParseHelpers): JSONContent {
  return helpers.createNode(
    'taskItem',
    { checked: Boolean(token.checked) },
    parsePortableListItemBlocks(token, helpers, true),
  );
}

/**
 * 统一解析 marked 标准无序 `list` token：
 * 纯普通项输出 `bulletList`，纯任务项输出 `taskList`，混排时按连续段落拆成对应的列表序列，
 * 避免上游 `TaskList` 自定义分词与 `@tiptap/markdown` 混合列表二次重切丢失缩进代码块或破坏嵌套结构。
 */
function parsePortableUnorderedList(
  token: MarkdownToken,
  helpers: MarkdownParseHelpers,
): JSONContent | JSONContent[] {
  if (token.type !== 'list' || token.ordered) return [];
  const items = Array.isArray(token.items) ? token.items : [];
  if (items.length === 0) return [];

  const groups: Array<{ readonly task: boolean; readonly items: MarkdownToken[] }> = [];
  for (const item of items) {
    const isTask = Boolean(item.task);
    const current = groups[groups.length - 1];
    if (current && current.task === isTask) {
      current.items.push(item);
    } else {
      groups.push({ task: isTask, items: [item] });
    }
  }

  const lists = groups.map(group =>
    group.task
      ? helpers.createNode(
          'taskList',
          {},
          group.items.map(item => parsePortableTaskItem(item, helpers)),
        )
      : {
          type: 'bulletList',
          content: helpers.parseChildren(group.items),
        },
  );
  return lists.length === 1 ? lists[0] : lists;
}

function parsePortableOrderedList(
  token: MarkdownToken,
  helpers: MarkdownParseHelpers,
): JSONContent | JSONContent[] {
  if (token.type !== 'list' || !token.ordered) return [];
  const items = Array.isArray(token.items) ? token.items : [];
  const content = helpers.parseChildren(items);
  const start = typeof token.start === 'number' && token.start !== 1 ? token.start : null;
  return start !== null
    ? { type: 'orderedList', attrs: { start }, content }
    : { type: 'orderedList', content };
}

function listItemPrefixAndIndent(
  node: JSONContent,
  ctx: RenderContext,
): { readonly prefix: string; readonly continuationIndent: string } {
  if (node.type === 'taskItem') {
    const checked = Boolean(node.attrs?.checked);
    // GFM 任务项标记属于无序列表项 `- `，其内容缩进宽度按 `- ` 的 2 列对齐。
    return { prefix: `- [${checked ? 'x' : ' '}] `, continuationIndent: '  ' };
  }
  if (ctx.parentType === 'orderedList') {
    const parentAttrs = isRecord(ctx.meta?.parentAttrs) ? ctx.meta.parentAttrs : undefined;
    const start = typeof parentAttrs?.start === 'number' ? parentAttrs.start : 1;
    const index = typeof ctx.index === 'number' ? ctx.index : 0;
    const prefix = `${start + index}. `;
    return { prefix, continuationIndent: ' '.repeat(prefix.length) };
  }
  return { prefix: '- ', continuationIndent: '  ' };
}

function isNonOneOrderedList(node: JSONContent): boolean {
  return (
    node.type === 'orderedList' &&
    typeof node.attrs?.start === 'number' &&
    node.attrs.start !== 1
  );
}

function needsBlankLineBetweenListChildren(prev: JSONContent, next: JSONContent): boolean {
  // 紧接段落、水平线（避免 `段落\n---` 被认成 Setext 标题）、HTML 块（CommonMark Type 6 需空行收口，
  // 否则会吞掉后续代码块）、表格、块公式或起始号非 1 的有序列表（CommonMark §5.2 规定只有 `1.` 能打断段落）
  // 时必须插入空行；引用块后同样用空行收口，防止后续非 1 有序列表或图片被懒惰续行吸进引用块。
  if (
    next.type === 'paragraph' ||
    next.type === 'horizontalRule' ||
    next.type === 'fileHtmlBlock' ||
    next.type === 'table' ||
    next.type === 'blockMath' ||
    isNonOneOrderedList(next)
  ) {
    return true;
  }
  if (prev.type === 'fileHtmlBlock' || prev.type === 'blockquote') return true;
  if (
    (prev.type === 'bulletList' || prev.type === 'orderedList' || prev.type === 'taskList') &&
    prev.type === next.type
  ) {
    return true;
  }
  return false;
}

function indentBlockLines(rendered: string, indent: string): string {
  // 空行不补尾随空格：CommonMark 列表项与围栏代码块内允许空行，避免无意义空白导致二次读写抖动。
  return rendered
    .split('\n')
    .map(line => (line.length > 0 ? `${indent}${line}` : ''))
    .join('\n');
}

/**
 * 统一写出 `listItem` 与 `taskItem`：
 * - 首块为“前置空段 + 非段落首块”时直接折到标记行（如 `- ![图](…)`、`1. ![图](…)`、`- [x] ![图](…)`）；
 * - 按 CommonMark 标记列宽对齐多行首块与后续子块（`1. ` 对齐 3 格、`10. ` 对齐 4 格、`- ` / `- [ ] ` 对齐 2 格）；
 * - 空行不写尾随空格，并在 HTML 块、水平线、段落等必要边界补空行保证读写稳定。
 */
function renderPortableListItem(
  node: JSONContent,
  helpers: MarkdownRendererHelpers,
  ctx: RenderContext,
): string {
  const { prefix, continuationIndent } = listItemPrefixAndIndent(node, ctx);
  const rawContent = Array.isArray(node.content) ? node.content : [];
  const foldLeadingEmpty =
    rawContent.length >= 2 && isEmptyParagraph(rawContent[0]) && !isEmptyParagraph(rawContent[1]);
  const children = foldLeadingEmpty ? rawContent.slice(1) : rawContent;
  const indexOffset = foldLeadingEmpty ? 1 : 0;

  if (children.length === 0) return prefix;

  const renderChild = (child: JSONContent, offsetIndex: number) =>
    helpers.renderChild
      ? helpers.renderChild(child, offsetIndex)
      : helpers.renderChildren([child]);

  const firstRendered = renderChild(children[0], indexOffset);
  const firstLines = firstRendered.split('\n');
  let output = `${prefix}${firstLines[0]}`;
  for (let lineIndex = 1; lineIndex < firstLines.length; lineIndex += 1) {
    const line = firstLines[lineIndex];
    output += line.length > 0 ? `\n${continuationIndent}${line}` : '\n';
  }

  for (let childIndex = 1; childIndex < children.length; childIndex += 1) {
    const prev = children[childIndex - 1];
    const child = children[childIndex];
    const childRendered = renderChild(child, childIndex + indexOffset);
    const indented = indentBlockLines(childRendered, continuationIndent);
    const separator = needsBlankLineBetweenListChildren(prev, child) ? '\n\n' : '\n';
    output += `${separator}${indented}`;
  }

  return output;
}

export const PortableTaskItem = TaskItem.configure({ nested: true }).extend({
  // 静态 HTML 序列化与只读 DOM 共用同一复选框属性，交互编辑由下面的 NodeView 接管。
  renderHTML({ node, HTMLAttributes }) {
    return [
      'li',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { 'data-type': this.name }),
      [
        'label',
        [
          'input',
          {
            type: 'checkbox',
            checked: node.attrs.checked ? 'checked' : null,
            ...READONLY_TASK_CHECKBOX_ATTRIBUTES,
          },
        ],
        ['span'],
      ],
      ['div', 0],
    ];
  },
  addNodeView() {
    const parentNodeView = this.parent?.();
    if (!parentNodeView) return null;
    return props => {
      const view = parentNodeView(props);
      if (!view) return view;
      const isReadonly = () =>
        !props.editor.options.editable || (Boolean(props.view) && !props.view.editable);
      const checkbox =
        view.dom instanceof Element
          ? view.dom.querySelector<HTMLInputElement>("label > input[type='checkbox']")
          : null;
      if (checkbox) {
        syncReadonlyTaskCheckbox(checkbox, isReadonly());
        guardReadonlyTaskCheckbox(checkbox, isReadonly);
      }
      return view;
    };
  },
  addProseMirrorPlugins() {
    const parentPlugins = this.parent?.() ?? [];
    const editor = this.editor;
    const syncPlugin = new Plugin({
      view: editorView => {
        const syncAll = () => {
          const readonly = !editor.options.editable || !editorView.editable;
          for (const checkbox of editorView.dom.querySelectorAll<HTMLInputElement>(
            "ul[data-type='taskList'] > li > label > input[type='checkbox']",
          )) {
            syncReadonlyTaskCheckbox(checkbox, readonly);
          }
        };
        syncAll();
        const observer =
          typeof MutationObserver === 'function' ? new MutationObserver(syncAll) : null;
        observer?.observe(editorView.dom, {
          attributes: true,
          attributeFilter: ['contenteditable'],
        });
        return {
          update: syncAll,
          destroy: () => observer?.disconnect(),
        };
      },
    });
    return [...parentPlugins, syncPlugin];
  },
  parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
    return parsePortableTaskItem(token, helpers);
  },
  renderMarkdown(node: JSONContent, helpers: MarkdownRendererHelpers, ctx: RenderContext) {
    return renderPortableListItem(node, helpers, ctx);
  },
});

/**
 * 统一配置便携文档中的有序列表、无序列表、列表项、任务列表与任务项：
 * 禁用上游会丢代码块和漂移缩进的自定义列表分词器，全部回落到 marked 标准 GFM 列表分词，
 * 并与图片拆块规则共享同一列表项解析与写出管线。
 */
export function configurePortableLists(extension: AnyExtension): AnyExtension {
  if (extension.type === 'node' && extension.name === 'orderedList') {
    return extension.configure().extend({
      markdownTokenName: 'list',
      markdownTokenizer: createDisabledBlockTokenizer('orderedList'),
      parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
        return parsePortableOrderedList(token, helpers);
      },
    });
  }
  if (extension.type === 'node' && extension.name === 'bulletList') {
    return extension.configure().extend({
      markdownTokenName: 'list',
      parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
        return parsePortableUnorderedList(token, helpers);
      },
    });
  }
  if (extension.type === 'node' && extension.name === 'listItem') {
    return extension.configure().extend({
      parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
        return parsePortableListItem(token, helpers);
      },
      renderMarkdown(node: JSONContent, helpers: MarkdownRendererHelpers, ctx: RenderContext) {
        return renderPortableListItem(node, helpers, ctx);
      },
    });
  }
  if (extension.type === 'node' && extension.name === 'taskList') {
    return extension.configure().extend({
      // 取消注册独立的 `taskList` token handler 与自定义分词，避免 `@tiptap/markdown` 对混排列表做二次行切分。
      markdownTokenName: 'list',
      markdownTokenizer: createDisabledBlockTokenizer('taskList'),
      parseMarkdown: () => [],
    });
  }
  if (extension.type === 'node' && extension.name === 'taskItem') {
    return extension.configure().extend({
      parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
        return parsePortableTaskItem(token, helpers);
      },
      renderMarkdown(node: JSONContent, helpers: MarkdownRendererHelpers, ctx: RenderContext) {
        return renderPortableListItem(node, helpers, ctx);
      },
    });
  }
  if (extension.type === 'extension' && typeof extension.config.addExtensions === 'function') {
    return extension.configure().extend({
      addExtensions() {
        const children = this.parent?.() ?? [];
        return children.map(child => configurePortableLists(child));
      },
    });
  }
  return extension;
}
