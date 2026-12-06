import { getSchema } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import { DOMSerializer } from '@tiptap/pm/model';
import { JsonValueSchema, type JsonValue } from '@app/schemas';
import { assertMarkdownDocument } from './assertMarkdownDocument';
import { renderMarkdownMathematics } from './renderMarkdownMathematics';
import { createMarkdownDocumentExtensions } from './createMarkdownDocumentExtensions';
import { createIsolatedMarked } from './createIsolatedMarked';

const extensions = createMarkdownDocumentExtensions();
const schema = getSchema(extensions);
// 本包的转换也不读写全局 marked：别处往全局单例登记的分词函数或改的选项不会悄悄改变正文解析。
const manager = new MarkdownManager({ extensions, marked: createIsolatedMarked() });
const domSerializer = DOMSerializer.fromSchema(schema);

export function assertPortableMarkdownDocument(content: JsonValue): void { assertMarkdownDocument(content, schema); }

export function parseMarkdownDocument(markdown: string): JsonValue {
  const parsed = manager.parse(markdown);
  // Markdown空输入不产生块；让唯一schema生成最小合法正文，避免各消费者另造空文档。
  if (!parsed.content?.length) {
    const empty = schema.topNodeType.createAndFill();
    if (!empty) throw new Error('Markdown schema cannot create an empty document');
    return JsonValueSchema.parse(empty.toJSON());
  }
  const node = assertMarkdownDocument(parsed, schema);
  return JsonValueSchema.parse(node.toJSON());
}
export function serializeMarkdownDocument(content: JsonValue): string {
  const node = assertMarkdownDocument(content, schema);
  if (node.type !== schema.topNodeType) throw new Error('Markdown content must be a document');
  return manager.serialize(node.toJSON());
}
/** DOM 由调用方显式提供；模块导入、schema 和 Markdown 转换在无 DOM 的 Node 中也可运行。 */
export function createMarkdownDocumentFragment(content: JsonValue, document: Document): DocumentFragment {
  const node = assertMarkdownDocument(content, schema);
  if (node.type !== schema.topNodeType) throw new Error('Markdown content must be a document');
  const fragment = document.createDocumentFragment();
  domSerializer.serializeFragment(node.content, { document }, fragment);
  renderMarkdownMathematics(fragment);
  return fragment;
}
