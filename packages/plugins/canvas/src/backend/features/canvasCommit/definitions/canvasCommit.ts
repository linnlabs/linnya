import type {
  CanvasAgentExecutor,
  CanvasElement,
  CanvasElementId,
  CanvasSource,
} from '../../../../shared';
import type { CanvasOperationResult } from '../../../../shared/changeset/definitions/canvasCommands';

export const CANVAS_CHANGE_LOG_LIMIT = 512;

export interface CanvasStoredElement {
  readonly element: CanvasElement;
  readonly fieldOrigins: Readonly<Record<string, string>>;
  readonly fieldVersions: Readonly<Record<string, number>>;
}
export interface CanvasCommitState {
  readonly sequence: number;
  /** 持久化文档修订下界，删除guard清理后恢复旧ID也不能重新接纳旧写入。 */
  readonly maximumRevision: number;
  readonly nextCard: number;
  readonly nextEdge: number;
  readonly elements: readonly CanvasStoredElement[];
  readonly deletedOrigins: Readonly<
    Record<string, { readonly origin: string; readonly revision: number }>
  >;
}
export interface CanvasElementChange {
  readonly id: CanvasElementId;
  readonly before: CanvasElement | null;
  readonly after: CanvasElement | null;
  readonly fields: readonly string[];
}
export interface CanvasEditingClaim {
  readonly elementId: string;
  readonly fields: readonly string[];
}
export interface CanvasCommitPlan {
  readonly origin: string;
  readonly state: CanvasCommitState;
  readonly changes: readonly CanvasElementChange[];
  readonly results: CanvasOperationResult[];
  readonly refs: Record<string, CanvasElementId>;
  /** 仅可信历史/撤回计划提供原元素作身份凭据，不来自Renderer或CLI请求。 */
  readonly retainedElements?: readonly CanvasElement[];
}
export interface CanvasCommitActor {
  readonly projectId?: string;
  readonly source: CanvasSource;
  readonly viewId: string;
  /**
   * 只有外部命令行的 Agent 写入才有。它是改动组与请求回执身份的一部分（同一对话里换了执行者另开一组），
   * 但不写进元素的来源字段：元素格式不随显示标签变化。
   */
  readonly executor?: CanvasAgentExecutor;
}
export interface CanvasCommitParticipant {
  /** 使用调用方当前事务；不能提交、await 或发送事件。失败抛出以回滚整批。 */
  commit(plan: CanvasCommitPlan, context: CanvasCommitContext): void;
}

export interface CanvasCommitContext {
  readonly documentId: string;
  readonly requestId: string;
  readonly actor: CanvasCommitActor;
  readonly now: number;
  readonly referenceBindings?: readonly import('@app/schemas').DocumentReferenceMarkdownBinding[];
}
export interface CanvasCommitPublication {
  readonly committedAt: number;
}
