import type { LayoutState } from '../definitions/layoutState';
import type { WorkspacePaneContent } from '../definitions/workspacePaneGeometry';
import { computeWorkspacePaneGeometry } from './workspacePaneGeometry';

export type WorkspacePaneNavigationPlacement = 'main-pane' | 'right-pane';

export interface WorkspacePaneNavigationPlan {
  placement: WorkspacePaneNavigationPlacement;
  closeSecondaryPane: boolean;
}

/**
 * 点开的内容要进右栏时，右栏在当前宽度下能不能真正占位。
 * 放不下时右栏只挂载不占位（见 computeWorkspacePaneGeometry），内容会落在视口外，用户看不到刚点开的东西。
 */
function canShowInRightPane(
  state: LayoutState,
  availableWidth: number,
  mainPaneContent: WorkspacePaneContent,
  rightPaneContent: WorkspacePaneContent,
): boolean {
  return computeWorkspacePaneGeometry({
    availableWidth,
    preferredRightPaneWidth: state.workspaceSplit.preferredRightPaneWidth,
    mainPaneContent,
    rightPaneContent,
    rightPaneVisible: true,
  }).canOccupyRightPane;
}

/**
 * 中文说明：
 * - 这个函数只回答“点击文档后文档应该去哪里”，不负责保存、加载或改 store；
 * - 同 scope 内保持“点哪哪出/换”，跨 scope 时关闭副栏，避免两个项目上下文并排展示；
 * - 窄窗口放不下两栏时，点开的文档进主栏，对话退到右栏（暂不占位，窗口变宽后自动出现），
 *   效果与顶栏“交换位置”相同；不替用户收起左栏，左栏收放归用户。
 */
export function resolveDocumentNavigationPlan(
  state: LayoutState,
  isSameNavigationScope: boolean,
  availableWidth: number,
): WorkspacePaneNavigationPlan {
  if (!isSameNavigationScope) {
    return {
      placement: 'main-pane',
      closeSecondaryPane: true,
    };
  }

  if (
    state.layoutMode === 'chat-centric'
    && canShowInRightPane(state, availableWidth, 'conversation', 'document')
  ) {
    return {
      placement: 'right-pane',
      closeSecondaryPane: false,
    };
  }

  return {
    placement: 'main-pane',
    closeSecondaryPane: false,
  };
}

/**
 * 中文说明：
 * - 对话点击和文档点击使用对称规则，避免 conversation domain 自己猜 layout 细节；
 * - 右 pane 是否关闭由 scope 边界决定，而不是由具体 UI 组件临时处理；
 * - 窄窗口放不下两栏时同样进主栏，文档退到右栏。
 */
export function resolveConversationNavigationPlan(
  state: LayoutState,
  isSameNavigationScope: boolean,
  availableWidth: number,
): WorkspacePaneNavigationPlan {
  if (!isSameNavigationScope) {
    return {
      placement: 'main-pane',
      closeSecondaryPane: true,
    };
  }

  if (
    state.layoutMode === 'editor-centric'
    && (state.activeDocument !== null || state.documentPane.emptyStateVisible)
    && canShowInRightPane(state, availableWidth, 'document', 'conversation')
  ) {
    return {
      placement: 'right-pane',
      closeSecondaryPane: false,
    };
  }

  return {
    placement: 'main-pane',
    closeSecondaryPane: false,
  };
}
