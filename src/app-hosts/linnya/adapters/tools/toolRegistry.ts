import { currentActionActor, resolveToolWriteActor } from 'src/domains/action-ledger';
import { withPluginRecordActor } from '../../application/semantic-records/orchestration/pluginRecordActor';
import { runtimeKernel } from '@linnlabs/linnkit';
import {
  getRegisteredHostOnlyToolNames,
  getRegisteredToolClasses,
  getRegisteredToolContextDecorators,
} from 'src/app-hosts/linnya/plugin-registry/builtin';
import { pluginDiagnostics } from 'src/app-hosts/linnya/plugin-registry/diagnostics';
import { backendPluginRegistry } from 'src/app-hosts/linnya/plugin-registry/registry';
import type { PluginMeta } from '@app/schemas';
import type {
  BackendPluginToolContextDecorator,
  ToolClassCtor,
} from 'src/app-hosts/linnya/plugin-registry/types';
import type { LinnyaToolSchemaContext, ToolContext } from 'src/tools/types';
import { deriveLinnyaToolSchemaContext } from './functions/deriveLinnyaToolSchemaContext';
import { readToolExecutionErrorCode } from './functions/readToolExecutionErrorCode';
import { checkRegisteredToolExecutionScope } from './functions/checkRegisteredToolExecutionScope';

type BaseTool = runtimeKernel.tools.BaseTool;
type FunctionToolSchema = runtimeKernel.tools.FunctionToolSchema;
type ToolArgs = runtimeKernel.tools.ToolArgs;
type ToolParameterSchema = runtimeKernel.tools.ToolParameterSchema;
type ToolSchemaBuildRequest = runtimeKernel.tools.ToolSchemaBuildRequest;
type ToolExecutionContext = runtimeKernel.tools.ToolExecutionContext;
type ToolCatalogPort = runtimeKernel.tools.ToolCatalogPort;
type ToolExecutionPort = runtimeKernel.tools.ToolExecutionPort;
type ToolExecutionResult = runtimeKernel.tools.ToolExecutionResult;
type ToolRuntimeDefinition = runtimeKernel.tools.ToolRuntimeDefinition;

interface DynamicToolMetadataProvider {
  isAvailableForContext?(context: LinnyaToolSchemaContext): boolean;
  getParametersForContext?(context: LinnyaToolSchemaContext): ToolParameterSchema;
  getDescriptionForContext?(context: LinnyaToolSchemaContext): string;
}

export class ToolSchemaGenerationError extends Error {
  readonly toolName: string;
  readonly cause: unknown;

  constructor(toolName: string, cause: unknown) {
    const message = cause instanceof Error ? cause.message : String(cause);
    super(`[ToolRegistry] 生成工具 ${toolName} 的 schema 失败: ${message}`);
    this.name = 'ToolSchemaGenerationError';
    this.toolName = toolName;
    this.cause = cause;
  }
}

export class ToolRegistryInitializationError extends Error {
  readonly errors: readonly string[];

  constructor(errors: readonly string[]) {
    super(`[ToolRegistry] 初始化失败: ${errors.join('; ')}`);
    this.name = 'ToolRegistryInitializationError';
    this.errors = errors;
  }
}

export interface ToolRegistryOptions {
  /**
   * strict 模式用于 eval / harness：工具装配失败必须直接失败，避免评测在缺工具状态下继续跑。
   * 产品默认仍保持 best-effort，单个工具坏了不阻断其他工具。
   */
  strictInitialization?: boolean;
  /** composition 可替换已注册工具的依赖；未定制时返回 defaultTool，工具名必须保持一致。 */
  createTool?: (ToolClass: ToolClassCtor, defaultTool: BaseTool) => BaseTool;
}

function isDynamicToolMetadataProvider(
  tool: BaseTool
): tool is BaseTool & DynamicToolMetadataProvider {
  return (
    ('isAvailableForContext' in tool && typeof tool.isAvailableForContext === 'function') ||
    ('getParametersForContext' in tool && typeof tool.getParametersForContext === 'function') ||
    ('getDescriptionForContext' in tool && typeof tool.getDescriptionForContext === 'function')
  );
}

function readToolArgumentValidationErrorCode(tool: BaseTool): string | undefined {
  if (!('argumentValidationErrorCode' in tool)) return undefined;
  const code = Reflect.get(tool, 'argumentValidationErrorCode');
  return typeof code === 'string' && code.trim().length > 0 ? code.trim() : undefined;
}

/**
 * Linnya 默认 ToolRegistry。
 *
 * 中文备注：
 * - 这不是 runtime-kernel 协议，而是宿主默认工具装配；
 * - 真正稳定给 core 使用的是 `ToolRuntimePort` 等最小端口；
 * - `src/tools/registry.ts` 当前只保留 compatibility bridge。
 */
export class ToolRegistry implements ToolCatalogPort, ToolExecutionPort {
  private tools = new Map<string, BaseTool>();
  private readonly toolRegistrations = new Map<string, ToolClassCtor>();
  private readonly withdrawnTools = new Map<string, PluginMeta>();
  private hostOnlyToolNames = new Set<string>();
  private toolContextDecorators: Map<string, BackendPluginToolContextDecorator[]> = new Map();
  private initialized = false;
  private readonly strictInitialization: boolean;
  private readonly createTool: ToolRegistryOptions['createTool'];

  constructor(options: ToolRegistryOptions = {}) {
    this.strictInitialization = options.strictInitialization === true;
    this.createTool = options.createTool;
  }

  private ensureInitialized(): void {
    if (!this.initialized) {
      this.initializeTools();
    }
  }

  private initializeTools(): void {
    if (this.initialized) {
      return;
    }

    let loadedCount = 0;
    const errors: string[] = [];

    const toolClasses = getRegisteredToolClasses();

    for (const ToolClass of toolClasses) {
      try {
        const defaultTool = new ToolClass();
        // 注册身份来自 contribution；装配只替换依赖，不能改变目录与执行授权使用的名称。
        const registeredName = defaultTool.name;
        const tool = this.createTool ? this.createTool(ToolClass, defaultTool) : defaultTool;
        if (tool.name !== registeredName) {
          throw new Error(`工具工厂不得改写注册名称: ${registeredName} -> ${tool.name}`);
        }
        if (!tool.name || !tool.description || !tool.parameters) {
          throw new Error(`工具 ${ToolClass.name} 缺少必要的属性`);
        }
        runtimeKernel.tools.assertToolParameterSchema(tool.parameters);

        if (this.tools.has(tool.name)) {
          pluginDiagnostics.record({
            level: 'error',
            pluginId: null,
            capability: 'tool',
            message: `工具名冲突: ${tool.name}`,
          });
          throw new Error(`[ToolRegistry] 工具名冲突且不允许覆盖: ${tool.name}`);
        }

        this.tools.set(tool.name, tool);
        this.toolRegistrations.set(tool.name, ToolClass);
        loadedCount++;
      } catch (error) {
        const errorMsg = `加载工具 ${ToolClass.name} 失败: ${error instanceof Error ? error.message : '未知错误'}`;
        errors.push(errorMsg);
        console.error(`[ToolRegistry] ❌ ${errorMsg}`);
      }
    }

    if (errors.length > 0) {
      if (this.strictInitialization) {
        this.tools.clear();
        this.toolRegistrations.clear();
        this.toolContextDecorators.clear();
        throw new ToolRegistryInitializationError(errors);
      }
    }

    const hostOnlyToolNames = getRegisteredHostOnlyToolNames();
    const unregisteredNames = hostOnlyToolNames.filter(name => !this.tools.has(name));
    // 声明拼错会让本应隐藏的工具进入模型目录，不能按单工具 best-effort 忽略。
    if (unregisteredNames.length > 0) {
      this.tools.clear();
      this.toolRegistrations.clear();
      throw new ToolRegistryInitializationError(
        unregisteredNames.map(name => `Host-only 工具未注册: ${name}`)
      );
    }
    this.hostOnlyToolNames = new Set(hostOnlyToolNames);
    this.indexToolContextDecorators();

    this.initialized = true;

    console.info(`[ToolRegistry] 工具初始化完成: 成功加载 ${loadedCount} 个工具`);
    if (errors.length > 0) {
      console.warn(`[ToolRegistry] 初始化过程中遇到 ${errors.length} 个错误:`, errors);
    }
  }

  getTool(name: string): BaseTool | undefined {
    this.ensureInitialized();
    return this.withdrawnTools.has(name) ? undefined : this.tools.get(name);
  }

  /** 只记下宿主明确撤下且曾成功注册的工具，跨 registry 刷新保留到该插件再次启用。 */
  withdrawPluginTools(pluginId: string): void {
    const contribution = backendPluginRegistry.getToolContribution(pluginId);
    if (!contribution) return;
    this.ensureInitialized();
    for (const [name, registration] of this.toolRegistrations) {
      if (contribution.toolClasses.includes(registration))
        this.withdrawnTools.set(name, contribution.meta);
    }
  }

  restorePluginTools(pluginId: string): void {
    for (const [name, meta] of this.withdrawnTools) {
      if (meta.id === pluginId) this.withdrawnTools.delete(name);
    }
  }

  private readWithdrawnToolResult(toolName: string, startTime: number): ToolExecutionResult | undefined {
    const plugin = this.withdrawnTools.get(toolName);
    if (!plugin) return undefined;
    // 没有进入 owner，不是结果未知。Linnkit 仍先对已写过执行意图的恢复调用执行对账。
    return {
      success: false,
      error: `${plugin.name}当前不可用，本次调用未执行。请改用其他可用工具或依据已有信息继续。`,
      errorCode: 'PLUGIN_TOOL_UNAVAILABLE',
      errorKind: 'execution',
      durationMs: Date.now() - startTime,
    };
  }

  getToolDefinition(toolName: string): ToolRuntimeDefinition | undefined {
    const tool = this.getTool(toolName);
    if (!tool) {
      return undefined;
    }
    return {
      parameters: tool.parameters,
      validateArguments: args => tool['validateArguments'](args),
      idempotency: tool.idempotency,
      streaming: tool.streaming,
      // ToolNode 只认这里交出的声明来决定能否与相邻调用同时执行；漏传等于静默退回串行。
      parallel: tool.parallel,
    };
  }

  getAllTools(): BaseTool[] {
    this.ensureInitialized();
    return Array.from(this.tools.values()).filter(tool => !this.withdrawnTools.has(tool.name));
  }

  getAvailableToolNames(toolNames?: string[]): string[] {
    this.ensureInitialized();
    const requestedNames =
      !toolNames || toolNames.length === 0 ? Array.from(this.tools.keys()) : toolNames;
    return requestedNames.filter(name => this.getTool(name) && !this.hostOnlyToolNames.has(name));
  }

  getToolSchemas(input: ToolSchemaBuildRequest): FunctionToolSchema[] {
    this.ensureInitialized();

    const schemas: FunctionToolSchema[] = [];
    const toolsToProcess = input.toolNames
      ? input.toolNames.map(name => this.getTool(name)).filter((tool): tool is BaseTool => !!tool)
      : this.getAllTools();
    const schemaContext = deriveLinnyaToolSchemaContext(input.invocation);

    for (const tool of toolsToProcess) {
      // 显式 Agent 名单同样不能开放 Host 专用入口；执行定义仍供 forced-tool 使用。
      if (this.hostOnlyToolNames.has(tool.name)) continue;
      // 动态目录为空时省略该工具；不能生成空 enum 导致整次模型请求失效。
      if (
        isDynamicToolMetadataProvider(tool) &&
        tool.isAvailableForContext?.(schemaContext) === false
      )
        continue;
      const parameters = this.resolveToolParametersForSchema(tool, schemaContext);
      const description = this.resolveToolDescriptionForSchema(tool, schemaContext);
      schemas.push({
        type: 'function',
        function: {
          name: tool.name,
          description,
          parameters,
        },
      });
    }

    return schemas;
  }

  private resolveToolParametersForSchema(
    tool: BaseTool,
    schemaContext: LinnyaToolSchemaContext
  ): ToolParameterSchema {
    try {
      return isDynamicToolMetadataProvider(tool) && tool.getParametersForContext
        ? this.assertToolSchema(tool.getParametersForContext(schemaContext))
        : this.assertToolSchema(tool.parameters);
    } catch (error) {
      throw new ToolSchemaGenerationError(tool.name, error);
    }
  }

  private assertToolSchema(schema: ToolParameterSchema): ToolParameterSchema {
    runtimeKernel.tools.assertToolParameterSchema(schema);
    return schema;
  }

  private resolveToolDescriptionForSchema(
    tool: BaseTool,
    schemaContext: LinnyaToolSchemaContext
  ): string {
    try {
      return isDynamicToolMetadataProvider(tool) && tool.getDescriptionForContext
        ? tool.getDescriptionForContext(schemaContext)
        : tool.description;
    } catch (error) {
      throw new ToolSchemaGenerationError(tool.name, error);
    }
  }

  async executeTool(
    toolName: string,
    args: ToolArgs,
    context: ToolExecutionContext
  ): Promise<ToolExecutionResult> {
    this.ensureInitialized();
    const startTime = Date.now();

    try {
      const hostContext: ToolContext = context;
      const scopeRejection = checkRegisteredToolExecutionScope(toolName, hostContext);
      // 模型可见 schema 不是执行授权；未授予的调用不能进入 decorator、缓存或具体 owner。
      if (scopeRejection) {
        return {
          success: false,
          ...scopeRejection,
          // 已确定拒绝且没有执行副作用；不是恢复时缺失 capability 的未知结果。
          errorKind: 'execution',
          durationMs: Date.now() - startTime,
        };
      }
      const unavailable = this.readWithdrawnToolResult(toolName, startTime);
      if (unavailable) return unavailable;
      const tool = this.getTool(toolName);
      if (!tool) {
        return {
          success: false,
          error: `工具 '${toolName}' 不存在`,
          errorKind: 'protocol',
          durationMs: Date.now() - startTime,
        };
      }

      const normalizedArgs = runtimeKernel.tools.normalizeToolArgs(tool.parameters, args, {
        toolName,
      });

      const validation = this.validateToolCall(toolName, normalizedArgs);
      if (!validation.success) {
        const errorCode = readToolArgumentValidationErrorCode(tool);
        return {
          success: false,
          error: validation.error ?? `工具 '${toolName}' 参数校验失败`,
          errorKind: 'protocol',
          ...(errorCode === undefined ? {} : { errorCode }),
          durationMs: Date.now() - startTime,
        };
      }

      // 参数可能含命令、用户正文或凭据；执行日志只记录关联身份，内容留在正式权限/审计边界。
      console.log(`[ToolRegistry] 🔧 执行工具: ${toolName}`, {
        runId: context.runId,
        toolCallId: context.parentToolCallId,
      });
      // 在插件装饰上下文之前取 Host 的调用身份，模型参数与插件修改都不能决定记录归属。
      const { runId, parentRunId, rootRunId, conversationId, parentToolCallId } = hostContext;
      const recordScope = {
        identity: { runId, parentRunId, rootRunId, conversationId, parentToolCallId },
        entry: currentActionActor(),
        entryHostToolCallId: hostContext.authorizedHostToolCall?.toolCallId,
      };
      await this.decorateToolContext(toolName, normalizedArgs, context);
      // decorator 期间可能发生停用；不能命中旧缓存，也不能进入已关闭接单的 owner。
      const withdrawnDuringDecoration = this.readWithdrawnToolResult(toolName, startTime);
      if (withdrawnDuringDecoration) return withdrawnDuringDecoration;

      const policy = tool.idempotency;
      const key = policy
        ? runtimeKernel.tools.computeToolIdempotencyKey({
            policy,
            toolName,
            args: normalizedArgs,
            context,
          })
        : undefined;
      if (policy && key) {
        const history = runtimeKernel.tools.readToolContextWorkingHistory(context);
        const cached = runtimeKernel.tools.findCachedToolOutputByIdempotencyKey({
          history,
          toolName,
          idempotencyKey: key,
        });
        if (cached) {
          const durationMs = Date.now() - startTime;
          console.log(`[ToolRegistry] ♻️ 命中幂等缓存，跳过真实执行: ${toolName} (key=${key})`);
          return {
            success: true,
            result: cached.result,
            durationMs,
            idempotency: { key, cacheHit: true },
          };
        }
      }

      const result = await withPluginRecordActor(
        () => resolveToolWriteActor(recordScope),
        () => tool.run(normalizedArgs, context),
      );
      if (typeof result === 'string' && context.parentToolCallId) {
        hostContext.toolResultReceipts?.returned(context.parentToolCallId, toolName, result);
      }
      const durationMs = Date.now() - startTime;
      console.log(`[ToolRegistry] ✅ 工具 ${toolName} 执行成功 (${durationMs}ms)`);

      return {
        success: true,
        result,
        durationMs,
        ...(policy && key ? { idempotency: { key, cacheHit: false } } : {}),
      };
    } catch (error) {
      const durationMs = Date.now() - startTime;
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error.code === 'RUN_RECOVERY_BLOCKED' || error.code === 'RUN_PAUSE_REQUESTED')
      )
        throw error;
      if (error instanceof Error && error.name === 'AbortError') {
        console.warn(`[ToolRegistry] 🛑 工具 ${toolName} 收到 AbortError，向上抛出中断语义`);
        throw error;
      }
      const errorMsg = error instanceof Error ? error.message : '未知错误';
      const errorCode = readToolExecutionErrorCode(error);
      console.error(`[ToolRegistry] ❌ 工具 ${toolName} 执行失败 (${durationMs}ms):`, errorMsg);
      return {
        success: false,
        error: errorMsg,
        ...(errorCode === undefined ? {} : { errorCode }),
        errorKind: 'execution',
        durationMs,
      };
    }
  }

  hasTool(toolName: string): boolean {
    this.ensureInitialized();
    return this.tools.has(toolName);
  }

  getToolCount(): number {
    this.ensureInitialized();
    return this.tools.size;
  }

  getStats(): {
    totalTools: number;
    toolNames: string[];
    byCategory: Record<string, string[]>;
  } {
    this.ensureInitialized();
    const toolNames = this.getAllTools().map(tool => tool.name);
    const byCategory: Record<string, string[]> = {};

    for (const name of toolNames) {
      const category = name.split('_')[0] || 'other';
      if (!byCategory[category]) {
        byCategory[category] = [];
      }
      byCategory[category].push(name);
    }

    return {
      totalTools: toolNames.length,
      toolNames,
      byCategory,
    };
  }

  validateToolCall(toolName: string, args: ToolArgs): { success: boolean; error?: string } {
    this.ensureInitialized();
    const tool = this.getTool(toolName);
    if (!tool) {
      return {
        success: false,
        error: `工具 '${toolName}' 不存在`,
      };
    }

    return tool['validateArguments'](args);
  }

  getToolInfo(toolName: string): {
    name: string;
    description: string;
    parameters: ToolParameterSchema;
    requiredParams: string[];
    optionalParams: string[];
  } | null {
    this.ensureInitialized();
    const tool = this.getTool(toolName);
    if (!tool) {
      return null;
    }

    const required = tool.parameters.required || [];
    const allParams = Object.keys(tool.parameters.properties || {});
    const optional = allParams.filter(param => !required.includes(param));

    return {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      requiredParams: required,
      optionalParams: optional,
    };
  }

  private indexToolContextDecorators(): void {
    this.toolContextDecorators.clear();
    for (const decorator of getRegisteredToolContextDecorators()) {
      for (const toolName of decorator.toolNames) {
        const existing = this.toolContextDecorators.get(toolName) ?? [];
        existing.push(decorator);
        this.toolContextDecorators.set(toolName, existing);
      }
    }
  }

  private async decorateToolContext(
    toolName: string,
    args: ToolArgs,
    context: ToolExecutionContext
  ): Promise<void> {
    const decorators = this.toolContextDecorators.get(toolName);
    if (!decorators || decorators.length === 0) {
      return;
    }
    for (const decorator of decorators) {
      await decorator.decorate(context, { toolName, args });
    }
  }

  reinitialize(): void {
    this.tools.clear();
    this.toolRegistrations.clear();
    this.hostOnlyToolNames.clear();
    this.toolContextDecorators.clear();
    this.initialized = false;
    this.initializeTools();
  }
}

export const toolRegistry = new ToolRegistry();
