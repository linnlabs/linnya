import { onScopeDispose, shallowRef, type ShallowRef } from 'vue';
import type { PresentationVersionComparison } from '@plugin/slides/shared/presentationVersionComparison';
import {
  readSlidesBackendFailureMessageRef,
  type SlidesBackendFailureMessageRef,
} from '../../../shared/backendFailureMessages';

export type VersionComparisonState =
  | { readonly phase: 'loading' }
  | { readonly phase: 'ready'; readonly comparison: PresentationVersionComparison }
  /** 文稿只有这一个版本，没有另一版可比。 */
  | { readonly phase: 'single' }
  | { readonly phase: 'failed'; readonly failureMessage: SlidesBackendFailureMessageRef | null };

/** 读取一次两版对比；组件卸载后到达的结果直接丢弃。 */
export function useVersionComparison(
  read: () => Promise<PresentationVersionComparison | null>,
): Readonly<ShallowRef<VersionComparisonState>> {
  const state = shallowRef<VersionComparisonState>({ phase: 'loading' });
  let disposed = false;
  onScopeDispose(() => { disposed = true; });
  void read().then(
    comparison => {
      if (disposed) return;
      state.value = comparison ? { phase: 'ready', comparison } : { phase: 'single' };
    },
    (error: unknown) => {
      if (disposed) return;
      console.warn('[Slides/VersionComparison] Compare failed', error);
      state.value = { phase: 'failed', failureMessage: readSlidesBackendFailureMessageRef(error) ?? null };
    },
  );
  return state;
}
