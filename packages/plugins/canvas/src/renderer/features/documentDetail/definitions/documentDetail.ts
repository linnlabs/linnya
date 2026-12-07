import type { CanvasCard, CanvasCardId } from '@plugin/canvas/shared';
import type { DocumentPreviewMountInput } from '@plugin/renderer/documentPreview';
import type { EmbeddedMarkdownNavigationIntent } from '@plugin/renderer/embeddedMarkdownEditor';

export type CanvasDocumentDetailCard = Extract<CanvasCard, { type: 'document' }>;
export interface CanvasDocumentDetailPort {
  mount(input: DocumentPreviewMountInput): Promise<() => void>;
  prepare(id: CanvasCardId): Promise<'ready' | 'unavailable'>;
  visible(id: CanvasCardId, visible: boolean): void;
  navigate(intent: EmbeddedMarkdownNavigationIntent): void;
  /** 详情盖住了画布：左键按下交给画布手势，拖动移动卡片、双击打开文档，都与未选中时一致。 */
  press(event: PointerEvent): void;
  focus(): void;
  /** 详情盖在卡片上时，右键仍弹出这张卡的画布菜单；坐标是视口 client 坐标。 */
  context(id: CanvasCardId, client: { readonly x: number; readonly y: number }): Promise<void>;
}
