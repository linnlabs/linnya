import type { MarkdownBlockExtractionBlocker } from '@app/schemas';
import type { EditorMessageKey, EditorMessageResolver } from '../../../definitions/editorMessages';
import type { NoteExtractionFolder, NoteExtractionFolderChoice, NoteExtractionSummary } from '../definitions/noteExtraction';

/** 对话框开头一句：抽的是哪一节、到哪里为止、共几个块、带走哪些小节。 */
export function readNoteExtractionLead(preview: NoteExtractionSummary, message: EditorMessageResolver): string {
  if (preview.kind === 'block') return message('editor.noteExtraction.lead.block');
  const subsections = preview.subsections.length
    ? message('editor.noteExtraction.lead.subsections', {
      names: preview.subsections.map(name => message('editor.noteExtraction.lead.quoted', { name })).join(message('editor.noteExtraction.lead.separator')),
    })
    : '';
  const params = { label: preview.label, end: preview.endBefore ?? '', count: preview.blockCount, subsections };
  return message(preview.endBefore ? 'editor.noteExtraction.lead.section' : 'editor.noteExtraction.lead.sectionToEnd', params);
}

/** 抽出会顺带改动的东西：别处指向这里的引用、跟着走的批注。没有就不写。 */
export function readNoteExtractionImpact(preview: NoteExtractionSummary, message: EditorMessageResolver): string[] {
  const section = preview.kind === 'section';
  return [
    ...(preview.referenceCount > 0
      ? [message(section ? 'editor.noteExtraction.impact.sectionReferences' : 'editor.noteExtraction.impact.blockReferences', { count: preview.referenceCount })]
      : []),
    ...(preview.annotationCount > 0
      ? [message(section ? 'editor.noteExtraction.impact.sectionAnnotations' : 'editor.noteExtraction.impact.blockAnnotations', { count: preview.annotationCount })]
      : []),
  ];
}

const BLOCKER_MESSAGES = {
  pending_revision: 'editor.noteExtraction.blocked.pendingRevision',
  referencing_pending_revision: 'editor.noteExtraction.blocked.referencingPendingRevision',
  whole_document: 'editor.noteExtraction.blocked.wholeDocument',
} as const satisfies Record<MarkdownBlockExtractionBlocker['reason'], EditorMessageKey>;

export function readNoteExtractionBlocker(blocker: MarkdownBlockExtractionBlocker, message: EditorMessageResolver): string {
  return message(BLOCKER_MESSAGES[blocker.reason], blocker.reason === 'referencing_pending_revision' ? { title: blocker.title } : undefined);
}

/** 文件夹按完整路径显示并排序，根目录排第一。 */
export function readNoteExtractionFolderChoices(folders: readonly NoteExtractionFolder[], rootLabel: string): NoteExtractionFolderChoice[] {
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const path = (folder: NoteExtractionFolder): string => {
    const names: string[] = [];
    // 父链不会成环：工作区移动文件夹时已拒绝把它放进自己的子孙。
    for (let current: NoteExtractionFolder | undefined = folder; current; current = current.parentId ? byId.get(current.parentId) : undefined) {
      names.unshift(current.name);
    }
    return names.join(' / ');
  };
  return [
    { id: null, label: rootLabel },
    ...folders.map(folder => ({ id: folder.id, label: path(folder) })).sort((left, right) => left.label.localeCompare(right.label, 'zh-CN')),
  ];
}
