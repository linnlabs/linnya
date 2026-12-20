<!-- 成果缩略图：整张是一个按钮，内部只读预览不可聚焦、不可点。 -->
<template>
  <button
    type="button"
    class="workbench-thumb"
    :aria-label="title"
    :data-linnya-tooltip="title"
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
  </button>
</template>

<script setup lang="ts">
defineProps<{
  readonly projectId: string;
  readonly documentId: string;
  readonly documentType: string;
  readonly title: string;
}>();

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
</script>
