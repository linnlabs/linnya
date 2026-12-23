import { parseHTML } from 'linkedom';
import { defaultTreeAdapter, html, parse, serialize } from 'parse5';

// 只查文字时必须保留 WHATWG 解析出的文本节点。二次解析时 linkedom 会把 noscript
// 里的标记当作元素，又会原样保留 textarea、title 等元素里的实体，在 SVG 和 MathML 里也一样。
// 让序列化器把它们都写成 raw-text 元素，保留属性；换个真实网页不会用的名字，免得混进按 span 之类的查询。
// 因此这种解析查不到 title、textarea、script 等原标签。正文抽取依赖原标签，必须使用默认序列化。
const textQueryTree: typeof defaultTreeAdapter = {
  ...defaultTreeAdapter,
  getTagName({ tagName }) {
    return tagName === 'title' || tagName === 'textarea' || html.hasUnescapedText(tagName, true) ? 'raw-text' : tagName;
  },
};

/** 先由 HTML 标准算法确定节点归属和顺序。保留默认的脚本标志以正确解析 noscript，不执行脚本。 */
export function parseHtmlDocument(source: string, purpose: 'document' | 'text' = 'document'): Document {
  const tree = parse(source);
  const markup = serialize(tree, purpose === 'text' ? { treeAdapter: textQueryTree } : undefined);
  return parseHTML(markup).document;
}
