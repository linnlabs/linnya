<!--
  项目块：点块本身在左栏就地打开项目面板；点项目名打开项目概览；
  悬停或键盘聚焦时右上角出现“在这个项目里新建对话”图标按钮，不占布局宽度。
-->
<template>
  <article
    class="workbench-project-block"
    data-testid="workbench-project"
    :data-project-id="entry.project.project_id"
  >
    <button
      type="button"
      class="workbench-project-block__hit"
      :data-project-inspect-id="entry.project.project_id"
      :aria-label="workbenchMessage('workbench.project.inspect', { name: entry.project.name })"
      @click="emit('inspect', entry.project.project_id)"
    />

    <div class="workbench-project-block__content">
      <div class="workbench-project-block__head">
        <button
          type="button"
          class="workbench-project-block__name"
          data-testid="workbench-project-open"
          :title="entry.project.name"
          :aria-label="workbenchMessage('workbench.project.openNamed', { name: entry.project.name })"
          @click="emit('open-project', entry.project.project_id)"
        >
          {{ entry.project.name }}
        </button>
        <OverviewStatusBadge v-if="entry.health" :health="entry.health" />
      </div>

      <p v-if="entry.summaryLine" class="workbench-project-block__summary">
        <span>{{ entry.summaryLine }}</span>
        <span v-if="entry.staleStatusDays !== null" class="workbench-project-block__stale">
          {{ workbenchMessage('workbench.status.staleDays', { days: entry.staleStatusDays }) }}
        </span>
      </p>

      <OverviewProjectProgress
        v-if="entry.progress"
        :progress="entry.progress"
        class="workbench-project-block__progress"
      />

      <p v-if="entry.foot" class="workbench-project-block__foot">
        <template v-if="entry.foot.kind === 'interruption'">
          <span class="workbench-project-block__foot-primary">{{ entry.foot.title }}</span>
          <span class="workbench-sep" aria-hidden="true">·</span>
          <span class="workbench-project-block__foot-error">{{ entry.foot.stateText }}</span>
        </template>
        <template v-else-if="entry.foot.kind === 'running'">
          <span class="workbench-project-block__foot-primary">{{ entry.foot.title }}</span>
          <span class="workbench-sep" aria-hidden="true">·</span>
          <span class="workbench-project-block__foot-muted">{{ entry.foot.stateText }}</span>
        </template>
        <template v-else>
          <span class="workbench-project-block__foot-primary">
            {{ workbenchMessage('workbench.project.footOutput', { title: entry.foot.title }) }}
          </span>
          <span class="workbench-sep" aria-hidden="true">·</span>
          <span class="workbench-project-block__foot-muted">{{ historyTime(entry.foot.at) }}</span>
        </template>
      </p>
    </div>

    <IconButton
      class="workbench-project-block__chat-btn"
      size="sm"
      variant="ghost"
      :label="workbenchMessage('workbench.project.newConversation')"
      @click="emit('new-conversation', entry.project.project_id)"
    >
      <CommentAddIcon />
    </IconButton>
  </article>
</template>

<script setup lang="ts">
import { useHistoryTime } from '@app/localization';
import { IconButton } from '@linnya/renderer-ui';
import { CommentAddIcon } from '@linnya/renderer-ui/icons';
import type { OverviewProjectItem } from '../functions/overviewProjection';
import OverviewProjectProgress from './OverviewProjectProgress.vue';
import OverviewStatusBadge from './OverviewStatusBadge.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

defineProps<{
  readonly entry: OverviewProjectItem;
}>();

const emit = defineEmits<{
  inspect: [projectId: string];
  'open-project': [projectId: string];
  'new-conversation': [projectId: string];
}>();

const { workbenchMessage } = useWorkbenchLocalization();
const { historyTime } = useHistoryTime();
</script>
