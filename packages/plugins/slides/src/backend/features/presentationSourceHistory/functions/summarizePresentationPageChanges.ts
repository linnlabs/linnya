import type { DocumentVersionChange } from '@app/schemas';
import type { PresentationPageFingerprint } from './presentationPageContent';
import { alignPresentationPages } from './alignPresentationPages';

/**
 * 这一版相对上一版改了、新增了、移动了哪几页，页码按这一版；删掉的页在这一版里没有页码，只给页数。
 * 与历史面板的逐页对比用同一套页面对应关系，列表里说的和对比里看到的才一致。
 * 页面都没变（只改了标题、主题，或源码改了但画面相同）时说成整体改动。
 */
export function summarizePresentationPageChanges(
  before: readonly PresentationPageFingerprint[],
  after: readonly PresentationPageFingerprint[],
): Extract<DocumentVersionChange, { kind: 'pages' | 'document' }> {
  const changed: number[] = [];
  const added: number[] = [];
  const moved: number[] = [];
  let removedCount = 0;
  for (const row of alignPresentationPages(before, after)) {
    switch (row.kind) {
      case 'changed': changed.push(row.after + 1); break;
      case 'added': added.push(row.after + 1); break;
      case 'moved': moved.push(row.after + 1); break;
      case 'removed': removedCount += 1; break;
      case 'same': break;
    }
  }
  if (changed.length + added.length + moved.length + removedCount === 0) return { kind: 'document' };
  return { kind: 'pages', changed, added, ...(moved.length > 0 ? { moved } : {}), removedCount };
}
