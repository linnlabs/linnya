<!-- 成果缩略图：整张是一个按钮，内部只读预览不可聚焦、不可点。 -->
<template>
  <button
    type="button"
    class="workbench-thumb"
    :title="`${title} · ${projectName}`"
    data-testid="workbench-output"
    @click="emit('open')"
  >
    <span class="workbench-thumb__frame">
      <span class="workbench-thumb__paper">
        <slot
          name="preview"
          :project-id="projectId"
          :document-id="documentId"
          :title="title"
          :document-type="documentType"
        />
      </span>
    </span>
    <span v-if="!hideMeta" class="workbench-thumb__meta">
      <span class="workbench-thumb__name">{{ title }}</span>
      <span v-if="at !== null" class="workbench-thumb__time">
        {{ projectName }}<span class="workbench-sep" aria-hidden="true">·</span>{{ historyTime(at) }}
      </span>
    </span>
  </button>
</template>

<script setup lang="ts">
import { useHistoryTime } from '@app/localization';

withDefaults(defineProps<{
  readonly projectId: string;
  readonly projectName: string;
  readonly documentId: string;
  readonly documentType: string;
  readonly title: string;
  readonly at?: number | null;
  readonly hideMeta?: boolean;
}>(), {
  at: null,
  hideMeta: false,
});

const emit = defineEmits<{
  open: [];
}>();

defineSlots<{
  preview?: (props: {
    projectId: string;
    documentId: string;
    title: string;
    documentType: string;
  }) => unknown;
}>();

const { historyTime } = useHistoryTime();
</script>
