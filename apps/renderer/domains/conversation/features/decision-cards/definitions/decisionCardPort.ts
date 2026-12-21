import type {
  DecisionAnswerRequest, DecisionAnswerResponse, DecisionCard,
} from '@app/schemas/conversation-decisions';

export interface DecisionDocumentTarget {
  readonly documentId: string;
  readonly projectId: string;
  readonly label: string;
}

/** 说明里引用的真实文件，按提卡对话的工作目录定位。 */
export interface DecisionFileTarget {
  readonly conversationId: string;
  readonly locator: string;
}

/**
 * 决策卡要用到的动作。卡片组件只通过它取图、打开文档和提交选择，不知道自己在对话还是工作台里。
 * 打开文档和文件跨 Workspace、插件与系统，由 App workflow 实现；未装配（夹具、单测）时对话里不显示卡片。
 */
export interface DecisionCardPort {
  list(conversationId: string): Promise<readonly DecisionCard[]>;
  read(cardId: string, signal: AbortSignal): Promise<DecisionCard>;
  answer(cardId: string, request: DecisionAnswerRequest): Promise<DecisionAnswerResponse>;
  /** 文件已不是提卡时那张、或已不在时为 null。 */
  loadImage(cardId: string, sha256: string, signal: AbortSignal): Promise<Blob | null>;
  /** 任何卡片有变化时回调，不带内容；返回取消订阅。 */
  watch(onChange: () => void): () => void;
  openDocument(target: DecisionDocumentTarget): Promise<void>;
  /** 用系统默认应用打开。可执行或无法识别的类型只在文件夹中显示，返回 `revealed`。 */
  openFile(target: DecisionFileTarget): Promise<'opened' | 'revealed'>;
}
