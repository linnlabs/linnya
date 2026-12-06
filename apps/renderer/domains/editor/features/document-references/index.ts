export { createDocumentReferenceExtension } from './orchestration/createDocumentReferenceExtension';
export type { DocumentReferenceUiPort } from './definitions/documentReferenceUi';
export { registerDocumentTypePresentationPort } from './ports/documentTypePresentationPort';
export type { DocumentTypePresentationPort } from './definitions/documentTypePresentation';
export { copyDocumentBlockReference } from './orchestration/copyDocumentBlockReference';
export { default as DocumentReferenceReturnPill } from './ui/DocumentReferenceReturnPill.vue';
export { openDocumentOccurrence } from './orchestration/openDocumentReferenceTarget';
export type { DocumentOccurrenceHit, DocumentOccurrenceJump } from './definitions/documentOccurrenceJump';
