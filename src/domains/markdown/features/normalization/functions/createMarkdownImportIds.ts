import { generateEditorBlockId, generateEditorRootBlockId } from 'src/shared/utils/idUtils';
import type { MarkdownDocJson, ProseMirrorJsonNode } from '../types';

/** 分配范围是一次文档写入。逐段导入时也要避开未修改的表格单元、公式等嵌套节点。 */
export function createMarkdownImportIds(baseline?: MarkdownDocJson) {
  const used = new Set<string>();
  function reserveNode(node: ProseMirrorJsonNode): void {
    if (typeof node.attrs?.id === 'string') used.add(node.attrs.id);
    node.content?.forEach(reserveNode);
  }
  if (baseline) reserveNode(baseline);

  function allocate(generate: () => string): string {
    let id = generate();
    while (used.has(id)) id = generate();
    used.add(id);
    return id;
  }
  return {
    reserveImage(id: string) { used.add(id); },
    nextBlockId: () => allocate(generateEditorBlockId),
    nextRootBlockId: () => allocate(generateEditorRootBlockId),
  };
}

export type MarkdownImportIds = ReturnType<typeof createMarkdownImportIds>;
