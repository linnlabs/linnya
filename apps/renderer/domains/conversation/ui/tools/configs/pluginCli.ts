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

// 失败时保留投影出的标题：通用失败标题只有工具名，看不出失败的是哪条命令。错误原因仍由通用错误卡显示。
const commandCardLayout: ToolUiConfig['layout'] = {
  fullWidth: true,
  defaultCollapsed: true,
  retainPresentationOnError: true,
};

export const pluginCliToolConfigs: Record<string, ToolUiConfig> = {
  plugin_cli: {
    component: PluginCliCard,
    activity: 'command',
    icon: TerminalIcon,
    presentation: projectPluginCliPresentation,
    compactStep: projectPluginCliCompactStep,
    layout: commandCardLayout,
  },
  core_cli: {
    component: PluginCliCard,
    activity: 'command',
    icon: TerminalIcon,
    presentation: projectCoreCliPresentation,
    compactStep: projectCoreCliCompactStep,
    layout: commandCardLayout,
  },
};
