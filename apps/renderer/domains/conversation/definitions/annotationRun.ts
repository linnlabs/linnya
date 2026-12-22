/**
 * 编辑器批注通过 conversation domain 发起 AI run 时使用的稳定契约。
 * 批注是无工具的 Agent 运行：是否读取历史、是否写入对话由编排层决定，不属于一次性调用。
 */
export interface AnnotationRunParams {
  prompt: string;
  options: {
    promptKey?: string;
    model_id?: string;
    context?: {
      contextBefore?: string;
      contextAfter?: string;
    };
    current_paragraph?: string;
    enableTools?: boolean;
    metadata?: {
      targetPosition?: number;
    };
  };
  /** false 表示仅写回编辑器，不在侧边栏会话中持久化任务。 */
  persistToConversation?: boolean;
  streamHandlers: {
    onStreamChunk: (text: string) => void;
    onTransportEnd?: (success: boolean, reason?: string) => void;
    onError: (message: string, type: 'stream_error' | 'api_error') => void;
    onOpen?: () => void;
  };
}
