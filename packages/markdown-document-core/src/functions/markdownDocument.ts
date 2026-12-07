import { getSchema } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import type { Schema } from '@tiptap/pm/model';
import { JsonValueSchema, type JsonValue } from '@app/schemas';
import { assertMarkdownDocument } from './assertMarkdownDocument';
import { createMarkdownDocumentExtensions } from './createMarkdownDocumentExtensions';
import { createIsolatedMarked } from './createIsolatedMarked';
import { createMarkdownDocumentFragment } from './readonlyMarkdownDocument';

let cachedExtensions: ReturnType<typeof createMarkdownDocumentExtensions> | null = null;
let cachedSchema: Schema | null = null;
let cachedManager: MarkdownManager | null = null;

function readExtensions() {
  cachedExtensions ??= createMarkdownDocumentExtensions();
  return cachedExtensions;
}
function readSchema(): Schema {
  cachedSchema ??= getSchema(readExtensions());
  return cachedSchema;
}
function readManager(): MarkdownManager {
  // 本包的转换也不读写全局 marked：别处往全局单例登记的分词函数或改的选项不会悄悄改变正文解析。
  cachedManager ??= new MarkdownManager({
    extensions: readExtensions(),
    marked: createIsolatedMarked(),
  });
  return cachedManager;
}

export function assertPortableMarkdownDocument(content: JsonValue): void {
  assertMarkdownDocument(content, readSchema());
}

export function parseMarkdownDocument(markdown: string): JsonValue {
  const schema = readSchema();
  const parsed = readManager().parse(markdown);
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
  const schema = readSchema();
  const node = assertMarkdownDocument(content, schema);
  if (node.type !== schema.topNodeType) throw new Error('Markdown content must be a document');
  return readManager().serialize(node.toJSON());
}
export { createMarkdownDocumentFragment };
