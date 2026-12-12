<template>
  <ActionButtons
    v-if="installing"
    class="plugin-store-install-actions"
    :secondary-action-text="pluginStoreMessage('pluginStore.action.cancel')"
    :secondary-button-attributes="{ class: 'plugin-store-cancel-install-button' }"
    :show-primary-action="false"
    @secondary-click="emit('cancel')"
  />
  <template v-else>
    <Switch
      v-if="showToggle"
      :model-value="enabled"
      :disabled="toggleDisabled"
      :ariaLabel="toggleLabel"
      @update:model-value="emit('toggle', $event)"
    />
    <ActionButtons
      v-if="showUpdate"
      class="plugin-store-install-actions"
      :primary-action-text="pluginStoreMessage('pluginStore.action.update')"
      :primary-button-attributes="{ class: 'plugin-store-update-button' }"
      :is-primary-action-disabled="updateDisabled"
      :show-secondary-action="false"
      @primary-click="emit('update')"
    />
    <ActionButtons
      v-if="showInstall"
      class="plugin-store-install-actions"
      :primary-action-text="installLabel"
      :primary-button-attributes="{ class: 'plugin-store-install-button' }"
      :is-primary-action-disabled="installDisabled"
      :show-secondary-action="false"
      @primary-click="emit('install')"
    />
  </template>
</template>

<script setup lang="ts">
import { ActionButtons, Switch } from '@linnya/renderer-ui';
import { usePluginStoreLocalization } from './usePluginStoreLocalization';

defineProps<{
  installing: boolean;
  enabled: boolean;
  showToggle: boolean;
  toggleDisabled: boolean;
  toggleLabel: string;
  showUpdate: boolean;
  updateDisabled: boolean;
  showInstall: boolean;
  installDisabled: boolean;
  installLabel: string;
}>();

const emit = defineEmits<{ cancel: []; toggle: [enabled: boolean]; update: []; install: [] }>();
const { pluginStoreMessage } = usePluginStoreLocalization();
</script>
