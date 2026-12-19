/**
 * @file registry.ts
 * @description Tool UI Registry 总装文件
 *
 * 职责：
 * - 从 renderer plugin registry 汇聚工具卡贡献
 * - 导出唯一的 TOOL_UI_REGISTRY 供前端消费
 *
 * 新增工具卡片时，应由对应插件贡献 toolCards，避免 UI 卡片和工具启停状态分叉。
 */

import type { ToolUiActivity, ToolUiConfig, ToolUiEntry } from './types';
import type { ToolCallMessage } from '../../types';
import type { ToolStatusFacts } from '../../shared/execution-presentation/definitions/runStatus';
import { isAliasConfig } from './types';
import { listToolCards } from '@/app/plugins/registry';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';

export interface ResolvedToolUiConfig {
  readonly uiKey: string;
  readonly config: ToolUiConfig;
}

export function getToolUiRegistry(): Readonly<Record<string, ToolUiEntry>> {
  const enabledPluginsStore = useEnabledPluginsStore();
  return listToolCards(enabledPluginsStore.enabledPluginIds);
}

/**
 * 解析工具的最终 UI 配置
 *
 * - 普通条目（ToolUiConfig）：直接返回
 * - 别名条目（ToolUiAliasConfig）：根据 args/result 动态解析到已注册的渲染配置
 * - 别名不允许嵌套：如果解析到的 key 仍然是别名，返回 null
 */
export function resolveToolUiConfig(
  toolName: string,
  args: unknown,
  result?: unknown,
): ToolUiConfig | null {
  return resolveToolUiConfigWithKey(toolName, args, result)?.config ?? null;
}

/** presentation 已固定最终 uiKey 后只允许直接读取，禁止再次执行 alias resolver。 */
export function readToolUiConfigByKey(uiKey: string): ToolUiConfig | null {
  const entry = getToolUiRegistry()[uiKey];
  return !entry || isAliasConfig(entry) ? null : entry;
}

/** alias 只在 registry owner 内解析一次，并把最终 key 与配置一并交给 admission。 */
export function resolveToolUiConfigWithKey(
  toolName: string,
  args: unknown,
  result?: unknown,
): ResolvedToolUiConfig | null {
  const registry = getToolUiRegistry();
  const entry = registry[toolName];
  if (!entry) return null;

  if (!isAliasConfig(entry)) return { uiKey: toolName, config: entry };

  const resolvedKey = entry.resolveUiKey(args, result);
  if (!resolvedKey) return null;

  const resolved = registry[resolvedKey];
  if (!resolved || isAliasConfig(resolved)) return null;

  return { uiKey: resolvedKey, config: resolved };
}

/**
 * 声明了某种活动类别的工具名。历史窗口按收起读取时，用它告诉后端哪些工具的结果要留在外面。
 * 别名条目要看参数才知道落到哪张卡，后端判断不了，这里不算；目前没有别名落到交付成果类卡片。
 */
export function listToolNamesWithActivity(activity: ToolUiActivity): string[] {
  return Object.entries(getToolUiRegistry())
    .filter(([, entry]) => !isAliasConfig(entry) && entry.activity === activity)
    .map(([toolName]) => toolName);
}

/**
 * 状态行与终态折叠读取工具 owner 声明的活动类别。已 admission 的消息按固定 uiKey 读取，
 * 与工具卡选择配置的方式一致；没有声明时返回 undefined，由调用方落到通用文字。
 */
export function readToolMessageActivity(message: ToolCallMessage): ToolUiActivity | undefined {
  return readToolMessageUiConfig(message)?.config.activity;
}

/** 状态行读取工具 owner 的声明：最终 uiKey（判断一段工作在哪个工具开始时结束）、活动类别与专用文字。 */
export function readToolMessageStatusFacts(message: ToolCallMessage): ToolStatusFacts | null {
  const resolved = readToolMessageUiConfig(message);
  return resolved ? projectToolStatusFacts(resolved) : null;
}

/**
 * 只有工具名、没有消息时的状态声明（工作台列出别的对话正在做什么）。
 * 别名工具要看参数才知道落到哪张卡，这里解析不出时返回 null，由调用方落到通用文字。
 */
export function readToolStatusFacts(toolName: string): ToolStatusFacts | null {
  const resolved = resolveToolUiConfigWithKey(toolName, {});
  return resolved ? projectToolStatusFacts(resolved) : null;
}

function projectToolStatusFacts(resolved: ResolvedToolUiConfig): ToolStatusFacts {
  return {
    uiKey: resolved.uiKey,
    ...(resolved.config.activity ? { activity: resolved.config.activity } : {}),
    ...(resolved.config.runStatus ? { runStatus: resolved.config.runStatus } : {}),
  };
}

function readToolMessageUiConfig(message: ToolCallMessage): ResolvedToolUiConfig | null {
  const uiKey = message.toolPresentation?.uiKey;
  if (uiKey) {
    const config = readToolUiConfigByKey(uiKey);
    return config ? { uiKey, config } : null;
  }
  return resolveToolUiConfigWithKey(message.metadata.tool_name, message.metadata.args ?? {}, message.metadata.data);
}
