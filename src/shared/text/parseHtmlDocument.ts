import { parseHTML } from 'linkedom';
import { defaultTreeAdapter, html, parse, serialize } from 'parse5';

// 只查文字时必须保留 WHATWG 解析出的文本节点。二次解析时 linkedom 会把 noscript
// 里的标记当作元素，又会原样保留 textarea 里的实体。让序列化器按普通元素转义这些
// 文本，保留查询所需的属性。正文抽取依赖原标签，必须使用默认序列化。
const textQueryTree: typeof defaultTreeAdapter = {
  ...defaultTreeAdapter,
  getTagName(element) {
    const name = element.tagName;
    return element.namespaceURI === html.NS.HTML && (name === 'textarea' || html.hasUnescapedText(name, true))
      ? 'span'
      : name;
  },
};

/** 先由 HTML 标准算法确定节点归属和顺序。保留默认的脚本标志以正确解析 noscript，不执行脚本。 */
export function parseHtmlDocument(source: string, purpose: 'document' | 'text' = 'document'): Document {
  const tree = parse(source);
  const markup = serialize(tree, purpose === 'text' ? { treeAdapter: textQueryTree } : undefined);
  return parseHTML(markup).document;
}
