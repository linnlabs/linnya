import { MarkdownAnnotationsSchema, type PlacedMarkdownAnnotation } from '@app/schemas';
import { describeBlockName } from '@linnya/markdown-document-core/block-text';
import type { MarkdownDocJson } from '../../normalization/runtime';

export function collectMarkdownAnnotations(document: MarkdownDocJson): PlacedMarkdownAnnotation[] {
  return document.content.flatMap(root => {
    const blockId = root.attrs?.id;
    const stored = root.attrs?.annotations;
    if (typeof blockId !== 'string' || !Array.isArray(stored) || stored.length === 0) return [];
    const label = describeBlockName(root);
    return MarkdownAnnotationsSchema.parse(stored).map(annotation => ({ blockId, label, annotation }));
  });
}
