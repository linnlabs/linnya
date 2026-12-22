<template>
  <template
    v-for="(option, index) in options"
    :key="optionKey(option, index)"
  >
    <div
      v-if="option.isGroup"
      class="select-group-title"
      role="presentation"
    >
      {{ option.label }}
    </div>

    <div
      v-else-if="option.isSeparator"
      class="select-separator"
      role="separator"
    />

    <component
      v-else
      :is="optionElementTag(option)"
      :id="optionIdPrefix ? `${optionIdPrefix}-${index}` : undefined"
      :type="optionElementTag(option) === 'button' ? 'button' : undefined"
      class="select-option"
      :class="[
        {
          'linnya-ui-is-selected': isOptionSelected(option),
          'linnya-ui-is-toggle': option.toggle,
          'linnya-ui-is-keyboard-selected': enableKeyboardNav && selectedIndex === index,
          'linnya-ui-is-highlight-managed': enableKeyboardNav && !option.disabled,
          'linnya-ui-is-disabled': option.disabled,
          'linnya-ui-has-disabled-reason': option.disabledReason,
          'linnya-ui-has-description': option.description,
          'linnya-ui-has-children': showSubmenuState && option.children?.length,
          'linnya-ui-is-caution': option.variant === 'warning',
          'linnya-ui-is-danger': option.variant === 'danger',
        },
        option.className,
        classNames.option,
      ]"
      :disabled="optionElementTag(option) === 'button' ? option.disabled : undefined"
      :role="optionSemanticRole(option)"
      :aria-selected="optionAriaSelected(option)"
      :aria-checked="optionAriaChecked(option)"
      :aria-current="optionAriaCurrent(option)"
      :aria-disabled="option.disabled ? 'true' : undefined"
      :aria-haspopup="showSubmenuState && option.children?.length ? 'menu' : undefined"
      :aria-expanded="showSubmenuState && option.children?.length
        ? String(hoveredOptionWithChildren === option)
        : undefined"
      :aria-controls="showSubmenuState
        && option.children?.length
        && hoveredOptionWithChildren === option
        ? submenuPanelId
        : undefined"
      @click="emit('activate', option, $event)"
      @mouseenter="handleOptionMouseEnter(option, $event, index)"
      @mousemove="emit('point', option, index)"
      @mouseleave="stopOptionLabelMarquee"
      @keydown.right="emit('open-submenu', option, $event)"
    >
      <component
        :is="option.inlineNumberInput?.enabled ? 'div' : 'span'"
        class="select-option__main"
      >
        <component
          :is="toRaw(option.iconComponent)"
          v-if="option.iconComponent"
          :class="['option-icon', option.iconClassName, classNames.optionIcon]"
        />
        <template v-if="option.inlineNumberInput?.enabled">
          <span class="option-inline-number">
            <span class="option-inline-number__prefix">{{ option.inlineNumberInput.prefix }}</span>
            <CustomNumberInput
              :model-value="option.inlineNumberInput.value"
              :min="option.inlineNumberInput.min"
              :max="option.inlineNumberInput.max"
              :disabled="option.disabled"
              variant="inline-menu"
              align="left"
              :show-spin-buttons="true"
              :full-width="false"
              input-width="48px"
              @click.stop
              @update:model-value="emit('update-inline-number', option, $event)"
              @step-up="emit('adjust-inline-number', option, 1)"
              @step-down="emit('adjust-inline-number', option, -1)"
              @keydown.enter.stop.prevent="emit('confirm-inline-number', option)"
            />
            <span class="option-inline-number__suffix">{{ option.inlineNumberInput.suffix }}</span>
          </span>
        </template>
        <span
          v-else
          :class="[
            'option-label',
            {
              'linnya-ui-select-menu-option-label--ellipsis': optionLabelOverflow !== 'visible',
            },
            option.labelClassName,
            classNames.optionLabel,
          ]"
          :title="overflowingLabelKey === optionKey(option, index) ? optionLabelText(option) : undefined"
        >
          <span class="linnya-ui-select-menu-option-label-text">
            <MiddleTruncateText v-if="optionLabelOverflow === 'middle-ellipsis'" :text="optionLabelText(option)" />
            <template v-else>{{ optionLabelText(option) }}</template>
          </span>
        </span>
        <span
          v-if="option.shortcut"
          :class="['option-shortcut', option.shortcutClassName, classNames.optionShortcut]"
        >{{ option.shortcut }}</span>
        <component
          :is="toRaw(option.rightIconComponent)"
          v-if="option.rightIconComponent"
          class="option-right-icon"
        />
        <span
          v-if="hasSelectedCheckmarkSlot(option)"
          class="option-check"
          aria-hidden="true"
        >
          <CheckmarkIcon
            v-if="isOptionSelected(option)"
            class="option-check__icon"
          />
        </span>
        <ChevronIcon
          v-if="showSubmenuState && option.children?.length"
          direction="right"
          :class="['option-arrow', classNames.optionArrow]"
        />
      </component>
      <span
        v-if="option.description"
        class="option-description"
      >{{ option.description }}</span>
      <span
        v-if="option.disabledReason"
        class="option-disabled-reason"
      >{{ option.disabledReason }}</span>
    </component>
  </template>
</template>

<script setup lang="ts" generic="Value extends CustomSelectOptionValue = CustomSelectOptionValue">
// 选项常来自调用方的响应式状态（比如编辑器菜单的 props），里面的图标组件会跟着变成代理对象；
// 组件定义本身不需要响应式，渲染前取回原对象，否则 Vue 每个图标都告警一次。
import { ref, toRaw } from 'vue';
import type {
  CustomSelectClassNames,
  CustomSelectOption,
  CustomSelectOptionLabelOverflow,
  CustomSelectOptionValue,
  CustomSelectSemanticRole,
} from '../definitions/selectMenu';
import { CustomNumberInput } from '../../number-entry';
import type { NumberInputValue } from '../../number-entry';
import { isOptionLabelOverflowing, resolveOptionLabelMarquee } from '../functions/resolveOptionLabelMarquee';
import { CheckmarkIcon, ChevronIcon } from '../../../icons';
import { MiddleTruncateText, isMiddleTruncateTextTruncated } from '../../middle-truncate';

interface CustomSelectOptionListProps {
  options: readonly CustomSelectOption<Value>[];
  modelValue?: Value | null;
  semanticRole?: CustomSelectSemanticRole;
  enableKeyboardNav?: boolean;
  selectedIndex?: number;
  /** 给每项一个 `前缀-序号` 的 id，供搜索框用 aria-activedescendant 指向高亮项。 */
  optionIdPrefix?: string;
  hoveredOptionWithChildren?: CustomSelectOption<Value> | null;
  submenuPanelId?: string;
  showSubmenuState?: boolean;
  classNames?: CustomSelectClassNames;
  optionLabelOverflow?: CustomSelectOptionLabelOverflow;
  showOptionLabelTooltip?: boolean;
  showSelectedCheckmark?: boolean;
  /**
   * 子项选中时是否把父项也标成选中。选值下拉框里父项借此标出“当前值在这个分支里”；
   * 操作菜单（块菜单、右键菜单）的父项只是打开子菜单的入口，标成选中会出现两处高亮，键盘焦点也会先落到它上面。
   * 由 CustomSelect 按根菜单的语义统一决定，子菜单列表不能按自己的 role 判断（它们一律是 menu）。
   */
  markSelectedBranches?: boolean;
}

const props = withDefaults(defineProps<CustomSelectOptionListProps>(), {
  modelValue: null,
  semanticRole: 'listbox',
  enableKeyboardNav: false,
  selectedIndex: -1,
  hoveredOptionWithChildren: null,
  submenuPanelId: '',
  showSubmenuState: false,
  classNames: () => ({}),
  optionLabelOverflow: 'visible',
  showOptionLabelTooltip: true,
  markSelectedBranches: true,
  showSelectedCheckmark: false,
});

const emit = defineEmits<{
  activate: [option: CustomSelectOption<Value>, event: MouseEvent];
  hover: [option: CustomSelectOption<Value>, event: MouseEvent];
  /**
   * 鼠标真的在这一项上移动。改高亮只认它，不认 mouseenter：菜单开在停着的鼠标下面、列表滚动或刷新时，
   * Chromium 会给不动的指针补发 mouseenter，但不会补 mousemove；真的移进来时两者在同一次事件里先后到达。
   */
  point: [option: CustomSelectOption<Value>, index: number];
  'open-submenu': [option: CustomSelectOption<Value>, event: KeyboardEvent];
  'update-inline-number': [option: CustomSelectOption<Value>, value: NumberInputValue];
  'adjust-inline-number': [option: CustomSelectOption<Value>, delta: number];
  'confirm-inline-number': [option: CustomSelectOption<Value>];
}>();

function optionKey(option: CustomSelectOption<Value>, index: number): string | number {
  if (typeof option.value === 'string' || typeof option.value === 'number') return option.value;
  return `${option.label ?? option.text ?? 'option'}-${index}`;
}

function optionLabelText(option: CustomSelectOption<Value>): string {
  return option.text ?? option.label ?? '';
}

/**
 * 当前悬停且文字被截断的选项。原生 title 只给它：标签完整可见时再弹一遍同样的字只是干扰
 * （设计规范“原生 title 只留给截断文字的完整内容”）。每次悬停时现量宽度，
 * 菜单宽度、字体或语言变化后不沿用旧结论。
 */
const overflowingLabelKey = ref<string | number | null>(null);

function handleOptionMouseEnter(
  option: CustomSelectOption<Value>,
  event: MouseEvent,
  index: number
): void {
  overflowingLabelKey.value = shouldShowLabelTooltip(event) ? optionKey(option, index) : null;
  if (props.optionLabelOverflow === 'marquee-on-hover') startOptionLabelMarquee(event);
  emit('hover', option, event);
}

function shouldShowLabelTooltip(event: MouseEvent): boolean {
  if (!props.showOptionLabelTooltip) return false;
  const optionElement = event.currentTarget;
  if (!(optionElement instanceof HTMLElement)) return false;
  const labelText = optionElement.querySelector('.linnya-ui-select-menu-option-label-text');
  if (!(labelText instanceof HTMLElement)) return false;
  // 中间省略时外层标签不溢出，被截短的是名称的前段。
  if (props.optionLabelOverflow === 'middle-ellipsis') return isMiddleTruncateTextTruncated(labelText);
  return isOptionLabelOverflowing(labelText.scrollWidth, labelText.clientWidth);
}

function startOptionLabelMarquee(event: MouseEvent): void {
  const optionElement = event.currentTarget;
  if (!(optionElement instanceof HTMLElement)) return;
  const label = optionElement.querySelector('.option-label');
  const labelText = optionElement.querySelector('.linnya-ui-select-menu-option-label-text');
  if (!(label instanceof HTMLElement) || !(labelText instanceof HTMLElement)) return;

  const metrics = resolveOptionLabelMarquee(labelText.scrollWidth, labelText.clientWidth);
  if (!metrics) return;

  label.style.setProperty(
    '--linnya-ui-select-menu-label-scroll-distance',
    `${metrics.distancePx}px`
  );
  label.style.setProperty(
    '--linnya-ui-select-menu-label-scroll-duration',
    `${metrics.durationMs}ms`
  );
  label.classList.add('linnya-ui-select-menu-option-label--scrolling');
}

function stopOptionLabelMarquee(event: MouseEvent): void {
  const optionElement = event.currentTarget;
  if (!(optionElement instanceof HTMLElement)) return;
  const label = optionElement.querySelector('.option-label');
  if (!(label instanceof HTMLElement)) return;

  label.classList.remove('linnya-ui-select-menu-option-label--scrolling');
  label.style.removeProperty('--linnya-ui-select-menu-label-scroll-distance');
  label.style.removeProperty('--linnya-ui-select-menu-label-scroll-duration');
}

/**
 * 行内数字项包含真实输入控件，不能再包一层 button；其它菜单项统一使用原生按钮。
 */
function optionElementTag(option: CustomSelectOption<Value>): 'div' | 'button' {
  return option.inlineNumberInput?.enabled ? 'div' : 'button';
}

function optionSemanticRole(
  option: CustomSelectOption<Value>
): 'group' | 'menuitem' | 'menuitemcheckbox' | 'option' {
  if (option.inlineNumberInput?.enabled) return 'group';
  if (props.semanticRole !== 'menu') return 'option';
  return option.toggle ? 'menuitemcheckbox' : 'menuitem';
}

function isOptionSelected(option: CustomSelectOption<Value>): boolean {
  return option.selected === true
    || option.value === props.modelValue
    || (props.markSelectedBranches && option.children?.some(isOptionSelected) === true);
}

/**
 * 对勾槽位只属于可直接选中的叶子项：带子菜单的项右侧已有箭头，行内数字项右侧是输入控件。
 * 槽位对所有叶子项一律保留，选中项切换时标签宽度不会变化。
 */
function hasSelectedCheckmarkSlot(option: CustomSelectOption<Value>): boolean {
  // 开关项的对勾就是它的开关状态，不随菜单级的对勾开关隐藏。
  return (props.showSelectedCheckmark || option.toggle === true)
    && !option.children?.length
    && !option.inlineNumberInput?.enabled;
}

function optionAriaSelected(option: CustomSelectOption<Value>): string | undefined {
  return props.semanticRole === 'listbox' && !option.inlineNumberInput?.enabled
    ? String(isOptionSelected(option))
    : undefined;
}

function optionAriaChecked(option: CustomSelectOption<Value>): 'true' | 'false' | undefined {
  if (props.semanticRole !== 'menu' || !option.toggle) return undefined;
  return option.selected === true ? 'true' : 'false';
}

function optionAriaCurrent(option: CustomSelectOption<Value>): 'true' | undefined {
  // 开关项的状态由 aria-checked 表达，不是“当前项”。
  return props.semanticRole === 'menu' && !option.toggle && isOptionSelected(option)
    ? 'true'
    : undefined;
}
</script>
