<template>
  <span class="user-agent-identity">
    <EntityAvatar :icon="entry.icon" :color="entry.color" :size="avatarSize" />
    <span class="user-agent-identity__name">{{ entry.name }}</span>
    <span v-if="description" class="user-agent-identity__description">{{ description }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { EntityAvatar } from '@/domains/icon-library';
import { findUserAgent } from '../functions/findUserAgent';
import { findUserAgentDirectoryPort } from '../registry/userAgentDirectoryPort';
import '../styles/UserAgentIdentity.css';

const props = withDefaults(defineProps<{
  readonly agent: { readonly id?: string; readonly name: string };
  readonly description?: string;
  readonly avatarSize?: number;
}>(), {
  description: undefined,
  avatarSize: 20,
});

const directory = findUserAgentDirectoryPort();
const entry = computed(() => findUserAgent(directory.agents.value, {
  agentId: props.agent.id,
  name: props.agent.name,
}));
</script>
