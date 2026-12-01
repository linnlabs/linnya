/**
 * plugin_cli / core_cli 工具卡：外部 linnya 命令行运行插件命令或安全 Core 子集，
 * 共享同一套命令行与结构化输出展示卡片。
 */

import { defineAsyncComponent } from 'vue';
import { TerminalIcon } from '@linnya/renderer-ui/icons';
import type { ToolUiConfig } from '../types';
import {
  projectCoreCliCompactStep,
  projectCoreCliPresentation,
  projectPluginCliCompactStep,
  projectPluginCliPresentation,
} from '../pluginCli/functions/projectPluginCliPresentation';

const PluginCliCard = defineAsyncComponent(() => import('../pluginCli/PluginCliCard.vue'));

export const pluginCliToolConfigs: Record<string, ToolUiConfig> = {
  plugin_cli: {
    component: PluginCliCard,
    activity: 'command',
    icon: TerminalIcon,
    presentation: projectPluginCliPresentation,
    compactStep: projectPluginCliCompactStep,
    layout: { fullWidth: true, defaultCollapsed: true },
  },
  core_cli: {
    component: PluginCliCard,
    activity: 'command',
    icon: TerminalIcon,
    presentation: projectCoreCliPresentation,
    compactStep: projectCoreCliCompactStep,
    layout: { fullWidth: true, defaultCollapsed: true },
  },
};
