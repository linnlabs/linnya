import type { WorkspaceSplitState } from './workspacePaneGeometry';

/**
 * 对话居中工作台的布局状态契约。
 *
 * 中文说明：
 * - app/layout 拥有“窗口如何摆放”的状态；
 * - 业务归属（项目、对话、文档）只以窄契约进入布局层；
 * - 这里不直接依赖任何 domain store，避免布局壳反向拥有业务实现。
 */

export type LayoutMode = 'chat-centric' | 'editor-centric';

export type SidebarNav = 'list' | 'project';

export type SidebarMode = 'chat' | 'files';

export type WorkspaceScene =
  | { kind: 'workspace' }
  | { kind: 'knowledge-base' }
  | { kind: 'plugin-store' }
  /** 项目概览：项目里所有文件的一览表，侧栏保持在该项目。 */
  | { kind: 'project-overview'; projectId: string }
  /**
   * 定时任务整页：从项目侧栏进来带项目（侧栏保持在该项目），从全局侧栏进来为 null。
   * visit 每次进入加一：已经在这一页时再次进入（点侧栏、点通知）去处可能和上次相同，页面靠它知道要重新定位。
   */
  | { kind: 'scheduled-tasks'; projectId: string | null; scheduledTaskId: string | null; visit: number }
  /**
   * 跨项目总览。`returning` 恢复离开前的位置；`projectId` / `needKind` / `inboxItemId` 供项目快捷方式与通知直达。
   * `visit` 每次进入递增，保证已在总览页时收到新通知或点项目快捷方式仍会重新定位。
   */
  | {
      kind: 'workbench';
      returning: boolean;
      projectId: string | null;
      needKind: 'incoming' | null;
      inboxItemId: string | null;
      visit: number;
    };

// 中文说明：ActiveDocumentType 已从闭合 union 改为插件贡献的动态 ID。
// 具体合法值由 app/plugins/documentTypeRegistry 在注册时校验。
export type ActiveDocumentType = string;

export interface ActiveDocument {
  type: ActiveDocumentType;
  id: string;
  projectId: string;
}

/** 进入整页的请求；当前在哪一页只看 scene。 */
export type BypassView =
  | { type: 'knowledge-base' }
  | { type: 'plugin-store' }
  | { type: 'project-overview'; projectId: string }
  | { type: 'scheduled-tasks'; projectId: string | null; scheduledTaskId: string | null }
  | {
      type: 'workbench';
      returning: boolean;
      projectId?: string | null;
      needKind?: 'incoming' | null;
      inboxItemId?: string | null;
    };

export interface DocumentPaneState {
  visible: boolean;
  placement: 'right-pane' | 'main-pane';
  /** 没有 active page 时，由文档 pane 自己承载“暂无文件”，不能关闭另一侧对话。 */
  emptyStateVisible: boolean;
}

export interface ConversationPaneState {
  visible: boolean;
}

export interface LayoutState {
  scene: WorkspaceScene;
  layoutMode: LayoutMode;
  sidebarNav: SidebarNav;
  /**
   * 中文说明：sidebarMode 只表示项目态内部的“对话 / 文件”子标签。
   * 列表态恒定展示对话维度，不能用它反推当前侧栏导航形态。
   */
  sidebarMode: SidebarMode;
  activeDocument: ActiveDocument | null;
  documentPane: DocumentPaneState;
  conversationPane: ConversationPaneState;
  workspaceSplit: WorkspaceSplitState;
}
