import { DocumentReferenceNode } from '@linnya/markdown-document-core';
import Suggestion from '@tiptap/suggestion';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { DocumentReferenceSuggestion, DocumentReferenceUiPort } from '../definitions/documentReferenceUi';
import { createDocumentReferenceUiPort } from '../adapters/createDocumentReferenceUiPort';
import { formatDocumentReferenceMarkdown, readDocumentReferenceAttrs } from '../functions/documentReferenceMarkdown';
import { createDocumentReferenceNodeView } from '../ui/createDocumentReferenceNodeView';
import DocumentReferenceSuggestionMenu from '../ui/DocumentReferenceSuggestionMenu.vue';
import { buildDocumentReferenceSuggestions, readSectionSource } from '../functions/buildDocumentReferenceSuggestions';
import { createReferenceTargetHighlightPlugin } from './referenceTargetHighlight';
import { createSuggestionPopupRenderer } from '@/shared/suggestion-popup';
import type { RegisterEditorFocusPortal } from '@/domains/editor/shared/focus';
import type { Editor } from '@tiptap/core';
import '@linnya/markdown-document-core/style.css';
import '../ui/documentReferences.css';

const suggestionKey = new PluginKey('documentReferenceSuggestion');
function remapCopiedNode(node: ProseMirrorNode): ProseMirrorNode {
  if (node.type.name === 'documentReference') return node.type.create({ ...node.attrs, referenceId: crypto.randomUUID() }, null, node.marks);
  if (node.isLeaf) return node;
  const children: ProseMirrorNode[] = []; node.content.forEach(child => children.push(remapCopiedNode(child)));
  return node.copy(Fragment.fromArray(children));
}
export interface DocumentReferenceExtensionOptions {
  /**
   * 这个编辑器当前打开的是哪篇文档，候选里去掉它（引用自己没有意义）。由编辑器装配处注入，
   * 文档引用不直接依赖文档会话；内嵌编辑器不打开独立文档，不传。
   */
  readonly readOwnDocumentId?: (editor: Editor) => string | null;
}

export function createDocumentReferenceExtension(
  port: DocumentReferenceUiPort = createDocumentReferenceUiPort(),
  registerFocusPortal?: RegisterEditorFocusPortal,
  options: DocumentReferenceExtensionOptions = {},
) {
  return DocumentReferenceNode.extend({
    extendNodeSchema(extension) {
      if (extension.name !== 'documentReference') return {};
      return { documentReferenceMarkdown: (node: ProseMirrorNode) => {
        const presentation = port.readCached(readDocumentReferenceAttrs(node.attrs).documentId);
        if (!presentation) throw new Error('document_reference_projection_required');
        return formatDocumentReferenceMarkdown(presentation);
      } };
    },
    renderText({ node }) { const presentation = port.readCached(readDocumentReferenceAttrs(node.attrs).documentId); return presentation ? formatDocumentReferenceMarkdown(presentation) : '文档'; },
    renderMarkdown(node) { const attrs = readDocumentReferenceAttrs(node.attrs); const presentation = port.readCached(attrs.documentId); if (!presentation) throw new Error('document_reference_projection_required'); return formatDocumentReferenceMarkdown(presentation); },
    onDestroy() { port.dispose(); },
    addNodeView() {
      return ({ node, editor }) => {
        const attrs = readDocumentReferenceAttrs(node.attrs);
        return createDocumentReferenceNodeView(
          { documentId: attrs.documentId, referenceId: attrs.referenceId, blockId: attrs.blockId ?? null },
          port,
          { registerFocusPortal, readSourceDocumentId: () => options.readOwnDocumentId?.(editor) ?? null },
        );
      };
    },
    addProseMirrorPlugins() {
      return [
        createReferenceTargetHighlightPlugin(),
        new Plugin({ props: { transformPasted(slice) { const children: ProseMirrorNode[] = []; slice.content.forEach(node => children.push(remapCopiedNode(node))); return new Slice(Fragment.fromArray(children), slice.openStart, slice.openEnd); } } }),
        Suggestion<DocumentReferenceSuggestion>({
          editor: this.editor, pluginKey: suggestionKey, char: '@', allowedPrefixes: [' ', '\n', '\t'], startOfLine: false,
          allow: ({ state, range }) => { const position = state.doc.resolve(range.from); if (!port.getProjectId()) return false; for (let depth = position.depth; depth > 0; depth -= 1) { const name = position.node(depth).type.name; if (position.node(depth).type.spec.code || name.toLowerCase().includes('latex')) return false; } return true; },
          items: async ({ query, editor }) => {
            const ownDocumentId = options.readOwnDocumentId?.(editor) ?? null;
            const candidates = (await port.query(query)).filter(candidate => candidate.documentId !== ownDocumentId);
            const sectionSource = readSectionSource(query, candidates);
            // 小节读不出来（例如目标正文损坏）时照常列出文档，原因进日志。
            const outline = sectionSource
              ? await port.readOutline(sectionSource.documentId).catch((error: unknown) => { port.report(error); return []; })
              : [];
            return buildDocumentReferenceSuggestions(candidates, sectionSource, outline);
          },
          command: ({ editor, range, props }) => {
            const blockId = props.kind === 'section' ? props.section.blockId : null;
            editor.chain().focus().insertContentAt(range, [
              { type: 'documentReference', attrs: { documentId: props.candidate.documentId, referenceId: crypto.randomUUID(), ...(blockId ? { blockId } : {}) } },
              { type: 'text', text: ' ' },
            ]).run();
          },
          render: createSuggestionPopupRenderer({ menu: DocumentReferenceSuggestionMenu, pluginKey: suggestionKey, menuProps: { readIcon: port.readIcon } }),
        }),
      ];
    },
  });
}
