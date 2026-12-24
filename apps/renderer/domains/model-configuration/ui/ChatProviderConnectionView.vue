<template>
  <SettingsPage
    class="chat-provider-connection-view"
    :title="title"
    :back-label="backLabel"
    @back="goBack"
  >
    <SettingsSection
      v-if="showProviderChoice"
      :title="settingsMessage('settings.addModel.quick.title')"
    >
      <div
        class="model-registration-quick-options"
        role="group"
        :aria-label="settingsMessage('settings.addModel.quick.title')"
      >
        <button
          v-for="option in commonProviderOptions"
          :key="option.value"
          type="button"
          class="model-registration-quick-option"
          @click="enterProvider(option.value, option.preferredConnectionDefinitionId)"
        >
          <span class="model-registration-quick-option-label">{{ option.text }}</span>
          <span
            v-if="option.connected"
            class="model-registration-connected"
          >
            {{ settingsMessage('settings.addModel.provider.connected') }}
          </span>
          <ChevronIcon
            direction="right"
            class="model-registration-quick-option-icon"
          />
        </button>

        <div class="model-registration-other-provider">
          <CustomSelect
            v-model="selectedOtherProvider"
            :options="otherProviderOptions"
            :placeholder="settingsMessage('settings.addModel.quick.other')"
            :title="settingsMessage('settings.addModel.quick.otherSelectTitle')"
            :trigger-aria-label="settingsMessage('settings.addModel.quick.otherSelectTitle')"
            :disabled="otherProviderOptions.length === 0"
            :bordered="false"
            :use-portal-to-body="true"
            :class-names="otherProviderSelectClassNames"
            min-width="100%"
          >
            <template #arrow-icon="{ isOpen }">
              <ChevronIcon
                direction="right"
                class="model-registration-quick-option-icon"
                :class="{ 'is-open': isOpen }"
              />
            </template>
          </CustomSelect>
          <SettingsFeedback
            v-if="otherProviderOptions.length === 0 && !providerCatalog.isLoading.value"
            kind="info"
            :message="settingsMessage('settings.addModel.quick.otherEmpty')"
          />
        </div>

        <button
          type="button"
          class="model-registration-quick-option"
          @click="enterCustomProvider"
        >
          <span class="model-registration-quick-option-label">
            {{ settingsMessage('settings.addModel.quick.customApi') }}
          </span>
          <ChevronIcon
            direction="right"
            class="model-registration-quick-option-icon"
          />
        </button>
      </div>

      <SettingsFeedback
        kind="error"
        :message="providerCatalog.error.value || ''"
      />
    </SettingsSection>

    <SettingsSection v-else>
      <SettingsRow :label="settingsMessage('settings.addModel.provider.label')">
        <CustomSelect
          v-model="selectedProvider"
          :options="providerOptions"
          :title="settingsMessage('settings.addModel.provider.selectTitle')"
          font-size="14px"
        />
        <SettingsFeedback
          kind="error"
          :message="providerCatalog.error.value || ''"
        />
      </SettingsRow>

      <SettingsRow
        v-if="selectedProvider !== CUSTOM_PROVIDER_SELECTION && connectionOptions.length > 1"
        control="field"
        :label="settingsMessage('settings.addModel.connection.label')"
        :hint="settingsMessage('settings.addModel.connection.description')"
      >
        <SettingsChoiceGroup
          :model-value="selectedConnection"
          :options="connectionOptions"
          name="model-registration-connection"
          @update:model-value="selectedConnection = $event"
        />
      </SettingsRow>

      <CustomLanguageModelRegistrationForm
        v-if="selectedProvider === CUSTOM_PROVIDER_SELECTION"
        :refresh-model-catalog="refreshModelCatalogAfterRegistration"
        @registered="emit('connected', customModelSourceId($event))"
      />
      <OllamaModelRegistrationForm
        v-else-if="localRuntimeProviderConnectionDefinitionId"
        :key="localRuntimeProviderConnectionDefinitionId"
        :provider-connection-definition-id="localRuntimeProviderConnectionDefinitionId"
        :refresh-model-catalog="refreshModelCatalogAfterRegistration"
        @registered="handleLocalRuntimeRegistered(localRuntimeProviderConnectionDefinitionId)"
      />
      <ProviderAccountModelRegistrationPanel
        v-else-if="accountProviderConnectionDefinitionId"
        :key="accountProviderConnectionDefinitionId"
        :provider-connection-definition-id="accountProviderConnectionDefinitionId"
        :refresh-model-catalog="refreshModelCatalogAfterRegistration"
      />
      <DirectProviderOnboardingPanel
        v-else-if="apiKeyProviderConnectionDefinitionId"
        :key="apiKeyProviderConnectionDefinitionId"
        :provider-connection-definition-id="apiKeyProviderConnectionDefinitionId"
        :refresh-model-catalog="refreshModelCatalogAfterRegistration"
      />
    </SettingsSection>
  </SettingsPage>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { CustomSelectClassNames, CustomSelectOption } from '@linnya/renderer-ui';
import { CustomSelect } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import {
  configuredProviderSourceId,
  customModelSourceId,
  useModelPickerReadModel,
} from '../features/model-picker';
import {
  SettingsChoiceGroup,
  SettingsFeedback,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  useSettingsLocalization,
} from '@/domains/settings/public';
import { DirectProviderOnboardingPanel } from '../features/direct-provider-onboarding';
import { CustomLanguageModelRegistrationForm } from '../features/custom-model-registration';
import { OllamaModelRegistrationForm } from '../features/ollama-model-registration';
import { ProviderAccountModelRegistrationPanel } from '../features/provider-account-model-registration';
import { loadProviderCatalog, useProviderCatalogReadModel } from '../features/provider-catalog';
import {
  CUSTOM_PROVIDER_SELECTION,
  type ModelRegistrationProviderSelection,
} from '../definitions/modelRegistrationProviderSelection';
import {
  buildModelRegistrationCommonProviderOptions,
  buildModelRegistrationConnectionOptions,
  buildModelRegistrationOtherProviderOptions,
  buildModelRegistrationProviderOptions,
  resolveAccountProviderConnectionDefinitionId,
  resolveApiKeyProviderConnectionDefinitionId,
  resolveLocalRuntimeProviderConnectionDefinitionId,
  resolveModelRegistrationConnectionSelection,
} from '../functions/buildModelRegistrationProviderOptions';
import { refreshModelCatalogAfterRegistration } from '../orchestration/refreshModelCatalogAfterRegistration';
import './ChatProviderConnectionView.css';
import './modelRegistrationForm.css';

/** 选择供应商并完成接入。没有任何供应商时它就是“对话模型”页本身，此时没有上一级。 */
const props = defineProps<{ readonly standalone: boolean }>();
const emit = defineEmits<{
  back: [];
  /** 接入完成；参数是模型列表里对应来源的 ID，返回后直接选中它。 */
  connected: [sourceId: string];
}>();

const { settingsMessage } = useSettingsLocalization();
const providerCatalog = useProviderCatalogReadModel();
const modelPicker = useModelPickerReadModel();

const showProviderChoice = ref(true);
const selectedProvider = ref<ModelRegistrationProviderSelection>(CUSTOM_PROVIDER_SELECTION);
const selectedConnection = ref('');
const selectedOtherProvider = ref<ModelRegistrationProviderSelection | null>(null);
const preferredConnectionDefinitionId = ref<string | null>(null);
const otherProviderSelectClassNames: CustomSelectClassNames = {
  trigger: 'model-registration-quick-option',
  selectedValue: 'model-registration-quick-option-label',
};

const configuredConnectionIds = computed(
  () =>
    new Set(
      (modelPicker.snapshot.value?.providers ?? []).map(
        provider => provider.provider_connection_definition_id
      )
    )
);

const providerOptions = computed<CustomSelectOption[]>(() =>
  buildModelRegistrationProviderOptions(
    providerCatalog.providers.value,
    {
      custom: settingsMessage('settings.addModel.provider.customOption'),
    },
    configuredConnectionIds.value
  ).map(option => ({ ...option, text: connectedLabel(option.text, option.connected) }))
);

const commonProviderOptions = computed(() =>
  buildModelRegistrationCommonProviderOptions(
    providerCatalog.providers.value,
    configuredConnectionIds.value
  )
);

const otherProviderOptions = computed<CustomSelectOption[]>(() =>
  buildModelRegistrationOtherProviderOptions(
    providerCatalog.providers.value,
    configuredConnectionIds.value
  ).map(option => ({ ...option, text: connectedLabel(option.text, option.connected) }))
);

const connectionOptions = computed(() =>
  buildModelRegistrationConnectionOptions(
    selectedProvider.value,
    providerCatalog.providers.value,
    configuredConnectionIds.value
  ).map(option => ({
    ...option,
    label: connectedLabel(option.label, option.connected),
  }))
);
// 已连接的本地服务仍通过发现表单添加模型，目录更新时也保留当前表单。
const configuredProviderForManagement = computed(() =>
  modelPicker.snapshot.value?.providers.find(
    provider => provider.kind !== 'local_runtime' &&
      `connection:${provider.provider_connection_definition_id}` === selectedConnection.value
  )
);
const apiKeyProviderConnectionDefinitionId = computed(() =>
  configuredProviderForManagement.value
    ? undefined
    : resolveApiKeyProviderConnectionDefinitionId(
        selectedConnection.value,
        providerCatalog.providers.value
      )
);
const accountProviderConnectionDefinitionId = computed(() =>
  configuredProviderForManagement.value
    ? undefined
    : resolveAccountProviderConnectionDefinitionId(
        selectedConnection.value,
        providerCatalog.providers.value
      )
);
const localRuntimeProviderConnectionDefinitionId = computed(() =>
  resolveLocalRuntimeProviderConnectionDefinitionId(
    selectedConnection.value,
    providerCatalog.providers.value
  )
);

function connectedLabel(label: string, connected: boolean | undefined): string {
  return connected ? `${label} · ${settingsMessage('settings.addModel.provider.connected')}` : label;
}

watch(configuredProviderForManagement, provider => {
  if (provider) emit('connected', configuredProviderSourceId(provider.configured_provider_id));
});

const title = computed(() =>
  settingsMessage(
    props.standalone && showProviderChoice.value
      ? 'settings.tabs.chatModels'
      : 'settings.models.add.chat'
  )
);
/** 每次只退一级：接入表单退回供应商选择，供应商选择退回“对话模型”。 */
const backLabel = computed(() => {
  if (!showProviderChoice.value) return settingsMessage('settings.addModel.quick.back');
  return props.standalone ? undefined : settingsMessage('settings.tabs.chatModels');
});

function goBack(): void {
  if (showProviderChoice.value) emit('back');
  else returnToProviderChoice();
}

function handleLocalRuntimeRegistered(connectionDefinitionId: string): void {
  const provider = modelPicker.snapshot.value?.providers.find(
    candidate => candidate.provider_connection_definition_id === connectionDefinitionId
  );
  if (provider) emit('connected', configuredProviderSourceId(provider.configured_provider_id));
}

/** 选择首屏入口后进入原有详情页，保留 Provider 下拉和接入方式选择。 */
function enterProvider(
  provider: ModelRegistrationProviderSelection,
  preferredConnectionId?: string
): void {
  preferredConnectionDefinitionId.value = preferredConnectionId ?? null;
  selectedProvider.value = provider;
  selectedConnection.value = '';
  showProviderChoice.value = false;
  // 再次进入同一 Provider 时下拉值不变，watch 不会触发，这里必须同步解析接入方式。
  syncConnectionSelection();
}

function enterCustomProvider(): void {
  enterProvider(CUSTOM_PROVIDER_SELECTION);
}

function isProviderSelection(value: string): value is `provider:${string}` {
  return value.startsWith('provider:');
}

function handleOtherProviderSelection(value: string | number | boolean | null): void {
  if (typeof value !== 'string' || !isProviderSelection(value)) return;
  enterProvider(value);
}

function returnToProviderChoice(): void {
  showProviderChoice.value = true;
  selectedOtherProvider.value = null;
  preferredConnectionDefinitionId.value = null;
}

function syncConnectionSelection(): void {
  const preferred = preferredConnectionDefinitionId.value;
  preferredConnectionDefinitionId.value = null;
  if (!providerOptions.value.some(option => option.value === selectedProvider.value)) {
    selectedProvider.value = CUSTOM_PROVIDER_SELECTION;
    selectedConnection.value = '';
    return;
  }
  selectedConnection.value = resolveModelRegistrationConnectionSelection(
    connectionOptions.value,
    selectedConnection.value,
    preferred
  );
}

watch([selectedProvider, providerOptions, connectionOptions], syncConnectionSelection);

watch(selectedOtherProvider, value => {
  if (value) handleOtherProviderSelection(value);
});

onMounted(async () => {
  try {
    await loadProviderCatalog();
  } catch (error: unknown) {
    console.error('[ProviderCatalog] 目录加载失败', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
  }
});
</script>
