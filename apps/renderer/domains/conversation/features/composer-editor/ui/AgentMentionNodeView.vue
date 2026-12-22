<template>
  <NodeViewWrapper as="span" class="agent-mention-node-view" contenteditable="false">
    <UserAgentMentionChip
      :agent-id="String(node.attrs.agentId ?? '')"
      :name="String(node.attrs.name ?? '')"
    />
  </NodeViewWrapper>
</template>

<script setup lang="ts">
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/vue-3';
import { UserAgentMentionChip } from '../../user-agents';

defineProps<NodeViewProps>();
</script>
