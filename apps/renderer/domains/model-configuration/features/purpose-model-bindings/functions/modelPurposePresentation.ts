import type { SettingsMessageKey } from '@/domains/settings/public';

import type { AuxiliaryModelPurposeKey } from '../definitions/modelPurposes';

const PURPOSE_LABEL_KEYS: Readonly<Record<AuxiliaryModelPurposeKey, SettingsMessageKey>> = {
  autocomplete: 'settings.modelConfig.auxiliary.purposes.autocomplete.label',
  translation: 'settings.modelConfig.auxiliary.purposes.translation.label',
  audio_summary: 'settings.modelConfig.auxiliary.purposes.audioSummary.label',
  writing: 'settings.modelConfig.auxiliary.purposes.writing.label',
  annotation: 'settings.modelConfig.auxiliary.purposes.annotation.label',
  review: 'settings.modelConfig.auxiliary.purposes.review.label',
  conversation_title: 'settings.modelConfig.auxiliary.purposes.conversationTitle.label',
  // 知识图谱自成一节，节标题已经说明用途。
  knowledge_graph_extraction: 'settings.models.inUse',
};

export function modelPurposeLabelKey(purposeKey: AuxiliaryModelPurposeKey): SettingsMessageKey {
  return PURPOSE_LABEL_KEYS[purposeKey];
}
