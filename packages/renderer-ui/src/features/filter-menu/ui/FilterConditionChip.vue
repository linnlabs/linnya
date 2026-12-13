<!-- 只能清除的筛选条件（如“已读：未勾选”）：与已筛选的 FilterMenu 同一外观，文字不可点。 -->
<template>
  <div class="linnya-ui-filter-menu linnya-ui-is-active linnya-ui-filter-condition">
    <span class="linnya-ui-filter-condition__text" :title="text">{{ text }}</span>
    <IconButton
      size="xs"
      class="linnya-ui-filter-menu__clear"
      :label="clearLabel"
      @click="emit('clear')"
    >
      <CloseIcon />
    </IconButton>
  </div>
</template>

<script setup lang="ts">
import { CloseIcon } from '../../../icons';
import { IconButton } from '../../actions';
import type { FilterConditionChipProps } from '../definitions/filterMenu';

defineProps<FilterConditionChipProps>();
const emit = defineEmits<{ clear: [] }>();
</script>
