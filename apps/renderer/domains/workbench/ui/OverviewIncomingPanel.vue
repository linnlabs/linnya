<!--
  原地展开的来件处理面板壳：与 OverviewNeedPanel 共用同一页头、计数、上一件/下一件与窄屏返回交互，
  正文通过 incomingDetail 插槽由应用层装配 domains/inbox 的详情与送达弹窗。
-->
<template>
  <section
    class="workbench-panel workbench-review"
    data-testid="workbench-incoming-panel"
    data-need-kind="incoming"
    :data-need-key="panelKey"
  >
    <header class="workbench-panel__header">
      <div class="workbench-review__nav">
        <template v-if="index >= 0">
          <span class="workbench-review__counter" data-testid="workbench-need-counter">
            {{ workbenchMessage('workbench.needs.counter', { current: index + 1, total }) }}
          </span>
          <div class="workbench-review__arrows">
            <IconButton
              size="sm"
              variant="ghost"
              :label="workbenchMessage('workbench.needs.prev')"
              :disabled="index <= 0"
              data-testid="workbench-need-prev"
              @click="emit('prev')"
            >
              <ChevronIcon direction="up" />
            </IconButton>
            <IconButton
              size="sm"
              variant="ghost"
              :label="workbenchMessage('workbench.needs.next')"
              :disabled="index >= total - 1"
              data-testid="workbench-need-next"
              @click="emit('next')"
            >
              <ChevronIcon direction="down" />
            </IconButton>
          </div>
        </template>
      </div>

      <div class="workbench-panel__header-actions">
        <IconButton
          size="sm"
          variant="ghost"
          :label="workbenchMessage('workbench.close')"
          data-testid="workbench-panel-close"
          @click="emit('close')"
        >
          <CloseIcon />
        </IconButton>
      </div>
    </header>

    <div
      v-if="temporaryJump"
      class="workbench-review__jump-banner"
      role="status"
      data-testid="workbench-incoming-jump-banner"
    >
      <span>{{ jumpLabel }}</span>
      <BaseButton
        variant="plain"
        size="sm"
        data-testid="workbench-incoming-jump-return"
        @click="emit('close')"
      >
        {{ workbenchMessage('workbench.needs.incoming.returnToFilter') }}
      </BaseButton>
    </div>

    <div class="workbench-review__body">
      <slot
        name="incomingDetail"
        :project-id="projectId"
        :item-id="itemId"
        :project-name="projectName"
        :project-visible="projectVisible"
        :on-handled="handleItemSettled"
        :on-close="() => emit('close')"
      />

      <OverviewNeedNextActions
        v-if="settled"
        focus-on-mount
        :has-next="hasNext"
        @close="emit('close')"
        @next="emit('next-available')"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { BaseButton, IconButton } from '@linnya/renderer-ui';
import { ChevronIcon, CloseIcon } from '@linnya/renderer-ui/icons';
import type { OverviewNeedSlots } from '../definitions/overviewSlots';
import OverviewNeedNextActions from './OverviewNeedNextActions.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';

const props = defineProps<{
  readonly panelKey: string;
  readonly projectId: string;
  readonly itemId: string;
  readonly projectName: string | null;
  readonly projectVisible: boolean;
  readonly temporaryJump: boolean;
  readonly index: number;
  readonly total: number;
}>();

const emit = defineEmits<{
  prev: [];
  next: [];
  'next-available': [];
  close: [];
}>();

defineSlots<Pick<OverviewNeedSlots, 'incomingDetail'>>();

const { workbenchMessage } = useWorkbenchLocalization();
const settled = ref(false);
const hasNext = computed(() => props.total > (props.index >= 0 ? 1 : 0));

const jumpLabel = computed(() => (
  props.projectName
    ? workbenchMessage('workbench.needs.incoming.jumpFrom', { project: props.projectName })
    : workbenchMessage('workbench.needs.incoming.jumpFromUnknown')
));

function handleItemSettled(): void {
  settled.value = true;
}
</script>
