import { computed, type ComputedRef } from 'vue';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { useWorkspaceReturnStore } from '@/app/layout/store/workspaceReturnStore';
import { readWorkspaceReturnPlan } from '@/app/layout/orchestration/readWorkspaceReturnPlan';
import { useDocumentTabLabel } from './useDocumentTabLabel';
import { useLayoutLocalization } from './useLayoutLocalization';

/** 整页上返回按钮的名称；在工作区里为 null，不显示按钮。 */
export function useWorkspaceReturnLabel(): ComputedRef<string | null> {
  const layoutStore = useLayoutStore();
  const returnStore = useWorkspaceReturnStore();
  const tabLabel = useDocumentTabLabel();
  const { layoutMessage } = useLayoutLocalization();

  return computed(() => {
    if (layoutStore.state.scene.kind === 'workspace') return null;
    const plan = returnStore.point ? readWorkspaceReturnPlan(returnStore.point) : null;
    return plan?.mainPane === 'document' && plan.tab
      ? layoutMessage('layout.header.return.document', { name: tabLabel(plan.tab) })
      : layoutMessage('layout.header.return.conversation');
  });
}
