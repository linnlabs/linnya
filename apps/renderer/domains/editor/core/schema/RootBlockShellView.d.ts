import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { Decoration, ViewMutationRecord } from '@tiptap/pm/view';

export interface RootBlockShellViewOptions {
  readonly lifecycleOwner?: object | null;
  readonly canReuse?: (
    nextNode: ProseMirrorNode,
    decorations?: readonly Decoration[],
  ) => boolean;
}

export interface RootBlockShellViewInstance {
  readonly dom: HTMLDivElement;
  readonly contentDOM: HTMLDivElement;
  readonly revisionHeaderEl: HTMLDivElement;
  readonly rootBlockEl: HTMLDivElement;
  update(nextNode: ProseMirrorNode, decorations?: readonly Decoration[]): boolean;
  selectNode(): void;
  deselectNode(): void;
  ignoreMutation(mutation: ViewMutationRecord): boolean;
  destroy(): void;
}

export function createRootBlockShellView(
  initialNode: ProseMirrorNode,
  options?: RootBlockShellViewOptions,
): RootBlockShellViewInstance;
