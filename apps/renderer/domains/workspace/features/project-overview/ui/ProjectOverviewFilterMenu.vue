<!--
  工具条上的一个筛选。未筛选时是“类型 ⌄”这样的安静按钮；筛选后变成中性浅底的标签，
  文字是“类型：文档”，右侧带清除。触发器、菜单、定位和进出场都用组件库的 CustomSelect，
  这里只通过 classNames 给触发器加上两种状态的外观（样式见 ProjectOverviewView.css）。
-->
<template>
  <div class="project-overview-filter" :class="{ 'is-active': valueText !== null }">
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
      :class-names="FILTER_CLASS_NAMES"
      @update:model-value="handleSelect"
    />
    <IconButton
      v-if="valueText !== null"
      size="xs"
      class="project-overview-filter__clear"
      :label="clearLabel"
      @click="emit('clear')"
    >
      <CloseIcon />
    </IconButton>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CustomSelect, IconButton, type CustomSelectClassNames, type CustomSelectOption } from '@linnya/renderer-ui';
import { CloseIcon } from '@linnya/renderer-ui/icons';

const props = withDefaults(defineProps<{
  label: string;
  /** 选中项的显示文字；未筛选时为 null。 */
  valueText: string | null;
  /** 触发按钮上“类型：文档”这类组合文字。 */
  activeText: string;
  clearLabel: string;
  modelValue: string;
  options: readonly CustomSelectOption<string>[];
  /**
   * 菜单宽度（像素值）。组件库挂到 body 的菜单在渲染前就定宽，不随内容撑开；
   * 选项文字可能很长的筛选（位置是整条文件夹路径）传一个更宽的值，放不下的仍截断并在悬停时给出全文。
   */
  menuWidth?: string;
}>(), {
  menuWidth: '180px',
});

const emit = defineEmits<{
  'update:modelValue': [value: string];
  clear: [];
}>();

// 验收脚本按这几个类名找触发按钮和菜单，改名时一起改 scripts 下的项目概览场景。
const FILTER_CLASS_NAMES: CustomSelectClassNames = {
  trigger: 'project-overview-filter__trigger',
  selectedValue: 'project-overview-filter__text',
  arrowIcon: 'project-overview-filter__chevron',
  options: 'project-overview-filter__options',
};

const triggerText = computed(() => (props.valueText === null ? props.label : props.activeText));

function handleSelect(value: string | null): void {
  if (value !== null) emit('update:modelValue', value);
}
</script>
