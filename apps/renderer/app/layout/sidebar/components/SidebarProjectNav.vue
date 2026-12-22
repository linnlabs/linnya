<template>
  <div class="project-nav-top">
    <div class="project-nav-header">
      <HoverTooltip :text="layoutMessage('layout.sidebar.project.back')" placement="bottom">
        <IconButton
          :label="layoutMessage('layout.sidebar.project.back')"
          class="project-nav-back-button"
          @click="$emit('back')"
        >
          <ChevronIcon class="project-nav-back-icon" direction="left" />
        </IconButton>
      </HoverTooltip>

      <div class="project-nav-title" :title="projectName">
        <MiddleTruncateText :text="projectName" />
      </div>

      <div class="project-nav-tabs" role="group" :aria-label="layoutMessage('layout.sidebar.project.viewGroup')">
        <button
          class="project-nav-tab"
          :class="{ 'is-selected': sidebarMode === 'chat' }"
          type="button"
          :data-linnya-tooltip="layoutMessage('layout.sidebar.project.chat')"
          :aria-label="layoutMessage('layout.sidebar.project.chat')"
          @click="$emit('set-mode', 'chat')"
        >
          <ChatIcon class="project-nav-tab-icon" />
        </button>
        <button
          class="project-nav-tab"
          :class="{ 'is-selected': sidebarMode === 'files' }"
          type="button"
          :data-linnya-tooltip="layoutMessage('layout.sidebar.project.files')"
          :aria-label="layoutMessage('layout.sidebar.project.files')"
          @click="$emit('set-mode', 'files')"
        >
          <FolderIcon class="project-nav-tab-icon" />
        </button>
      </div>
    </div>

    <NavListItem
      class="sidebar-entry project-nav-overview-entry"
      :selected="overviewSelected"
      :aria-current="overviewSelected ? 'page' : undefined"
      @click="$emit('open-overview')"
    >
      <template #icon><GlanceIcon /></template>
      <span class="nav-label">{{ layoutMessage('layout.sidebar.project.overview') }}</span>
    </NavListItem>

    <NavListItem
      class="sidebar-entry project-nav-custom-agents-entry"
      :selected="customAgentsSelected"
      data-testid="sidebar-project-custom-agents"
      :aria-current="customAgentsSelected ? 'page' : undefined"
      @click="$emit('open-custom-agents')"
    >
      <template #icon><PersonIcon /></template>
      <span class="nav-label">{{ layoutMessage('layout.sidebar.nav.agents') }}</span>
    </NavListItem>

    <NavListItem
      class="sidebar-entry project-nav-scheduled-tasks-entry"
      :selected="scheduledTasksSelected"
      data-testid="sidebar-project-scheduled-tasks"
      :aria-current="scheduledTasksSelected ? 'page' : undefined"
      @click="$emit('open-scheduled-tasks')"
    >
      <template #icon><ClockIcon /></template>
      <span class="nav-label">{{ layoutMessage('layout.sidebar.nav.scheduledTasks') }}</span>
      <template v-if="scheduledTasksUnread > 0" #trailing>
        <span class="nav-badge">{{ scheduledTasksUnread }}</span>
      </template>
    </NavListItem>

    <NavListItem
      v-if="sidebarMode === 'chat'"
      class="project-nav-create-button"
      @click="$emit('new-conversation')"
    >
      <template #icon><AddIcon /></template>
      <span class="nav-label">{{ layoutMessage('layout.sidebar.project.newConversation') }}</span>
    </NavListItem>

    <label
      v-if="sidebarMode === 'chat'"
      class="project-nav-search"
    >
      <SearchIcon class="project-nav-search-icon" />
      <input
        :value="chatSearchQuery"
        class="project-nav-search-input"
        type="search"
        :aria-label="layoutMessage('layout.sidebar.project.searchChats')"
        :placeholder="layoutMessage('layout.sidebar.project.searchChats')"
        @input="handleChatSearchInput"
      />
    </label>

    <NavListItem
      v-if="sidebarMode === 'files'"
      ref="projectCreateItemRef"
      class="project-nav-create-button"
      @click="$emit('toggle-create-menu')"
    >
      <template #icon><AddIcon /></template>
      <span class="nav-label">{{ layoutMessage('layout.sidebar.project.create') }}</span>
    </NavListItem>

    <label
      v-if="sidebarMode === 'files'"
      class="project-nav-search"
    >
      <SearchIcon class="project-nav-search-icon" />
      <input
        :value="fileSearchQuery"
        class="project-nav-search-input"
        type="search"
        :aria-label="layoutMessage('layout.sidebar.project.searchFiles')"
        :placeholder="layoutMessage('layout.sidebar.project.searchFiles')"
        @input="handleFileSearchInput"
      />
    </label>

    <Teleport to="body">
      <!-- 外层只补共享退场，入场由菜单表面自己播：从“新建”条目下沿的左角长出来。 -->
      <DropdownTransition leave-only>
        <div
          v-if="showCreateMenu"
          ref="projectCreateDropdownRef"
          class="project-create-menu-wrapper"
          :style="projectCreateDropdownStyle"
        >
          <CustomSelect
            :model-value="null"
            :options="createOptions"
            :manual-mode="true"
            variant="minimal"
            :bordered="false"
            :external-trigger-ref="projectCreateButtonRef"
            :class-names="{ options: 'project-create-menu-options' }"
            @update:model-value="$emit('create-selection', $event)"
            @close="$emit('close-create-menu')"
          />
        </div>
      </DropdownTransition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { AddIcon } from '@linnya/renderer-ui/icons';
import { ChatIcon } from '@linnya/renderer-ui/icons';
import { FolderIcon } from '@linnya/renderer-ui/icons';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { SearchIcon } from '@linnya/renderer-ui/icons';
import { ClockIcon, GlanceIcon, PersonIcon } from '@linnya/renderer-ui/icons';
import { CustomSelect, DropdownTransition, HoverTooltip, IconButton, NavListItem, useAnchoredPosition, MiddleTruncateText, type NavListItemExposed } from '@linnya/renderer-ui';
import { useLayoutLocalization } from '@/app/layout/composables/useLayoutLocalization';

export type WorkspaceSidebarMode = 'chat' | 'files';

export interface ProjectCreateOption {
  value?: string;
  text?: string;
  isSeparator?: boolean;
}

const props = defineProps<{
  projectName: string;
  sidebarMode: WorkspaceSidebarMode;
  /** 当前正在看这个项目的概览页。 */
  overviewSelected: boolean;
  customAgentsSelected: boolean;
  scheduledTasksSelected: boolean;
  /** 本项目定时任务里完成后还没打开过的运行次数。 */
  scheduledTasksUnread: number;
  chatSearchQuery: string;
  fileSearchQuery: string;
  showCreateMenu: boolean;
  createOptions: ProjectCreateOption[];
}>();

const emit = defineEmits<{
  back: [];
  'open-overview': [];
  'open-custom-agents': [];
  'open-scheduled-tasks': [];
  'set-mode': [mode: WorkspaceSidebarMode];
  'new-conversation': [];
  'toggle-create-menu': [];
  'close-create-menu': [];
  'create-selection': [value: string | null];
  'update:chat-search-query': [query: string];
  'update:file-search-query': [query: string];
}>();

const { layoutMessage } = useLayoutLocalization();
// “新建”入口打开一个锚在它下面的菜单，锚点和外部触发器都用条目里的原生按钮。
const projectCreateItemRef = ref<NavListItemExposed | null>(null);
const projectCreateButtonRef = computed(() => projectCreateItemRef.value?.element ?? null);
const projectCreateDropdownRef = ref<HTMLElement | null>(null);
const { style: projectCreateDropdownStyle } = useAnchoredPosition({
  anchor: projectCreateButtonRef,
  floating: projectCreateDropdownRef,
  open: () => props.showCreateMenu,
  placement: { matchAnchorWidth: true },
});

defineExpose({
  projectCreateButtonRef,
  projectCreateDropdownRef,
});

function readInputValue(event: Event): string {
  return event.target instanceof HTMLInputElement ? event.target.value : '';
}

function handleChatSearchInput(event: Event): void {
  emit('update:chat-search-query', readInputValue(event));
}

function handleFileSearchInput(event: Event): void {
  emit('update:file-search-query', readInputValue(event));
}
</script>
