import type { Ref } from 'vue';
import type { SlideRenderModel } from '../../types/render';
import type { ManualEditableTarget } from '../../features/manualEditing/selection';
import type { SourceSelectableElement, SourceSelectionEditSubmitPayload } from '../../features/sourceSelection';

export interface StageAiPrompt {
  readonly manualSelectedTargets: Ref<readonly ManualEditableTarget[]>;
  readonly displayedSlide: Ref<SlideRenderModel | null>;
  readonly selectedSourceTargets: Ref<readonly SourceSelectableElement[]>;
  readonly canSelectSourceElements: Ref<boolean>;
  readonly stageOverlayGeometryRevision: Ref<number>;
  readonly canvasShellRef: Ref<HTMLElement | null>;
  readonly stageViewportRef: Ref<HTMLElement | null>;
  /** 舞台顶部常驻命令条占用的高度。 */
  readonly reservedTop: Ref<number>;
  readonly renderScale: Ref<number>;
  readonly preparingSlideVisuals: Ref<boolean>;
  readonly activeSlideId: Ref<string | null>;
  finishText(): void;
  clearSourceSelection(): void;
  focusCanvas(): void;
  submit(payload: SourceSelectionEditSubmitPayload): void;
}
