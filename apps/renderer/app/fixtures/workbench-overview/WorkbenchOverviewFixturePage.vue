<template>
  <div class="workbench-fixture-shell" data-workbench-fixture-ready="true">
    <aside class="workbench-fixture-shell__sidebar">
      <SidebarListNav
        active-scene="workbench"
        :is-custom-agents-active="false"
        :is-plugin-store-active="false"
        :is-scheduled-tasks-active="false"
        :is-workbench-active="true"
        :workbench-needs="workbenchStore.needsUserCount"
        :workbench-needs-partial="workbenchStore.isNeedsCountPartial"
        :scheduled-tasks-unread="0"
      />
    </aside>
    <div class="workbench-fixture-shell__stage">
      <WorkbenchPage :scene="{ returning: false }" />
    </div>
    <WorkbenchBatchConfirmation />
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, provide } from 'vue';
import { changeLocale, type LinnyaLocale } from '@app/localization';
import type { RendererUiTheme } from '@linnya/renderer-ui/theme';
import { useHoverTooltipService } from '@linnya/renderer-ui';
import SidebarListNav from '@/app/layout/sidebar/components/SidebarListNav.vue';
import { applyThemeToDom } from '@/app/layout/functions/themeClassManagement';
import {
  disposeBuiltinRendererPlugins,
  ensureBuiltinRendererPluginsRegistered,
} from '@/app/plugins/builtin';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { DOCUMENT_PREVIEW_READ_PORTS_KEY } from '@/app/workflows/document-preview';
import { useCommandApprovalProjectionStore } from '@/domains/conversation/features/command-approval';
import { registerDecisionCardPort } from '@/domains/conversation/features/decision-cards/port';
import {
  refreshWorkbench,
  startWorkbenchLifecycle,
  useWorkbenchStore,
  useWorkbenchViewStore,
} from '@/domains/workbench';
import { workbenchScenarios } from '@/domains/workbench/testing/workbenchScenarios';
import { registerWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import WorkbenchBatchConfirmation from '@/app/workflows/workbench/ui/WorkbenchBatchConfirmation.vue';
import WorkbenchPage from '@/app/pages/WorkbenchPage/WorkbenchPage.vue';
import {
  buildDocumentPreview,
  buildDocumentReference,
  completeFixtureNeed,
  loadFixtureScenario,
  requestFixtureBatch,
  type WorkbenchFixtureScenarioName,
} from './installWorkbenchOverviewFixtureHost';
import './workbenchOverviewFixture.css';

const FIXTURE_NOW = Date.now();

useHoverTooltipService();
ensureBuiltinRendererPluginsRegistered();
useEnabledPluginsStore().seedFromRegisteredRendererPlugins();
provide(DOCUMENT_PREVIEW_READ_PORTS_KEY, {
  readReference: async input => buildDocumentReference(input.documentId),
  readPreview: async input => buildDocumentPreview(input.documentId),
});

const workbenchStore = useWorkbenchStore();
const workbenchViewStore = useWorkbenchViewStore();
const approvalStore = useCommandApprovalProjectionStore();

const noopAsync = async () => undefined;
const arrived = async () => true;
registerWorkspaceNavigationPort({
  openWorkspace: arrived,
  openEmptyProjectFiles: arrived,
  openKnowledgeBase: arrived,
  openProjectOverview: arrived,
  openScheduledTasks: arrived,
  openWorkbench: arrived,
  openCustomAgents: arrived,
  openPluginStore: arrived,
  returnToWorkspace: arrived,
  toggleWorkspacePanePlacement: () => undefined,
  toggleWorkspaceRightPaneVisibility: () => undefined,
  closeWorkspaceDocument: noopAsync,
  openDocumentByNodeType: arrived,
  openDocumentTarget: arrived,
  openConversation: arrived,
  openDraftConversation: arrived,
  openDocument: arrived,
});

const pricingCard = workbenchScenarios.decisionCard(FIXTURE_NOW, 'project-launch');
registerDecisionCardPort({
  read: async () => pricingCard,
  answer: async id => {
    completeFixtureNeed(need => need.kind === 'decision' && need.id === id);
    return { outcome: 'accepted', card: { ...pricingCard, status: 'answered' } };
  },
  list: async () => [],
  loadImage: async () => null,
  watch: () => () => undefined,
  openDocument: noopAsync,
  openFile: async () => 'opened',
});

approvalStore.pageOpened(workbenchScenarios.approvalSnapshot(FIXTURE_NOW));

interface WorkbenchFixtureApi {
  loadScenario: (name: WorkbenchFixtureScenarioName) => Promise<void>;
  setTheme: (theme: RendererUiTheme) => void;
  setLocale: (locale: LinnyaLocale) => void;
  closePanel: () => void;
  requestBatch: () => void;
}

const api: WorkbenchFixtureApi = {
  async loadScenario(name) {
    workbenchViewStore.enterPage(workbenchViewStore.page);
    loadFixtureScenario(name);
    approvalStore.pageOpened(workbenchScenarios.approvalSnapshot(FIXTURE_NOW));
    await refreshWorkbench();
  },
  setLocale: changeLocale,
  requestBatch: requestFixtureBatch,
  setTheme(theme) {
    applyThemeToDom(theme, {
      root: document.documentElement,
      body: document.body,
    });
  },
  closePanel() {
    workbenchViewStore.closePanel();
  },
};

Reflect.set(window, '__WORKBENCH_FIXTURE__', api);

const stopWorkbench = startWorkbenchLifecycle();
onBeforeUnmount(() => {
  stopWorkbench();
  Reflect.deleteProperty(window, '__WORKBENCH_FIXTURE__');
  disposeBuiltinRendererPlugins();
});
</script>
