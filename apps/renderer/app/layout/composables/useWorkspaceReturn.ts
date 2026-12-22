import { computed, type ComputedRef } from 'vue';
import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { useWorkbenchReturnStore } from '@/app/layout/store/workbenchReturnStore';
import { useWorkspaceReturnStore } from '@/app/layout/store/workspaceReturnStore';
import { readWorkspaceReturnPlan } from '@/app/layout/orchestration/readWorkspaceReturnPlan';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { useDocumentTabLabel } from './useDocumentTabLabel';
import { useLayoutLocalization } from './useLayoutLocalization';

/**
 * 标题栏左侧的返回入口；`label` 为 null 时不显示。
 * 从工作台点进别处后，工作区和整页上都先给“返回工作台”：用户正在逐项处理，下一步是回去接着看。
 */
export function useHeaderReturn(): { readonly label: ComputedRef<string | null>; readonly goBack: () => Promise<boolean> } {
  const layoutStore = useLayoutStore();
  const returnStore = useWorkspaceReturnStore();
  const workbenchReturnStore = useWorkbenchReturnStore();
  const tabLabel = useDocumentTabLabel();
  const { layoutMessage } = useLayoutLocalization();

  const returnsToWorkbench = computed(() => (
    workbenchReturnStore.available && layoutStore.state.scene.kind !== 'workbench'
  ));
  const label = computed(() => {
    if (returnsToWorkbench.value) return layoutMessage('layout.header.return.workbench');
    if (layoutStore.state.scene.kind === 'workspace') return null;
    const plan = returnStore.point ? readWorkspaceReturnPlan(returnStore.point) : null;
    return plan?.mainPane === 'document' && plan.tab
      ? layoutMessage('layout.header.return.document', { name: tabLabel(plan.tab) })
      : layoutMessage('layout.header.return.conversation');
  });
  const navigation = getWorkspaceNavigationPort();
  return {
    label,
    goBack: () => (returnsToWorkbench.value
      ? navigation.openWorkbench({ returning: true })
      : navigation.returnToWorkspace()),
  };
}
