<template>
  <div class="sidebar-fixed-top">
    <NavListItem
      class="sidebar-entry"
      @click="$emit('new-conversation')"
    >
      <template #icon><AddIcon /></template>
      <span class="nav-label">{{ layoutMessage('layout.sidebar.nav.newConversation') }}</span>
    </NavListItem>

    <NavListItem
      v-if="applicationSurface"
      class="sidebar-entry"
      :selected="activeScene === 'knowledge-base'"
      @click="$emit('knowledge-base-click')"
    >
      <template #icon><component :is="applicationSurface.contribution.iconComponent" /></template>
      <span class="nav-label">{{ t(applicationSurface.contribution.title) }}</span>
    </NavListItem>

    <NavListItem
      class="sidebar-entry"
      :selected="isCustomAgentsActive"
      data-testid="sidebar-custom-agents"
      :aria-current="isCustomAgentsActive ? 'page' : undefined"
      @click="$emit('custom-agents-click')"
    >
      <template #icon><PersonIcon /></template>
      <span class="nav-label">{{ layoutMessage('layout.sidebar.nav.agents') }}</span>
    </NavListItem>

    <NavListItem
      class="sidebar-entry"
      :selected="isPluginStoreActive"
      @click="$emit('plugin-store-click')"
    >
      <template #icon><AppsIcon /></template>
      <span class="nav-label">{{ layoutMessage('layout.sidebar.nav.plugins') }}</span>
    </NavListItem>

    <NavListItem
      class="sidebar-entry"
      :selected="isScheduledTasksActive"
      data-testid="sidebar-scheduled-tasks"
      :aria-current="isScheduledTasksActive ? 'page' : undefined"
      @click="$emit('scheduled-tasks-click')"
    >
      <template #icon><ClockIcon /></template>
      <span class="nav-label">{{ layoutMessage('layout.sidebar.nav.scheduledTasks') }}</span>
      <template v-if="scheduledTasksUnread > 0" #trailing>
        <span class="nav-badge">{{ scheduledTasksUnread }}</span>
      </template>
    </NavListItem>

    <!-- 中文说明：Linnya 助手入口的真实工作台能力还没有实现，先不在侧边栏暴露入口。 -->
  </div>
</template>

<script setup lang="ts">
import { useApplicationSurface } from '@/app/plugins/composables';
import { useLocalization } from '@/app/localization';
import { AppsIcon, ClockIcon, PersonIcon } from '@linnya/renderer-ui/icons';
import { AddIcon } from '@linnya/renderer-ui/icons';
import { NavListItem } from '@linnya/renderer-ui';
import { useLayoutLocalization } from '@/app/layout/composables/useLayoutLocalization';

defineProps<{
  activeScene: string;
  isCustomAgentsActive: boolean;
  isPluginStoreActive: boolean;
  isScheduledTasksActive: boolean;
  /** 全部定时任务里完成后还没打开过的运行次数。 */
  scheduledTasksUnread: number;
}>();

defineEmits<{
  'new-conversation': [];
  'knowledge-base-click': [];
  'custom-agents-click': [];
  'plugin-store-click': [];
  'scheduled-tasks-click': [];
}>();

const applicationSurface = useApplicationSurface('knowledge-base');
const { t } = useLocalization();

const { layoutMessage } = useLayoutLocalization();
</script>
