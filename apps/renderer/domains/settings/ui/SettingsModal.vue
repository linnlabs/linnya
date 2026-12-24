<!-- apps/renderer/domains/settings/ui/SettingsModal.vue -->
<template>
  <div
    class="settings-modal-overlay"
    v-on="backdropListeners"
  >
    <div
      ref="containerRef"
      class="settings-modal-container"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      :aria-label="settingsMessage('settings.modal.title')"
    >
      <nav
        ref="navRef"
        class="settings-modal-nav"
      >
        <div class="settings-modal-nav-title">
          {{ settingsMessage('settings.modal.title') }}
        </div>

        <div
          class="settings-modal-nav-scroll"
          role="tablist"
          aria-orientation="vertical"
          :aria-label="settingsMessage('settings.modal.title')"
        >
          <div
            v-for="group in navigationGroups"
            :key="group.group"
            class="settings-modal-nav-group"
            :class="{ 'is-untitled': group.titleMessageKey === null }"
          >
            <div
              v-if="group.titleMessageKey"
              class="settings-modal-nav-group-title"
            >
              {{ settingsMessage(group.titleMessageKey) }}
            </div>

            <NavList>
              <NavListItem
                v-for="tab in group.items"
                :id="tabButtonId(tab.id)"
                :key="tab.id"
                role="tab"
                class="settings-modal-nav-item"
                :selected="activeTab === tab.id"
                :aria-selected="activeTab === tab.id"
                :aria-controls="tabPanelId(tab.id)"
                :tabindex="activeTab === tab.id ? 0 : -1"
                :data-tab-id="tab.id"
                @click="activateTab(tab.id)"
                @keydown="handleNavKeyDown"
              >
                {{ getTabTitle(tab) }}
              </NavListItem>
            </NavList>
          </div>
        </div>
      </nav>

      <section class="settings-modal-panel">
        <!-- 关闭按钮浮在面板右上角不随内容滚动；正文右侧留出让位内边距，内容不会滑到按钮底下。 -->
        <IconButton
          :label="settingsMessage('settings.modal.close')"
          size="md"
          class="settings-modal-close"
          @click="closeSettings"
        >
          <CloseIcon />
        </IconButton>

        <div
          v-if="activeContribution"
          ref="panelBodyRef"
          :id="tabPanelId(activeContribution.id)"
          class="settings-modal-panel-body"
          role="tabpanel"
          tabindex="0"
          :aria-labelledby="tabButtonId(activeContribution.id)"
        >
          <!-- 与页面自带的页头共用同一套版式，切换设置页时标题和正文才不会上下跳。 -->
          <header
            v-if="activeContribution.headerMode !== 'page'"
            class="settings-page-header"
          >
            <h2 class="settings-page-title">
              {{ getTabTitle(activeContribution) }}
            </h2>
          </header>
          <component
            :is="activeContribution.component"
            :key="activeContribution.id"
            v-bind="pageEntryProps"
          />
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { IconButton, NavList, NavListItem, useModalOverlay } from '@linnya/renderer-ui';
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { useLocalization } from '@/app/localization';
import { useUIStore } from '../../../shared/stores/ui';
import type { SettingsPageEntry } from '../../../shared/types';
import type { SettingsContribution } from '../definitions/settingsContribution';
import { listSettingsContributions } from '../registry/settingsRegistry';
import {
  flattenSettingsNavigation,
  groupSettingsContributions,
} from '../functions/groupSettingsContributions';
import { resolveSettingsContributionTitle } from '../functions/resolveSettingsContributionTitle';
import { provideSettingsPageHost } from '../orchestration/provideSettingsPageHost';
import { useSettingsLocalization } from './useSettingsLocalization';
import { CloseIcon } from '@linnya/renderer-ui/icons';

const uiStore = useUIStore();
const { message } = useLocalization();
const { settingsMessage } = useSettingsLocalization();
const activeTab = ref(uiStore.settingsRequest?.tabId ?? 'appearance');
/** 打开当前页时带来的参数；用户自己点导航翻到的页没有。 */
const pageEntry = shallowRef<SettingsPageEntry | null>(uiStore.settingsRequest?.entry ?? null);
/** 请求的页此刻还不可用（例如它所属的插件正在启用）时记下来，等它出现再切过去，只切这一次。 */
let pendingTabId = uiStore.settingsRequest?.tabId ?? null;
const containerRef = ref<HTMLElement | null>(null);
const navRef = ref<HTMLElement | null>(null);
const panelBodyRef = ref<HTMLElement | null>(null);
const { leavePage } = provideSettingsPageHost(panelBodyRef);

const settingsTabs = computed(() => listSettingsContributions());
const navigationGroups = computed(() => groupSettingsContributions(settingsTabs.value));
const navigationTabIds = computed(() => flattenSettingsNavigation(navigationGroups.value));
const activeContribution = computed(() => {
  return settingsTabs.value.find((tab) => tab.id === activeTab.value) ?? settingsTabs.value[0] ?? null;
});

// 没有参数时不传这个 prop：多数设置页没有声明它，传了会落成根节点上的属性。
const pageEntryProps = computed(() => (pageEntry.value ? { entry: pageEntry.value } : {}));

watch(
  settingsTabs,
  (tabs) => {
    if (pendingTabId && tabs.some((tab) => tab.id === pendingTabId)) {
      activeTab.value = pendingTabId;
      pendingTabId = null;
      return;
    }
    if (!tabs.some((tab) => tab.id === activeTab.value) && tabs[0]) {
      activeTab.value = tabs[0].id;
    }
  },
  { immediate: true },
);

const closeSettings = () => {
  leavePage(() => uiStore.closeSettingsModal());
};

function showPage(tabId: string, entry: SettingsPageEntry | null = null): void {
  pendingTabId = null;
  activeTab.value = tabId;
  pageEntry.value = entry;
}

// 设置已经开着时别处再次请求打开某一页。
watch(
  () => uiStore.settingsRequest,
  (request) => {
    const tabId = request?.tabId;
    if (!tabId || !settingsTabs.value.some((tab) => tab.id === tabId)) return;
    // 已经在这一页又没带参数，就没有要离开的东西，不打断用户。
    if (tabId === activeTab.value && !request.entry) return;
    leavePage(() => showPage(tabId, request.entry));
  },
);

function tabButtonId(tabId: string): string {
  return `settings-tab-${tabId}`;
}

function tabPanelId(tabId: string): string {
  return `settings-panel-${tabId}`;
}

function getTabTitle(tab: SettingsContribution): string {
  return resolveSettingsContributionTitle(tab, message);
}

function activateTab(tabId: string): void {
  if (tabId === activeTab.value) return;
  leavePage(() => showPage(tabId));
}

/**
 * 侧栏是垂直 tablist：方向键在分组之间连续移动（分组标题不参与焦点循环），
 * Home / End 直达首尾。切换即激活，与原来的点击行为一致。
 */
function handleNavKeyDown(event: KeyboardEvent): void {
  const tabIds = navigationTabIds.value;
  if (tabIds.length === 0) return;

  const currentIndex = tabIds.indexOf(activeTab.value);
  if (currentIndex < 0) return;

  let nextIndex: number | null = null;
  if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
    nextIndex = (currentIndex + 1) % tabIds.length;
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
    nextIndex = (currentIndex - 1 + tabIds.length) % tabIds.length;
  } else if (event.key === 'Home') {
    nextIndex = 0;
  } else if (event.key === 'End') {
    nextIndex = tabIds.length - 1;
  }

  if (nextIndex === null) return;

  event.preventDefault();
  const nextTabId = tabIds[nextIndex];
  if (!nextTabId) return;

  leavePage(() => {
    showPage(nextTabId);
    void nextTick(() => focusTabButton(nextTabId));
  });
}

function focusTabButton(tabId: string): void {
  const buttons = navRef.value?.querySelectorAll<HTMLButtonElement>('[data-tab-id]');
  if (!buttons) return;

  for (const button of buttons) {
    if (button.dataset.tabId === tabId) {
      button.focus();
      return;
    }
  }
}

// 设置窗保留自有的两栏 DOM，Escape、遮罩点击和焦点按 renderer-ui 浮层栈归属：
// 设置里再打开的弹窗或下拉先接住 Escape 和遮罩点击，设置只在位于最上层时才关闭。
const { backdropListeners } = useModalOverlay({
  active: true,
  containerRef,
  onEscape: closeSettings,
  onBackdropClick: closeSettings,
});
</script>
