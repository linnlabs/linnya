<script setup lang="ts">
import { BaseButton } from '@linnya/renderer-ui';
import { computed, ref, watch } from 'vue';
import {
  defaultTaskTranslate,
  formatTaskLastActivity,
  formatTaskMessage,
  formatTaskNoteAuthor,
  sortAndSliceTaskNotes,
  type BaseGridTaskNoteEntry,
  type BaseGridTaskNoteKind,
  type GridTranslateFn,
  type TaskMessageKey,
} from '../../grid';

/**
 * 任务区里的一组说明：审核记录（交付、退回、通过）和交接说明各用一组，
 * 按时间倒序默认展开最近几条，其余折叠。
 */
const props = withDefaults(
  defineProps<{
    heading: string;
    notes: readonly BaseGridTaskNoteEntry[];
    /** 换了记录时收起。 */
    rowId: string;
    group: 'review' | 'handoff';
    translate?: GridTranslateFn;
  }>(),
  { translate: defaultTaskTranslate }
);

const NOTE_KIND_LABELS: Readonly<Record<BaseGridTaskNoteKind, TaskMessageKey>> = {
  return: 'base.grid.task.noteKindReturn',
  submit: 'base.grid.task.noteKindSubmit',
  release: 'base.grid.task.noteKindRelease',
  approve: 'base.grid.task.noteKindApprove',
};

const expanded = ref(false);
watch(
  () => props.rowId,
  () => {
    expanded.value = false;
  }
);

const sliced = computed(() => sortAndSliceTaskNotes(props.notes));
const displayed = computed(() =>
  (expanded.value ? sliced.value.all : sliced.value.recent).map(entry => ({
    entry,
    author: formatTaskNoteAuthor(entry, props.translate),
  }))
);

function tTask(key: TaskMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatTaskMessage(props.translate, key, params);
}
</script>

<template>
  <div
    v-if="sliced.all.length > 0"
    class="base-detail-task__notes"
    :data-detail-task-notes="group === 'review' ? 'true' : group"
  >
    <div class="base-detail-task__notes-head">
      <span class="base-detail-task__notes-heading">{{ heading }}</span>
      <span class="base-detail-task__notes-count">{{ sliced.all.length }}</span>
    </div>
    <slot name="banner" />
    <ul class="base-detail-task__notes-list">
      <li
        v-for="{ entry, author } in displayed"
        :key="entry.id"
        class="base-detail-task__note-item"
        data-detail-task-note-item="true"
        :data-detail-task-note-kind="entry.kind"
      >
        <div class="base-detail-task__note-meta">
          <!-- 交接说明组里只有一种说明，标签会和组标题重复；审核记录组要分清交付、退回和通过才带标签。 -->
          <span
            v-if="group === 'review'"
            class="base-detail-task__note-badge"
            :class="
              entry.kind === 'return'
                ? 'base-detail-task__note-badge--return'
                : 'base-detail-task__note-badge--submit'
            "
          >
            {{ tTask(NOTE_KIND_LABELS[entry.kind]) }}
          </span>
          <span v-if="author" class="base-detail-task__note-author">
            {{ author }}
          </span>
          <span v-if="entry.createdAt !== null" class="base-detail-task__note-time">
            {{ formatTaskLastActivity(entry.createdAt, translate) }}
          </span>
        </div>
        <p class="base-detail-task__note-body">{{ entry.note }}</p>
      </li>
    </ul>
    <BaseButton
      v-if="sliced.hiddenCount > 0"
      size="sm"
      variant="ghost"
      class="base-detail-task__notes-toggle"
      :data-detail-task-notes-toggle="group === 'review' ? 'true' : group"
      @click="expanded = !expanded"
    >
      {{
        expanded
          ? tTask('base.grid.task.notesCollapse')
          : tTask('base.grid.task.notesExpandMore', { count: sliced.hiddenCount })
      }}
    </BaseButton>
  </div>
</template>
