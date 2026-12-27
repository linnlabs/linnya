/** 从 Linnya 外的终端运行的 `linnya` 命令，显示成一行命令加它的输出。 */

import { defineAsyncComponent } from 'vue';
import { LINNYA_COMMAND_TOOL_NAME } from '@app/schemas';
import { TerminalIcon } from '@linnya/renderer-ui/icons';
import type { ToolUiConfig } from '../types';
import {
  projectLinnyaCommandCompactStep,
  projectLinnyaCommandPresentation,
} from '../linnyaCommand/functions/projectLinnyaCommandPresentation';

const LinnyaCommandCard = defineAsyncComponent(() => import('../linnyaCommand/LinnyaCommandCard.vue'));

const linnyaCommandConfig: ToolUiConfig = {
  component: LinnyaCommandCard,
  activity: 'command',
  icon: TerminalIcon,
  presentation: projectLinnyaCommandPresentation,
  compactStep: projectLinnyaCommandCompactStep,
  // 失败时保留投影出的标题：通用失败标题只有工具名，看不出失败的是哪条命令。错误原因仍由通用错误卡显示。
  layout: { fullWidth: true, defaultCollapsed: true, retainPresentationOnError: true },
};

export const linnyaCommandToolConfigs: Record<string, ToolUiConfig> = {
  [LINNYA_COMMAND_TOOL_NAME]: linnyaCommandConfig,
  // 只读历史事件；两个工具已于 2026-12-25 并入 linnya_command，backend 不再注册同名 executable tool。
  plugin_cli: linnyaCommandConfig,
  core_cli: linnyaCommandConfig,
};
