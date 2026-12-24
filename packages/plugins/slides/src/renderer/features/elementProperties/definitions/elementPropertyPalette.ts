import type { ColorSwatchOption } from '@linnya/renderer-ui';

/** 演示稿里写的是固定色值，不随主题变化；名称直接用色号，与自定义颜色里显示的一致。 */
export const ELEMENT_PROPERTY_COLOR_OPTIONS: readonly ColorSwatchOption[] = [
  '#111827',
  '#64748B',
  '#2563EB',
  '#0891B2',
  '#16A34A',
  '#EAB308',
  '#EA580C',
  '#DC2626',
  '#9333EA',
  '#FFFFFF',
].map(color => ({ value: color, label: color, color }));
