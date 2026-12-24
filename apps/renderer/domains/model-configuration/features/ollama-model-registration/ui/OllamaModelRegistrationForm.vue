<template>
  <div class="add-model-provider-form" data-registration-kind="ollama">
    <SettingsRow
      :label="settingsMessage('settings.addModel.ollama.url.label')"
      :hint="settingsMessage('settings.addModel.ollama.url.description')"
      :error="refreshError || undefined"
    >
      <CustomTextInput
        v-model="form.serviceUrl"
        :aria-invalid="refreshError ? 'true' : undefined"
        class="settings-text-control"
        placeholder="http://localhost:11434"
        @blur="handleUrlBlur"
      />
    </SettingsRow>

    <SettingsRow
      :label="settingsMessage('settings.addModel.modelName.label')"
      :hint="settingsMessage('settings.addModel.ollama.model.description')"
    >
      <div class="settings-field-with-action add-model-select-with-action">
        <CustomSelect
          v-model="form.endpointModelId"
          :options="modelOptions"
          :placeholder="settingsMessage('settings.addModel.ollama.model.placeholder')"
          :title="settingsMessage('settings.addModel.ollama.model.selectTitle')"
          :disabled="modelsLoading || availableModels.length === 0 || Boolean(refreshError)"
          bordered
          class="add-model-select-control flex-grow"
          font-size="14px"
        />
        <IconButton
          :label="settingsMessage('settings.addModel.ollama.refreshTitle')"
          size="lg"
          class="add-model-refresh-button"
          :disabled="modelsLoading || !form.serviceUrl"
          @click="refreshModels"
        >
          <RefreshIcon class="add-model-refresh-icon" :class="{ 'is-spinning': modelsLoading }" />
        </IconButton>
      </div>
    </SettingsRow>

    <SettingsRow
      :label="settingsMessage('settings.addModel.displayName.label')"
      :hint="settingsMessage('settings.addModel.displayName.description')"
    >
      <CustomTextInput
        v-model="form.displayName"
        class="settings-text-control"
        :placeholder="settingsMessage('settings.addModel.displayName.placeholder')"
      />
    </SettingsRow>

    <SettingsRow
      :label="settingsMessage('settings.modelCapacity.contextWindow.label')"
      :hint="settingsMessage('settings.modelCapacity.contextWindow.description')"
    >
      <CustomTextInput
        v-model="form.contextWindowTokens"
        class="settings-text-control"
        inputmode="numeric"
        pattern="[0-9]*"
        :placeholder="settingsMessage('settings.modelCapacity.contextWindow.placeholder')"
      />
    </SettingsRow>

    <SettingsRow
      :label="settingsMessage('settings.modelCapacity.maxOutput.label')"
      :hint="settingsMessage('settings.modelCapacity.maxOutput.description')"
    >
      <CustomTextInput
        v-model="form.maxOutputTokens"
        class="settings-text-control"
        inputmode="numeric"
        pattern="[0-9]*"
        :placeholder="settingsMessage('settings.modelCapacity.maxOutput.placeholder')"
      />
    </SettingsRow>

    <div class="add-model-submit">
      <BaseButton
        variant="tint"
        size="lg"
        block
        :disabled="
          status.isSubmitting || isSynchronizing || !form.endpointModelId || Boolean(refreshError) || status.success
        "
        @click="submit"
      >
        {{ submitText }}
      </BaseButton>
      <SettingsFeedback kind="error" :message="status.error || ''" />
      <SettingsFeedback
        v-if="catalogSyncFailed"
        :message="settingsMessage('settings.addModel.ollama.savedSyncFailed')"
      />
      <BaseButton
        v-if="catalogSyncFailed"
        class="add-model-sync-retry"
        variant="plain"
        :disabled="status.isSubmitting || isSynchronizing"
        @click="synchronizeSavedModel"
      >
        {{ settingsMessage('settings.addModel.ollama.retrySync') }}
      </BaseButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import { RefreshIcon } from '@linnya/renderer-ui/icons';
import { BaseButton, CustomSelect, IconButton, useTimer } from '@linnya/renderer-ui';
import { CustomTextInput } from '@linnya/renderer-ui';
import { SettingsFeedback, SettingsRow, useSettingsLocalization } from '@/domains/settings/public';
import type {
  OllamaModelRegistrationFormValues,
  OllamaRegistrationFormStatus,
} from '../definitions/ollamaModelRegistrationForm';
import type { OllamaModelRegistrationIssue } from '../definitions/ollamaModelRegistrationResult';
import { OllamaModelRegistrationError } from '../definitions/ollamaModelRegistrationGateway';
import { registerOllamaModel } from '../orchestration/registerOllamaModel';
import { useOllamaModelDiscovery } from '../orchestration/useOllamaModelDiscovery';

const props = defineProps<{
  readonly providerConnectionDefinitionId: string;
  readonly refreshModelCatalog: () => Promise<void>;
}>();
const emit = defineEmits<{ registered: [] }>();
const { settingsMessage } = useSettingsLocalization();
const status = reactive<OllamaRegistrationFormStatus>({
  isSubmitting: false,
  success: false,
  error: null,
});
const isSynchronizing = ref(false);
const catalogSyncFailed = ref(false);
const form = ref<OllamaModelRegistrationFormValues>(createInitialForm());
const { availableModels, modelsLoading, refreshError, refreshModels, handleUrlBlur } =
  useOllamaModelDiscovery(form, settingsMessage);
const successTimer = useTimer();

const submitText = computed(() => {
  if (status.isSubmitting) return settingsMessage('settings.addModel.submit.adding');
  if (status.success) return settingsMessage('settings.addModel.submit.success');
  return settingsMessage('settings.addModel.submit.add');
});

const modelOptions = computed<CustomSelectOption[]>(() => {
  if (modelsLoading.value) {
    return [
      { value: '', text: settingsMessage('settings.addModel.ollama.loading'), disabled: true },
    ];
  }
  if (availableModels.value.length === 0) {
    return [{ value: '', text: settingsMessage('settings.addModel.ollama.empty'), disabled: true }];
  }
  return availableModels.value.map(modelName => ({ value: modelName, text: modelName }));
});

function createInitialForm(serviceUrl = 'http://localhost:11434'): OllamaModelRegistrationFormValues {
  return {
    endpointModelId: '',
    displayName: '',
    serviceUrl,
    contextWindowTokens: '32768',
    maxOutputTokens: '4096',
  };
}

function resolveRegistrationIssue(issue: OllamaModelRegistrationIssue): string {
  if (issue === 'endpoint_model_id_required') {
    return settingsMessage('settings.addModel.error.ollamaModelRequired');
  }
  if (issue === 'service_url_invalid') {
    return settingsMessage('settings.addModel.ollama.urlRequired');
  }
  return settingsMessage('settings.modelCapacity.validation.positiveIntegers');
}

function showSuccess(): void {
  status.success = true;
  status.error = null;
  successTimer.start(() => {
    status.success = false;
  }, 3000);
}

async function synchronizeSavedModel(): Promise<void> {
  isSynchronizing.value = true;
  try {
    await props.refreshModelCatalog();
    catalogSyncFailed.value = false;
    showSuccess();
    emit('registered');
  } catch (error: unknown) {
    console.warn('[CustomModelRegistration] Ollama 模型已保存，目录同步失败', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    catalogSyncFailed.value = true;
  } finally {
    isSynchronizing.value = false;
  }
}

async function submit(): Promise<void> {
  status.isSubmitting = true;
  status.success = false;
  status.error = null;
  try {
    const result = await registerOllamaModel(props.providerConnectionDefinitionId, form.value);
    if (!result.ok) {
      status.error = resolveRegistrationIssue(result.issue);
      return;
    }
    // 注册只更新 Linnya 的模型目录，保留当前服务地址及其已发现的列表。
    form.value = createInitialForm(form.value.serviceUrl);
  } catch (error: unknown) {
    console.error('[CustomModelRegistration] Ollama 模型注册失败', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    status.error =
      error instanceof OllamaModelRegistrationError
        ? error.message
        : settingsMessage('settings.addModel.error.unknown');
    return;
  } finally {
    status.isSubmitting = false;
  }

  // Host 已保存，后续同步和重试只读取本地目录。
  await synchronizeSavedModel();
}

watch(
  () => form.value.endpointModelId,
  endpointModelId => {
    if (endpointModelId && !form.value.displayName) {
      form.value.displayName = endpointModelId;
    }
  }
);
</script>
