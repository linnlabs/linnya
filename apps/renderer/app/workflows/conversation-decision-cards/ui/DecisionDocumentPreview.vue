<template>
  <Preview :read-target="readTarget" :label="label" />
</template>

<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import { loadReadonlyDocumentPreview } from '@/app/workflows/document-preview';

const props = defineProps<{ documentId: string; projectId: string; label: string }>();
const Preview = defineAsyncComponent(loadReadonlyDocumentPreview);
const readTarget = () => ({ documentId: props.documentId, projectId: props.projectId });
</script>
