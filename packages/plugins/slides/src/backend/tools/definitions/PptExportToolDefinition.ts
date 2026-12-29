import { BaseTool, type ToolParameterSchema } from '@plugin/backend/toolRuntime';

export abstract class PptExportToolDefinition extends BaseTool {
  readonly name = 'ppt_export';

  get description() {
    return [
      '将演示文稿导出为 PPTX 文件。',
      '返回文件名和大小。导出后用户可以下载该文件。',
    ].join(' ');
  }

  readonly parameters: ToolParameterSchema = {
    type: 'object',
    properties: {
      presentationId: {
        type: 'string',
        description: '要导出的演示文稿 ID',
      },
    },
    required: ['presentationId'],
  };
}
