/** 工具登记与参数校验共用同一组选项，登记不需要运行校验器。 */
export const DIRECTION_SCENARIOS = [
  'business',
  'teaching',
  'culture',
  'product',
  'academic',
  'personal',
] as const;
export type DirectionScenario = (typeof DIRECTION_SCENARIOS)[number];

export const DIRECTION_BOLDNESS = ['steady', 'balanced', 'bold'] as const;
export type DirectionBoldness = (typeof DIRECTION_BOLDNESS)[number];
