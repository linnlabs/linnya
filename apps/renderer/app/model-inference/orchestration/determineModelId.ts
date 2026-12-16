import {
  isAuxiliaryModelPurposeKey,
  readEffectiveAuxiliaryModelPurposeBinding,
  readEffectiveModelPurposeBinding,
} from '@/domains/model-configuration';

/** 根据 Agent / 辅助用途键读取当前有效模型 ID；未注册为辅助用途时回退主模型。 */
export function determineModelId(promptKey: string): string | null {
  const purposeKey = typeof promptKey === 'string' ? promptKey : 'default';
  if (isAuxiliaryModelPurposeKey(purposeKey)) {
    return readEffectiveAuxiliaryModelPurposeBinding(purposeKey);
  }
  return readEffectiveModelPurposeBinding('primary');
}
