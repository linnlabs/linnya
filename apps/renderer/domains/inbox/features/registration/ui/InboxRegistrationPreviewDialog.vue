<!--
  草稿 / 已暂停规则的预览与显式确认启用弹窗：
  - 先用匹配来源与账号的样本原件预览，展示目标、预计增改结果与 also_delivers 同时投递提醒；
  - 仅在用户明确勾选确认后，使用本次预览返回的 binding + 样本 + 版本启用；
  - 切换样本、规则、版本或项目后立即作废旧预览并取消确认勾选。
-->
<template>
  <Modal
    :is-visible="visible"
    :title="rule ? registrationMessage('inboxRegistration.preview.title', { name: rule.name }) : ''"
    width="620px"
    max-width="94%"
    max-height="84vh"
    :close-on-overlay-click="false"
    @close="emit('close')"
  >
    <div v-if="rule" class="inbox-registration-dialog" data-testid="inbox-registration-preview-dialog">
      <p class="inbox-registration-banner" role="status">
        {{ registrationMessage('inboxRegistration.preview.futureOnlyNotice') }}
      </p>

      <dl class="inbox-registration-kv">
        <div>
          <dt>{{ registrationMessage('inboxRegistration.rules.sourceAccount') }}</dt>
          <dd>{{ rule.source }} / {{ rule.account }}</dd>
        </div>
        <div>
          <dt>{{ registrationMessage('inboxRegistration.rules.destination') }}</dt>
          <dd :title="[rule.plugin_id, rule.target_id, rule.rule_id].join(' / ')">
            {{ receiptPresentation?.destination ?? registrationMessage('inboxRegistration.receipt.destination', {
              target: rule.destination?.target ?? rule.plugin_id, rule: rule.destination?.rule ?? rule.rule_id,
            }) }}
          </dd>
        </div>
      </dl>

      <div class="inbox-registration-dialog__field">
        <div class="inbox-registration-dialog__field-head">
          <span class="inbox-registration-dialog__label">
            {{ registrationMessage('inboxRegistration.preview.sampleLabel') }}
          </span>
          <LinkButton
            v-if="samplesNextCursor !== null"
            tone="accent"
            underline="hover"
            :disabled="loadingMoreSamples || previewing || enabling"
            data-testid="inbox-registration-preview-load-more-samples"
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
          v-else-if="matchingSamples.length === 0"
          class="inbox-registration-dialog__muted"
          data-testid="inbox-registration-preview-no-samples"
        >
          {{ registrationMessage('inboxRegistration.preview.sampleEmpty', {
            source: rule.source,
            account: rule.account,
          }) }}
        </p>
        <div v-else class="inbox-registration-dialog__sample-bar">
          <CustomSelect
            v-model="selectedSampleId"
            class="inbox-registration-dialog__sample-select"
            :options="matchingSampleOptions"
            :disabled="previewing || enabling"
            :placeholder="registrationMessage('inboxRegistration.preview.samplePlaceholder')"
            :trigger-aria-label="registrationMessage('inboxRegistration.preview.sampleLabel')"
            :search-placeholder="registrationMessage('inboxRegistration.preview.sampleSearch')"
            searchable
            show-selected-checkmark
            use-portal-to-body
            option-label-overflow="ellipsis"
            data-testid="inbox-registration-preview-sample-select"
          />
          <BaseButton
            variant="secondary"
            size="md"
            :disabled="!selectedSampleId || previewing || enabling"
            data-testid="inbox-registration-run-preview"
            @click="handleRunPreview"
          >
            {{ registrationMessage(previewing ? 'inboxRegistration.preview.running' : 'inboxRegistration.preview.run') }}
          </BaseButton>
        </div>
        <p class="inbox-registration-dialog__hint">
          {{ registrationMessage('inboxRegistration.preview.invalidatedHint') }}
        </p>
      </div>

      <section
        v-if="matchedPreview && receiptPresentation"
        class="inbox-registration-preview-card"
        data-testid="inbox-registration-preview-result"
      >
        <header class="inbox-registration-preview-card__head">
          <h4 class="inbox-registration-preview-card__title">
            {{ registrationMessage('inboxRegistration.preview.resultHeading') }}
          </h4>
          <span class="inbox-registration-pill" :class="`is-${receiptPresentation.tone}`">
            {{ receiptPresentation.label }}
          </span>
        </header>

        <dl class="inbox-registration-kv">
          <div v-if="receiptPresentation.destination">
            <dt>{{ registrationMessage('inboxRegistration.preview.target') }}</dt>
            <dd>{{ receiptPresentation.destination }}</dd>
          </div>
          <div>
            <dt>{{ registrationMessage('inboxRegistration.preview.changes') }}</dt>
            <dd>{{ receiptPresentation.detail }}</dd>
          </div>
        </dl>

        <p
          v-if="receiptPresentation.issuesText"
          class="inbox-registration-dialog__error"
          role="status"
        >
          {{ receiptPresentation.issuesText }}
        </p>

        <p
          v-if="matchedPreview.alsoDelivers"
          class="inbox-registration-banner is-warning"
          role="status"
          data-testid="inbox-registration-also-delivers"
        >
          {{ registrationMessage('inboxRegistration.preview.alsoDeliversWarning') }}
        </p>

        <p
          v-if="enableBlockerText"
          class="inbox-registration-dialog__error"
          role="status"
          data-testid="inbox-registration-enable-blocker"
        >
          {{ enableBlockerText }}
        </p>

        <div class="inbox-registration-preview-card__confirm">
          <CustomCheckbox
            :model-value="enableConfirmed"
            :disabled="!canEnable || enabling || previewing"
            data-testid="inbox-registration-enable-checkbox"
            @update:model-value="value => { enableConfirmed = value === true; }"
          >
            {{ registrationMessage('inboxRegistration.preview.confirmCheckbox') }}
          </CustomCheckbox>
        </div>
      </section>

      <p
        v-if="dialogError"
        class="inbox-registration-dialog__error"
        role="alert"
        data-testid="inbox-registration-preview-error"
      >
        {{ dialogError }}
      </p>
    </div>

    <template #footer>
      <div class="inbox-registration-dialog__footer">
        <ActionButtons
          :primary-action-text="registrationMessage(enabling ? 'inboxRegistration.preview.enabling' : 'inboxRegistration.preview.enableConfirm')"
          :secondary-action-text="registrationMessage('inboxRegistration.preview.close')"
          :is-primary-action-disabled="!canEnable || !enableConfirmed || enabling || previewing"
          :is-secondary-action-disabled="enabling"
          @primary-click="handleConfirmEnable"
          @secondary-click="emit('close')"
        />
      </div>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { InboxItem, InboxRule } from '@app/schemas/inbox';
import {
  ActionButtons,
  BaseButton,
  CustomCheckbox,
  CustomSelect,
  LinkButton,
  Modal,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import type { InboxRegistrationPreviewSnapshot } from '../definitions/inboxRegistration';
import { presentDataEntryResult } from '../functions/inboxRegistrationPresentation';
import { doesSampleMatchRule, isPreviewValidForEnable } from '../functions/inboxRegistrationRules';
import { useInboxRegistrationLocalization } from './useInboxRegistrationLocalization';

const props = defineProps<{
  readonly visible: boolean;
  readonly projectId: string | null;
  readonly rule: InboxRule | null;
  readonly samples: readonly InboxItem[];
  readonly samplesLoadState: 'idle' | 'loading' | 'ready' | 'error';
  readonly samplesError: string;
  readonly samplesNextCursor: string | null;
  readonly loadingMoreSamples: boolean;
  readonly preview: InboxRegistrationPreviewSnapshot | null;
  readonly previewing: boolean;
  readonly enabling: boolean;
  readonly dialogError: string;
}>();

const emit = defineEmits<{
  close: [];
  'run-preview': [rule: InboxRule, itemId: string];
  'confirm-enable': [rule: InboxRule, itemId: string];
  'clear-preview': [];
  'retry-samples': [];
  'load-more-samples': [];
}>();

const { registrationMessage } = useInboxRegistrationLocalization();
const selectedSampleId = ref<string | null>(null);
const enableConfirmed = ref(false);

const matchingSamples = computed<readonly InboxItem[]>(() => {
  const rule = props.rule;
  if (!rule) return [];
  return props.samples.filter(item => doesSampleMatchRule(item, rule));
});

const matchingSampleOptions = computed<readonly CustomSelectOption<string>[]>(() =>
  matchingSamples.value.map(item => ({
    value: item.id,
    text: item.title,
    description: item.sender ?? item.id,
    keywords: [item.id, item.sender ?? '', item.source, item.account].filter(Boolean),
  })),
);

/** 只呈现与当前项目、规则、版本、样本完全匹配的预览快照。 */
const matchedPreview = computed<InboxRegistrationPreviewSnapshot | null>(() => {
  const current = props.preview;
  const rule = props.rule;
  if (!current || !rule || !props.projectId || !selectedSampleId.value) return null;
  if (
    current.projectId !== props.projectId
    || current.subscriptionId !== rule.id
    || current.version !== rule.version
    || current.itemId !== selectedSampleId.value
  ) {
    return null;
  }
  return current;
});

const receiptPresentation = computed(() => {
  if (!matchedPreview.value || !props.rule) return null;
  return presentDataEntryResult(
    matchedPreview.value.result,
    { targetId: props.rule.target_id, ruleId: props.rule.rule_id },
    registrationMessage,
  );
});

const canEnable = computed(() => {
  if (!props.projectId || !props.rule) return false;
  return isPreviewValidForEnable(props.preview, {
    projectId: props.projectId,
    rule: props.rule,
    itemId: selectedSampleId.value,
  });
});

const enableBlockerText = computed<string>(() => {
  const current = matchedPreview.value;
  if (!current || canEnable.value) return '';
  if (current.result.status === 'preview') {
    if (!current.result.canCommit) {
      return current.result.issuesTotal > 0
        ? registrationMessage('inboxRegistration.preview.cannotCommitIssues', { count: current.result.issuesTotal })
        : registrationMessage('inboxRegistration.preview.cannotCommitNoIssues');
    }
    if (current.binding === null || current.binding.trim().length === 0) {
      return registrationMessage('inboxRegistration.preview.missingBinding');
    }
  }
  return '';
});

// 打开、关闭或切换规则/版本/项目时清空选择与确认态，防止跨规则误启用。
watch(
  [() => props.visible, () => props.projectId, () => props.rule?.id, () => props.rule?.version],
  ([visible], [_prevVisible, prevProject, prevRuleId, prevVersion]) => {
    enableConfirmed.value = false;
    if (!visible) {
      selectedSampleId.value = null;
      emit('clear-preview');
      return;
    }
    if (
      props.projectId !== prevProject
      || props.rule?.id !== prevRuleId
      || props.rule?.version !== prevVersion
    ) {
      if (props.projectId !== prevProject || props.rule?.id !== prevRuleId) {
        selectedSampleId.value = null;
      }
      emit('clear-preview');
    }
  },
  { immediate: true },
);

// 切换样本后旧预览立即失效，须重新预览确认。
watch(selectedSampleId, () => {
  enableConfirmed.value = false;
  emit('clear-preview');
});

function handleRunPreview(): void {
  if (!props.rule || !selectedSampleId.value) return;
  enableConfirmed.value = false;
  emit('run-preview', props.rule, selectedSampleId.value);
}

function handleConfirmEnable(): void {
  if (!props.rule || !selectedSampleId.value || !canEnable.value || !enableConfirmed.value) return;
  emit('confirm-enable', props.rule, selectedSampleId.value);
}
</script>
