<!--
  看板卡片的侧边预览抽屉：从右侧滑出，保留看板上下文。可就地改分列字段、打开完整编辑器或关闭；
  正文预览由页面装配层经 preview 插槽提供（本 feature 不认识具体文档类型）。
-->
<template>
  <Transition name="project-overview-peek-slide">
    <aside
      v-if="row !== null"
      class="project-overview__peek"
      :aria-label="row.title"
    >
      <header class="project-overview__peek-head">
        <h2 class="project-overview__peek-title" :title="row.title"><MiddleTruncateText :text="row.title" /></h2>
        <div class="project-overview__peek-actions">
          <FilterMenu
            v-if="field !== null && !field.readonly && fieldOptions.length > 0"
            :label="field.name"
            :value-text="fieldValueLabel"
            :active-text="fieldValueLabel ?? field.name"
            :clear-label="workspaceMessage('workspace.projectOverview.board.unset')"
            :model-value="optionId ?? UNSET_VALUE"
            :options="fieldOptions"
            @update:model-value="setFieldValue"
            @clear="setFieldValue(UNSET_VALUE)"
          />
          <BaseButton variant="tint" size="sm" @click="emit('open', row)">
            {{ workspaceMessage('workspace.projectOverview.board.openFull') }}
          </BaseButton>
          <IconButton
            size="sm"
            variant="ghost"
            :label="workspaceMessage('workspace.projectOverview.peek.close')"
            @click="emit('close')"
          >
            <CloseIcon />
          </IconButton>
        </div>
      </header>
      <div class="project-overview__peek-body">
        <slot name="preview" :row="row" />
      </div>
    </aside>
  </Transition>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { BaseButton, FilterMenu, IconButton, MiddleTruncateText } from '@linnya/renderer-ui';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import { CloseIcon } from '@linnya/renderer-ui/icons';
import type { ProjectOverviewField } from '@app/schemas';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import type { ProjectOverviewRow } from '../definitions/projectOverview';

const props = defineProps<{
  /** 预览中的文档；null 时抽屉收起。 */
  row: ProjectOverviewRow | null;
  /** 看板的分列字段。 */
  field: ProjectOverviewField | null;
  /** 这份文档当前所在的选项（含界面上刚挪过的）；没填为 null。 */
  optionId: string | null;
}>();

const emit = defineEmits<{
  open: [row: ProjectOverviewRow];
  close: [];
  'set-field': [optionId: string | null];
}>();

defineSlots<{
  preview(props: { row: ProjectOverviewRow }): unknown;
}>();

// 选择框的值不能是 null：“没填”用一个占位值表示，选中时换回 null。
const UNSET_VALUE = '__unset__';

const { workspaceMessage } = useWorkspaceLocalization();

const fieldValueLabel = computed(() => {
  const id = props.optionId;
  if (id === null || props.field === null) return null;
  return props.field.options.find(option => option.id === id)?.name ?? null;
});

const fieldOptions = computed<CustomSelectOption<string>[]>(() => {
  const field = props.field;
  if (!field) return [];
  return [
    ...field.options.map(option => ({ value: option.id, text: option.name })),
    { isSeparator: true },
    { value: UNSET_VALUE, text: workspaceMessage('workspace.projectOverview.board.unset') },
  ];
});

function setFieldValue(value: string): void {
  emit('set-field', value === UNSET_VALUE ? null : value);
}
</script>
