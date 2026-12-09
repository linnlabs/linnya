import type { InjectionKey } from 'vue';
import type { BaseAgentRecord } from '../../../../shared/features/agentReview/messages';

export interface BaseReviewTarget {
  readonly rowId: string;
  readonly kind: BaseAgentRecord['kind'];
  readonly columnId?: string;
}

export const agentReviewMarkerKey: InjectionKey<
  (rowId: string, columnId?: string) => number | undefined
> = Symbol('base-agent-review-marker');

// 给表尾记录留出超过收起审阅条的垂直滚动余量，同时保留原视口尺寸。
export const BASE_REVIEW_SCROLL_INSET = 48;
