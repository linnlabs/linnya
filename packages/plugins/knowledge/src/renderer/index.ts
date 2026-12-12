import { knowledgePluginMeta } from '../shared';
import { defineAsyncComponent } from 'vue';
import { LibraryIcon } from '@linnya/renderer-ui/icons';
import type { RendererPluginContribution } from '@plugin/renderer/pluginContribution';
import knowledgeStylesheet from './styles/index.css?url';
import { knowledgeDocumentActions } from './application/orchestration/knowledgeDocumentActions';
import { knowledgeCitationSearch } from './application/knowledgeCitationSearch';
import { ensureKnowledgeBaseLocalizationRegistered } from './orchestration/ensureKnowledgeBaseLocalizationRegistered';
import { registerKnowledgeBaseModelConfigurationPorts } from './registrations/registerModelConfigurationPorts';
import { disposeKnowledgeBaseRuntime, useKnowledgeBase } from './runtime.js';
import { disposeKnowledgeGraphProgress } from './features/graph-progress/runtime';
import { startKnowledgeRequestSession, stopKnowledgeRequestSession } from './services/knowledgeRequestSession';
import { KNOWLEDGE_PERF_BUDGETS } from './observability/knowledgePerfBudgets';

let releaseModelImpact: (() => void) | null = null;

function deactivate(): void {
  knowledgeDocumentActions.cancel();
  stopKnowledgeRequestSession();
  disposeKnowledgeBaseRuntime();
  disposeKnowledgeGraphProgress();
  releaseModelImpact?.();
  releaseModelImpact = null;
}

/** 应用槽由产品组合根授信；贡献只拥有自己的页面、命令与启停资源。 */
export const knowledgeRendererPlugin: RendererPluginContribution = {
  meta: knowledgePluginMeta,
  performanceBudgets: KNOWLEDGE_PERF_BUDGETS,
  stylesheets: [knowledgeStylesheet],
  activate() {
    ensureKnowledgeBaseLocalizationRegistered();
    startKnowledgeRequestSession();
    try {
      useKnowledgeBase();
      releaseModelImpact = registerKnowledgeBaseModelConfigurationPorts();
    } catch (error) {
      deactivate();
      throw error;
    }
  },
  deactivate,
  applicationSurface: {
    title: { key: 'knowledgeBase.list.title', fallback: 'Knowledge Base' },
    iconComponent: LibraryIcon,
    pageComponent: defineAsyncComponent(() => import('./ui/page/KnowledgeBaseView.vue')),
    projectAssociationComponent: defineAsyncComponent(() => import('./application/KnowledgeProjectAssociation.vue')),
    projectCreationComponent: defineAsyncComponent(() => import('./application/KnowledgeProjectCreation.vue')),
    globalModalComponent: defineAsyncComponent(() => import('./application/KnowledgeGlobalModals.vue')),
    async saveProjectCreationSelection(projectId, ids, signal) {
      const { replaceProjectKnowledgeBases } = await import('./services/knowledgeProjectLinks');
      await replaceProjectKnowledgeBases(projectId, ids, signal);
    },
    async countProjectAssociations(projectId, signal) {
      const { readProjectKnowledgeBaseIds } = await import('./services/knowledgeProjectLinks');
      return (await readProjectKnowledgeBaseIds(projectId, signal)).length;
    },
    citationSearch: knowledgeCitationSearch,
    async prepare(signal) {
      const { prepareKnowledgePage } = await import('./applicationSurface');
      signal.throwIfAborted();
      await prepareKnowledgePage(signal);
    },
    async openSource(target, signal) {
      const { openKnowledgeSource } = await import('./applicationSurface');
      signal.throwIfAborted();
      await openKnowledgeSource(target, signal);
    },
  },
  documentActionMenus: [knowledgeDocumentActions.menu],
};

export default knowledgeRendererPlugin;
