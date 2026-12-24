import type { CustomSelectOption } from '@linnya/renderer-ui';
import type { ModelPickerMaterializedModel, ModelPickerSnapshot } from '@app/schemas/model-picker';

export interface ConversationModelSelectOptionLabels {
  readonly providerGroup: string;
  readonly customGroup: string;
  readonly unavailable: string;
}

export interface BuildConversationModelSelectOptionsInput {
  readonly snapshot: ModelPickerSnapshot | null;
  readonly labels: ConversationModelSelectOptionLabels;
}

export interface BuildPurposeModelSelectOptionsInput
  extends BuildConversationModelSelectOptionsInput {
  /** 哪些模型能用于这个用途；分组、命名与不可用状态不由用途决定。 */
  readonly accepts: (model: ModelPickerMaterializedModel) => boolean;
}

export type ConversationModelSelectOption = CustomSelectOption<string>;
