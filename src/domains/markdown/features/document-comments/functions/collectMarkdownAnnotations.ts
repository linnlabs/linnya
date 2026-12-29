import { MarkdownAnnotationsSchema, type PlacedMarkdownAnnotation } from '@app/schemas';
import { describeBlockName } from '@linnya/markdown-document-core/block-text';
import type { MarkdownDocJson } from '../../normalization/runtime';

export function collectMarkdownAnnotations(document: MarkdownDocJson): PlacedMarkdownAnnotation[] {
  // 空段也参与长文遍历。只有真正带批注的根才需要生成列表项。
  const placed: PlacedMarkdownAnnotation[] = [];
  for (const root of document.content) {
    const blockId = root.attrs?.id;
    const stored = root.attrs?.annotations;
    if (typeof blockId !== 'string' || !Array.isArray(stored) || stored.length === 0) continue;
    const label = describeBlockName(root);
    for (const annotation of MarkdownAnnotationsSchema.parse(stored)) {
      placed.push({ blockId, label, annotation });
    }
  }
  return placed;
}
