<template>
  <div class="added-capability-models">
    <SettingsList :bordered="false">
      <SettingsListRow
        v-for="model in models.added"
        :key="model.modelId"
        :data-model-id="model.modelId"
        :title="model.displayName"
        :meta="modelMeta(model)"
      >
        <template #trailing>
          <IconButton
            v-if="model.connection && catalogModel(model)"
            :label="settingsMessage('settings.models.edit', { modelName: model.displayName })"
            size="sm"
            :disabled="isBusy"
            @click="openDetails(model)"
          >
            <EditIcon />
          </IconButton>
          <IconButton
            v-if="catalogModel(model)?.catalog_source === 'user'"
            :label="settingsMessage('settings.models.remove', { modelName: model.displayName })"
            size="sm"
            tone="danger"
            :disabled="isBusy"
            @click="removeModel(model)"
          >
            <DeleteIcon />
          </IconButton>
        </template>
      </SettingsListRow>
      <SettingsListRow
        v-for="connection in models.emptyConnections"
        :key="connection.providerName"
        :title="connection.providerName"
        :meta="settingsMessage('settings.models.emptyConnection')"
      >
        <template #trailing>
          <IconButton
            :label="settingsMessage('settings.models.remove', { modelName: connection.providerName })"
            size="sm"
            tone="danger"
            :disabled="isBusy"
            @click="removeEmptyConnection(connection)"
          >
            <DeleteIcon />
          </IconButton>
        </template>
      </SettingsListRow>
    </SettingsList>

    <UnadmittedModelsSection
      v-if="models.unadmitted.length > 0"
      :models="models.unadmitted"
      :title="
        settingsMessage('settings.modelPicker.invalid.title', { count: models.unadmitted.length })
      "
      :description="settingsMessage('settings.modelPicker.invalid.description.removeOnly')"
      :show-repair="false"
      :is-repairing="false"
      :disabled="isBusy"
      @failed="error = $event"
    />
    <SettingsFeedback
      kind="error"
      :message="error"
    />

    <ModelDetailsModal
      :show="editingModel !== null"
      :model="editingModel?.catalog ?? null"
      connection-editable
      @close="editingModel = null"
      @edit-connection="openConnection"
      @update-success="handleDetailsSuccess"
    />
    <CustomApiProviderEditModal
      v-if="connectionShown"
      :is-visible="connectionVisible"
      :provider="connectionShown"
      @close="editingConnection = null"
      @saved="handleConnectionSaved"
      @after-leave="onConnectionAfterLeave"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { CustomCapabilityModelKind } from '@app/schemas/custom-api-onboarding';
import { IconButton, useModalPresence } from '@linnya/renderer-ui';
import { DeleteIcon, EditIcon } from '@linnya/renderer-ui/icons';
import { confirm } from '@shared/composables/confirmDialog';
import {
  SettingsFeedback,
  SettingsList,
  SettingsListRow,
  useSettingsLocalization,
} from '@/domains/settings/public';
import {
  ModelDetailsModal,
  useModelCatalogReadModel,
  type ModelCatalogItem,
} from '../features/model-catalog';
import {
  CustomApiProviderEditModal,
  type CustomApiProviderConnection,
} from '../features/custom-model-registration';
import { loadModelPicker, useModelPickerReadModel } from '../features/model-picker';
import UnadmittedModelsSection from '../features/model-picker/ui/UnadmittedModelsSection.vue';
import {
  projectCapabilityModels,
  type AddedCapabilityModel,
} from '../functions/projectCapabilityModels';
import { confirmConfiguredModelRemoval } from '../orchestration/confirmConfiguredModelRemoval';
import { deleteConfiguredModel } from '../orchestration/deleteConfiguredModel';
import { refreshModelCatalogAfterRegistration } from '../orchestration/refreshModelCatalogAfterRegistration';
import { removeCustomApiProviderModels } from '../orchestration/removeCustomApiProviderModels';
import './AddedCapabilityModelList.css';

/** 一类非对话模型的“已添加”列表：改名、换连接、删除都在这里，不需要去别的页。 */
const props = defineProps<{ readonly kind: CustomCapabilityModelKind }>();

const { settingsMessage } = useSettingsLocalization();
const modelPicker = useModelPickerReadModel();
const modelCatalog = useModelCatalogReadModel();
const models = computed(() => projectCapabilityModels(modelPicker.snapshot.value, props.kind));
const catalogById = computed(
  () => new Map(modelCatalog.models.value.map(model => [model.id, model]))
);
const isRemoving = ref(false);
const error = ref('');
const isBusy = computed(() => isRemoving.value || modelCatalog.activeOperation.value !== null);

const editingModel = ref<{
  readonly catalog: ModelCatalogItem;
  readonly connection: CustomApiProviderConnection;
} | null>(null);
const editingConnection = ref<CustomApiProviderConnection | null>(null);
const {
  retained: connectionShown,
  visible: connectionVisible,
  onAfterLeave: onConnectionAfterLeave,
} = useModalPresence(editingConnection);

function catalogModel(model: AddedCapabilityModel): ModelCatalogItem | undefined {
  return catalogById.value.get(model.modelId);
}

function modelMeta(model: AddedCapabilityModel): string {
  return model.runtimeAvailable
    ? model.sourceName
    : `${model.sourceName} · ${settingsMessage('settings.modelPicker.runtimeUnavailable')}`;
}

function openDetails(model: AddedCapabilityModel): void {
  const catalog = catalogModel(model);
  if (catalog && model.connection) {
    editingModel.value = { catalog: { ...catalog }, connection: model.connection };
  }
}

function openConnection(): void {
  editingConnection.value = editingModel.value?.connection ?? null;
  editingModel.value = null;
}

function handleDetailsSuccess(operation: 'update' | 'delete'): void {
  editingModel.value = null;
  if (operation === 'delete') return;
  void loadModelPicker().catch(failure => {
    console.warn('[ModelConfiguration] 模型更新后刷新列表失败', failure);
  });
}

function handleConnectionSaved(): void {
  editingConnection.value = null;
  void refreshModelCatalogAfterRegistration().catch(failure => {
    console.warn('[ModelConfiguration] 连接更新后刷新列表失败', failure);
  });
}

async function runRemoval(remove: () => Promise<void>): Promise<void> {
  isRemoving.value = true;
  error.value = '';
  try {
    await remove();
  } catch (failure: unknown) {
    console.error('[ModelConfiguration] 删除模型失败', {
      errorName: failure instanceof Error ? failure.name : 'UnknownError',
    });
    error.value = settingsMessage('settings.modelDetails.deleteFailed');
  } finally {
    isRemoving.value = false;
  }
}

async function removeModel(model: AddedCapabilityModel): Promise<void> {
  const confirmed = await confirmConfiguredModelRemoval(
    { id: model.modelId, displayName: model.displayName },
    settingsMessage
  );
  if (confirmed) await runRemoval(() => deleteConfiguredModel(model.modelId));
}

async function removeEmptyConnection(connection: CustomApiProviderConnection): Promise<void> {
  const confirmed = await confirm({
    title: settingsMessage('settings.modelPicker.removeCustomProvider.title'),
    message: settingsMessage('settings.modelPicker.removeCustomProvider.confirm', {
      providerName: connection.providerName,
      count: 0,
    }),
    confirmText: settingsMessage('settings.modelPicker.deleteConfirm'),
    isDangerousAction: true,
  });
  if (!confirmed) return;
  await runRemoval(async () => {
    await removeCustomApiProviderModels(connection.providerName);
  });
}
</script>
