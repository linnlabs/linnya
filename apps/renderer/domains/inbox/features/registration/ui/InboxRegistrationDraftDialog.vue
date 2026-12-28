<!--
  新建来件登记草稿弹窗：
  必须从当前项目收件箱（status: all）选择原件作为样本，自动推导 source 与 account；
  提交后仅创建 draft 草稿，绝不自动预览或自动启用。
-->
<template>
  <Modal
    :is-visible="visible"
    :title="registrationMessage('inboxRegistration.draft.title')"
    width="640px"
    max-width="94%"
    max-height="84vh"
    :close-on-overlay-click="false"
    @close="emit('close')"
  >
    <div class="inbox-registration-dialog" data-testid="inbox-registration-draft-dialog">
      <p class="inbox-registration-dialog__desc">
        {{ registrationMessage('inboxRegistration.draft.description') }}
      </p>

      <div class="inbox-registration-dialog__field">
        <div class="inbox-registration-dialog__field-head">
          <span class="inbox-registration-dialog__label">
            {{ registrationMessage('inboxRegistration.draft.sampleLabel') }}
          </span>
          <LinkButton
            v-if="samplesNextCursor !== null"
            tone="accent"
            underline="hover"
            :disabled="loadingMoreSamples || submitting"
            data-testid="inbox-registration-draft-load-more-samples"
            @click="emit('load-more-samples')"
          >
            {{ registrationMessage(loadingMoreSamples ? 'inboxRegistration.works.loadingMore' : 'inboxRegistration.draft.sampleLoadMore') }}
          </LinkButton>
        </div>

        <p v-if="samplesLoadState === 'loading'" class="inbox-registration-dialog__muted">
          {{ registrationMessage('inboxRegistration.draft.sampleLoading') }}
        </p>
        <p v-else-if="samplesLoadState === 'error'" class="inbox-registration-dialog__error" role="alert">
          {{ samplesError || registrationMessage('inboxRegistration.draft.sampleLoadFailed') }}
          <LinkButton tone="accent" underline="hover" @click="emit('retry-samples')">
            {{ registrationMessage('inboxRegistration.retryLoad') }}
          </LinkButton>
        </p>
        <p
          v-else-if="samples.length === 0"
          class="inbox-registration-dialog__muted"
          data-testid="inbox-registration-draft-no-samples"
        >
          {{ registrationMessage('inboxRegistration.draft.sampleEmpty') }}
        </p>
        <CustomSelect
          v-else
          v-model="selectedSampleId"
          :options="sampleOptions"
          :disabled="submitting"
          :placeholder="registrationMessage('inboxRegistration.draft.samplePlaceholder')"
          :trigger-aria-label="registrationMessage('inboxRegistration.draft.sampleLabel')"
          :search-placeholder="registrationMessage('inboxRegistration.draft.sampleSearch')"
          searchable
          show-selected-checkmark
          use-portal-to-body
          option-label-overflow="ellipsis"
          data-testid="inbox-registration-draft-sample-select"
        />

        <p
          v-if="selectedSample"
          class="inbox-registration-dialog__scope"
          data-testid="inbox-registration-draft-derived-scope"
        >
          {{ registrationMessage('inboxRegistration.draft.derivedScope', {
            source: selectedSample.source,
            account: selectedSample.account,
          }) }}
        </p>
      </div>

      <div class="inbox-registration-dialog__grid">
        <div class="inbox-registration-dialog__field">
          <span class="inbox-registration-dialog__label">
            {{ registrationMessage('inboxRegistration.draft.nameLabel') }}
          </span>
          <CustomTextInput
            v-model="name"
            :disabled="submitting"
            :placeholder="registrationMessage('inboxRegistration.draft.namePlaceholder')"
            :aria-label="registrationMessage('inboxRegistration.draft.nameLabel')"
            data-testid="inbox-registration-draft-name"
          />
        </div>

        <div class="inbox-registration-dialog__field">
          <span class="inbox-registration-dialog__label">
            {{ registrationMessage('inboxRegistration.draft.pluginIdLabel') }}
          </span>
          <CustomTextInput
            v-model="pluginId"
            :disabled="submitting"
            :placeholder="registrationMessage('inboxRegistration.draft.pluginIdPlaceholder')"
            :aria-label="registrationMessage('inboxRegistration.draft.pluginIdLabel')"
            data-testid="inbox-registration-draft-plugin-id"
          />
        </div>

        <div class="inbox-registration-dialog__field">
          <span class="inbox-registration-dialog__label">
            {{ registrationMessage('inboxRegistration.draft.targetIdLabel') }}
          </span>
          <CustomTextInput
            v-model="targetId"
            :disabled="submitting"
            :placeholder="registrationMessage('inboxRegistration.draft.targetIdPlaceholder')"
            :aria-label="registrationMessage('inboxRegistration.draft.targetIdLabel')"
            data-testid="inbox-registration-draft-target-id"
          />
        </div>

        <div class="inbox-registration-dialog__field">
          <span class="inbox-registration-dialog__label">
            {{ registrationMessage('inboxRegistration.draft.ruleIdLabel') }}
          </span>
          <CustomTextInput
            v-model="ruleId"
            :disabled="submitting"
            :placeholder="registrationMessage('inboxRegistration.draft.ruleIdPlaceholder')"
            :aria-label="registrationMessage('inboxRegistration.draft.ruleIdLabel')"
            data-testid="inbox-registration-draft-rule-id"
          />
        </div>
      </div>

      <div class="inbox-registration-dialog__field">
        <div class="inbox-registration-dialog__field-head">
          <span class="inbox-registration-dialog__label">
            {{ registrationMessage('inboxRegistration.draft.mappingsLabel') }}
          </span>
          <BaseButton
            variant="ghost"
            size="sm"
            :disabled="submitting || mappings.length >= INBOX_REGISTRATION_MAX_MAPPINGS"
            data-testid="inbox-registration-draft-add-mapping"
            @click="addMapping"
          >
            <template #icon><AddIcon /></template>
            {{ registrationMessage('inboxRegistration.draft.addMapping') }}
          </BaseButton>
        </div>
        <p class="inbox-registration-dialog__hint">
          {{ registrationMessage('inboxRegistration.draft.mappingsHint') }}
        </p>

        <div class="inbox-registration-dialog__mappings">
          <div
            v-for="(row, index) in mappings"
            :key="row.key"
            class="inbox-registration-dialog__mapping-row"
            data-testid="inbox-registration-draft-mapping-row"
          >
            <CustomSelect
              class="inbox-registration-dialog__mapping-from"
              :model-value="row.from"
              :options="fieldOptions"
              :disabled="submitting"
              :trigger-aria-label="registrationMessage('inboxRegistration.draft.fromAria', { index: index + 1 })"
              use-portal-to-body
              show-selected-checkmark
              @update:model-value="value => updateMappingField(row.key, value)"
            />
            <CustomTextInput
              class="inbox-registration-dialog__mapping-to"
              :model-value="row.to"
              :disabled="submitting"
              :placeholder="registrationMessage('inboxRegistration.draft.toPlaceholder')"
              :aria-label="registrationMessage('inboxRegistration.draft.toAria', { index: index + 1 })"
              @update:model-value="value => updateMappingColumn(row.key, value)"
            />
            <IconButton
              size="sm"
              :label="registrationMessage('inboxRegistration.draft.removeMapping', { index: index + 1 })"
              :disabled="submitting || mappings.length <= 1"
              @click="removeMapping(row.key)"
            >
              <CloseIcon />
            </IconButton>
          </div>
        </div>
      </div>

      <p
        v-if="displayError"
        class="inbox-registration-dialog__error"
        role="alert"
        data-testid="inbox-registration-draft-error"
      >
        {{ displayError }}
      </p>
    </div>

    <template #footer>
      <div class="inbox-registration-dialog__footer">
        <ActionButtons
          :primary-action-text="registrationMessage(submitting ? 'inboxRegistration.draft.creating' : 'inboxRegistration.draft.create')"
          :secondary-action-text="registrationMessage('inboxRegistration.draft.cancel')"
          :is-primary-action-disabled="submitting || samples.length === 0"
          :is-secondary-action-disabled="submitting"
          @primary-click="handleSubmit"
          @secondary-click="emit('close')"
        />
      </div>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { InboxField, InboxItem } from '@app/schemas/inbox';
import {
  ActionButtons,
  BaseButton,
  CustomSelect,
  CustomTextInput,
  IconButton,
  LinkButton,
  Modal,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { AddIcon, CloseIcon } from '@linnya/renderer-ui/icons';
import {
  INBOX_REGISTRATION_FIELDS,
  INBOX_REGISTRATION_MAX_MAPPINGS,
  type InboxRegistrationDraftForm,
  type InboxRegistrationMappingDraft,
} from '../definitions/inboxRegistration';
import { presentInboxFieldLabel } from '../functions/inboxRegistrationPresentation';
import { buildRuleSpecFromDraft } from '../functions/inboxRegistrationRules';
import { useInboxRegistrationLocalization } from './useInboxRegistrationLocalization';

const props = defineProps<{
  readonly visible: boolean;
  readonly projectId: string | null;
  readonly samples: readonly InboxItem[];
  readonly samplesLoadState: 'idle' | 'loading' | 'ready' | 'error';
  readonly samplesError: string;
  readonly samplesNextCursor: string | null;
  readonly loadingMoreSamples: boolean;
  readonly submitting: boolean;
  readonly submitError: string;
}>();

const emit = defineEmits<{
  close: [];
  submit: [sample: InboxItem, form: InboxRegistrationDraftForm];
  'retry-samples': [];
  'load-more-samples': [];
}>();

const { registrationMessage } = useInboxRegistrationLocalization();

let nextMappingKey = 1;
function createDefaultMappings(): InboxRegistrationMappingDraft[] {
  return [{ key: nextMappingKey++, from: 'title', to: '' }];
}

const selectedSampleId = ref<string | null>(null);
const name = ref('');
const pluginId = ref('');
const targetId = ref('');
const ruleId = ref('');
const mappings = ref<InboxRegistrationMappingDraft[]>(createDefaultMappings());
const localError = ref('');

function resetForm(): void {
  selectedSampleId.value = null;
  name.value = '';
  pluginId.value = '';
  targetId.value = '';
  ruleId.value = '';
  mappings.value = createDefaultMappings();
  localError.value = '';
}

watch(
  [() => props.visible, () => props.projectId],
  ([visible]) => {
    if (visible) {
      resetForm();
    }
  },
  { immediate: true },
);

const selectedSample = computed<InboxItem | null>(() => (
  selectedSampleId.value === null
    ? null
    : props.samples.find(item => item.id === selectedSampleId.value) ?? null
));

const sampleOptions = computed<readonly CustomSelectOption<string>[]>(() => props.samples.map(item => ({
  value: item.id,
  text: item.title,
  description: `${item.source} / ${item.account}`,
  keywords: [item.source, item.account, item.sender ?? ''].filter(Boolean),
})));

const fieldOptions = computed<readonly CustomSelectOption<InboxField>[]>(() =>
  INBOX_REGISTRATION_FIELDS.map(field => ({
    value: field,
    text: presentInboxFieldLabel(field, registrationMessage),
  })),
);

const displayError = computed(() => localError.value || props.submitError);

function addMapping(): void {
  if (mappings.value.length >= INBOX_REGISTRATION_MAX_MAPPINGS) return;
  const usedFields = new Set(mappings.value.map(row => row.from));
  const nextField = INBOX_REGISTRATION_FIELDS.find(field => !usedFields.has(field)) ?? 'title';
  mappings.value = [...mappings.value, { key: nextMappingKey++, from: nextField, to: '' }];
  localError.value = '';
}

function removeMapping(key: number): void {
  if (mappings.value.length <= 1) return;
  mappings.value = mappings.value.filter(row => row.key !== key);
  localError.value = '';
}

function updateMappingField(key: number, field: InboxField): void {
  mappings.value = mappings.value.map(row => (row.key === key ? { ...row, from: field } : row));
  localError.value = '';
}

function updateMappingColumn(key: number, column: string): void {
  mappings.value = mappings.value.map(row => (row.key === key ? { ...row, to: column } : row));
  localError.value = '';
}

function handleSubmit(): void {
  const form: InboxRegistrationDraftForm = {
    name: name.value,
    pluginId: pluginId.value,
    targetId: targetId.value,
    ruleId: ruleId.value,
    mappings: mappings.value,
  };
  const checked = buildRuleSpecFromDraft(selectedSample.value, form, registrationMessage);
  if (!checked.ok || !selectedSample.value) {
    localError.value = checked.ok
      ? registrationMessage('inboxRegistration.draft.validation.sampleRequired')
      : checked.error;
    return;
  }
  localError.value = '';
  emit('submit', selectedSample.value, form);
}
</script>
