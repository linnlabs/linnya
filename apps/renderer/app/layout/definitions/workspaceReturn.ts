import type { NavigationScope } from '@/app/navigation';
import type { DocumentTab } from '@/app/document-tabs';
import type { ActiveDocument, LayoutState } from './layoutState';

/** 进入整页（项目概览、知识库、定时任务、插件）前工作区的原样，返回时据此恢复。 */
export interface WorkspaceReturnPoint {
  readonly layout: LayoutState;
  readonly scope: NavigationScope;
}

/** 返回工作区时实际要做的事。 */
export interface WorkspaceReturnPlan {
  readonly layout: LayoutState;
  /** 需要重新载入的文档；null 表示只恢复对话。 */
  readonly document: ActiveDocument | null;
  /** 原文档的标签，提供显示名和所在目录。 */
  readonly tab: DocumentTab | null;
  /** 返回后主栏显示的内容，决定返回按钮的名称。 */
  readonly mainPane: 'document' | 'conversation';
}
