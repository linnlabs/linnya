<!--
 * 选一个 Agent 的名单：写评论时 @ 弹出的，和“交给 Agent 处理 N 条”点开的是同一份。
 *
 * 写评论时焦点一直留在输入框里，由输入框转发按键（onKeyDown）；按钮点开时焦点进菜单，按菜单的键盘规则走。
-->
<template>
  <Teleport to="body">
    <DropdownTransition leave-only>
      <!-- 按下时不取得焦点：输入框里的光标留在原处，选完接着写。点击不往外传，外层的弹出卡片不会当成点了外面。 -->
      <div
        v-if="open"
        :id="menuId"
        ref="menuRef"
        class="comment-agent-menu__portal"
        :style="layerStyle"
        @mousedown.prevent
        @click.stop
      >
        <CustomSelect
          ref="selectRef"
          :model-value="null"
          :options="options"
          manual-mode
          :parent-is-open="open"
          :semantic-role="takeFocus ? 'menu' : 'listbox'"
          :external-trigger-ref="takeFocus ? anchor : null"
          enable-keyboard-nav
          :auto-focus-option="takeFocus"
          options-max-height="240px"
          options-overflow="auto"
          option-label-overflow="ellipsis"
          :trigger-aria-label="message('comments.agent.menuAriaLabel')"
          :on-select="select"
          @close="emit('close')"
        />
      </div>
    </DropdownTransition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, markRaw, ref } from 'vue';
import {
  CustomSelect,
  DropdownTransition,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { LinnyaIcon } from '@linnya/renderer-ui/icons';
import type { CommentAgentChoice } from '../definitions/commentAgents';
import { useCommentsMessages } from '../locales/commentMessages';

const props = withDefaults(
  defineProps<{
    readonly menuId: string;
    readonly open: boolean;
    readonly anchor: HTMLElement | null;
    readonly choices: readonly CommentAgentChoice[];
    readonly side?: 'top' | 'bottom';
    /** 由按钮点开时为真，焦点进菜单、关闭后还给按钮。 */
    readonly takeFocus?: boolean;
  }>(),
  { side: 'bottom', takeFocus: false },
);

const emit = defineEmits<{
  select: [agentId: string];
  close: [];
}>();

const { message } = useCommentsMessages();
const menuRef = ref<HTMLElement | null>(null);
const selectRef = ref<{ onKeyDown: (input: { readonly event: KeyboardEvent }) => boolean } | null>(null);

const { style } = useAnchoredPosition({
  anchor: () => props.anchor,
  floating: menuRef,
  open: () => props.open,
  placement: () => ({ side: props.side, align: 'start', gap: 6, matchAnchorWidth: true }),
});
const layerStyle = computed(() => ({ ...style.value, zIndex: rendererUiOverlayLayer('portalMenu') }));

const agentIcon = markRaw(LinnyaIcon);
const options = computed<CustomSelectOption<string>[]>(() => props.choices.map(({ agentId, name, isDefault }) => ({
  value: agentId,
  text: name,
  iconComponent: agentIcon,
  ...(isDefault ? { shortcut: message('comments.agent.menuDefault') } : {}),
})));

function select(agentId: string): void {
  emit('select', agentId);
}

/** 焦点在输入框时由输入框转发：↑↓ 移动，回车和 Tab 选中。处理了返回 true。 */
function onKeyDown(event: KeyboardEvent): boolean {
  if (event.key !== 'Tab') return selectRef.value?.onKeyDown({ event }) ?? false;
  if (event.shiftKey) return false;
  event.preventDefault();
  return selectRef.value?.onKeyDown({ event: new KeyboardEvent('keydown', { key: 'Enter' }) }) ?? false;
}

defineExpose({ onKeyDown });
</script>
