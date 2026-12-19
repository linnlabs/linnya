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
      class="sidebar-entry"
      @click="$emit('create-project')"
    >
      <template #icon><AddCircleIcon /></template>
      <span class="nav-label">{{ layoutMessage('layout.sidebar.nav.newProject') }}</span>
    </NavListItem>

    <NavListItem
      class="sidebar-entry"
      :selected="isWorkbenchActive"
      data-testid="sidebar-workbench"
      :aria-current="isWorkbenchActive ? 'page' : undefined"
      @click="$emit('workbench-click')"
    >
      <template #icon><GlanceIcon /></template>
      <span class="nav-label">{{ layoutMessage('layout.sidebar.nav.workbench') }}</span>
      <template v-if="workbenchNeeds > 0 || workbenchNeedsPartial" #trailing>
        <span v-if="workbenchNeeds > 0" class="nav-badge">{{ workbenchNeeds }}</span>
        <span v-else class="nav-note">{{ layoutMessage('layout.sidebar.nav.workbenchUnread') }}</span>
      </template>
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
import { AppsIcon, ClockIcon, GlanceIcon } from '@linnya/renderer-ui/icons';
import { AddIcon } from '@linnya/renderer-ui/icons';
import { AddCircleIcon } from '@linnya/renderer-ui/icons';
import { NavListItem } from '@linnya/renderer-ui';
import { useLayoutLocalization } from '@/app/layout/composables/useLayoutLocalization';

defineProps<{
  activeScene: string;
  isPluginStoreActive: boolean;
  isScheduledTasksActive: boolean;
  isWorkbenchActive: boolean;
  /** 各项目合计有几件事等用户处理。 */
  workbenchNeeds: number;
  /** 上面的数字只是已知的部分；为 0 时也不能当成没有。 */
  workbenchNeedsPartial: boolean;
  /** 全部定时任务里完成后还没打开过的运行次数。 */
  scheduledTasksUnread: number;
}>();

defineEmits<{
  'new-conversation': [];
  'create-project': [];
  'knowledge-base-click': [];
  'plugin-store-click': [];
  'scheduled-tasks-click': [];
  'workbench-click': [];
}>();

const applicationSurface = useApplicationSurface('knowledge-base');
const { t } = useLocalization();

const { layoutMessage } = useLayoutLocalization();
</script>
