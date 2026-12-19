import type { AgentSpecContextPolicy } from '@linnlabs/linnkit/contracts';
import type { AgentInvocationRequest } from '@linnlabs/linnkit/ports';

export type PromptKey = string;

export type PromptTemplateType = 'agent' | 'chat' | 'internal';

export declare enum PromptType {
  AGENT = 'agent',
  CHAT = 'chat',
  INTERNAL = 'internal',
}

export interface PromptTemplate {
  readonly id: PromptKey;
  readonly type: PromptTemplateType;
  readonly content: string;
  readonly description?: string;
  readonly variables?: string[];
}

export type TemplateVariables = Record<string, string | number | boolean | undefined>;

export type AgentModelPolicy =
  | { readonly kind: 'user_primary' }
  | { readonly kind: 'user_auxiliary' }
  | { readonly kind: 'inherit_parent' }
  | { readonly kind: 'fixed'; readonly modelId: string }
  | { readonly kind: 'by_capability'; readonly capability: string }
  | { readonly kind: 'kb_vision' }
  | { readonly kind: 'kb_pdf_ocr'; readonly defaultCapability?: string }
  | { readonly kind: 'kb_image_vision' };

export type AgentStepPolicy =
  | {
      readonly kind: 'final_answer';
      readonly lastStepsHintThreshold?: number;
    }
  | {
      readonly kind: 'force_tools';
      readonly lastStepsHintThreshold?: number;
      readonly forcedTools?: readonly string[];
    };

export interface AgentSkillPolicy {
  readonly enabled?: boolean;
  readonly requiredSkills?: readonly string[];
}

export interface AgentConfiguration {
  /** 注册方限定的直接委派类型；undefined 保持既有目录，空数组禁止委派。 */
  readonly allowedSubagentTypes?: readonly string[];
  readonly availableTools?: readonly string[];
  readonly enableTools?: boolean;
  readonly knowledgeBaseId?: string;
  readonly defaultModelId?: string;
  readonly modelPolicy?: AgentModelPolicy;
  readonly preferredModelCapability?: string;
  /** 当前 Agent 单次 execution 的 Graph 节点预算；未声明时使用 Linnkit 框架默认值。 */
  readonly maxSteps?: number;
  /**
   * 同一父 run 最多启动几次本 Agent 的子运行。由 Host 在持久 admission 事务里计数，
   * 并行调用与暂停恢复都不会越过；超额时子运行不启动，调用方用 `isChildRunLimitExceeded` 识别。
   */
  readonly maxCallsPerParentRun?: number;
  readonly stepPolicy?: AgentStepPolicy;
  readonly skill?: AgentSkillPolicy;
  readonly contextPolicy?: AgentSpecContextPolicy;
}

export interface AgentTaskConfiguration {
  readonly systemPromptBuilder?: (request: AgentInvocationRequest) => string;
  readonly responseProcessor?: (rawResponse: string) => string;
  readonly streamChunkProcessor?: (chunk: string) => string;
}

export interface AgentDefinition {
  /** 简短的人类可读名称；早期定义沿用登记说明。 */
  readonly displayName?: string;
  /** 专用运行入口可以关闭记录指派。 */
  readonly assignable?: boolean;
  /** 仅对话菜单可选且无需专用入口的 Agent 可声明。后台不能加载 Renderer 菜单。 */
  readonly conversationSelectable?: boolean;
  readonly id: PromptKey;
  readonly promptKey: PromptKey;
  readonly defaultMode: 'agent';
  readonly description: string;
  readonly config?: AgentConfiguration;
  readonly task?: AgentTaskConfiguration;
}

export interface SubagentTypeContribution {
  readonly type: string;
  readonly promptKey: PromptKey;
  readonly description: string;
  /**
   * 子 Agent 可继承的父会话末尾 turn 数。
   *
   * 默认值为 0，保持隔离执行。只有角色确实依赖父会话上下文时才显式声明；
   * 该策略由注册方拥有，不作为模型可修改的工具参数。
   */
  readonly inheritTurns?: number;
  /** 注册方限定调用角色；不向其他角色暴露协调入口。 */
  readonly allowedCallerAgentIds?: readonly string[];
  /** child 自身的直接委派范围，不继承父级授权。 */
  readonly allowedSubagentTypes?: readonly string[];
  /** 显式材料交接可关闭当前视图环境继承；默认保留原行为。 */
  readonly inheritEnvironment?: boolean;
}

export declare function buildPrompt(
  template: PromptTemplate,
  variables?: TemplateVariables
): string;

export declare function getCurrentTimeForPromptByDay(): string;
