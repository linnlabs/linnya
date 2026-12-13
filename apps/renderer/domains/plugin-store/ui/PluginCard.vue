<template>
  <article
    class="plugin-store-card"
    :class="{ 'is-busy': busy && !installing }"
    tabindex="0"
    :aria-label="pluginStoreMessage('pluginStore.card.viewDetail', { pluginName: item.meta.name })"
    @click="emit('open')"
    @keydown.enter.prevent="emit('open')"
    @keydown.space.prevent="emit('open')"
  >
    <div class="plugin-store-card-main">
      <div class="plugin-store-card-heading">
        <span class="plugin-store-plugin-symbol">
          <component
            :is="icon"
            class="plugin-store-plugin-symbol-component"
            role="img"
            :aria-label="pluginStoreMessage('pluginStore.pluginIcon.ariaLabel', { pluginName: item.meta.name })"
          />
        </span>
        <h2>{{ item.meta.name }}</h2>
        <TagChip
          class="plugin-store-state-chip"
          :class="`is-${chip.tone}`"
          :label="chip.label"
          :class-names="{ label: 'plugin-store-state-chip-label' }"
        />
      </div>

      <p class="plugin-store-card-description">
        {{ item.meta.description }}
      </p>
      <div class="plugin-store-card-meta">
        <span v-for="line in metaLines" :key="line">{{ line }}</span>
      </div>
      <PluginInstallProgress
        v-if="installRatio !== null"
        :ratio="installRatio"
        :plugin-name="item.meta.name"
      />
    </div>

    <div v-if="!installing" class="plugin-store-card-actions" @click.stop @keydown.stop>
      <PluginActionControls
        v-bind="actionControls"
        @toggle="emit('toggle', $event)"
        @update="emit('update')"
        @install="emit('install')"
      />
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed, type Component } from 'vue';
import type { PluginStoreListItem } from '@app/schemas';
import { TagChip } from '@linnya/renderer-ui';
import PluginActionControls from './PluginActionControls.vue';
import PluginInstallProgress from './PluginInstallProgress.vue';
import { usePluginStorePresentation } from './usePluginStorePresentation';

const props = defineProps<{
  item: PluginStoreListItem;
  icon: Component;
  /** 页面正在操作它，或 Host 正在为它做远程安装。 */
  busy: boolean;
}>();

const emit = defineEmits<{ open: []; toggle: [enabled: boolean]; update: []; install: [] }>();

const presentation = usePluginStorePresentation();
const { pluginStoreMessage } = presentation;

const installing = computed(() => presentation.isRemoteInstalling(props.item.meta.id));
const chip = computed(() => presentation.resolveChip(props.item));
const metaLines = computed(() => presentation.resolveCardMeta(props.item));
const installRatio = computed(() => presentation.installSummaryFor(props.item.meta.id)?.ratio ?? null);
const actionControls = computed(() => presentation.resolveActionControls(props.item, 'list', props.busy));
</script>
