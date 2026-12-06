import { reactive, readonly } from 'vue';
import type { NoteExtractionFolder, NoteExtractionKeep, ReadyNoteExtractionPreview } from '../definitions/noteExtraction';

interface NoteExtractionDialogState {
  visible: boolean;
  saving: boolean;
  preview: ReadyNoteExtractionPreview | null;
  folders: NoteExtractionFolder[];
  name: string;
  folderId: string | null;
  keep: NoteExtractionKeep;
  error: string | null;
  /** 原文在预览后又改过、已按最新内容重新计算时的提示。 */
  notice: string | null;
}

// 同一时间只有一个“抽成新笔记”对话框；编辑器实例不放进响应式状态，由编排层自己持有。
const state = reactive<NoteExtractionDialogState>({
  visible: false, saving: false, preview: null, folders: [], name: '', folderId: null, keep: 'reference', error: null, notice: null,
});

export const noteExtractionDialogState = readonly(state);

export function showNoteExtraction(input: {
  readonly preview: ReadyNoteExtractionPreview;
  readonly folders: readonly NoteExtractionFolder[];
  readonly folderId: string | null;
  readonly name: string;
}): void {
  Object.assign(state, {
    visible: true, saving: false, preview: input.preview, folders: [...input.folders], name: input.name,
    folderId: input.folderId, keep: 'reference', error: null, notice: null,
  });
}

export function replaceNoteExtractionPreview(preview: ReadyNoteExtractionPreview, notice: string): void {
  state.preview = preview;
  state.notice = notice;
  state.error = null;
}

export function setNoteExtractionFolders(folders: readonly NoteExtractionFolder[], folderId: string | null): void {
  state.folders = [...folders];
  state.folderId = folderId;
}

export function setNoteExtractionName(name: string): void {
  state.name = name;
  state.error = null;
}

export function setNoteExtractionFolder(folderId: string | null): void {
  state.folderId = folderId;
  state.error = null;
}

export function setNoteExtractionKeep(keep: NoteExtractionKeep): void {
  state.keep = keep;
}

export function setNoteExtractionSaving(saving: boolean): void {
  state.saving = saving;
}

export function failNoteExtraction(message: string): void {
  state.error = message;
}

export function closeNoteExtraction(): void {
  state.visible = false;
  state.saving = false;
}
