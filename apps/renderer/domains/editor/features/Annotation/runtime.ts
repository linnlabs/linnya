// Annotation 的 TypeScript 公开入口：不引入 UI 组件与 JS 旧入口，供剪贴板等 TS 模块使用。
export { readAnnotationsFromDocument } from './functions/annotationDocumentState'
export { remapPastedAnnotations } from './functions/remapPastedAnnotations'
export { resolveAnnotationTarget } from './functions/resolveAnnotationTarget'
export { annotationCreateShortcutLabel } from './definitions/annotationShortcut'
export { mergeAnnotationsOnly, rebaseAnnotatedDocument, type RebasedDocument } from './functions/rebaseAnnotatedDocument'
export {
  withCurrentAnnotationQuotes, withDecidedAnnotationQuotes, writeBackAnnotationQuotes,
} from './orchestration/writeBackAnnotationQuotes'
export { showMergedAnnotations } from './orchestration/showMergedAnnotations'
export {
  applyDetachedChanges, followDocumentVersion, publishEditorComments, readOpenedComments, settleCommentDraft,
  withdrawEditorComments,
} from './orchestration/editorDocumentComments'
