<template>
  <Modal
    :is-visible="item !== null"
    :title="pluginStoreMessage(item?.state === 'missing' ? 'pluginStore.data.delete' : 'pluginStore.dialog.uninstallTitle')"
    width="480px"
    min-height="auto"
    layer="alert"
    @close="emit('close')"
  >
    <div v-if="item" class="plugin-store-uninstall-dialog">
      <p v-if="item.state !== 'missing'">
        {{ pluginStoreMessage('pluginStore.data.uninstallMessage', { pluginName: item.meta.name }) }}
      </p>
      <p v-if="item.data?.status === 'cleaning'" class="plugin-store-alert">
        {{ pluginStoreMessage('pluginStore.data.cleaningHint') }}
      </p>
      <CustomCheckbox v-if="item.state !== 'missing' && item.data?.canDelete" v-model="deleteData">
        {{ pluginStoreMessage('pluginStore.data.deleteOption', { bytes: pluginStoreText.formatBytes(item.data.bytes) }) }}
      </CustomCheckbox>
      <div v-if="deleteData && item.data" class="plugin-store-uninstall-dialog__details">
        <p>{{ pluginStoreMessage('pluginStore.data.deleteRisk') }}</p>
        <dl>
          <div><dt>{{ pluginStoreMessage('pluginStore.data.source') }}</dt><dd>{{ pluginStoreText.formatBytes(item.data.directories.source) }}</dd></div>
          <div><dt>{{ pluginStoreMessage('pluginStore.data.derived') }}</dt><dd>{{ pluginStoreText.formatBytes(item.data.directories.derived) }}</dd></div>
          <div><dt>{{ pluginStoreMessage('pluginStore.data.runtime') }}</dt><dd>{{ pluginStoreText.formatBytes(item.data.directories.runtime) }}</dd></div>
        </dl>
      </div>
    </div>
    <template #footer>
      <div class="alert-dialog-footer">
        <ActionButtons
          :secondary-action-text="pluginStoreMessage('pluginStore.dialog.cancel')"
          :primary-action-text="item?.state === 'missing' ? pluginStoreMessage('pluginStore.data.delete') : deleteData ? pluginStoreMessage('pluginStore.dialog.uninstallDelete') : pluginStoreMessage('pluginStore.action.uninstall')"
          :primary-variant="deleteData ? 'danger' : 'default'"
          @secondary-click="emit('close')"
          @primary-click="emit('confirm')"
        />
      </div>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import type { PluginStoreListItem } from '@app/schemas';
import { ActionButtons, CustomCheckbox, Modal } from '@linnya/renderer-ui';
import { usePluginStoreLocalization } from './usePluginStoreLocalization';

defineProps<{
  /** 要卸载（或清理残留数据）的插件；为空时弹窗关闭。 */
  item: PluginStoreListItem | null;
}>();

/** 是否同时删除插件数据；由卸载流程持有，确认时按它执行。 */
const deleteData = defineModel<boolean>('deleteData', { required: true });

const emit = defineEmits<{ close: []; confirm: [] }>();
const { pluginStoreMessage, pluginStoreText } = usePluginStoreLocalization();
</script>
