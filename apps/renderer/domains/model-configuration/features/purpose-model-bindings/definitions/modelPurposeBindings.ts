import type { ReasoningEffort } from '@linnlabs/linnkit/contracts';

import type { AuxiliaryModelMode, AuxiliaryModelSelections } from './modelPurposes';

export interface ModelPurposeSelections {
  readonly primaryModelId: string | null;
  readonly primaryReasoningEffort: ReasoningEffort | null;
  readonly auxiliaryModelIds: AuxiliaryModelSelections;
  /** null 表示没有保存过，按已有选择推断。 */
  readonly auxiliaryModelMode: AuxiliaryModelMode | null;
  readonly embeddingModelId: string | null;
  readonly rerankModelId: string | null;
  readonly pdfOcrModelId: string | null;
  readonly imageVisionModelId: string | null;
  readonly imageGenerationModelId: string | null;
  readonly transcriptionModelId: string | null;
}

export type { ModelBindingSlot } from '@linnya/plugin-host-contract/renderer/modelConfiguration';
