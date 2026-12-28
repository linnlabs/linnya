import './styles/documentPreview.css';
export { createDocumentPreviewRendererPort } from './orchestration/createDocumentPreviewRendererPort';
export {
  DOCUMENT_PREVIEW_READ_PORTS_KEY,
  type DocumentPreviewTarget,
} from './definitions/documentPreview';
export { default as DocumentPreviewThumbnail } from './ui/DocumentPreviewThumbnail.vue';
export async function loadReadonlyDocumentPreview() {
  return (await import('./ui/ReadonlyDocumentPreview.vue')).default;
}
