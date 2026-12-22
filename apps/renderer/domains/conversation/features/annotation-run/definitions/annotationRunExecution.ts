export interface BeginAnnotationRunExecutionInput {
  conversationId: string;
  runId: string;
  controller: AbortController;
}

/** 已登记为对话前台运行的批注请求；取消时凭它确认前台运行仍是这次批注，而不是正文。 */
export interface AnnotationForegroundTransport {
  conversationId: string;
  controller: AbortController;
}

export interface SettleAnnotationRunExecutionInput {
  controller: AbortController;
  errorMessage: string | null;
}
