<script setup lang="ts">
import type { BaseColumnTypeId } from '@plugin/base/shared';
import {
  CalendarIcon,
  CheckmarkIcon,
  ChevronCircleIcon,
  ClockIcon,
  DocumentIcon,
  ExternalLinkIcon,
  ImageIcon,
  LinkIcon,
  NumberSymbolIcon,
  NumberedListIcon,
  PersonIcon,
  ProgressCircleIcon,
  RefreshIcon,
  TagIcon,
  TextIcon,
} from '@linnya/renderer-ui/icons';
import CurrencyIcon from '../../../icon/CurrencyIcon.vue';
import MailIcon from '../../../icon/MailIcon.vue';
import PaletteIcon from '../../../icon/PaletteIcon.vue';
import PercentIcon from '../../../icon/PercentIcon.vue';
import PhoneIcon from '../../../icon/PhoneIcon.vue';
import StarIcon from '../../../icon/StarIcon.vue';

defineProps<{
  type: BaseColumnTypeId;
}>();
</script>

<template>
  <TextIcon v-if="type === 'text'" :data-column-type-icon="type" aria-hidden="true" />
  <NumberSymbolIcon v-else-if="type === 'number'" :data-column-type-icon="type" aria-hidden="true" />
  <CalendarIcon v-else-if="type === 'date'" :data-column-type-icon="type" aria-hidden="true" />
  <ClockIcon v-else-if="type === 'datetime'" :data-column-type-icon="type" aria-hidden="true" />
  <CheckmarkIcon v-else-if="type === 'checkbox'" :data-column-type-icon="type" aria-hidden="true" />
  <ChevronCircleIcon v-else-if="type === 'select'" :data-column-type-icon="type" aria-hidden="true" />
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
  <DocumentIcon v-else-if="type === 'file'" :data-column-type-icon="type" aria-hidden="true" />
  <PersonIcon
    v-else-if="type === 'assignee'"
    :data-column-type-icon="type"
    aria-hidden="true"
  />
  <CurrencyIcon v-else-if="type === 'currency'" :data-column-type-icon="type" aria-hidden="true" />
  <PercentIcon v-else-if="type === 'percent'" :data-column-type-icon="type" aria-hidden="true" />
  <PhoneIcon v-else-if="type === 'phone'" :data-column-type-icon="type" aria-hidden="true" />
  <MailIcon v-else-if="type === 'email'" :data-column-type-icon="type" aria-hidden="true" />
  <StarIcon v-else-if="type === 'rating'" :data-column-type-icon="type" aria-hidden="true" />
  <NumberedListIcon
    v-else-if="type === 'autonumber'"
    :data-column-type-icon="type"
    aria-hidden="true"
  />
  <PaletteIcon v-else-if="type === 'color'" :data-column-type-icon="type" aria-hidden="true" />
  <RefreshIcon v-else :data-column-type-icon="type" aria-hidden="true" />
</template>
