import {
  SLIDES_DOCUMENT_TYPE,
  SLIDES_FILE_EXTENSION,
  SLIDES_FILE_EXTENSIONS,
} from '@plugin/slides/shared/pluginMeta';

export const slidesDocumentIdentity = {
  docType: SLIDES_DOCUMENT_TYPE,
  displayName: '演示文稿',
  fileExtension: SLIDES_FILE_EXTENSION,
  fileExtensions: SLIDES_FILE_EXTENSIONS,
  systemViews: [
    { name: 'source.js', viewKind: 'presentation_source' },
    { name: 'structure.md', viewKind: 'presentation_structure' },
  ],
} as const;

export const SLIDES_DIFF_MODES = ['normalized', 'raw'] as const;
export const slidesPreviewSettings = { usesManagedDocumentImages: true } as const;
