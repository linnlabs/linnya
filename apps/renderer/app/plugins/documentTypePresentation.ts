import type { Component } from 'vue';
import { DocumentIcon } from '@linnya/renderer-ui/icons';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { getDocumentTypeByNodeType, resolveDocumentTypeByNodeType } from './registry';
import { useEnabledPluginsStore } from './enabledPluginsStore';
import type { DocumentTypeRecoveryAction } from './definitions/documentTypePresentation';
import { resolveCurrentPluginContributionMessage } from './functions/resolveCurrentPluginContributionMessage';

/** Host文档界面消费窄展示能力，不读取插件store或自行驱动registry生命周期。 */
export function readDocumentTypeIcon(nodeType: string): Component {
  return getDocumentTypeByNodeType(nodeType)?.iconComponent ?? DocumentIcon;
}
export function readDocumentTypeRecoveryAction(
  nodeType: string
): DocumentTypeRecoveryAction | null {
  const store = useEnabledPluginsStore();
  const availability = resolveDocumentTypeByNodeType(
    nodeType,
    store.enabledPluginIds,
    store.states
  );
  // 加载中等同步结束即可打开，没有需要用户做的恢复动作。
  if (availability.state === 'enabled' || availability.state === 'loading') return null;
  if (availability.state === 'disabled') {
    return {
      label: resolveCurrentPluginContributionMessage('plugins.contribution.documentType.recovery.enable'),
      activate: () => store.setPluginEnabled(availability.pluginId, true),
    };
  }
  return {
    label: resolveCurrentPluginContributionMessage('plugins.contribution.documentType.recovery.openStore'),
    activate: async () => { await getWorkspaceNavigationPort().openPluginStore(); },
  };
}
export type { DocumentTypeRecoveryAction } from './definitions/documentTypePresentation';

/** 只返回类型自己的懒组件，App/Editor不解释插件正文DTO。 */
export function readDocumentTypePreviewComponent(nodeType: string): Component | null {
  return getDocumentTypeByNodeType(nodeType)?.readonlyPreviewComponent ?? null;
}
