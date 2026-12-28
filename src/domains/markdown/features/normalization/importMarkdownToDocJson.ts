/**
 * @file importMarkdownToDocJson.ts
 * @description 后端 Markdown -> doc JSON 导入入口。
 */

import {
  convertBlockEventsToDocJson,
  type MarkdownAnnotationCommentAdmitter,
} from './blockEventToDocJson';
import type { MarkdownImportIds } from './functions/createMarkdownImportIds';
import { normalizeParsedBlockEvents } from './normalizeBlockEvents';
import { parseMarkdownToBlocksInNode, parseMarkdownToBlocksInNodeSync } from './parserAdapterNode';
import { validateMarkdownDocJson } from './schemaLite';
import type { MarkdownDocJson, WasmBlockEventLike } from './types';

export interface MarkdownImportResult {
  docJson: MarkdownDocJson | null;
  blockEvents: WasmBlockEventLike[];
}

export type MarkdownBlockParser = (markdown: string) => Promise<WasmBlockEventLike[]>;

/**
 * 统一的后端 Markdown 导入入口。
 *
 * 中文说明：
 * - 默认走 Node 侧的 parser-wasm 适配器；
 * - 测试中可注入假的 parser，避免依赖真实 WASM 构建产物。
 */
export async function importMarkdownToDocJson(
  markdown: string,
  parser: MarkdownBlockParser = parseMarkdownToBlocksInNode,
  admitAnnotationComment?: MarkdownAnnotationCommentAdmitter,
  ids?: MarkdownImportIds,
): Promise<MarkdownImportResult> {
  if (!markdown.trim()) {
    return { docJson: null, blockEvents: [] };
  }

  const blockEvents = normalizeParsedBlockEvents(await parser(markdown));
  if (blockEvents.length === 0) {
    return { docJson: null, blockEvents: [] };
  }

  const rawDocJson = convertBlockEventsToDocJson(blockEvents, admitAnnotationComment, ids);
  if (!rawDocJson) {
    return { docJson: null, blockEvents };
  }

  return {
    docJson: validateMarkdownDocJson(rawDocJson),
    blockEvents
  };
}

/** 同步 VFS 只使用 Node WASM；结构准入仍走正式 normalize/convert/schema。 */
export function importMarkdownToDocJsonSync(markdown: string): MarkdownImportResult {
  const blockEvents = normalizeParsedBlockEvents(parseMarkdownToBlocksInNodeSync(markdown));
  if (!blockEvents.length) return { docJson: null, blockEvents };
  const document = convertBlockEventsToDocJson(blockEvents);
  return { docJson: document ? validateMarkdownDocJson(document) : null, blockEvents };
}
