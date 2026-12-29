import { onFirstUse, type ToolClassCtor } from '@plugin/backend/pluginContribution';
import { PptDirectionToolDefinition } from '../tools/definitions/PptDirectionToolDefinition';
import { PptExportToolDefinition } from '../tools/definitions/PptExportToolDefinition';
import { PptInspectToolDefinition } from '../tools/definitions/PptInspectToolDefinition';
import { PptPlanToolDefinition } from '../tools/definitions/PptPlanToolDefinition';

// 工具表读取完整的模型目录。只有实际校验、执行或压缩历史时才需要校验器和文稿引擎。
class Direction extends PptDirectionToolDefinition {
  protected override readonly validateArguments = onFirstUse;
  readonly getExecutionSummary = onFirstUse;
  readonly run = onFirstUse;
}

class Plan extends PptPlanToolDefinition {
  protected override readonly validateArguments = onFirstUse;
  readonly getExecutionSummary = onFirstUse;
  readonly run = onFirstUse;
}

class Inspect extends PptInspectToolDefinition {
  protected override readonly validateArguments = onFirstUse;
  readonly getExecutionSummary = onFirstUse;
  readonly run = onFirstUse;
}

// 导出工具沿用 BaseTool 的通用校验，不能凭空增加一个覆盖方法。
class Export extends PptExportToolDefinition {
  readonly getExecutionSummary = onFirstUse;
  readonly run = onFirstUse;
}

function readToolName(Tool: ToolClassCtor): string {
  return new Tool().name;
}

const names = {
  direction: readToolName(Direction),
  plan: readToolName(Plan),
  inspect: readToolName(Inspect),
  export: readToolName(Export),
} as const;

/** Agent 在启动期就要取得白名单。两个入口都从清单工具实例派生名称，避免引用执行类。 */
export const slidesToolManifest = {
  classes: [Direction, Plan, Inspect, Export],
  allNames: Object.values(names),
  names,
  agentTools: {
    slidesAgent: [
      'ask',
      'generate_image',
      'shell',
      names.direction,
      names.plan,
      'list_files',
      'read_file',
      'grep',
      'edit_file',
      'write_file',
      names.inspect,
      // 当前只允许编辑器菜单下载 PPTX。导出工具尚不交付 bytes/locator，不能进入 Agent 白名单。
      'tool_output_read',
      'subagent',
      'web_search',
      'web_read',
      'image_search',
      'task_write',
      'task_read',
      'skill',
      'process',
    ],
  },
} as const;
