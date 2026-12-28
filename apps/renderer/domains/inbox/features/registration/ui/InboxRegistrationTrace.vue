<template>
  <section v-if="rows.length || loadError" :class="DETAIL_PANE_CLASSES.section" data-testid="inbox-registration-trace">
    <h4 :class="DETAIL_PANE_CLASSES.label">{{ registrationMessage('inboxRegistration.title') }}</h4>
    <p v-if="loadError" role="status">
      {{ loadError }}
      <LinkButton @click="reload()">{{ registrationMessage('inboxRegistration.refresh') }}</LinkButton>
    </p>
    <div v-for="row in rows" :key="row.id">
      <p>{{ row.name }} · {{ row.state }}</p>
      <p v-if="row.receipt">{{ row.receipt.destination }} {{ row.receipt.detail }}</p>
      <p class="project-inbox-detail__muted">{{ registrationMessage('inboxRegistration.works.batchId') }} · {{ row.id }}</p>
    </div>
    <LinkButton v-if="nextCursor" :disabled="loadingMoreWorks" @click="loadMoreWorks">
      {{ registrationMessage('inboxRegistration.works.loadMore') }}
    </LinkButton>
  </section>
</template>

<script setup lang="ts">
import { computed, toRef } from 'vue';
import { DETAIL_PANE_CLASSES, LinkButton } from '@linnya/renderer-ui';
import { useInboxRegistrationController } from '../orchestration/useInboxRegistrationController';
import { presentDataEntryResult, presentWorkState, resolveRuleDisplayName } from '../functions/inboxRegistrationPresentation';
import { useInboxRegistrationLocalization } from './useInboxRegistrationLocalization';

const props = defineProps<{ projectId: string; itemId: string }>();
const { registrationMessage } = useInboxRegistrationLocalization();
// 按原件挂载。列表只读取宿主留存的证据，查看详情不触发写入或外部查询。
const { works, allRules, loadError, reload, nextCursor, loadingMoreWorks, loadMoreWorks } = useInboxRegistrationController({
  projectId: toRef(props, 'projectId'), projects: toRef([]), itemId: props.itemId,
  message: registrationMessage, active: toRef(true),
});
const rows = computed(() => works.value.map(work => ({
  id: work.id,
  name: resolveRuleDisplayName(work.subscription_id, allRules.value),
  state: presentWorkState(work.state, registrationMessage).text,
  receipt: work.result ? presentDataEntryResult(work.result, {}, registrationMessage) : null,
})));
</script>
