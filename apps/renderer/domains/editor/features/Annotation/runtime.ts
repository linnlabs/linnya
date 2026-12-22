// Annotation 的 TypeScript 公开入口：不引入 UI 组件与 JS 旧入口，供剪贴板等 TS 模块使用。
export { appendCommittedAnnotations, readAddedAnnotations, readAnnotationsFromDocument } from './functions/annotationDocumentState'
export { carryKnownAnnotations } from './extensions/AnnotationAnchorExtension'
export { remapPastedAnnotations } from './functions/remapPastedAnnotations'
export { resolveAnnotationTarget } from './functions/resolveAnnotationTarget'
export { annotationCreateShortcutLabel } from './definitions/annotationShortcut'
export { rebaseKeepingQuotes } from './functions/annotationQuoteUpdates'
export {
  withCurrentAnnotationQuotes, withDecidedAnnotationQuotes, writeBackAnnotationQuotes,
} from './orchestration/writeBackAnnotationQuotes'
export {
  followDocumentVersion, publishEditorComments, readOpenedAnnotations, readOpenedComments, settleCommentDraft,
  withdrawEditorComments,
} from './orchestration/editorDocumentComments'
