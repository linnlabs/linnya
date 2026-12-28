<!--
  单条来件登记运行记录：
  完整展示项目、原件、规则、批次 ID、状态、时间、回执与原因；
  uncertain 仅提供查询回执、人工确认（二次确认）、不再处理（二次确认），仅 rejected 提供重试。
-->
<template>
  <article
    class="inbox-registration-work"
    :data-testid="`inbox-registration-work-${work.id}`"
  >
    <header class="inbox-registration-work__header">
      <div class="inbox-registration-work__title-group">
        <span class="inbox-registration-work__title">{{ work.title }}</span>
        <span
          class="inbox-registration-pill"
          :class="`is-${stateInfo.tone}`"
          data-testid="inbox-registration-work-state"
        >
          {{ stateInfo.text }}
        </span>
        <span class="inbox-registration-work__meta">
          {{ registrationMessage('inboxRegistration.works.attempt', { attempt: work.attempt }) }}
        </span>
      </div>

      <div v-if="allowedActions.length > 0" class="inbox-registration-work__actions">
        <BaseButton
          v-if="hasAction('check')"
          variant="secondary"
          size="sm"
          :disabled="busy"
          data-testid="inbox-registration-work-check"
          @click="emit('check', work)"
        >
          {{ registrationMessage(busy ? 'inboxRegistration.works.action.busy' : 'inboxRegistration.works.action.check') }}
        </BaseButton>
        <BaseButton
          v-if="hasAction('verify')"
          variant="primary"
          size="sm"
          :disabled="busy"
          data-testid="inbox-registration-work-verify"
          @click="emit('request-verify', work)"
        >
          {{ registrationMessage('inboxRegistration.works.action.verify') }}
        </BaseButton>
        <BaseButton
          v-if="hasAction('dismiss')"
          variant="ghost"
          tone="danger"
          size="sm"
          :disabled="busy"
          data-testid="inbox-registration-work-dismiss"
          @click="emit('request-dismiss', work)"
        >
          {{ registrationMessage('inboxRegistration.works.action.dismiss') }}
        </BaseButton>
        <BaseButton
          v-if="hasAction('retry')"
          variant="secondary"
          size="sm"
          :disabled="busy"
          data-testid="inbox-registration-work-retry"
          @click="emit('retry', work)"
        >
          {{ registrationMessage(busy ? 'inboxRegistration.works.action.busy' : 'inboxRegistration.works.action.retry') }}
        </BaseButton>
      </div>
    </header>

    <dl class="inbox-registration-kv inbox-registration-kv--work">
      <div>
        <dt>{{ registrationMessage('inboxRegistration.works.project') }}</dt>
        <dd>{{ projectName }}</dd>
      </div>
      <div>
        <dt>{{ registrationMessage('inboxRegistration.works.rule') }}</dt>
        <dd>{{ ruleName }}</dd>
      </div>
      <div>
        <dt>{{ registrationMessage('inboxRegistration.works.item') }}</dt>
        <dd>
          <LinkButton tone="accent" underline="hover" :title="work.item_id"
            data-testid="inbox-registration-open-original" @click="emit('open-original', work)">
            {{ work.title }}
          </LinkButton>
        </dd>
      </div>
      <div>
        <dt>{{ registrationMessage('inboxRegistration.works.batchId') }}</dt>
        <dd class="inbox-registration-mono" data-testid="inbox-registration-work-batch">{{ work.id }}</dd>
      </div>
      <div>
        <dt>{{ registrationMessage('inboxRegistration.works.createdAt') }}</dt>
        <dd class="inbox-registration-tabular">{{ historyDateTime(work.created_at) }}</dd>
      </div>
      <div>
        <dt>{{ registrationMessage('inboxRegistration.works.updatedAt') }}</dt>
        <dd class="inbox-registration-tabular">{{ historyDateTime(work.updated_at) }}</dd>
      </div>
    </dl>

    <div class="inbox-registration-work__receipt">
      <div class="inbox-registration-work__receipt-head">
        <span class="inbox-registration-work__receipt-label">
          {{ registrationMessage('inboxRegistration.works.receipt') }}
        </span>
        <span
          v-if="receiptInfo"
          class="inbox-registration-pill"
          :class="`is-${receiptInfo.tone}`"
          data-testid="inbox-registration-work-receipt-badge"
        >
          {{ receiptInfo.label }}
        </span>
        <span v-else class="inbox-registration-work__receipt-empty">
          {{ registrationMessage('inboxRegistration.works.receiptNone') }}
        </span>
      </div>

      <template v-if="receiptInfo">
        <p v-if="receiptInfo.destination" class="inbox-registration-work__receipt-line">
          {{ receiptInfo.destination }}
        </p>
        <p class="inbox-registration-work__receipt-detail" data-testid="inbox-registration-work-receipt-detail">
          {{ receiptInfo.detail }}
        </p>
      </template>

      <p
        v-if="work.reason"
        class="inbox-registration-work__reason"
        data-testid="inbox-registration-work-reason"
      >
        <span class="inbox-registration-work__reason-label">
          {{ registrationMessage('inboxRegistration.works.reason') }}
        </span>
        <span>{{ work.reason }}</span>
      </p>
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { InboxRule, InboxWork } from '@app/schemas/inbox';
import { BaseButton, LinkButton } from '@linnya/renderer-ui';
import type { InboxRegistrationWorkAction } from '../definitions/inboxRegistration';
import { presentDataEntryResult, presentWorkState } from '../functions/inboxRegistrationPresentation';
import { getAllowedWorkActions } from '../functions/inboxRegistrationRules';
import { useInboxRegistrationLocalization } from './useInboxRegistrationLocalization';

const props = defineProps<{
  readonly work: InboxWork;
  readonly projectName: string;
  readonly ruleName: string;
  readonly rule: InboxRule | null;
  readonly busy: boolean;
}>();

const emit = defineEmits<{
  'open-original': [work: InboxWork];
  check: [work: InboxWork];
  retry: [work: InboxWork];
  'request-verify': [work: InboxWork];
  'request-dismiss': [work: InboxWork];
}>();

const { registrationMessage } = useInboxRegistrationLocalization();
const { historyDateTime } = useHistoryTime();

const stateInfo = computed(() => presentWorkState(props.work.state, registrationMessage));
const allowedActions = computed(() => getAllowedWorkActions(props.work));
const receiptInfo = computed(() => (
  props.work.result === null
    ? null
    : presentDataEntryResult(
      props.work.result,
      { targetId: props.rule?.target_id, ruleId: props.rule?.rule_id },
      registrationMessage,
    )
));

function hasAction(action: InboxRegistrationWorkAction): boolean {
  return allowedActions.value.includes(action);
}
</script>
