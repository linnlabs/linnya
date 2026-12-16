/**
 * @file src/app-hosts/linnya/agent-registry/registry.ts
 * @description AgentRegistry：统一管理“可调用 agent（promptKey）”的定义与扩展点注册
 *
 * HistoryBuilder 与 RunBootstrapper 的初始化时机不同，各自从同一批定义注册扩展器和增强器。
 * 运行期启用状态由 AgentDefinitionResolver 判定，一次性文字生成不注册 Agent 扩展。
 */

import type { AgentDefinition, AgentRegistryDependencies } from './types';
import { historyBuilderOptionsExtenderRegistry } from 'src/app-hosts/linnya/adapters/flow/history-builder/history-builder-options-extender.registry';
import { enrichment } from '@linnlabs/linnkit/runtime-kernel';

class AgentRegistry {
  private readonly definitions = new Map<string, AgentDefinition>();

  register(def: AgentDefinition): void {
    if (this.definitions.has(def.id)) {
      // 允许重复注册同 id：保持幂等，避免热加载/多入口 import 导致重复写入
      return;
    }
    this.definitions.set(def.id, def);
  }

  get(id: string): AgentDefinition | undefined {
    return this.definitions.get(id);
  }

  list(): AgentDefinition[] {
    return Array.from(this.definitions.values());
  }

  /**
   * 注册所有 HistoryBuilderOptionsExtender
   *
   * 注意：
   * - 去重职责由 historyBuilderOptionsExtenderRegistry 自己承担（按 name 去重）
   */
  registerHistoryBuilderExtenders(): void {
    for (const def of this.definitions.values()) {
      const integrations = def.integrations;
      if (!integrations) continue;

      const extenderFactories = integrations.historyBuilderExtenders ?? [];
      for (const createExtender of extenderFactories) {
        historyBuilderOptionsExtenderRegistry.register(createExtender());
      }
    }
  }

  /**
   * 注册所有 RequestEnricher（需要依赖）
   *
   * 注意：
   * - 去重职责由 requestEnricherRegistry 自己承担（按 name 去重）
   * - 不做兜底：依赖缺失应直接抛错暴露根因
   */
  registerRequestEnrichers(deps: AgentRegistryDependencies): void {
    for (const def of this.definitions.values()) {
      const integrations = def.integrations;
      if (!integrations) continue;

      const enricherFactories = integrations.requestEnrichers ?? [];
      for (const createEnricher of enricherFactories) {
        enrichment.requestEnricherRegistry.register(createEnricher(deps));
      }
    }
  }
}

export const agentRegistry = new AgentRegistry();
