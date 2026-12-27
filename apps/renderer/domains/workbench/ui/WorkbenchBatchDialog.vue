<!-- 一次处理多件：逐件写明会做什么，用户可以去掉其中几件，确认一次。 -->
<template>
  <Modal
    :is-visible="visible"
    :title="workbenchMessage('workbench.batch.title')"
    width="560px"
    max-height="640px"
    :close-on-overlay-click="false"
    @close="cancel"
    @after-leave="emit('after-leave')"
  >
    <div class="workbench-batch" data-testid="workbench-batch">
      <p class="workbench-batch__lead">{{ lead }}</p>
      <section v-for="group in groupByProject(batch.items)" :key="group.projectId" class="workbench-batch__group">
        <h3 class="workbench-batch__project">{{ group.projectName }}</h3>
        <CustomCheckbox
          v-for="item in group.items"
          :key="item.id"
          :model-value="!removed.has(item.id)"
          :disabled="submitting"
          :class-names="{ root: 'workbench-batch__check', item: 'workbench-batch__item', label: 'workbench-batch__label' }"
          @update:model-value="toggle(item.id)"
        >
          <OverviewNeedIcon :kind="item.kind" :group="item.kind === 'task' ? 'review' : 'decision'" />
          <span class="workbench-batch__title">{{ item.title ?? workbenchMessage('workbench.needs.untitledTask') }}</span>
          <span class="workbench-batch__action">
            {{ item.kind === 'task'
              ? workbenchMessage('workbench.batch.approve')
              : workbenchMessage('workbench.batch.choose', { option: item.option_label }) }}
          </span>
        </CustomCheckbox>
      </section>
      <section v-if="batch.skipped.length > 0" class="workbench-batch__group workbench-batch__skipped">
        <h3 class="workbench-batch__project">
          {{ workbenchMessage('workbench.batch.skipped', { count: batch.skipped.length }) }}
        </h3>
        <p v-for="item in batch.skipped" :key="item.id" class="workbench-batch__row">
          <span class="workbench-batch__title">{{ item.title ?? workbenchMessage('workbench.needs.untitledTask') }}</span>
          <span class="workbench-batch__action">{{ workbenchMessage(SKIP_REASON_KEYS[item.reason]) }}</span>
        </p>
      </section>
      <p v-if="failed" class="workbench-batch__error" role="alert">{{ workbenchMessage('workbench.batch.submitFailed') }}</p>
    </div>
    <template #footer>
      <div class="workbench-batch__footer">
        <BaseButton variant="secondary" :disabled="submitting" @click="cancel">{{ workbenchMessage('workbench.batch.cancel') }}</BaseButton>
        <BaseButton variant="primary" :disabled="submitting || kept.length === 0" data-testid="workbench-batch-confirm" @click="emit('reply', kept)">
          {{ workbenchMessage(submitting ? 'workbench.batch.submitting' : 'workbench.batch.confirm', { count: kept.length }) }}
        </BaseButton>
      </div>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { WorkbenchBatch, WorkbenchBatchSkipReason } from '@app/schemas/workbench-batch';
import { BaseButton, CustomCheckbox, Modal } from '@linnya/renderer-ui';
import type { WorkbenchMessageKey } from '../definitions/workbenchMessages';
import { groupByProject } from '../functions/batchProjection';
import OverviewNeedIcon from './OverviewNeedIcon.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import '../styles/workbenchBatch.css';

const props = defineProps<{
  readonly visible: boolean;
  readonly batch: WorkbenchBatch;
  readonly submitting: boolean;
  readonly failed: boolean;
}>();
/** `null` 表示取消整份清单。 */
const emit = defineEmits<{ reply: [itemIds: readonly string[] | null]; 'after-leave': [] }>();

const SKIP_REASON_KEYS: Readonly<Record<WorkbenchBatchSkipReason, WorkbenchMessageKey>> = {
  needs_answer: 'workbench.batch.reason.needsAnswer',
  no_recommendation: 'workbench.batch.reason.noRecommendation',
  materials_changed: 'workbench.batch.reason.materialsChanged',
  command: 'workbench.batch.reason.command',
};

const { workbenchMessage } = useWorkbenchLocalization();
const removed = ref<ReadonlySet<string>>(new Set());
watch(() => props.batch.id, () => { removed.value = new Set(); });
const kept = computed(() => props.batch.items.filter(item => !removed.value.has(item.id)).map(item => item.id));
const lead = computed(() => {
  const { requester } = props.batch;
  if (requester.kind === 'conversation') return workbenchMessage('workbench.batch.lead');
  return requester.name === null
    ? workbenchMessage('workbench.batch.leadExternalUnnamed')
    : workbenchMessage('workbench.batch.leadExternal', { name: requester.name });
});

function toggle(id: string): void {
  const next = new Set(removed.value);
  if (!next.delete(id)) next.add(id);
  removed.value = next;
}

function cancel(): void {
  if (!props.submitting) emit('reply', null);
}
</script>
