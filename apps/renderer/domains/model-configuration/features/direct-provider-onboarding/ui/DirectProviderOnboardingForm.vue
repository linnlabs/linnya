<template>
  <div
    class="add-model-provider-form"
    data-registration-kind="direct-provider"
  >
    <SettingsRow
      :label="settingsMessage('settings.addModel.apiKey.label')"
      :error="apiKeyError ?? undefined"
    >
      <SecretInput
        v-model="form.apiKey"
        :aria-invalid="apiKeyError ? 'true' : undefined"
        class="settings-text-control"
        :placeholder="settingsMessage('settings.addModel.apiKey.placeholder')"
      />
      <!-- 获取 Key 的链接放在说明区，输入框下方第一行留给字段错误，错误才能紧贴输入框。 -->
      <template #hint>
        {{ settingsMessage('settings.addModel.apiKey.providerDescription') }}
        <LinkButton
          v-if="selectedConnection?.setup_help_url"
          class="settings-external-link"
          tone="accent"
          underline="hover"
          @click="openSetupHelp"
        >
          <template #icon><LinkIcon class="settings-external-link-icon" /></template>
          {{ settingsMessage('settings.addModel.apiKey.obtain') }}
        </LinkButton>
      </template>
    </SettingsRow>

    <div class="add-model-submit">
      <BaseButton
        variant="tint"
        size="lg"
        block
        :disabled="status.isSubmitting || status.success"
        @click="submit"
      >
        {{ submitText }}
      </BaseButton>
      <SettingsFeedback
        kind="error"
        :message="status.error || ''"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { LinkIcon } from '@linnya/renderer-ui/icons';
import { BaseButton, LinkButton, SecretInput, useTimer } from '@linnya/renderer-ui';
import { openExternalUrl } from '@/shared/utils/openExternalUrl';
import { SettingsFeedback, SettingsRow, useSettingsLocalization } from '@/domains/settings/public';
import { useProviderCatalogReadModel } from '../../provider-catalog';
import type { DirectProviderOnboardingStatus } from '../definitions/directProviderOnboardingForm';
import type {
  DirectProviderOnboardingForm,
  DirectProviderOnboardingIssue,
} from '../definitions/directProviderOnboardingForm';
import { DirectProviderOnboardingError } from '../definitions/directProviderOnboardingError';
import { connectDirectProvider } from '../orchestration/connectDirectProvider';

const providerCatalog = useProviderCatalogReadModel();
const { settingsMessage } = useSettingsLocalization();
const props = defineProps<{
  readonly providerConnectionDefinitionId: string;
  readonly refreshModelCatalog: () => Promise<void>;
}>();
const status = reactive<DirectProviderOnboardingStatus>({
  isSubmitting: false,
  success: false,
  error: null,
});
const form = ref<DirectProviderOnboardingForm>(
  createInitialForm(props.providerConnectionDefinitionId)
);
// Key 为空是字段级错误，显示在 Key 输入框下方；其余失败与具体字段无关，仍显示在“添加”按钮旁。
const apiKeyError = ref<string | null>(null);
watch(
  () => form.value.apiKey,
  () => {
    apiKeyError.value = null;
  }
);
const successTimer = useTimer();

const selectedConnection = computed(() =>
  providerCatalog.providers.value
    .flatMap(provider => provider.connections)
    .find(connection => connection.id === form.value.providerConnectionDefinitionId)
);

function openSetupHelp(): void {
  const setupHelpUrl = selectedConnection.value?.setup_help_url;
  if (setupHelpUrl) openExternalUrl(setupHelpUrl);
}

const submitText = computed(() => {
  if (status.isSubmitting) return settingsMessage('settings.addModel.submit.adding');
  if (status.success) return settingsMessage('settings.addModel.submit.success');
  return settingsMessage('settings.addModel.submit.add');
});

function createInitialForm(providerConnectionDefinitionId: string): DirectProviderOnboardingForm {
  return { providerConnectionDefinitionId, apiKey: '' };
}

function showRegistrationIssue(issue: DirectProviderOnboardingIssue): void {
  if (issue === 'api_key_required') {
    apiKeyError.value = settingsMessage('settings.addModel.error.apiKeyRequired');
    return;
  }
  status.error = settingsMessage('settings.addModel.error.providerRequired');
}

function showSuccess(): void {
  status.success = true;
  status.error = null;
  successTimer.start(() => {
    status.success = false;
  }, 3000);
}

async function submit(): Promise<void> {
  status.isSubmitting = true;
  status.success = false;
  status.error = null;
  apiKeyError.value = null;
  try {
    const result = await connectDirectProvider(form.value);
    if (!result.ok) {
      showRegistrationIssue(result.issue);
      return;
    }
    form.value = createInitialForm(props.providerConnectionDefinitionId);
    await props.refreshModelCatalog();
    showSuccess();
  } catch (error: unknown) {
    console.error('[DirectProviderOnboarding] Provider 连接失败', {
      errorCode: error instanceof DirectProviderOnboardingError ? error.code : 'unknown_error',
    });
    status.error =
      error instanceof DirectProviderOnboardingError
        ? error.message
        : settingsMessage('settings.addModel.error.unknown');
  } finally {
    status.isSubmitting = false;
  }
}
</script>
