<!--
  文件页的看板布局：读取中、读取失败、没有可分列的单选字段（给出管理字段与回到表格的入口），
  或看板本身加一句说明（标签不带分列字段的文档不在看板里）。看板的外观与拖动在 ProjectOverviewBoard。
-->
<template>
  <div class="project-overview__board-wrap">
    <div v-if="status === 'loading'" class="project-overview__state">
      <SkeletonRows :label="workspaceMessage('workspace.projectOverview.loading')" :rows="6" />
    </div>
    <p v-else-if="status === 'error'" class="project-overview__state project-overview__state--text">
      {{ workspaceMessage('workspace.projectOverview.loadFailed') }}
    </p>
    <div v-else-if="field === null" class="project-overview__board-empty">
      <p class="project-overview__board-empty-text">
        {{ workspaceMessage('workspace.projectOverview.board.noSelectField') }}
      </p>
      <div class="project-overview__board-empty-actions">
        <BaseButton variant="tint" size="sm" @click="emit('manage-schema')">
          {{ workspaceMessage('workspace.projectOverview.board.manageSchema') }}
        </BaseButton>
        <BaseButton variant="plain" size="sm" @click="emit('back-to-table')">
          {{ workspaceMessage('workspace.projectOverview.board.backToTable') }}
        </BaseButton>
      </div>
    </div>
    <div v-else class="project-overview__board-area" :class="{ 'is-empty': isEmpty }">
      <ProjectOverviewBoard
        :lanes="lanes"
        :field="field"
        :fields="fields"
        :readonly="field.readonly"
        :when-text="whenText"
        @open="row => emit('open', row)"
        @peek="row => emit('peek', row)"
        @move="(row, optionId) => emit('move', row, optionId)"
      />
      <!-- 有卡片时是看板下方的脚注；一张卡片都没有时它就是看板为空的原因，放到各列中间。 -->
      <p v-if="excluded > 0" class="project-overview__board-note">
        {{ workspaceMessage('workspace.projectOverview.board.excluded', { count: excluded, field: field.name }) }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { BaseButton, SkeletonRows } from '@linnya/renderer-ui';
import type { ProjectOverviewField } from '@app/schemas';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import type { ProjectOverviewLoadStatus, ProjectOverviewRow } from '../definitions/projectOverview';
import type { ProjectOverviewBoardLane } from '../functions/projectOverviewBoard';
import ProjectOverviewBoard from './ProjectOverviewBoard.vue';

defineProps<{
  status: ProjectOverviewLoadStatus;
  /** 分列字段；null 时没有可分列的单选字段。 */
  field: ProjectOverviewField | null;
  fields: readonly ProjectOverviewField[];
  lanes: readonly ProjectOverviewBoardLane[];
  /** 不在看板里的文档数（标签不带分列字段）。 */
  excluded: number;
  isEmpty: boolean;
  whenText: (row: ProjectOverviewRow) => string;
}>();

const emit = defineEmits<{
  open: [row: ProjectOverviewRow];
  peek: [row: ProjectOverviewRow];
  move: [row: ProjectOverviewRow, optionId: string | null];
  'manage-schema': [];
  'back-to-table': [];
}>();

const { workspaceMessage } = useWorkspaceLocalization();
</script>
