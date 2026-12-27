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

      <OptionGroup
        icon-only
        class="project-nav-tabs"
        :model-value="sidebarMode"
        :options="modeOptions"
        :label="layoutMessage('layout.sidebar.project.viewGroup')"
        @update:model-value="mode => $emit('set-mode', mode)"
      />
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
      class="sidebar-entry project-nav-inbox-entry"
      :selected="inboxSelected"
      data-testid="sidebar-project-inbox"
      @click="$emit('open-inbox')"
    >
      <template #icon><ArchiveCheckmarkIcon /></template>
      <span class="nav-label">{{ layoutMessage('layout.sidebar.project.inbox') }}</span>
      <template v-if="inboxPendingCount > 0" #trailing>
        <span class="nav-badge" data-testid="sidebar-project-inbox-badge">{{ inboxPendingCount }}</span>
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
import { ArchiveCheckmarkIcon, ClockIcon, GlanceIcon, PersonIcon } from '@linnya/renderer-ui/icons';
import { CustomSelect, DropdownTransition, HoverTooltip, IconButton, NavListItem, OptionGroup, useAnchoredPosition, MiddleTruncateText, type NavListItemExposed, type OptionGroupItem } from '@linnya/renderer-ui';
import { useLayoutLocalization } from '@/app/layout/composables/useLayoutLocalization';

export type WorkspaceSidebarMode = 'chat' | 'files';

export interface ProjectCreateOption {
  value?: string;
  text?: string;
  isSeparator?: boolean;
}

const props = withDefaults(defineProps<{
  projectName: string;
  sidebarMode: WorkspaceSidebarMode;
  /** 当前正在看这个项目的概览页。 */
  overviewSelected: boolean;
  customAgentsSelected: boolean;
  scheduledTasksSelected: boolean;
  /** 本项目定时任务里完成后还没打开过的运行次数。 */
  scheduledTasksUnread?: number;
  /** 当前正在查看本项目收件箱弹层。 */
  inboxSelected?: boolean;
  /** 本项目收件箱待处理条数。 */
  inboxPendingCount?: number;
  chatSearchQuery: string;
  fileSearchQuery: string;
  showCreateMenu: boolean;
  createOptions: ProjectCreateOption[];
}>(), {
  scheduledTasksSelected: false,
  scheduledTasksUnread: 0,
  inboxSelected: false,
  inboxPendingCount: 0,
});

const emit = defineEmits<{
  back: [];
  'open-overview': [];
  'open-custom-agents': [];
  'open-scheduled-tasks': [];
  'open-inbox': [];
  'set-mode': [mode: WorkspaceSidebarMode];
  'new-conversation': [];
  'toggle-create-menu': [];
  'close-create-menu': [];
  'create-selection': [value: string | null];
  'update:chat-search-query': [query: string];
  'update:file-search-query': [query: string];
}>();

const { layoutMessage } = useLayoutLocalization();
const modeOptions = computed<readonly OptionGroupItem<WorkspaceSidebarMode>[]>(() => [
  { value: 'chat', label: layoutMessage('layout.sidebar.project.chat'), icon: ChatIcon },
  { value: 'files', label: layoutMessage('layout.sidebar.project.files'), icon: FolderIcon },
]);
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
