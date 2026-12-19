import type { Component } from 'vue';
import type { DecisionAnswerRequest, DecisionAnswerResponse, DecisionCard } from '@app/schemas/conversation-decisions';

/** 文档材料的只读预览组件接收的参数。 */
export interface DecisionDocumentPreviewProps {
  readonly documentId: string;
  readonly projectId: string;
  readonly label: string;
}

/**
 * 决策卡要用到的动作。卡片组件只通过它取图、打开文档和提交选择，不知道自己在对话还是工作台里。
 * 文档预览与打开跨 Workspace 与插件，由 App workflow 实现；未装配（夹具、单测）时对话里不显示卡片。
 */
export interface DecisionCardPort {
  list(conversationId: string): Promise<readonly DecisionCard[]>;
  read(cardId: string, signal: AbortSignal): Promise<DecisionCard>;
  answer(cardId: string, request: DecisionAnswerRequest): Promise<DecisionAnswerResponse>;
  /** 文件已不是提卡时那张、或已不在时为 null。 */
  loadImage(cardId: string, sha256: string, signal: AbortSignal): Promise<Blob | null>;
  /** 任何卡片有变化时回调，不带内容；返回取消订阅。 */
  watch(onChange: () => void): () => void;
  /** 只读预览只支持当前项目的文档；其他项目只给“打开”。 */
  canPreviewDocument(projectId: string): boolean;
  readonly documentPreview: Component;
  openDocument(target: DecisionDocumentPreviewProps): Promise<void>;
}
