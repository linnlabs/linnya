import { useDocumentTabsStore } from '@/app/document-tabs';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { getDocumentTypeByActiveType } from '@/app/plugins/registry';
import type { WorkspaceReturnPlan, WorkspaceReturnPoint } from '../definitions/workspaceReturn';
import { resolveWorkspaceReturnPlan } from '../functions/workspaceReturnPlan';

/** 用当前标签和插件状态计算返回后的样子；返回按钮的名称与实际返回共用这一份结果。 */
export function readWorkspaceReturnPlan(point: WorkspaceReturnPoint): WorkspaceReturnPlan {
  const projectId = point.layout.activeDocument?.projectId ?? null;
  const plugins = useEnabledPluginsStore();
  return resolveWorkspaceReturnPlan(point, useDocumentTabsStore().stateFor(projectId).tabs, (type) => {
    const documentType = getDocumentTypeByActiveType(type);
    return !!documentType && plugins.isPluginEnabled(documentType.pluginId);
  });
}
