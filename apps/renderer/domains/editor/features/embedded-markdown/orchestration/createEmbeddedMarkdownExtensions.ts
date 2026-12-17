import type { Extensions } from '@tiptap/core';
import type { EmbeddedMarkdownEditorOptions } from '@linnya/plugin-host-contract/renderer/embeddedMarkdownEditor';
import { createMarkdownDocumentExtensions } from '@linnya/markdown-document-core';
import { createDocumentReferenceExtension } from '@/domains/editor/features/document-references';
import type { RegisterEditorFocusPortal } from '@/domains/editor/shared/focus';
import {
  createMarkdownTableCellClipboardExtension,
  guardMarkdownTableCellExtensions,
  type MarkdownTableCellClipboardNotifications,
} from '@/domains/editor/shared/markdown-content';
import { createEmbeddedMarkdownImage } from './createEmbeddedMarkdownImage';

export function createEmbeddedMarkdownExtensions(
  options: EmbeddedMarkdownEditorOptions,
  focus: { readonly registerPortal: RegisterEditorFocusPortal },
  notifications: MarkdownTableCellClipboardNotifications,
): Extensions {
  return [
    ...guardMarkdownTableCellExtensions(
      createMarkdownDocumentExtensions([
        createEmbeddedMarkdownImage(options),
        createDocumentReferenceExtension(undefined, focus.registerPortal),
      ]),
    ),
    createMarkdownTableCellClipboardExtension(notifications),
  ];
}
