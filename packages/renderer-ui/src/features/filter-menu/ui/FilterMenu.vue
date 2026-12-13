<!--
  工具条上的一个筛选。未筛选时是“类型 ⌄”这样的安静按钮；筛选后变成中性浅底的标签，
  文字是“类型：文档”，右侧带清除。触发器、菜单、定位和进出场都用 CustomSelect，
  这里只通过 classNames 给触发器加上两种状态的外观（样式见 FilterMenu.css）。
-->
<template>
  <div class="linnya-ui-filter-menu" :class="{ 'linnya-ui-is-active': valueText !== null }">
    <CustomSelect
      :model-value="modelValue"
      :options="options"
      :display-text="triggerText"
      :title="label"
      :trigger-aria-label="triggerText"
      semantic-role="menu"
      variant="minimal"
      :bordered="false"
      :hide-arrow="valueText !== null"
      :use-portal-to-body="true"
      :enable-keyboard-nav="true"
      :show-selected-checkmark="true"
      :min-width="menuWidth"
      options-max-height="320px"
      option-label-overflow="ellipsis"
      :class-names="FILTER_MENU_CLASS_NAMES"
      @update:model-value="handleSelect"
    />
    <IconButton
      v-if="valueText !== null"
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
import { computed } from 'vue';
import { CloseIcon } from '../../../icons';
import { IconButton } from '../../actions';
import { CustomSelect, type CustomSelectClassNames } from '../../select-menu';
import type { FilterMenuProps } from '../definitions/filterMenu';

const props = withDefaults(defineProps<FilterMenuProps>(), {
  menuWidth: '180px',
});

const emit = defineEmits<{
  'update:modelValue': [value: string];
  clear: [];
}>();

// 验收脚本按触发器与菜单的这两个类名找筛选，改名时一起改 scripts 下的项目概览场景。
const FILTER_MENU_CLASS_NAMES: CustomSelectClassNames = {
  trigger: 'linnya-ui-filter-menu__trigger',
  selectedValue: 'linnya-ui-filter-menu__text',
  arrowIcon: 'linnya-ui-filter-menu__chevron',
  options: 'linnya-ui-filter-menu__options',
};

const triggerText = computed(() => (props.valueText === null ? props.label : props.activeText));

function handleSelect(value: string | null): void {
  if (value !== null) emit('update:modelValue', value);
}
</script>
