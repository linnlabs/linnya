import { countTextUnitsZhEn } from '@app/schemas';

/**
 * 计数需要的最小节点视图。前端 ProseMirror 节点与后端持久化 JSON 节点都能直接作为入参：
 * ProseMirror 的 `type` 是带 `name` 的 NodeType、子节点通过 Fragment.forEach 遍历；
 * JSON 的 `type` 是字符串、子节点在 content 数组里。两端共用同一份遍历和计数规则。
 */
export interface DocumentTextUnitNode {
  readonly type: string | { readonly name: string };
  readonly text?: string | null;
  readonly attrs?: Readonly<Record<string, unknown>> | null;
  readonly content?:
    | readonly DocumentTextUnitNode[]
    | { forEach(callback: (node: DocumentTextUnitNode) => void): void };
}

function nodeTypeName(node: DocumentTextUnitNode): string {
  return typeof node.type === 'string' ? node.type : node.type.name;
}

function readStringAttr(node: DocumentTextUnitNode, name: string): string {
  const value = node.attrs?.[name];
  return typeof value === 'string' ? value : '';
}

function forEachChild(
  node: DocumentTextUnitNode,
  visit: (child: DocumentTextUnitNode) => void,
): void {
  const content = node.content;
  if (!content) return;
  if (Array.isArray(content)) {
    for (const child of content) visit(child);
    return;
  }
  content.forEach(child => visit(child));
}

/**
 * 统计正式文档正文的“字/词单位数”，统一复用 `@app/schemas` 的 `countTextUnitsZhEn`。
 *
 * 口径：
 * - 普通文字节点计入；同一父节点下相邻文字节点先拼接再计数，避免加粗、颜色等样式把
 *   “he**llo**”拆成两个词，块与块之间由非文字节点断开；
 * - `htmlBlock` 的显示内容是源码，计入 `attrs.source`；
 * - 图片只计说明文字 `attrs.caption`，alt 与地址不计；
 * - 文档引用、文献引用、公式、图表、音频、表格列引用等其余原子节点不计：它们的显示文字
 *   来自目标文档、来源库或节点属性，目标改名或来源变化不应改变本篇文档的字数。
 *
 * 只按节点结构懒遍历，不把 ProseMirror 文档转成 JSON；大文档计数不会构造整篇副本。
 * 已保存版本的 `char_count` 不做迁移，下一次保存时按本口径自然更新。
 */
export function countDocumentTextUnits(document: DocumentTextUnitNode): number {
  let total = 0;

  const countText = (text: string): void => {
    if (text) total += countTextUnitsZhEn(text);
  };

  const visitNode = (node: DocumentTextUnitNode): void => {
    const type = nodeTypeName(node);
    if (type === 'text') {
      countText(typeof node.text === 'string' ? node.text : '');
      return;
    }
    // htmlBlock 没有文字子节点；读取源码而不到显示后的 DOM 里取文字。
    if (type === 'htmlBlock' || type === 'fileHtmlBlock') {
      countText(readStringAttr(node, 'source'));
      return;
    }
    if (type === 'imageBlock' || type === 'image') {
      countText(readStringAttr(node, 'caption'));
      return;
    }
    // 其余原子节点（引用、文献引用、公式、图表、音频、列引用等）没有可计入的正文；
    // 只递归有子节点的结构块，表格单元格里的文字仍会照常计入。
    let pendingText = '';
    const flushText = (): void => {
      if (!pendingText) return;
      countText(pendingText);
      pendingText = '';
    };
    forEachChild(node, child => {
      if (nodeTypeName(child) === 'text') {
        pendingText += typeof child.text === 'string' ? child.text : '';
        return;
      }
      flushText();
      visitNode(child);
    });
    flushText();
  };

  visitNode(document);
  return total;
}
