import type { InjectionKey, Ref } from 'vue';
import type {
  DocumentCommentAgentRun,
  DocumentCommentAgentRunsFailureCode,
  DocumentCommentAgentRunsStartRequest,
} from '@app/schemas';

/** 名单里的一个 Agent。名字与卡片上的作者名是同一个，正文里的“@名字”靠它认人。 */
export interface CommentAgentChoice {
  readonly agentId: string;
  readonly name: string;
  readonly isDefault: boolean;
}

/**
 * 能把评论交给谁、用什么模型。
 *
 * 名单和模型属于对话与模型设置，评论域不认识它们，由 Host 在文档窗格上提供。
 */
export interface CommentAgentDirectory {
  /** 与新建对话能选的相同，默认的排第一。 */
  readonly choices: readonly CommentAgentChoice[];
  /** 按选中的 Agent 取模型。没有配置模型时为 null。 */
  modelForAgent(agentId: string): Pick<DocumentCommentAgentRunsStartRequest, 'modelId' | 'reasoningEffort'> | null;
  /** 没有可用模型时给用户看的说明。 */
  readonly modelMissingText: string;
  /** 正在处理的可能是名单里已经没有的 Agent，仍要说得出名字。 */
  nameAgent(agentId: string): string;
}

export const COMMENT_AGENT_DIRECTORY_KEY: InjectionKey<Readonly<Ref<CommentAgentDirectory>>> = Symbol('comments:agent-directory');

/** 没能开始的原因：后端拒绝的，加上请求发出之前就知道做不成的。 */
export type CommentAgentStartFailure = DocumentCommentAgentRunsFailureCode | 'not_saved' | 'model_missing';

/**
 * 一条讨论交给 Agent 之后的样子。后端只知道已经开始的运行，下面两种只在界面里有：
 * - `starting`：已经发出去，评论还在保存或请求还没回来；
 * - `not_started`：没能开始，评论还在，可以重试。
 */
export type CommentAgentRunState =
  | DocumentCommentAgentRun
  | { readonly threadId: string; readonly agentId: string; readonly status: 'starting' }
  | {
      readonly threadId: string;
      readonly agentId: string;
      readonly status: 'not_started';
      readonly reason: CommentAgentStartFailure;
    };

/** 讨论编号 → 状态，没有交出去或已经写回的不在里面。 */
export type CommentAgentRunStates = ReadonlyMap<string, CommentAgentRunState>;

export type CommentAgentActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: CommentAgentStartFailure };

/** 一份打开的文档里评论的处理状态，内容旁的卡片和右侧列表共用。与评论接口分开：它对所有文档类型都一样。 */
export interface DocumentCommentAgentRuns {
  /** 按编号跟踪的响应式表：只有读过那一条的界面会跟着重画。 */
  readonly states: CommentAgentRunStates;
  /** 等评论保存好再开始。只有一条时失败留在那条讨论上，多条时由调用方提示。 */
  start(input: {
    readonly threadIds: readonly string[];
    readonly agentId: string;
    readonly model: ReturnType<CommentAgentDirectory['modelForAgent']>;
    /** 多条时给 Agent 的一句说明。 */
    readonly message: string | null;
  }): Promise<CommentAgentActionResult>;
  stop(threadId: string): Promise<CommentAgentActionResult>;
}

export interface CommentAgentRetryEvent {
  readonly threadId: string;
  readonly agentId: string;
}

export interface CommentAgentBatchEvent {
  readonly threadIds: readonly string[];
  readonly agentId: string;
}
