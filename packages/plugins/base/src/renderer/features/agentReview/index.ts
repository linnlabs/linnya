import { inject } from 'vue';
import { agentReviewMarkerKey } from './definitions/agentReview';

export { default as BaseAgentReviewBar } from './ui/BaseAgentReviewBar.vue';
export { useBaseAgentReview } from './orchestration/useBaseAgentReview';
export { agentReviewTransport } from './orchestration/agentReviewTransport';
export {
  BASE_REVIEW_SCROLL_INSET,
  type BaseReviewTarget,
  type BaseReviewView,
} from './definitions/agentReview';
export function useAgentReviewMarker() {
  return inject(agentReviewMarkerKey, () => undefined);
}
