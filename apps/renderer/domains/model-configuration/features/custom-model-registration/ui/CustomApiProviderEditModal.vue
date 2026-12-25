<template>
  <Modal
    :is-visible="isVisible"
    :title="settingsMessage('settings.modelPicker.editCustomProvider.title')"
    width="460px"
    scroll-mode="content"
    :close-on-overlay-click="!isSubmitting"
    :close-on-esc="!isSubmitting"
    @close="handleClose"
    @after-leave="emit('after-leave')"
  >
    <div class="provider-connection-edit-content">
      <p class="provider-connection-edit-description">
        {{ settingsMessage('settings.modelPicker.editCustomProvider.description') }}
      </p>

      <div class="provider-connection-edit-field">
        <span class="provider-connection-edit-label">
          {{ settingsMessage('settings.addModel.customProvider.label') }}
        </span>
        <CustomTextInput
          v-model="form.providerName"
          :aria-invalid="providerNameError ? 'true' : undefined"
          class="settings-text-control"
          :placeholder="settingsMessage('settings.addModel.customProvider.placeholder')"
          :disabled="isSubmitting"
        />
        <p v-if="providerNameError" class="provider-connection-edit-error" role="alert">
          {{ providerNameError }}
        </p>
      </div>

      <div class="provider-connection-edit-field">
        <span class="provider-connection-edit-label">
          {{ settingsMessage('settings.addModel.compatibility.label') }}
        </span>
        <CustomTextInput
          v-if="provider.capabilityApiFormat"
          :model-value="capabilityFormatLabel"
          disabled
        />
        <CustomSelect
          v-else
          v-model="form.customApiFormat"
          :options="customApiFormatOptions"
          :title="settingsMessage('settings.addModel.compatibility.selectTitle')"
          font-size="14px"
          :disabled="isSubmitting"
        />
      </div>

      <div class="provider-connection-edit-field">
        <span class="provider-connection-edit-label">
          {{ settingsMessage('settings.addModel.apiUrl.label') }}
        </span>
        <CustomTextInput
          v-model="form.baseUrl"
          :aria-invalid="baseUrlError ? 'true' : undefined"
          class="settings-text-control"
          :placeholder="
            capabilityAddress?.example ?? settingsMessage('settings.addModel.apiUrl.placeholder')
          "
          :disabled="isSubmitting"
        />
        <p v-if="baseUrlError" class="provider-connection-edit-error" role="alert">
          {{ baseUrlError }}
        </p>
        <span v-if="capabilityAddress" class="provider-connection-edit-hint">{{
          settingsMessage(capabilityAddress.hintKey)
        }}</span>
      </div>

      <div class="provider-connection-edit-field">
        <span class="provider-connection-edit-label">
          {{ settingsMessage('settings.addModel.apiKey.label') }}
        </span>
        <SecretInput
          v-model="form.credentialSecret"
          class="settings-text-control"
          :placeholder="
            settingsMessage('settings.modelPicker.editCustomProvider.apiKeyPlaceholder')
          "
          :disabled="isSubmitting"
        />
        <span class="provider-connection-edit-hint">
          {{ settingsMessage('settings.modelPicker.editCustomProvider.apiKeyHint') }}
        </span>
      </div>

      <SettingsFeedback kind="error" :message="error ?? ''" />
    </div>

    <template #footer>
      <div class="provider-connection-edit-footer">
        <ActionButtons
          :secondary-action-text="settingsMessage('settings.modelPicker.dialog.cancel')"
          :primary-action-text="primaryActionText"
          :is-primary-action-disabled="isSubmitting"
          :is-secondary-action-disabled="isSubmitting"
          @secondary-click="handleClose"
          @primary-click="submit"
        />
      </div>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import {
  CUSTOM_CAPABILITY_API_FORMATS,
  normalizeCustomCapabilityBaseUrl,
} from '@app/schemas/custom-api-onboarding';
import { confirmEmbeddingRouteEdit } from '../../../orchestration/confirmEmbeddingRouteEdit';
import { getCustomCapabilityAddressPresentation } from '../functions/getCustomCapabilityAddressPresentation';
import { updateCustomCapabilityProvider } from '../orchestration/updateCustomCapabilityProvider';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import {
  ActionButtons,
  CustomSelect,
  CustomTextInput,
  Modal,
  SecretInput,
} from '@linnya/renderer-ui';
import { SettingsFeedback, useSettingsLocalization } from '@/domains/settings/public';
import { CUSTOM_API_FORMAT_OPTIONS } from '../definitions/customApiFormatOption';
import { CustomApiModelRegistrationError } from '../definitions/customApiModelRegistrationError';
import type {
  CustomApiProviderConnection,
  CustomApiProviderEditForm,
  CustomApiProviderEditIssue,
} from '../definitions/customApiProviderEdit';
import { updateCustomApiProvider } from '../orchestration/updateCustomApiProvider';
import './ProviderConnectionEditModal.css';

/** 父组件只在编辑期间挂载本弹窗；草稿与未提交的 Key 随卸载一起丢弃。 */
const props = withDefaults(defineProps<{
  /** 默认显示；宿主用 useModalPresence 挂载时传入，关闭时先变为 false 播放离场，after-leave 后再卸载。 */
  readonly isVisible?: boolean;
  readonly provider: CustomApiProviderConnection;
}>(), { isVisible: true });

const emit = defineEmits<{
  close: [];
  saved: [];
  'after-leave': [];
}>();

const { settingsMessage } = useSettingsLocalization();
// 挂载时冻结一份 Host 投影作为草稿，后台刷新不会覆盖用户正在编辑的内容。
const form = reactive<CustomApiProviderEditForm>({
  providerName: props.provider.providerName,
  customApiFormat: props.provider.apiFormat ?? 'openai_compatible',
  baseUrl: props.provider.baseUrl ?? '',
  credentialSecret: '',
});
const capabilityFormatLabel = computed(
  () =>
    CUSTOM_CAPABILITY_API_FORMATS.find(item => item.id === props.provider.capabilityApiFormat)
      ?.label ?? ''
);
const capabilityAddress = computed(() =>
  props.provider.capabilityApiFormat
    ? getCustomCapabilityAddressPresentation(props.provider.capabilityApiFormat)
    : undefined
);
const isSubmitting = ref(false);
// 名称、地址为空或不合法是字段级错误，显示在对应输入框下方；其余失败与字段无关，仍显示在弹窗底部。
const providerNameError = ref<string | null>(null);
const baseUrlError = ref<string | null>(null);
const error = ref<string | null>(null);
watch(
  () => form.providerName,
  () => {
    providerNameError.value = null;
  }
);
watch(
  () => form.baseUrl,
  () => {
    baseUrlError.value = null;
  }
);

const customApiFormatOptions = computed<CustomSelectOption[]>(() =>
  CUSTOM_API_FORMAT_OPTIONS.map(option => ({
    value: option.id,
    text: settingsMessage(option.labelKey),
  }))
);

const primaryActionText = computed(() =>
  isSubmitting.value
    ? settingsMessage('settings.modelPicker.dialog.saving')
    : settingsMessage('settings.modelPicker.dialog.save')
);

function showIssue(issue: CustomApiProviderEditIssue): void {
  if (issue === 'provider_name_required') {
    providerNameError.value = settingsMessage('settings.addModel.error.providerGroupRequired');
    return;
  }
  baseUrlError.value = settingsMessage('settings.addModel.error.apiUrlInvalid');
}

function handleClose(): void {
  if (isSubmitting.value) return;
  emit('close');
}

async function submit(): Promise<void> {
  if (isSubmitting.value) return;
  isSubmitting.value = true;
  error.value = null;
  providerNameError.value = null;
  baseUrlError.value = null;
  try {
    const nextBaseUrl = normalizeCustomCapabilityBaseUrl('openai_embeddings', form.baseUrl);
    if (
      props.provider.capabilityApiFormat === 'openai_embeddings' &&
      nextBaseUrl &&
      nextBaseUrl !== props.provider.baseUrl
    ) {
      if (!(await confirmEmbeddingRouteEdit(props.provider.modelIds ?? [], settingsMessage)))
        return;
    }
    const result = props.provider.capabilityApiFormat
      ? await updateCustomCapabilityProvider(props.provider.providerName, form)
      : await updateCustomApiProvider(props.provider.providerName, form);
    if (!result.ok) {
      showIssue(result.issue);
      return;
    }
    form.credentialSecret = '';
    emit('saved');
  } catch (failure: unknown) {
    console.error('[CustomApiProviderEdit] 保存自定义模型供应商失败', {
      errorCode:
        failure instanceof CustomApiModelRegistrationError ? failure.code : 'unknown_error',
    });
    error.value =
      failure instanceof CustomApiModelRegistrationError
        ? failure.message
        : settingsMessage('settings.modelPicker.editCustomProvider.failed');
  } finally {
    isSubmitting.value = false;
  }
}
</script>
