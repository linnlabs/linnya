import type { CanvasCamera, CanvasCard, CanvasCardId, CanvasElement } from '@plugin/canvas/shared';
import type { CanvasKernel } from '../../kernel';
import type { CanvasViewportInsets } from '../../kernel/navigation';

export interface CanvasViewportCommandsOptions {
  readonly kernel: Pick<
    CanvasKernel,
    | 'canvas'
    | 'readCamera'
    | 'setCamera'
    | 'readEdgeGeometry'
    | 'finishTransitions'
    | 'animateCamera'
  >;
  readonly setCamera: (value: CanvasCamera) => void;
  readonly refresh: () => void;
  readonly cards: () => readonly CanvasCard[];
  readonly selected: () => readonly CanvasCard[];
  readonly elements: () => readonly CanvasElement[];
  readonly select: (ids: readonly CanvasCardId[]) => Promise<boolean>;
  readonly selectEdge: (id: Extract<CanvasElement, { type: 'edge' }>['id']) => Promise<boolean>;
  /** 此刻舞台四边被命令条、底栏等浮层盖住多少；适应视图、定位与显露都把卡片放在它们之外。 */
  readonly readInsets: () => CanvasViewportInsets;
}
