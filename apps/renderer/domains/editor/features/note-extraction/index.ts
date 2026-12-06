// 块菜单“抽成新笔记”：把一节或一段移到新笔记，别处指向它的引用一起改指新笔记。
export { editorNoteExtraction } from './orchestration/editorNoteExtraction';
export { createNoteExtraction, type NoteExtraction, type NoteExtractionDependencies } from './orchestration/noteExtraction';
export type { NoteExtractionPort } from './definitions/noteExtraction';
