<template>
  <main class="plugin-store-view">
    <div class="plugin-store-inner">
      <div v-if="selectedPluginId" class="plugin-store-detail-nav">
        <LinkButton class="plugin-store-back-button" tone="muted" @click="closePluginDetail">
          <template #icon><ChevronIcon class="plugin-store-back-icon" direction="left" /></template>
          {{ pluginStoreMessage('pluginStore.back') }}
        </LinkButton>
      </div>

      <PageSectionHeader
        v-else
        :title="pluginStoreMessage('pluginStore.title')"
        :subtitle="pluginStoreMessage('pluginStore.subtitle')"
        :meta="pluginHeaderMeta"
      >
        <template #tabs>
          <SegmentedTabs
            :model-value="activeStoreTab"
            :tabs="pluginStoreTabs"
            :aria-label="pluginStoreMessage('pluginStore.tabs.ariaLabel')"
            @update:model-value="setActiveStoreTab"
          />
        </template>
      </PageSectionHeader>

      <p v-if="!remoteServiceEnabled" class="plugin-store-availability" role="status">
        {{ pluginStoreMessage('pluginStore.remoteUnavailable') }}
      </p>
      <p v-else-if="isCatalogUnavailable" class="plugin-store-availability" role="status">
        {{ pluginStoreMessage('pluginStore.remote.offline') }}
      </p>

      <section v-if="storeItemsError" class="plugin-store-alert" role="alert">
        {{ storeItemsErrorMessage }}
      </section>

      <section v-if="selectedPluginId" class="plugin-store-detail-shell">
        <Skeleton
          v-if="isDetailLoading"
          class="plugin-store-detail-skeleton"
          :label="pluginStoreMessage('pluginStore.loading.detail')"
        >
          <div class="plugin-store-detail-skeleton__hero">
            <SkeletonBlock width="20px" height="20px" radius="sm" />
            <SkeletonBlock width="32%" height="14px" />
          </div>
          <SkeletonBlock v-for="width in DETAIL_SKELETON_LINES" :key="width" :width="width" />
        </Skeleton>

        <PluginDetailContent
          v-else-if="selectedDetail"
          :detail="selectedDetail"
          :icon="resolvePluginStoreIconComponent(selectedDetail.meta.id)"
          :busy="isPluginBusy(selectedDetail.meta.id)"
          :release-notes-expanded="releaseNotesExpanded"
          @cancel="cancelRemoteInstall(selectedDetail.meta.id)"
          @toggle="handlePluginEnabledChange(selectedDetail, $event)"
          @update="handleRemoteUpdate(selectedDetail)"
          @install="handleInstall(selectedDetail)"
          @uninstall="handlePluginUninstall(selectedDetail)"
          @delete-data="openDataDelete(selectedDetail)"
          @retry-data="retryDataCleanup(selectedDetail)"
          @stop-data="stopDataCleanup(selectedDetail)"
          @reveal-data="showDataLocation(selectedDetail)"
          @measure-data="setSelectedDataMeasurementPaused"
          @open-homepage="openExternalHomepage"
          @toggle-release-notes="toggleReleaseNotesExpanded"
        />

        <section v-else class="plugin-store-placeholder" role="alert">
          <p>{{ detailErrorMessage }}</p>
        </section>
      </section>

      <Skeleton
        v-else-if="isStoreItemsLoading && !hasStoreItems"
        class="plugin-store-list-skeleton"
        :label="pluginStoreMessage('pluginStore.loading.list')"
      >
        <!-- 与插件卡片同构：图标 + 名称、描述、版本信息，行尾开关 -->
        <div v-for="card in LIST_SKELETON_CARDS" :key="card.title" class="plugin-store-list-skeleton__card">
          <div class="plugin-store-list-skeleton__main">
            <div class="plugin-store-list-skeleton__heading">
              <SkeletonBlock width="20px" height="20px" radius="sm" />
              <SkeletonBlock :width="card.title" height="12px" />
            </div>
            <SkeletonBlock :width="card.description" />
            <SkeletonBlock width="28%" height="8px" />
          </div>
          <SkeletonBlock width="32px" height="18px" />
        </div>
      </Skeleton>

      <section v-else-if="!hasVisibleStoreItems" class="plugin-store-empty-state">
        <p class="plugin-store-empty-title">{{ visibleStoreEmptyTitle }}</p>
        <LinkButton
          v-if="activeStoreTab === 'installed'"
          class="plugin-store-empty-action"
          tone="muted"
          @click="setActiveStoreTab('market')"
        >
          {{ pluginStoreMessage('pluginStore.empty.installFromMarket') }}
        </LinkButton>
      </section>

      <section v-else class="plugin-store-list" :aria-label="pluginStoreMessage('pluginStore.list.ariaLabel')">
        <PluginCard
          v-for="item in visibleStoreItems"
          :key="item.meta.id"
          :item="item"
          :icon="resolvePluginStoreIconComponent(item.meta.id)"
          :busy="isPluginBusy(item.meta.id)"
          @open="openPluginDetail(item.meta.id)"
          @toggle="handlePluginEnabledChange(item, $event)"
          @update="handleRemoteUpdate(item)"
          @install="handleInstall(item)"
        />
      </section>
    </div>

    <PluginUninstallDialog
      v-model:delete-data="deleteDataChecked"
      :item="uninstallDialogItem"
      @close="closeUninstallDialog"
      @confirm="confirmUninstall"
    />
  </main>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { computed, onBeforeUnmount, onMounted, ref, type Component } from 'vue';
import type { PluginId } from '@app/schemas';
import { AppsIcon, ChevronIcon } from '@linnya/renderer-ui/icons';
import { LinkButton, PageSectionHeader, SegmentedTabs, Skeleton, SkeletonBlock } from '@linnya/renderer-ui';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { useDocumentTypes } from '@/app/plugins/composables';
import { resolvePluginRuntimeUserErrorMessage } from '../functions/pluginRuntimeErrorPresentation';
import {
  buildPluginIconComponents,
  buildPluginStoreTabs,
  projectPluginStoreListing,
  resolvePluginStoreEmptyTitle,
  resolvePluginStoreHeaderMeta,
  selectVisibleStoreItems,
  type PluginStoreTabId,
} from '../functions/pluginStoreListing';
import type { ReadPluginTaskImpact } from '../definitions/pluginTaskImpact';
import { refreshRemoteCatalog } from '../orchestration/pluginRemoteInstall';
import { usePluginRemoteInstallView } from '../orchestration/usePluginRemoteInstallView';
import { usePluginStoreDetailPage } from '../orchestration/usePluginStoreDetailPage';
import { usePluginStoreOperations } from '../orchestration/usePluginStoreOperations';
import { usePluginUninstallFlow } from '../orchestration/usePluginUninstallFlow';
import PluginCard from './PluginCard.vue';
import PluginDetailContent from './PluginDetailContent.vue';
import PluginUninstallDialog from './PluginUninstallDialog.vue';
import { usePluginStoreLocalization } from './usePluginStoreLocalization';

/* 加载骨架的固定形状：与真实卡片、详情的版式一致，每次渲染保持不变。 */
const LIST_SKELETON_CARDS = [
  { title: '22%', description: '64%' },
  { title: '30%', description: '52%' },
  { title: '18%', description: '70%' },
] as const;
const DETAIL_SKELETON_LINES = ['92%', '86%', '74%', '48%'] as const;

const props = defineProps<{ readTaskImpact?: ReadPluginTaskImpact }>();
const pluginsStore = useEnabledPluginsStore();
const documentTypes = useDocumentTypes();
const { pluginStoreMessage } = usePluginStoreLocalization();
const { storeItems, isStoreItemsLoading, storeItemsError } = storeToRefs(pluginsStore);
const remoteView = usePluginRemoteInstallView();

const activeStoreTab = ref<PluginStoreTabId>('installed');
const listing = computed(() => projectPluginStoreListing(storeItems.value, remoteView.value.catalogItemsById));
const hasStoreItems = computed(() => listing.value.manageableItems.length > 0);
const visibleStoreItems = computed(() => selectVisibleStoreItems(listing.value, activeStoreTab.value));
const hasVisibleStoreItems = computed(() => visibleStoreItems.value.length > 0);
const pluginStoreTabs = computed(() => buildPluginStoreTabs(listing.value, pluginStoreMessage));
const pluginHeaderMeta = computed(() =>
  resolvePluginStoreHeaderMeta(listing.value, activeStoreTab.value, pluginStoreMessage)
);
const visibleStoreEmptyTitle = computed(() => resolvePluginStoreEmptyTitle(activeStoreTab.value, pluginStoreMessage));
const storeItemsErrorMessage = computed(() =>
  storeItemsError.value === null
    ? null
    : resolvePluginRuntimeUserErrorMessage(storeItemsError.value, pluginStoreMessage)
);
const remoteServiceEnabled = computed(() => remoteView.value.remoteServiceEnabled);
const isCatalogUnavailable = computed(() => remoteView.value.isCatalogUnavailable);

const pluginIconComponents = computed<ReadonlyMap<PluginId, Component>>(() =>
  buildPluginIconComponents(documentTypes.value)
);

function resolvePluginStoreIconComponent(pluginId: PluginId): Component {
  return pluginIconComponents.value.get(pluginId) ?? AppsIcon;
}

function setActiveStoreTab(tabId: string): void {
  if (tabId === 'installed' || tabId === 'market') {
    activeStoreTab.value = tabId;
  }
}

const {
  selectedPluginId,
  isDetailLoading,
  selectedDetail,
  detailErrorMessage,
  releaseNotesExpanded,
  openPluginDetail,
  closePluginDetail,
  toggleReleaseNotesExpanded,
  refreshSelectedPluginDetail,
  openExternalHomepage,
} = usePluginStoreDetailPage(listing);

const operations = usePluginStoreOperations(refreshSelectedPluginDetail, props.readTaskImpact);
const {
  isPluginBusy,
  refreshPluginStoreItems,
  cancelRemoteInstall,
  handlePluginEnabledChange,
  handleInstall,
  handleRemoteUpdate,
} = operations;

const {
  uninstallDialogItem,
  deleteDataChecked,
  handlePluginUninstall,
  closeUninstallDialog,
  confirmUninstall,
  openDataDelete,
  showDataLocation,
  retryDataCleanup,
  stopDataCleanup,
  setSelectedDataMeasurementPaused,
} = usePluginUninstallFlow({ operations, selectedDetail, refreshSelectedPluginDetail, readTaskImpact: props.readTaskImpact });

let unsubscribeDataChanges: (() => void) | undefined;
onMounted(() => {
  unsubscribeDataChanges = pluginsStore.subscribeToDataChanges(() => selectedPluginId.value);
  void refreshPluginStoreItems();
  void refreshRemoteCatalog();
});
onBeforeUnmount(() => unsubscribeDataChanges?.());
</script>
