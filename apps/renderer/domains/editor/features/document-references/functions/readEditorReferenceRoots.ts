import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { ReferenceRootSummary } from '@linnya/markdown-document-core/references';

/** 编辑器正文的根块摘要，交给 markdown-document-core 的小节规则（与预览读 JSON 的那一份同一套规则）。 */
export function readEditorReferenceRoots(doc: ProseMirrorNode): ReferenceRootSummary[] {
  const roots: ReferenceRootSummary[] = [];
  doc.forEach(root => {
    const id: unknown = root.attrs.id;
    if (root.type.name !== 'rootBlock' || typeof id !== 'string' || !id) return;
    const content = root.firstChild;
    const level: unknown = content?.type.name === 'headingBlock' ? content.attrs.level : null;
    roots.push({ id, headingLevel: typeof level === 'number' ? level : null, text: content?.textContent ?? '' });
  });
  return roots;
}
