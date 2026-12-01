import type { DocumentDiffMode } from '@app/schemas/document-version-diff';
import type { CanvasElement, CanvasSnapshot } from '../../../../shared';
import type { CanvasProjectionContext } from '../../canvasProjection';

export const CANVAS_DIFF_SUMMARY_KIND = 'canvas.element_changes.v1';
export const CANVAS_DIFF_SUMMARY_SCHEMA_VERSION = 1;
export const CANVAS_DIFF_SUMMARY_MAX_BYTES = 56 * 1024;
export const CANVAS_DIFF_ITEM_LABEL_MAX_CHARS = 64;

export type CanvasDiffRedactedActor =
  | { readonly kind: 'user' }
  | { readonly kind: 'agent'; readonly currentConversation: boolean };

export type CanvasDiffElementChangeStatus =
  | 'added'
  | 'removed'
  | 'content_changed'
  | 'layout_only_moved';

export interface CanvasDiffDomainSummaryItem {
  readonly elementId: string;
  readonly elementType: CanvasElement['type'];
  readonly status: CanvasDiffElementChangeStatus;
  readonly label?: string;
}

export interface CanvasDiffDomainSummaryPayload {
  readonly added: number;
  readonly removed: number;
  readonly contentChanged: number;
  readonly layoutOnlyMoved: number;
  readonly items: readonly CanvasDiffDomainSummaryItem[];
}

export interface CanvasDiffSnapshotProjectionInput {
  readonly fromSnapshot: CanvasSnapshot;
  readonly toSnapshot: CanvasSnapshot;
  readonly fromContext: CanvasProjectionContext;
  readonly toContext: CanvasProjectionContext;
  readonly mode: DocumentDiffMode;
  readonly viewerConversationId?: string;
}
