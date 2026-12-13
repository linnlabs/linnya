<!--
  项目概览页头：项目名、当前页的统计、知识库入口，以及文件 / 对话 / 插件页的页签。
  两块直接放进页面的 header（不再包一层），页头与下面的保存的筛选、工具条同属一个 header 布局。
-->
<template>
  <div class="project-overview__head">
    <div class="project-overview__heading">
      <h1 class="project-overview__title" :title="projectName"><MiddleTruncateText :text="projectName" /></h1>
      <p class="project-overview__stats">{{ statsText }}</p>
    </div>
    <BaseButton
      v-if="knowledgeBaseAvailable"
      variant="plain"
      size="md"
      class="project-overview__knowledge-base"
      @click="emit('open-knowledge-base')"
    >
      <template #icon><LibraryIcon /></template>
      <span>{{ workspaceMessage('workspace.projectOverview.knowledgeBase') }}</span>
      <span v-if="knowledgeBaseCount !== null" class="project-overview__knowledge-base-count">
        {{ knowledgeBaseCount }}
      </span>
    </BaseButton>
  </div>

  <nav class="project-overview__pages" role="tablist" :aria-label="workspaceMessage('workspace.projectOverview.page.label')">
    <button
      v-for="item in tabs"
      :key="item.id"
      type="button"
      role="tab"
      class="project-overview__page"
      :class="{ 'is-active': page === item.id }"
      :aria-selected="page === item.id"
      @click="emit('select-page', item.id)"
    >
      {{ item.label }}
      <span v-if="item.count !== null" class="project-overview__page-count">{{ item.count }}</span>
    </button>
  </nav>
</template>

<script setup lang="ts">
import { BaseButton, MiddleTruncateText } from '@linnya/renderer-ui';
import { LibraryIcon } from '@linnya/renderer-ui/icons';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import type { ProjectOverviewPage, ProjectOverviewPageTab } from '../definitions/projectConversations';

defineProps<{
  /** 已换成“未命名项目”等兜底文字的显示名。 */
  projectName: string;
  statsText: string;
  knowledgeBaseAvailable: boolean;
  knowledgeBaseCount: number | null;
  tabs: readonly ProjectOverviewPageTab[];
  page: ProjectOverviewPage;
}>();

const emit = defineEmits<{
  'open-knowledge-base': [];
  'select-page': [page: ProjectOverviewPage];
}>();

const { workspaceMessage } = useWorkspaceLocalization();
</script>
