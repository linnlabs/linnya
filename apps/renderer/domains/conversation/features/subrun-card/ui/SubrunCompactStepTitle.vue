<template>
  <span class="subrun-compact-step-title">
    <UserAgentIdentity
      v-if="agent"
      :agent="agent"
      :description="props.presentation?.data.description"
      class="subrun-compact-step-title__agent"
    />
    <template v-else>
      <BulletListIcon class="tool-card__icon subrun-compact-step-title__icon" />
      <ExecutionProgressText
        class="tool-card__name-text"
        :active="activity.isExecuting"
      >
        {{ title }}
      </ExecutionProgressText>
    </template>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { ConversationToolMessageStatus } from '@app/schemas';
import { useLocalization } from '@app/localization';
import { BulletListIcon } from '@linnya/renderer-ui/icons';

import { ExecutionProgressText, useToolExecutionActivity } from '../../../shared/execution-presentation';
import type { ToolCardPresentation } from '../../../ui/tools/types';
import { useSubrunCompactStepTitle } from '../../subrun-trace';
import type { SubrunCardPresentationData } from '../definitions/subrunCard';
import { UserAgentIdentity } from '../../user-agents';

defineOptions({ inheritAttrs: false });
const props = withDefaults(defineProps<{
  readonly fallbackTitle: string;
  readonly status: ConversationToolMessageStatus;
  readonly subrunTrace?: unknown;
  readonly subrunTraceVersion?: number;
  readonly presentation?: ToolCardPresentation<SubrunCardPresentationData>;
}>(), {
  subrunTrace: undefined,
  subrunTraceVersion: undefined,
  presentation: undefined,
});
const { t: resolveLocalizedText } = useLocalization();
const activity = useToolExecutionActivity(() => props.status);
const projected = useSubrunCompactStepTitle({
  enabled: () => activity.value.isExecuting,
  status: () => props.status,
  subrunTrace: () => props.subrunTrace,
  subrunTraceVersion: () => props.subrunTraceVersion ?? 0,
});
const title = computed(() => projected.title.value
  ? resolveLocalizedText(projected.title.value)
  : props.fallbackTitle);
const agent = computed(() => props.presentation?.data.agent ?? null);
</script>
