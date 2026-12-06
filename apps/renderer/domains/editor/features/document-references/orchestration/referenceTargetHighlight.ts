import type { Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { readReferenceBlockRange } from '@linnya/markdown-document-core/references';
import { readEditorReferenceRoots } from '../functions/readEditorReferenceRoots';

const referenceTargetKey = new PluginKey<DecorationSet>('documentReferenceTarget');

/**
 * 点小节引用跳过来后，把整节（或这一段）标出来。用节点装饰而不是直接改 DOM：
 * 大文档里离屏的块还是占位，装好之后装饰照样在。
 * 编辑正文或在正文里点一下就收起；换文档时编辑器状态整份重建，装饰随之消失。
 */
export function createReferenceTargetHighlightPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: referenceTargetKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, decorations) {
        const next: unknown = tr.getMeta(referenceTargetKey);
        if (next instanceof DecorationSet) return next;
        return tr.docChanged ? DecorationSet.empty : decorations;
      },
    },
    props: {
      decorations: state => referenceTargetKey.getState(state),
      handleDOMEvents: {
        mousedown(view) {
          if (referenceTargetKey.getState(view.state) !== DecorationSet.empty)
            view.dispatch(view.state.tr.setMeta(referenceTargetKey, DecorationSet.empty));
          return false;
        },
      },
    },
  });
}

/**
 * section：引用的范围（标题块是整节）；block：只标这一个根块，用于从“被引用”跳到来源里的那一处。
 */
export type ReferenceTargetScope = 'section' | 'block';

function readScopeRange(roots: ReturnType<typeof readEditorReferenceRoots>, blockId: string, scope: ReferenceTargetScope) {
  if (scope === 'section') return readReferenceBlockRange(roots, blockId);
  const index = roots.findIndex(root => root.id === blockId);
  return index < 0 ? null : { start: index, end: index + 1 };
}

/** 标出 blockId 覆盖的根块；块不在这篇里时返回 false。 */
export function showReferenceTarget(editor: Editor, blockId: string, scope: ReferenceTargetScope = 'section'): boolean {
  const { doc } = editor.state;
  const roots = readEditorReferenceRoots(doc);
  const range = readScopeRange(roots, blockId, scope);
  if (!range) return false;
  const first = roots[range.start].id, last = roots[range.end - 1].id;
  const covered = new Set(roots.slice(range.start, range.end).map(root => root.id));
  const decorations: Decoration[] = [];
  doc.forEach((root, offset) => {
    const id: unknown = root.attrs.id;
    if (typeof id !== 'string' || !covered.has(id)) return;
    const edges = [id === first ? 'is-first' : '', id === last ? 'is-last' : ''].filter(Boolean);
    decorations.push(Decoration.node(offset, offset + root.nodeSize, { class: ['document-reference-target', ...edges].join(' ') }));
  });
  editor.view.dispatch(editor.state.tr.setMeta(referenceTargetKey, DecorationSet.create(doc, decorations)));
  return true;
}
