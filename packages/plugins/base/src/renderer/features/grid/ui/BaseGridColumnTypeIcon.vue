<script setup lang="ts">
import type { BaseColumnTypeId } from '@plugin/base/shared';
import {
  CalendarIcon,
  CheckmarkIcon,
  ClockIcon,
  DocumentPersonIcon,
  ExternalLinkIcon,
  ImageIcon,
  LinkIcon,
  OptionsIcon,
  ProgressCircleIcon,
  RefreshIcon,
  SigmaIcon,
  TagIcon,
  TextIcon,
} from '@linnya/renderer-ui/icons';

defineProps<{
  type: BaseColumnTypeId;
}>();
</script>

<template>
  <TextIcon v-if="type === 'text'" :data-column-type-icon="type" aria-hidden="true" />
  <SigmaIcon v-else-if="type === 'number'" :data-column-type-icon="type" aria-hidden="true" />
  <CalendarIcon v-else-if="type === 'date'" :data-column-type-icon="type" aria-hidden="true" />
  <ClockIcon v-else-if="type === 'datetime'" :data-column-type-icon="type" aria-hidden="true" />
  <CheckmarkIcon v-else-if="type === 'checkbox'" :data-column-type-icon="type" aria-hidden="true" />
  <OptionsIcon v-else-if="type === 'select'" :data-column-type-icon="type" aria-hidden="true" />
  <TagIcon v-else-if="type === 'multi_select'" :data-column-type-icon="type" aria-hidden="true" />
  <ExternalLinkIcon v-else-if="type === 'url'" :data-column-type-icon="type" aria-hidden="true" />
  <ProgressCircleIcon
    v-else-if="type === 'status'"
    progress="half"
    :data-column-type-icon="type"
    aria-hidden="true"
  />
  <LinkIcon v-else-if="type === 'relation'" :data-column-type-icon="type" aria-hidden="true" />
  <ImageIcon v-else-if="type === 'image'" :data-column-type-icon="type" aria-hidden="true" />
  <DocumentPersonIcon
    v-else-if="type === 'assignee'"
    :data-column-type-icon="type"
    aria-hidden="true"
  />
  <RefreshIcon v-else :data-column-type-icon="type" aria-hidden="true" />
</template>
