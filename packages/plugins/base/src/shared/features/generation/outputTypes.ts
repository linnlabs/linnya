import type { BaseColumnTypeId } from '../../definitions/columnTypes';
import type { BaseGenerationSettings } from '../../definitions/generation';

// 模型只产出文字或图片。结果列决定文字的解释方式，生成设置里不再存一份列类型。
export const generationOutputTypes = [
  'text',
  'image',
  'currency',
  'percent',
  'rating',
  'phone',
  'email',
  'color',
] as const satisfies readonly BaseColumnTypeId[];

export type GenerationOutputType = (typeof generationOutputTypes)[number];

export function isGenerationOutputType(type: string): type is GenerationOutputType {
  return generationOutputTypes.some(id => id === type);
}

export function generationKindFor(type: GenerationOutputType): BaseGenerationSettings['kind'] {
  return type === 'image' ? 'image' : 'text';
}
