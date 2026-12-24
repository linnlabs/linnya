<!-- apps/renderer/domains/workspace/ui/sidebar/file-tree/TreeItem.vue -->
<template>
  <!--
    整行是 treeitem：树里只有停靠点那一行 tabindex=0，其余 -1（roving tabindex）。
    整棵树拍平成一列，只挂载可视范围附近的行；层级与位置用 aria-level / aria-setsize / aria-posinset 告诉读屏。
  -->
  <div 
    ref="rowElement"
    class="tree-item"
    role="treeitem"
    :data-node-id="node.id"
    :tabindex="keyboard.rovingNodeId.value === node.id ? 0 : -1"
    :aria-label="nodeDisplayName"
    :aria-level="node.depth + 1"
    :aria-setsize="setSize"
    :aria-posinset="position"
    :aria-expanded="node.type === 'folder' ? node.isExpanded : undefined"
    :aria-selected="selectionStore.selectedNodeIds.has(node.id)"
    :style="{ '--node-depth': node.depth, top: `${top}px` }"
    :class="{ 
      'is-nested': node.depth > 0,
      'active-file': isActiveFile, 
      'is-renaming': isRenaming, 
      'drag-over': isDragOver,
      'dragging': isDragging,
      'is-more-menu-open': isMoreMenuOpen
    }"
    :draggable="!isRenaming && !node.isVirtual"
    @focus="keyboard.noteFocused(node.id)"
    @keydown="handleRowKeydown"
    @click="handleItemClick"
    @contextmenu.prevent="handleContextMenu"
    @dragstart="handleDragStart"
    @dragend="handleDragEnd"
    @dragover.prevent="handleDragOver"
    @dragleave="handleDragLeave"
    @drop.prevent="handleDrop"
  >
    <div 
      class="workspace-sidebar-row tree-item-content"
      :class="{ 'is-active': isActiveFile }"
    >
      <span class="expand-icon" @click.stop="toggleExpansion" v-if="node.type === 'folder'">
        <ChevronIcon :direction="node.isExpanded ? 'down' : 'right'" class="svg-icon" />
      </span>
      
      <span class="workspace-sidebar-row-icon item-icon">
        <component :is="nodeIconComponent" class="svg-icon" :class="nodeIconClass" />
      </span>
      
      <span v-show="!isRenaming" class="workspace-sidebar-row-label item-name">
        <MiddleTruncateText :text="nodeDisplayName" />
      </span>
      
      <!-- 新建文件的 New 标签：独立于文件名，避免被截断 -->
      <span
        v-if="isNewNode && node.type !== 'folder'"
        class="new-badge"
      >
        {{ workspaceMessage('workspace.sidebar.fileTree.newBadge') }}
      </span>

      <!-- 挂载即聚焦并全选；从右键或 More 菜单打开时，菜单收起也不会把焦点抢回去。 -->
      <InlineTextInput
        v-if="isRenaming"
        v-model="renameValue"
        @commit="commitRename"
        @cancel="cancelRename"
      />

      <!--
        右侧 More 菜单：悬停或键盘聚焦本行时出现（显隐写在 TreeItem.css），点击后打开与右键一致的上下文菜单。
        按钮不进 Tab 顺序：键盘在行上按 Shift+F10 或菜单键打开同一个菜单，Tab 一次就离开整棵树。
      -->
      <span class="workspace-sidebar-row-actions item-actions">
        <IconButton
          :label="workspaceMessage('workspace.sidebar.fileTree.moreOptions')"
          class="more-button"
          v-show="!isRenaming && moreMenuOptions.length > 0"
          ref="moreButton"
          tabindex="-1"
          draggable="false"
          @click.stop="toggleMoreMenu"
          @mousedown.stop.prevent
          @dragstart.stop.prevent
        >
          <MoreIcon direction="horizontal" />
        </IconButton>
      </span>

      <!-- More 下拉菜单：菜单表面挂载时自己播入场，外层只补共享退场；退场播完再卸掉 Teleport，平时每行不背这层壳。 -->
      <Teleport v-if="moreMenuPresence.retained.value" to="body">
        <DropdownTransition leave-only @after-leave="moreMenuPresence.onAfterLeave">
          <div
            v-if="moreMenuPresence.visible.value"
            ref="dropdownRef"
            class="tree-item-menu-wrapper"
            :style="dropdownStyle"
          >
            <CustomSelect
              :model-value="null"
              :options="moreMenuOptions"
              :manual-mode="true"
              :parent-is-open="isMoreMenuOpen"
              semantic-role="menu"
              variant="minimal"
              :bordered="false"
              :external-trigger-ref="moreButtonRef"
              :restore-focus-on-close="false"
              @update:model-value="handleMoreMenuSelect"
              @close="handleMoreMenuClosed"
            />
          </div>
        </DropdownTransition>
      </Teleport>

    </div>
  </div>
</template>

<script setup>
import { computed, ref, nextTick, onMounted, onUnmounted, watch, inject } from 'vue';
// import TreeItem from './TreeItem.vue'; 
import { useWorkspaceSelectionStore } from '../../../store/index.js';
import { useWorkspaceTree} from '../../../tree';
import { useNotificationStore } from '@/app/notification';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { DocumentIcon } from '@linnya/renderer-ui/icons';
import { FolderIcon } from '@linnya/renderer-ui/icons';
import { ImageIcon } from '@linnya/renderer-ui/icons';
import { MoreIcon } from '@linnya/renderer-ui/icons';
import { DocumentErrorIcon } from '@linnya/renderer-ui/icons';
import { CustomSelect, DropdownTransition, IconButton, InlineTextInput, useAnchoredPosition, useModalPresence, MiddleTruncateText } from '@linnya/renderer-ui';
import { useTreeItemDragDrop } from '../composables/useTreeItemDragDrop.js';
import { getNodeMenuOptions } from '../composables/useContextMenu.js';
import { useDocumentTypeAvailabilityByNodeType, useRendererPluginEntriesSyncPending } from '@/app/plugins/composables';
import { useWorkspaceLocalization } from '../../useWorkspaceLocalization';
import { resolveWorkspaceOperationError } from '../../../functions/resolveWorkspaceOperationFailure';
import { resolveWorkspaceNodeRename } from '../../../features/tree-node-mutations/functions/resolveWorkspaceNodeRename';
import { resolveWorkspaceNodeDisplayName } from '../../../functions/resolveWorkspaceNodeDisplayName';
import { useFileTreeKeyboardItem } from '../composables/useFileTreeKeyboard';

// ++ 新增：定义 emit ++
const emit = defineEmits(['item-click']);

// Define the props expected by this component
const props = defineProps({
  node: {
    type: Object, // Should match the TreeNode structure
    required: true,
  },
  /** 在同级里的序号（从 1 起）与同级个数，供 aria-posinset / aria-setsize。 */
  position: {
    type: Number,
    required: true,
  },
  setSize: {
    type: Number,
    required: true,
  },
  /** 拖到这一行上时由哪个目录接收；null 表示交给项目根目录。 */
  dropFolder: {
    type: Object,
    default: null,
  },
  /** 在整棵树里的纵向位置。 */
  top: {
    type: Number,
    required: true,
  },
});

// Get Store instance
const treeStore = useWorkspaceTree();
const selectionStore = useWorkspaceSelectionStore();
const notificationStore = useNotificationStore();
const { workspaceMessage } = useWorkspaceLocalization();
const keyboard = useFileTreeKeyboardItem();
const rowElement = ref(null);

// +++ 从父组件获取显示上下文菜单的方法 +++
const showContextMenu = inject('showContextMenu', null);
// 中文说明：More 菜单 action 分发统一由 app 侧边栏组合面提供（与右键菜单共用同一套逻辑）
const workspaceHandleMenuSelect = inject('workspaceHandleMenuSelect', null);

// --- State for Renaming --- 
const isRenaming = ref(false);
const renameValue = ref('');
const isSubmittingRename = ref(false);
const isConfirmingRename = ref(false); // 新增：防止重复调用 confirmRename

// More 下拉菜单：按钮锚点定位 + Teleport + 共享过渡
const isMoreMenuOpen = ref(false);
const moreMenuPresence = useModalPresence(() => (isMoreMenuOpen.value ? true : null));
const menuTarget = ref(null);
const moreButton = ref(null);
const moreButtonRef = computed(() => moreButton.value?.element ?? null);
const dropdownRef = ref(null);
const { style: dropdownStyle } = useAnchoredPosition({
    anchor: moreButtonRef,
    floating: dropdownRef,
    open: isMoreMenuOpen,
});

// 菜单选项：与右键菜单共用同一数据源，避免两套定义分叉
const moreMenuOptions = computed(() => {
  return getNodeMenuOptions(menuTarget.value ?? props.node, { surface: 'more' });
});

const nodeDisplayName = computed(() => (
  resolveWorkspaceNodeDisplayName(props.node, workspaceMessage('workspace.sidebar.node.fallbackName'))
));

const documentTypeAvailability = useDocumentTypeAvailabilityByNodeType(
  computed(() => String(props.node.type)),
);
const displayDocumentType = computed(() => {
  const availability = documentTypeAvailability.value;
  if (availability.state === 'enabled') return availability.documentType;
  // 中文说明：插件已安装但停用时，文件仍属于该插件的文档类型；
  // 图标展示继续使用插件贡献的文件类型图标，打开动作再提示“插件已停用”。
  if (availability.state === 'disabled' && availability.documentType) return availability.documentType;
  return null;
});
const isKnownNonDocumentNode = computed(() => (
  props.node.type === 'folder'
    || props.node.type === 'asset_image'
    || props.node.type === 'asset_file'
));
const rendererPluginEntriesSyncPending = useRendererPluginEntriesSyncPending();
// 中文说明：插件入口同步结束前（启动时后端插件状态都可能还没读到），认不出的类型先按普通文档显示，
// 同步结束仍认不出才显示“不支持”，避免每次启动插件文档先闪一下错误图标。
// 'loading'（插件已启用、入口还在同步）同理不算不支持。
const isUnsupportedDocumentNode = computed(() => (
  (documentTypeAvailability.value.state === 'disabled' && !documentTypeAvailability.value.documentType)
    || documentTypeAvailability.value.state === 'missing'
    || documentTypeAvailability.value.state === 'load-failed'
    || (
      documentTypeAvailability.value.state === 'unknown'
      && !isKnownNonDocumentNode.value
      && !rendererPluginEntriesSyncPending.value
    )
));
const nodeIconComponent = computed(() => {
  if (props.node.type === 'folder') return FolderIcon;
  if (props.node.type === 'asset_image') return ImageIcon;
  if (isUnsupportedDocumentNode.value) return DocumentErrorIcon;
  return displayDocumentType.value?.iconComponent ?? DocumentIcon;
});
const nodeIconClass = computed(() => {
  if (props.node.type === 'folder') return 'folder-icon';
  if (isUnsupportedDocumentNode.value) return 'unsupported-document-icon';
  return displayDocumentType.value?.iconClass ?? 'file-icon';
});

// 中文说明：
// - TreeItem 不应维护第二套菜单逻辑（否则 More 菜单与右键菜单容易出现行为分叉）
// - 这里仅负责 UI 展示，具体 action 由 app 侧边栏组合面的 useContextMenu 统一处理

// --- 拖放逻辑（使用 Composable） ---
const {
  isDragging,
  isDragOver,
  handleDragStart,
  handleDragEnd,
  handleDragOver,
  handleDragLeave,
  handleDrop,
} = useTreeItemDragDrop(props, isRenaming, notificationStore);

// Logic for expansion
const toggleExpansion = () => {
  if (props.node.type === 'folder') {
    treeStore.toggleExpand(props.node.id);
  }
};

// Add computed property for active/selected state check
const isActiveFile = computed(() => {
  if (!selectionStore.selectedNodeIds.has(props.node.id)) return false;
  if (documentTypeAvailability.value.state === 'unknown' && !isKnownNonDocumentNode.value) {
    return false;
  }
  return documentTypeAvailability.value.state !== 'disabled'
    && documentTypeAvailability.value.state !== 'missing';
});

// 新增：计算当前节点是否为「新建」节点，用于在文件名右侧显示 New 标签
const isNewNode = computed(() => {
  // 文件夹不显示 New 标签
  if (props.node.type === 'folder') {
    return false;
  }
  // workspace 树 Store 提供的 isNodeNew 方法
  if (typeof treeStore.isNodeNew === 'function') {
    return treeStore.isNodeNew(props.node.id);
  }
  return false;
});

// Main click handler
const handleItemClick = (event) => { // Accept the full event object
    // Prevent click action when renaming
    if (isRenaming.value) return;

    // 如果是新建文件，首次点击时清除 New 标记
    if (isNewNode.value && props.node.type !== 'folder') {
      if (typeof treeStore.clearNodeNewFlag === 'function') {
        treeStore.clearNodeNewFlag(props.node.id);
      }
    }

    // Emit the node and the original event
    emit('item-click', { node: props.node, event });
};

// +++ Add context menu handler +++
const handleContextMenu = (event) => {
    // Prevent default browser context menu
    event.preventDefault(); 
    console.log(`[TreeItem] Custom context menu requested for: ${props.node.name}`);
    if (showContextMenu) {
        showContextMenu(event, props.node);
    } else {
        console.error('[TreeItem] showContextMenu function is not provided.');
        // Fallback or error message
        notificationStore.show(workspaceMessage('workspace.sidebar.node.actionUnsupported'), 'error');
    }
};

/**
 * More 按钮点击：打开锚点下拉菜单
 */
const toggleMoreMenu = (event) => {
    // 避免触发 TreeItem 的单击选择/展开逻辑
    event.stopPropagation();
    // 避免按钮默认行为影响焦点/拖拽
    event.preventDefault();

    if (!isMoreMenuOpen.value) {
        menuTarget.value = Object.freeze({ ...props.node });
        // 菜单收起后焦点会回到本行。打开时就登记，这一行滚出可视范围也不会连同菜单一起卸载。
        keyboard.noteFocused(props.node.id);
    }
    isMoreMenuOpen.value = !isMoreMenuOpen.value;
};

/**
 * 键盘操作只认焦点在本行自己身上的按键：改名输入框、菜单按钮里的按键冒泡上来时不处理，
 * 否则在改名框里按方向键会把焦点带走，按 F2 会再触发一次改名。
 */
const handleRowKeydown = (event) => {
    if (event.target !== event.currentTarget || isRenaming.value) return;
    const action = keyboard.resolveKeyAction(props.node.id, event);
    if (!action) return;
    // 菜单键与 Shift+F10 在 Chromium 里还会再派发一次 contextmenu，拦掉免得同时弹出鼠标右键菜单。
    event.preventDefault();
    switch (action.kind) {
        case 'focus':
            keyboard.focusNode(action.nodeId);
            break;
        case 'toggle-expanded':
            treeStore.toggleExpand(props.node.id);
            break;
        case 'activate':
            // 与鼠标单击走同一条路径：打开文件或展开目录，清掉“新建”标记；Enter 不带修饰键，按普通单击处理。
            handleItemClick(event);
            break;
        case 'open-menu':
            if (moreMenuOptions.value.length === 0) return;
            menuTarget.value = Object.freeze({ ...props.node });
            isMoreMenuOpen.value = true;
            break;
        case 'rename':
            // 只在菜单里有“重命名”时生效（虚拟节点等没有改名能力），能力判断与菜单同源，不另写一套。
            if (!moreMenuOptions.value.some(option => option.value === 'rename')) return;
            void runNodeMenuAction('rename', Object.freeze({ ...props.node }));
            break;
    }
};

const closeMoreMenu = () => {
    isMoreMenuOpen.value = false;
    menuTarget.value = null;
};

/**
 * 菜单收起（Esc、点外面、选完一项）后焦点回到本行，而不是 CustomSelect 默认还给的“更多”按钮：
 * 按钮不在 Tab 顺序里，焦点停在它上面时方向键不归树处理。
 */
const handleMoreMenuClosed = () => {
    closeMoreMenu();
    returnFocusToRowIfLost();
};

/**
 * 选择 More 菜单项：复用右键菜单的 action 处理逻辑
 */
const handleMoreMenuSelect = async (value) => {
    if (!value || !menuTarget.value) return;
    await runNodeMenuAction(value, menuTarget.value);
    closeMoreMenu();
};

/** 菜单项与键盘快捷键（F2 改名）共用的动作入口，具体处理由侧栏组合面的 useContextMenu 统一完成。 */
async function runNodeMenuAction(action, target) {
    if (typeof workspaceHandleMenuSelect === 'function') {
        await workspaceHandleMenuSelect({ action, item: target });
    } else {
        console.error('[TreeItem] workspaceHandleMenuSelect 未注入，无法执行菜单动作', { action });
    }
}

/**
 * 点击外部关闭菜单
 */
const handleClickOutsideForMoreMenu = (event) => {
    if (!isMoreMenuOpen.value) return;

    const buttonEl = moreButtonRef.value;
    const menuEl = dropdownRef.value;

    if (buttonEl && buttonEl.contains(event.target)) return;
    if (menuEl && menuEl.contains(event.target)) return;

    closeMoreMenu();
};

// --- Renaming Logic --- 
const startRename = () => {
    if (!props.node) return;
    
    // 编辑框挂载即聚焦并全选名称。
    isRenaming.value = true;
    renameValue.value = props.node.name;
    // 改完名焦点会回到本行。开始时就登记，滚走或改名后排到别处也不会先把这一行卸载。
    keyboard.noteFocused(props.node.id);
};

// 回车与失焦都由就地编辑框发出 commit；正在确认时不重复提交。
const commitRename = () => {
    if (!isConfirmingRename.value) {
        confirmRename();
    }
};

const confirmRename = async () => {
    if (isConfirmingRename.value || isSubmittingRename.value) {
        return;
    }
    
    // 立即设置标志防止重复调用
    isConfirmingRename.value = true;

    const nodeId = props.node.id;
    // 同一节点的改名提示只留最近一条，改成功后一起撤下。
    const recoveryKey = `workspace.rename:${nodeId}`;
    const rename = resolveWorkspaceNodeRename(renameValue.value, props.node.name);
    if (rename.kind === 'unchanged') {
        cancelRename();
        return;
    }
    if (rename.kind === 'empty') {
        notificationStore.show(workspaceMessage('workspace.sidebar.node.renameEmpty'), 'error', { recoveryKey });
        isConfirmingRename.value = false;
        return;
    }

    console.log(`[TreeItem] Renaming: ${props.node.name} → ${rename.name}`);
    isSubmittingRename.value = true;

    try {
        await treeStore.renameNode(nodeId, rename.name);
        notificationStore.hide(recoveryKey);

        // API 调用成功后直接退出重命名状态
        isRenaming.value = false; 
        returnFocusToRowIfLost();
    } catch (error) {
        console.error(`[TreeItem] 重命名失败:`, error);
        
        // 重名等能由用户自己解决的原因要写明，否则分不清该换名字还是重试。
        notificationStore.show(
            resolveWorkspaceOperationError(error, workspaceMessage, 'workspace.sidebar.node.renameFailed'),
            'error',
            { recoveryKey },
        );
        
        // 重置确认标志，允许下次尝试
        isConfirmingRename.value = false;
        return; // 出错后直接返回，不继续执行
    } finally {
        isSubmittingRename.value = false;
        // 只有在成功时才重置此标志，错误情况已在上面处理
        if (!isRenaming.value) {
            isConfirmingRename.value = false;
        }
    }
};

const cancelRename = () => {
    isRenaming.value = false;
    renameValue.value = '';
    isSubmittingRename.value = false;
    isConfirmingRename.value = false;
    treeStore.setRenameRequestNodeId(null); // Also clear store state
    returnFocusToRowIfLost();
};

/**
 * 菜单收起、改名结束后，被聚焦的菜单项或改名框随之移除，焦点掉到 body，键盘用户得从头 Tab 回树里；
 * 这时还给本行。菜单退场动画期间焦点还停在淡出的菜单项上，同样算掉了。
 * 焦点已经交给别处（菜单里选“重命名”后的改名框、删除确认框、鼠标点的地方）时不抢。
 */
function returnFocusToRowIfLost() {
    void nextTick(() => {
        const active = document.activeElement;
        if (active && active !== document.body && !active.closest('.tree-item-menu-wrapper')) return;
        rowElement.value?.focus();
    });
}

// 新建节点时，改名请求在刷新父目录之后立即写入，这一项可能晚一拍才挂载：挂载时也要认领已有的请求。
// 请求在改名成功或取消时清掉，不会在折叠后再展开时重复触发。
watch(() => treeStore.renameRequestNodeId, (newId) => {
    if (newId === props.node.id) {
        startRename();
    }
}, { immediate: true });

// --- Lifecycle Hooks for Rename Listener ---
onMounted(() => {
    // 使用捕获阶段，优先于 TreeItem 的 click 触发关闭逻辑
    document.addEventListener('click', handleClickOutsideForMoreMenu, true);
    // 右键不派发 click；不听 contextmenu 的话，右键别的行会和这个“更多”菜单叠在一起。
    document.addEventListener('contextmenu', handleClickOutsideForMoreMenu, true);
});

onUnmounted(() => {
    document.removeEventListener('click', handleClickOutsideForMoreMenu, true);
    document.removeEventListener('contextmenu', handleClickOutsideForMoreMenu, true);
});
</script>
