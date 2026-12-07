<script setup lang="ts">
import { useLocalization } from '@app/localization';
import { baseText } from '../localization/messages';
import BaseTable from './BaseTable.vue';

const { t } = useLocalization();
</script>

<template>
  <BaseTable :empty-text="t(baseText('base.document.empty'))" />
</template>
