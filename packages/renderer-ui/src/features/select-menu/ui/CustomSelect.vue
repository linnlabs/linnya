<!-- CustomSelect.vue -->
<!-- 自定义下拉选择框组件（重构版） -->

<template>
  <div
    ref="selectRef"
    class="custom-select linnya-select-menu"
    :class="{ 'linnya-ui-manual-mode': manualMode }"
  >
    <!-- 触发器按钮：只在非手动模式下显示 -->
    <button 
      v-if="!manualMode"
      type="button" 
      :class="['select-trigger', classNames.trigger, { 'select-trigger--minimal': variant === 'minimal', 'select-trigger--bordered': bordered }]"
      :aria-expanded="computedIsOpen"
      :aria-haspopup="semanticRole"
      :aria-controls="computedIsOpen ? optionsPanelId : undefined"
      :aria-label="triggerAriaLabel || triggerTooltip || triggerTitle"
      :title="!triggerTooltip && props.title ? triggerTitle : undefined"
      v-bind="triggerTooltipAttributes"
      :disabled="disabled"
      :style="{ fontSize: fontSize }"
      @click="toggleDropdown"
      @keydown.down.prevent="openFromKeyboard"
      @keydown.up.prevent="openFromKeyboard"
    >
      <!-- 触发器内容可换成图标等；默认显示选中项文字。 -->
      <slot
        name="selected-value"
        :display-value="displayValue"
      >
        <span :class="['selected-value', classNames.selectedValue]">{{ displayValue }}</span>
      </slot>
      <!-- 空插槽会回退到默认箭头，只放图标的触发器用 hideArrow 去掉箭头。 -->
      <slot
        v-if="!hideArrow"
        name="arrow-icon"
        :is-open="computedIsOpen"
      >
        <ChevronIcon
          direction="down"
          :class="['arrow-icon', classNames.arrowIcon]"
        />
      </slot>
    </button>

    <!-- Portal 只改变渲染位置，菜单结构和交互始终共用同一份模板。 -->
    <Teleport
      to="body"
      :disabled="!isPortalMode"
    >
      <DropdownTransition>
        <div 
          v-if="computedIsOpen" 
          ref="optionsRef"
          data-linnya-scrollbar="large"
          :class="[
            'custom-select__options',
            'select-options', 
            { 
              'select-options--minimal': variant === 'minimal',
              'select-options--searchable': searchable && !hasPanelSlot,
              'select-options--panel': hasPanelSlot,
              'select-options--portal': isPortalMode,
              'select-options--align-end': !isPortalMode && optionsAlign === 'end',
            },
            classNames.options,
          ]"
          :style="optionsPanelStyle"
          :id="optionsPanelId"
          :role="panelHoldsOptionList ? semanticRole : undefined"
          :aria-label="panelHoldsOptionList ? (triggerAriaLabel || triggerTitle) : undefined"
          :aria-orientation="panelHoldsOptionList ? 'vertical' : undefined"
          @mouseenter="keepSubmenuOpen"
          @mouseleave="handleMainMenuLeave"
          @keydown="handleOptionsKeydown"
        >
          <!-- 自定义面板模式：父组件通过 panel 插槽完全接管内容渲染 -->
          <slot
            v-if="hasPanelSlot"
            name="panel"
          />

          <!-- 默认模式：渲染 options 列表 -->
          <template v-else>
            <!-- 带搜索时，搜索框不属于选项列表：列表单独承担 listbox 语义并自己滚动，搜索框固定在上方。 -->
            <div
              v-if="searchable"
              class="select-options-search"
            >
              <CustomTextInput
                ref="searchInputRef"
                :model-value="searchQuery"
                type="search"
                size="compact"
                control-class="select-options-search__control"
                :placeholder="resolvedSearchPlaceholder"
                :aria-label="resolvedSearchPlaceholder"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded="true"
                :aria-controls="optionsListId"
                :aria-activedescendant="activeOptionId"
                autocomplete="off"
                spellcheck="false"
                @update:model-value="searchQuery = $event"
                @keydown="handleSearchKeydown"
              >
                <template #icon>
                  <SearchIcon />
                </template>
              </CustomTextInput>
            </div>
            <div
              v-if="$slots['options-header']"
              :class="['select-options-header', classNames.optionsHeader]"
              @keydown.stop
            >
              <slot name="options-header" />
            </div>
            <template v-if="searchable">
              <div
                :id="optionsListId"
                class="select-options-list"
                data-linnya-scrollbar="large"
                :role="semanticRole"
                :aria-label="triggerAriaLabel || triggerTitle"
                aria-orientation="vertical"
              >
                <!-- @vue-generic {Value} -->
                <CustomSelectOptionList
                  :options="visibleOptions"
                  :model-value="modelValue"
                  :semantic-role="semanticRole"
                  :enable-keyboard-nav="true"
                  :option-id-prefix="optionIdPrefix"
                  :selected-index="selectedIndex"
                  :hovered-option-with-children="hoveredOptionWithChildren"
                  :submenu-panel-id="submenuPanelId"
                  :show-submenu-state="true"
                  :class-names="classNames"
                  :option-label-overflow="optionLabelOverflow"
                  :show-option-label-tooltip="showOptionLabelTooltip"
                  :show-selected-checkmark="showSelectedCheckmark"
                  :mark-selected-branches="semanticRole === 'listbox'"
                  @activate="activateOption"
                  @hover="handleOptionHover"
                  @point="handleOptionPoint"
                  @open-submenu="handleOptionSubmenuOpen"
                  @update-inline-number="updateInlineNumberValueDirect"
                  @adjust-inline-number="adjustInlineNumber"
                  @confirm-inline-number="confirmInlineNumber"
                />
              </div>
              <p
                v-if="visibleOptions.length === 0"
                class="select-options-empty"
                role="status"
              >
                {{ sharedComponentMessage('shared.customSelect.noMatches') }}
              </p>
            </template>
            <template v-else>
              <!-- @vue-generic {Value} -->
              <CustomSelectOptionList
                :options="options"
                :model-value="modelValue"
                :semantic-role="semanticRole"
                :enable-keyboard-nav="enableKeyboardNav"
                :selected-index="selectedIndex"
                :hovered-option-with-children="hoveredOptionWithChildren"
                :submenu-panel-id="submenuPanelId"
                :show-submenu-state="true"
                :class-names="classNames"
                :option-label-overflow="optionLabelOverflow"
                :show-option-label-tooltip="showOptionLabelTooltip"
                :show-selected-checkmark="showSelectedCheckmark"
                :mark-selected-branches="semanticRole === 'listbox'"
                @activate="activateOption"
                @hover="handleOptionHover"
                @point="handleOptionPoint"
                @open-submenu="handleOptionSubmenuOpen"
                @update-inline-number="updateInlineNumberValueDirect"
                @adjust-inline-number="adjustInlineNumber"
                @confirm-inline-number="confirmInlineNumber"
              />
            </template>
          </template>
        </div>
      </DropdownTransition>
    </Teleport>
    
    <!-- 子菜单面板
         中文说明：子菜单用 position: fixed 定位，必须 Teleport 到 body 才能脱离
         祖先的 container-type / transform / filter 等 containing block 干扰。
         manual 模式下保持原地渲染（workflow 菜单靠外层 wrapper 自己 Teleport 整包，
         且其子菜单宽度 CSS 依赖 wrapper 作为祖先选择器，不能脱离）。 -->
    <Teleport
      to="body"
      :disabled="manualMode"
    >
      <transition name="submenu-fade">
        <div
          v-if="hoveredOptionWithChildren && hoveredOptionWithChildren.children"
          ref="submenuRef"
          class="custom-select__submenu select-submenu"
          :class="[{
            // 中文说明：子菜单也需要跟随主菜单的变体（否则 minimal 菜单会出现视觉不一致）
            'select-submenu--minimal': variant === 'minimal',
            'linnya-ui-is-panel': hoveredOptionWithChildren.isPanel,
            'linnya-ui-is-custom-component': hoveredOptionWithChildren.isColorPicker
          }, classNames.submenu]"
          :style="submenuPosition"
          :id="submenuPanelId"
          role="menu"
          :aria-label="hoveredOptionWithChildren.text || hoveredOptionWithChildren.label"
          aria-orientation="vertical"
          @mouseenter="keepSubmenuOpen"
          @mouseleave="handleMainMenuLeave"
          @keydown="handleSubmenuKeydown"
        >
          <!-- 自定义组件插槽（用于颜色选择器等） -->
          <slot
            v-if="hoveredOptionWithChildren.isColorPicker"
            name="color-picker"
            :option="hoveredOptionWithChildren"
          />
        
          <template v-else-if="hoveredOptionWithChildren.isPanel">
            <!-- 面板模式：直接渲染 children 内容 -->
            <div class="submenu-panel-content">
              <div
                v-for="(item, idx) in hoveredOptionWithChildren.children"
                :key="idx"
                class="panel-item"
              >
                <div class="panel-item-label">
                  {{ item.label }}
                </div>
                <!-- 值会换行完整显示，不再用值本身当 title；只有调用方给出的补充说明（如“打开所在位置”）才有提示。 -->
                <div
                  class="panel-item-value"
                  :class="{ 'linnya-ui-is-clickable': item.clickable }"
                  :title="item.title || undefined"
                  @click="item.onClick ? item.onClick() : null"
                >
                  {{ item.value }}
                </div>
              </div>
            </div>
          </template>
          <template v-else>
            <!-- 与主菜单共用同一份选项渲染合同，避免子菜单能力和视觉独立演化。 -->
            <!-- @vue-generic {Value} -->
            <CustomSelectOptionList
              :options="hoveredOptionWithChildren.children"
              :model-value="modelValue"
              semantic-role="menu"
              :enable-keyboard-nav="highlightNavigation && submenuKeyboardActive"
              :selected-index="submenuSelectedIndex"
              :hovered-option-with-children="nestedHoveredOptionWithChildren"
              :submenu-panel-id="nestedSubmenuPanelId"
              :show-submenu-state="true"
              :class-names="classNames"
              :option-label-overflow="optionLabelOverflow"
              :show-option-label-tooltip="showOptionLabelTooltip"
              :show-selected-checkmark="showSelectedCheckmark"
            :mark-selected-branches="semanticRole === 'listbox'"
              @activate="activateSubmenuOption"
              @hover="handleNestedOptionHover"
              @point="handleSubmenuOptionPoint"
              @open-submenu="handleNestedOptionSubmenuOpen"
              @update-inline-number="updateInlineNumberValueDirect"
              @adjust-inline-number="adjustInlineNumber"
              @confirm-inline-number="confirmInlineNumber"
            />
          </template>
        </div>
      </transition>
    </Teleport>

    <!-- 第二级子菜单用于 Provider → 模型 → 模型参数，不承载模型业务规则。 -->
    <Teleport
      to="body"
      :disabled="manualMode"
    >
      <transition name="submenu-fade">
        <div
          v-if="nestedHoveredOptionWithChildren?.children"
          ref="nestedSubmenuRef"
          class="custom-select__submenu custom-select__submenu--nested select-submenu"
          :class="[{ 'select-submenu--minimal': variant === 'minimal' }, classNames.submenu, classNames.nestedSubmenu]"
          :id="nestedSubmenuPanelId"
          :style="nestedSubmenuPosition"
          role="menu"
          :aria-label="nestedHoveredOptionWithChildren.text || nestedHoveredOptionWithChildren.label"
          aria-orientation="vertical"
          @mouseenter="handleNestedSubmenuEnter"
          @mouseleave="handleNestedSubmenuLeave"
          @keydown="handleNestedSubmenuKeydown"
        >
          <!-- @vue-generic {Value} -->
          <CustomSelectOptionList
            :options="nestedHoveredOptionWithChildren.children"
            :model-value="modelValue"
            semantic-role="menu"
            :class-names="classNames"
            :option-label-overflow="optionLabelOverflow"
            :show-option-label-tooltip="showOptionLabelTooltip"
            :show-selected-checkmark="showSelectedCheckmark"
            :mark-selected-branches="semanticRole === 'listbox'"
            @activate="selectOption"
            @update-inline-number="updateInlineNumberValueDirect"
            @adjust-inline-number="adjustInlineNumber"
            @confirm-inline-number="confirmInlineNumber"
          />
        </div>
      </transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts" generic="Value extends CustomSelectOptionValue = CustomSelectOptionValue">
import { computed, nextTick, ref, toRef, useId, useSlots, watch } from 'vue';
import type {
  CustomSelectClassNames,
  CustomSelectInlineNumberConfirm,
  CustomSelectOption,
  CustomSelectOptionLabelOverflow,
  CustomSelectOptionsAlign,
  CustomSelectOptionsMotionDirection,
  CustomSelectOptionValue,
  CustomSelectSemanticRole,
  CustomSelectVariant,
  DropdownElementReference,
} from '../definitions/selectMenu';
import { adjustInlineNumberValue, findSelectedOption, normalizeInlineNumberValue } from '../functions/selectOptionValue';
import { filterSelectOptions } from '../functions/filterSelectOptions';
import { loadSearchPinyin } from '../../text-search';
import DropdownTransition from './DropdownTransition.vue';
import { useDropdown } from '../composables/useDropdown';
import { useDropdownPanelPosition } from '../composables/useDropdownPanelPosition';
import { isSameOption, useSubmenu } from '../composables/useSubmenu';
import { useKeyboardNavigation } from '../composables/useKeyboardNavigation';
import { useSelectFocusNavigation } from '../composables/useSelectFocusNavigation';
import { useEscapeLayer } from '../../overlays';
import CustomSelectOptionList from './CustomSelectOptionList.vue';
import { ChevronIcon, SearchIcon } from '../../../icons';
import { CustomTextInput } from '../../text-entry';
import { useSharedComponentLocalization } from '../../../localization';
import { hoverTooltipAttributes, useHoverTooltipService } from '../../feedback';

interface CustomSelectProps {
  modelValue?: Value | null;
  options: readonly CustomSelectOption<Value>[];
  placeholder?: string;
  displayText?: string;
  title?: string;
  /** 触发器的悬停提示，由共享提示服务绘制并取代原生 title；也作为无 triggerAriaLabel 时的可访问名称。 */
  triggerTooltip?: string;
  triggerAriaLabel?: string;
  semanticRole?: CustomSelectSemanticRole;
  manualMode?: boolean;
  fontSize?: string;
  minWidth?: string;
  optionsMaxHeight?: string;
  optionsOverflow?: string;
  optionLabelOverflow?: CustomSelectOptionLabelOverflow;
  showOptionLabelTooltip?: boolean;
  showSelectedCheckmark?: boolean;
  /**
   * 面板在触发器上方还是下方：内联面板照此摆放；Portal 面板以它为首选，放不下翻到另一侧，入场按实际落点；
   * 手动模式由外层容器定位，这里不起作用。
   */
  optionsMotionDirection?: CustomSelectOptionsMotionDirection;
  /** 面板与触发器的距离，默认 4（带边框的选择框）；工具条与底栏上的按钮式菜单传 8。 */
  optionsGap?: number;
  /**
   * 面板左沿对齐触发器（默认）还是右沿对齐；入场从对应的角长出来。放在行尾、往左展开的图标菜单传 end，
   * 不要在调用方 CSS 里写 right: 0 自己挪，那样动效原点仍在左角。手动模式由外层容器定位，这里不起作用。
   */
  optionsAlign?: CustomSelectOptionsAlign;
  variant?: CustomSelectVariant;
  disabled?: boolean;
  bordered?: boolean;
  /** 不显示下拉箭头，例如只放一个图标的紧凑触发器。 */
  hideArrow?: boolean;
  externalTriggerRef?: DropdownElementReference;
  enableKeyboardNav?: boolean;
  /**
   * 在菜单顶部放一个搜索框，按选项文字和 keywords 筛选一级选项。打开菜单时焦点进搜索框，
   * 上下方向键移动高亮、Enter 选中高亮项；只有下面的列表滚动。用于选项多到需要找的菜单，手动模式与 panel 插槽不支持。
   */
  searchable?: boolean;
  /** 搜索框占位文字，也是它的可访问名称；不传时为“搜索”。 */
  searchPlaceholder?: string;
  usePortalToBody?: boolean;
  onSelect?: ((value: Value) => void) | null;
  parentIsOpen?: boolean;
  /** 面板打开或挂载（manualMode）时是否自动把 DOM 焦点移入首项；编辑器内联补全（如 SlashMenu）需保持焦点在正文，应设为 false。 */
  autoFocusOption?: boolean;
  /**
   * 关闭或选择后是否将焦点归还给触发器；默认 true。选项动作已把焦点移到菜单之外（改名框、弹出的输入框）时本来就不归还；
   * 接管焦点晚于菜单收起的场景（块操作菜单由编辑器下一帧才聚焦）设为 false。
   */
  restoreFocusOnClose?: boolean;
  classNames?: CustomSelectClassNames;
}

const props = withDefaults(defineProps<CustomSelectProps>(), {
  modelValue: null,
  placeholder: '',
  title: '',
  triggerTooltip: '',
  triggerAriaLabel: '',
  semanticRole: 'listbox',
  manualMode: false,
  fontSize: '13px',
  minWidth: '100%',
  optionsMaxHeight: '',
  optionsOverflow: '',
  optionLabelOverflow: 'visible',
  showOptionLabelTooltip: true,
  showSelectedCheckmark: false,
  optionsMotionDirection: 'down',
  optionsGap: 4,
  optionsAlign: 'start',
  variant: 'default',
  disabled: false,
  bordered: true,
  hideArrow: false,
  externalTriggerRef: null,
  enableKeyboardNav: false,
  searchable: false,
  searchPlaceholder: '',
  // 菜单默认挂到 body：表单、弹窗和滚动容器里的选择器不会被祖先 overflow 裁切；
  // 需要原位布局的调用方显式传 false。
  usePortalToBody: true,
  onSelect: null,
  parentIsOpen: true,
  autoFocusOption: true,
  restoreFocusOnClose: true,
  classNames: () => ({}),
});

const emit = defineEmits<{
  'update:modelValue': [value: Value];
  close: [];
  'inline-number-confirm': [payload: CustomSelectInlineNumberConfirm<Value>];
}>();
const { sharedComponentMessage } = useSharedComponentLocalization();

// 插槽：用于支持完全自定义的面板内容（例如颜色选择器面板）
const slots = useSlots();
const hasPanelSlot = computed(() => !!slots.panel);
const selectInstanceId = useId();
const optionsPanelId = `${selectInstanceId}-options`;
const submenuPanelId = `${selectInstanceId}-submenu`;
const nestedSubmenuPanelId = `${selectInstanceId}-nested-submenu`;
const optionsListId = `${selectInstanceId}-list`;
const optionIdPrefix = `${selectInstanceId}-option`;

// Refs
const selectRef = ref<HTMLElement | null>(null);
const optionsRef = ref<HTMLElement | null>(null);
const submenuRef = ref<HTMLElement | null>(null);
const nestedSubmenuRef = ref<HTMLElement | null>(null);
const searchInputRef = ref<InstanceType<typeof CustomTextInput> | null>(null);

const searchQuery = ref('');
const visibleOptions = computed(() => (
  props.searchable ? filterSelectOptions(props.options, searchQuery.value) : props.options
));
// 面板自身是否就是选项列表：自定义面板没有列表，带搜索时列表在面板里单独一层。
const panelHoldsOptionList = computed(() => !hasPanelSlot.value && !props.searchable);
// 高亮项导航只在创建时决定：编辑器补全菜单和带搜索的菜单焦点都不在选项上，由高亮表示键盘位置。
const highlightNavigation = props.enableKeyboardNav || props.searchable;
// 通过 getter 暴露只读 prop，保留泛型字段的准确类型，也不会向 props 写回。
const externalTriggerRefProp = toRef(() => props.externalTriggerRef);

// 使用下拉框核心逻辑
const { isOpen, toggle, close } = useDropdown({
  manualMode: props.manualMode,
  containerRef: selectRef,
  externalTriggerRef: externalTriggerRefProp,
  dropdownRef: optionsRef,
  additionalContentRefs: [submenuRef, nestedSubmenuRef],
  onClose: () => emit('close'),
});

// 手动模式由父组件控制可见性；自动模式使用组件内部状态。
const computedIsOpen = computed(() => (props.manualMode ? true : isOpen.value));

// 使用子菜单逻辑
const {
  hoveredOptionWithChildren,
  submenuPosition,
  handleOptionHover: submenuHandleOptionHover,
  openSubmenu,
  handleMainMenuLeave,
  keepSubmenuOpen,
  closeSubmenu,
  forceCloseSubmenu,
  syncOption: syncSubmenuOption,
} = useSubmenu<Value>({
  optionsRef,
  submenuRef,
});

const {
  hoveredOptionWithChildren: nestedHoveredOptionWithChildren,
  submenuPosition: nestedSubmenuPosition,
  handleOptionHover: nestedSubmenuHandleOptionHover,
  openSubmenu: openNestedSubmenu,
  repositionSubmenu: repositionNestedSubmenu,
  handleMainMenuLeave: handleNestedMenuLeave,
  keepSubmenuOpen: keepNestedSubmenuOpen,
  forceCloseSubmenu: forceCloseNestedSubmenu,
  syncOption: syncNestedSubmenuOption,
} = useSubmenu<Value>({
  optionsRef: submenuRef,
  submenuRef: nestedSubmenuRef,
});

// Portal 只负责把同一个面板移到 body，定位规则独立于菜单渲染与选择逻辑。
const isPortalMode = computed(() => !props.manualMode && props.usePortalToBody);
const { optionsPanelStyle } = useDropdownPanelPosition({
  isPortalMode,
  manualMode: props.manualMode,
  motionDirection: toRef(() => props.optionsMotionDirection),
  gap: toRef(() => props.optionsGap),
  align: toRef(() => props.optionsAlign),
  isOpen: computedIsOpen,
  selectRef,
  optionsRef,
  minWidth: toRef(() => props.minWidth),
  optionsMaxHeight: toRef(() => props.optionsMaxHeight),
  optionsOverflow: toRef(() => props.optionsOverflow),
});

const {
  focusCurrentOption,
  focusCurrentSubmenuOption,
  focusCurrentNestedSubmenuOption,
  handleOptionsKeydown,
  handleSubmenuKeydown,
  handleNestedSubmenuKeydown,
  openFromKeyboard,
  restoreTriggerFocus,
  returnFocusToTriggerBeforeAction,
} = useSelectFocusNavigation({
  manualMode: toRef(() => props.manualMode),
  disabled: toRef(() => props.disabled),
  isOpen: computedIsOpen,
  selectRef,
  optionsRef,
  submenuRef,
  nestedSubmenuRef,
  externalTriggerRef: externalTriggerRefProp,
  restoreFocusOnClose: toRef(() => props.restoreFocusOnClose),
  portalPanel: isPortalMode,
  optionsPanelId,
  submenuPanelId,
  nestedSubmenuPanelId,
  toggle,
  close,
  closeSubmenu,
  closeNestedSubmenu: forceCloseNestedSubmenu,
  focusOnOpen: () => focusOpenedPanel(),
});

// 菜单开着时 Escape 只关菜单，不会连同它所在的弹窗一起关掉；焦点在触发器上也算。
useEscapeLayer({
  active: isOpen,
  onEscape: (event) => {
    event.preventDefault();
    forceCloseNestedSubmenu();
    forceCloseSubmenu();
    close();
    restoreTriggerFocus();
  },
});

const submenuKeyboardActive = ref(false);
const activeSubmenuOptions = computed<readonly CustomSelectOption<Value>[]>(() => (
  hoveredOptionWithChildren.value?.children ?? []
));

const {
  selectedIndex: submenuSelectedIndex,
  onKeyDown: submenuOnKeyDown,
  updateSelectedIndex: updateSubmenuSelectedIndex,
  resetSelectedIndex: resetSubmenuSelectedIndex,
} = useKeyboardNavigation({
  options: activeSubmenuOptions,
  optionsRef: submenuRef,
  onSelect: selectOption,
  enabled: highlightNavigation,
  acceptTab: props.enableKeyboardNav && !props.searchable,
});

function openSubmenuForKeyboard(option: CustomSelectOption<Value>): boolean {
  if (option.disabled || !option.children?.length || !optionsRef.value) return false;
  const anchorEl = optionsRef.value.querySelector('.select-option.linnya-ui-is-keyboard-selected');
  if (!(anchorEl instanceof HTMLElement)) return false;
  submenuKeyboardActive.value = true;
  void openSubmenu(option, anchorEl);
  resetSubmenuSelectedIndex();
  return true;
}

// 使用键盘导航逻辑
const {
  selectedIndex,
  onKeyDown: mainOnKeyDown,
  updateSelectedIndex,
  resetSelectedIndex,
} = useKeyboardNavigation({
  // 中文说明：以 ref 形式传入当前显示的选项，确保选项更新（例如 SlashMenu 输入 query 过滤、搜索框筛选）时
  // 键盘导航能拿到最新 options，而不是初始快照。筛选后高亮回到第一项。
  options: visibleOptions,
  optionsRef,
  onSelect: selectOption,
  enabled: highlightNavigation,
  acceptTab: props.enableKeyboardNav && !props.searchable,
  onOpenSubmenu: openSubmenuForKeyboard,
  onNavigate: () => {
    submenuKeyboardActive.value = false;
    forceCloseSubmenu();
  },
});

function onKeyDown(input: { readonly event: KeyboardEvent }): boolean {
  if (input.event.isComposing) return false;
  if (submenuKeyboardActive.value && hoveredOptionWithChildren.value?.children?.length) {
    if (input.event.key === 'ArrowLeft') {
      input.event.preventDefault();
      submenuKeyboardActive.value = false;
      forceCloseSubmenu();
      return true;
    }
    return submenuOnKeyDown(input);
  }
  return mainOnKeyDown(input);
}

const resolvedSearchPlaceholder = computed(() => (
  props.searchPlaceholder || sharedComponentMessage('shared.customSelect.searchPlaceholder')
));
const activeOptionId = computed(() => (
  selectedIndex.value >= 0 ? `${optionIdPrefix}-${selectedIndex.value}` : undefined
));

/** 菜单打开后焦点的落点：带搜索时进搜索框、高亮当前值并滚到看得见；否则聚焦选中项或首项。 */
function focusOpenedPanel(): void {
  if (!props.searchable) {
    focusCurrentOption();
    return;
  }
  const selectedIndexInList = visibleOptions.value.findIndex(option => (
    !option.isGroup && !option.isSeparator && !option.disabled && option.value === props.modelValue
  ));
  if (selectedIndexInList >= 0) updateSelectedIndex(selectedIndexInList);
  else resetSelectedIndex();
  searchInputRef.value?.focus();
  void nextTick(() => {
    optionsRef.value
      ?.querySelector('.select-option.linnya-ui-is-keyboard-selected')
      ?.scrollIntoView({ block: 'nearest' });
  });
}

function handleSearchKeydown(event: KeyboardEvent): void {
  // 输入法组字时，方向键和回车用来挑候选词、上屏，不能移动高亮或选中选项。
  if (event.isComposing) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter') {
    // 焦点留在搜索框，方向键只移动高亮。不冒泡给面板，否则面板会把真实焦点搬到选项上；
    // 回车也不能冒泡出去提交外层表单或弹窗，没有命中项时同样吞掉。
    event.stopPropagation();
    if (!onKeyDown({ event })) event.preventDefault();
    return;
  }
  // Home / End 在输入框里移动光标，不让面板拿去跳到首尾项。
  if (event.key === 'Home' || event.key === 'End') event.stopPropagation();
}

const resolvedPlaceholder = computed(() => (
  props.placeholder || sharedComponentMessage('shared.customSelect.placeholder')
));
const resolvedTitle = computed(() => (
  props.title || sharedComponentMessage('shared.customSelect.title')
));

const selectedOption = computed(() => findSelectedOption(props.options, props.modelValue));

const displayValue = computed(() => (
  props.displayText ?? (selectedOption.value ? selectedOption.value.text : resolvedPlaceholder.value)
));

// 只在提供 triggerTooltip 时用共享提示；服务按持有者计数，没有提示的选择框不受影响。
useHoverTooltipService();
const triggerTooltipAttributes = computed(() => hoverTooltipAttributes(props.triggerTooltip));

// 计算按钮的 title
const triggerTitle = computed(() => {
  return selectedOption.value
    ? `${resolvedTitle.value}: ${selectedOption.value.text}`
    : resolvedTitle.value;
});

// 切换下拉框显示
const toggleDropdown = () => {
  if (!props.manualMode && !props.disabled) {
    toggle();
  }
};

// 选择选项
function selectOption(option: CustomSelectOption<Value>) {
  // 确保选择的不是组标题、分隔符或禁用项
  if (option.isGroup || option.isSeparator || option.disabled) {
    return;
  }
  
  // 如果选项有子菜单，点击它时不关闭菜单；allowDirectSelect 为 true 时仍可选中父项本身
  if (option.children && option.children.length > 0 && !option.allowDirectSelect) {
    return;
  }
  // 行内数字输入项（如“插入 N 行/列”）：
  // - 支持按 Enter 提交
  // - 也支持直接点击整行提交（与原版菜单交互更接近）
  if (option.inlineNumberInput && option.inlineNumberInput.enabled) {
    confirmInlineNumber(option);
    return;
  }

  // 可选择项必须拥有明确值；组标题、分隔符和纯面板项不能泄漏 undefined。
  if (option.value === undefined || option.value === null) return;

  // 连续勾选：菜单和焦点都留在原处，不走下面的收起流程。
  if (option.keepOpen) {
    if (typeof props.onSelect === 'function') props.onSelect(option.value);
    emit('update:modelValue', option.value);
    return;
  }

  // 选择选项时，立即清理子菜单
  forceCloseNestedSubmenu();
  forceCloseSubmenu();

  // 先让触发器拿回焦点，再执行选项动作；见 returnFocusToTriggerBeforeAction。
  returnFocusToTriggerBeforeAction();

  // 直接回调（如果提供）
  if (typeof props.onSelect === 'function') {
    props.onSelect(option.value);
  }

  emit('update:modelValue', option.value);

  if (props.manualMode) {
    window.setTimeout(() => {
      emit('close');
      restoreTriggerFocus();
    }, 0);
  } else {
    close();
    restoreTriggerFocus();
  }
}

/** 带 children 的父项由 hover、右方向键和 Enter/Space 共同打开，不产生伪选择值。 */
function activateOption(option: CustomSelectOption<Value>, event: MouseEvent) {
  if (option.children?.length && !option.allowDirectSelect && !option.disabled) {
    void openSubmenu(option, event.currentTarget, focusCurrentSubmenuOption);
    return;
  }
  selectOption(option);
}

function activateSubmenuOption(option: CustomSelectOption<Value>, event: MouseEvent) {
  if (option.children?.length && !option.allowDirectSelect && !option.disabled) {
    void openNestedSubmenu(option, event.currentTarget, focusCurrentNestedSubmenuOption);
    return;
  }
  selectOption(option);
}

const handleOptionHover = (option: CustomSelectOption<Value>, event: MouseEvent) => {
  if (option.disabled) {
    forceCloseSubmenu();
    return;
  }
  submenuHandleOptionHover(option, event);
};

// 鼠标真的移动时才接管键盘高亮；为什么不看 mouseenter 见 CustomSelectOptionList 的 point 事件。
const handleOptionPoint = (option: CustomSelectOption<Value>, index: number) => {
  if (!option.disabled) {
    submenuKeyboardActive.value = false;
    updateSelectedIndex(index);
  }
};

const handleSubmenuOptionPoint = (option: CustomSelectOption<Value>, index: number) => {
  if (!option.disabled && highlightNavigation) {
    submenuKeyboardActive.value = true;
    updateSubmenuSelectedIndex(index);
  }
};

const handleOptionSubmenuOpen = (option: CustomSelectOption<Value>, event: KeyboardEvent) => {
  if (option.disabled || !option.children?.length) return;
  event.preventDefault();
  void openSubmenu(option, event.currentTarget, focusCurrentSubmenuOption);
};

const handleNestedOptionHover = (option: CustomSelectOption<Value>, event: MouseEvent) => {
  if (option.disabled) {
    forceCloseNestedSubmenu();
    return;
  }
  nestedSubmenuHandleOptionHover(option, event);
};

const handleNestedOptionSubmenuOpen = (option: CustomSelectOption<Value>, event: KeyboardEvent) => {
  if (option.disabled || !option.children?.length) return;
  event.preventDefault();
  void openNestedSubmenu(option, event.currentTarget, focusCurrentNestedSubmenuOption);
};

const handleNestedSubmenuEnter = () => {
  keepSubmenuOpen();
  keepNestedSubmenuOpen();
};

const handleNestedSubmenuLeave = () => {
  handleNestedMenuLeave();
  handleMainMenuLeave();
};

/**
 * 更新行内数字输入值（直接通过子组件 v-model 触发）。
 */
function updateInlineNumberValueDirect(
  option: CustomSelectOption<Value>,
  value: string | number | null,
) {
  if (!option.inlineNumberInput) {
    return;
  }
  option.inlineNumberInput.value = String(value);
}

/**
 * 中文说明：菜单里的微调按钮只应该修改数值，不应该冒泡成“点击整行后立即提交”。
 * 这里直接在菜单层完成步进与钳制，保持交互闭环。
 */
function adjustInlineNumber(option: CustomSelectOption<Value>, delta: number) {
  if (!option.inlineNumberInput || option.disabled) {
    return;
  }

  const nextValue = adjustInlineNumberValue(option.inlineNumberInput, delta);
  option.inlineNumberInput.value = String(nextValue);
}

/**
 * 提交行内数字输入值（按 Enter 触发）。
 */
function confirmInlineNumber(option: CustomSelectOption<Value>) {
  if (!option.inlineNumberInput || option.disabled) {
    return;
  }
  const normalizedValue = normalizeInlineNumberValue(option.inlineNumberInput);
  option.inlineNumberInput.value = String(normalizedValue);
  emit('inline-number-confirm', {
    value: normalizedValue,
    optionValue: option.value,
  });
  emit('close');
}

// 监听 isOpen 变化，关闭时清理子菜单
watch(computedIsOpen, (newValue, oldValue) => {
  // 每次打开都从完整列表开始。放在打开时清空：关闭时清空会让列表在退场动画里突然变回全长。
  if (newValue && !oldValue) searchQuery.value = '';
  // 带搜索的菜单打开时就开始加载拼音读音表，用户开始输入时通常已就绪；没就绪时筛选结果会在加载完成后自动补上。
  if (newValue && !oldValue && props.searchable) void loadSearchPinyin();
  if (newValue && !oldValue && !props.manualMode && props.autoFocusOption) {
    void nextTick(focusOpenedPanel);
  }
  if (oldValue && !newValue) {
    forceCloseNestedSubmenu();
    forceCloseSubmenu();
  }
}, { flush: 'sync' });

watch(hoveredOptionWithChildren, (next, previous) => {
  // 同一父项换上新的选项对象（见下）不算切换父项，二级子菜单保留。
  if (isSameOption(next, previous)) return;
  forceCloseNestedSubmenu();
  if (!next) submenuKeyboardActive.value = false;
}, { flush: 'sync' });

// 展开的子菜单记的是打开那一刻的父项。菜单开着时调用方换了 options（例如刚勾了一项），
// 要按 value 换成新的父项，否则子菜单里的勾选和文字停在旧值。
watch(() => props.options, (options) => {
  syncSubmenuOption(options);
  syncNestedSubmenuOption(hoveredOptionWithChildren.value?.children ?? []);
  // 键盘导航在选项换批时把高亮退回第一项（搜索筛选需要）；子菜单还展开着时，高亮留在它的父项上。
  const expanded = hoveredOptionWithChildren.value;
  if (expanded) updateSelectedIndex(visibleOptions.value.indexOf(expanded));
});

// 筛选换了一批选项（例如 @ 菜单继续输入）时，高亮回到第一项，子菜单跟着收起；
// 只是勾选状态变了、选项还是那些时，子菜单由上面的同步保留。
watch(visibleOptions, (next, previous) => {
  if (!highlightNavigation) return;
  if (next.length === previous.length && next.every((option, index) => option.value === previous[index]?.value)) return;
  submenuKeyboardActive.value = false;
  forceCloseSubmenu();
});

// 一级位置提交后，再更新二级锚点，避免读取仍在旧位置的父列表。
watch(submenuPosition, repositionNestedSubmenu, { flush: 'post' });

// 监听父组件的打开状态，在 manualMode 下同步关闭子菜单
watch(() => props.parentIsOpen, (newValue) => {
  if (!props.manualMode) return;
  if (newValue) {
    if (props.autoFocusOption) void nextTick(focusCurrentOption);
  } else {
    forceCloseNestedSubmenu();
    forceCloseSubmenu();
  }
}, { flush: 'sync', immediate: true });

// 暴露键盘导航方法
defineExpose({
  onKeyDown,
});
</script>
