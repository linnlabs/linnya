import type { PreparedFlowText } from '@plugin/slides/shared/textLayout';

/** 只在本次可信排版调用中存在；对象身份来自首轮排序后的布局树。 */
export type FlowMeasurement = PreparedFlowText | { readonly aspectRatio: number };
export type FlowMeasurements = Readonly<Record<string, FlowMeasurement>>;
