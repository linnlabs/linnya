import { effectScope } from 'vue';
import { buildConversationReferencePreview } from '@/domains/conversation/functions/conversationReferences';
import {
  registerConversationReferenceKind,
  registerConversationReferenceProvider,
} from '@/domains/conversation/features/composer-references/registration';
import { registerConversationInputExtension } from '@/domains/conversation/features/input-extensions/registration';
import {
  createTableFillConversationInputExtension,
  useTableFillWorkflow,
} from '@/app/workflows/table-fill';
import { useNavigationScope } from '@/app/navigation';
import { getDocumentTypeByNodeType } from '@/app/plugins/registry';
import { readDocumentTypeIcon } from '@/app/plugins/documentTypePresentation';
import { DocumentIcon } from '@linnya/renderer-ui/icons';
import { useLocalization } from '@/app/localization';
import { resolveDocumentTypeTextPresentation } from '@/app/plugins/functions/pluginContributionPresentation';
import { createWorkspaceDocumentReferenceKind } from './conversation-input/createWorkspaceDocumentReferenceKind';
import { queryDocumentReferences, readDocumentReference } from '@plugin/renderer/documentReferences';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import {
  createWorkspaceDocumentReferenceProvider,
} from './conversation-input/createWorkspaceDocumentReferenceProvider';

/**
 * 安装平台内置的 composer 输入贡献。
 *
 * table Input Extension 与 @ ReferenceProvider 已验证宿主契约的通用性。
 * 插件 SDK 化仍需单独约束运行期加载与编辑器 schema 生命周期；在此之前由 app 层装配内置贡献。
 */
export function installBuiltinConversationInputContributions(): void {
  const navigationScope = useNavigationScope();
  const { t } = useLocalization();

  registerConversationReferenceKind({
    pluginId: 'platform',
    kind: 'text-selection',
    chip: {
      label: (reference) => reference.label,
      preview: buildConversationReferencePreview,
    },
  });

  registerConversationReferenceKind(createWorkspaceDocumentReferenceKind({
    currentProjectId: () => navigationScope.currentProjectId, read: readDocumentReference,
    typeIcon: nodeType => (nodeType ? readDocumentTypeIcon(nodeType) : DocumentIcon),
    async open(presentation, projectId) { if (presentation.nodeType) await getWorkspaceNavigationPort().openDocumentByNodeType({ documentId: presentation.documentId, projectId, nodeType: presentation.nodeType, displayName: presentation.title }); },
  }));

  registerConversationReferenceProvider(createWorkspaceDocumentReferenceProvider({
    getCurrentProjectId: () => navigationScope.currentProjectId,
    searchDocuments: queryDocumentReferences,
    resolveDocumentType: (nodeType) => {
      const documentType = getDocumentTypeByNodeType(nodeType);
      if (!documentType) return null;
      return {
        label: resolveDocumentTypeTextPresentation(documentType, t).label,
        icon: documentType.iconComponent,
      };
    },
  }));

  registerConversationInputExtension(
    createTableFillConversationInputExtension(useTableFillWorkflow()),
  );
}

let builtinConversationInputInstalled = false;

/**
 * 在首次挂载对话表面（WorkspaceStage / ProjectOverviewPage）时安装一次内置 composer 贡献。
 * 使用 detached effectScope，避免页面切换卸载时销毁应用级输入扩展响应式订阅，
 * 同时避免入口静态装配把 Tiptap / TableBlock 拖进首屏入口 chunk。
 */
export function ensureBuiltinConversationInputContributionsInstalled(): void {
  if (builtinConversationInputInstalled) return;
  builtinConversationInputInstalled = true;
  const scope = effectScope(true);
  scope.run(() => {
    installBuiltinConversationInputContributions();
  });
}
