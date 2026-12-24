/**
 * @file ReadFileTool.ts
 * @description `read_file` 的模型 schema 与 application use case 适配器。
 */

import {
  FileLocatorInputSchema,
  WORKSPACE_READ_FILE_DEFAULT_LIMIT,
  WORKSPACE_READ_FILE_DOCUMENT_DEFAULT_MAX_CHARS,
  WORKSPACE_READ_FILE_DOCUMENT_MAX_CHARS,
  WORKSPACE_READ_FILE_MAX_LIMIT,
  WORKSPACE_READ_FILE_PDF_FIND_MAX_PAGES,
  WORKSPACE_READ_FILE_PDF_MAX_PAGES,
  WorkspaceReadFileArgsSchema,
  WorkspaceReadFileResultSchema,
} from '@app/schemas';
import { readFileForTool } from '../../../app-hosts/linnya/application/file-read';
import { BaseTool, type ToolContext, type ToolParameterSchema } from '../../types';
import { validateWorkspaceFileToolArguments } from '../shared/workspaceFileToolContract';

export class ReadFileTool extends BaseTool {
  readonly name = 'read_file';
  readonly argumentValidationErrorCode = 'READ_FILE_ARGUMENTS_INVALID';
  get description() {
    return [
      'Read a project VFS file, a current-conversation file, or a host absolute file through one explicit locator contract.',
      'Use workspace:/..., conversation:/..., or file:///...; bare paths are invalid and never trigger source guessing.',
      'Text uses the mainstream 1-based line window: offset is the starting line and limit is the maximum number of lines. Returned source lines are numbered for precise grep/edit/inspect follow-up.',
      'Plain-text receipts give character and Han counts for this returned body window and the complete source text. Characters are Unicode code points including whitespace and punctuation; Han uses Unicode Script=Han. Counts exclude line labels, paging hints and citation source appendices. Structured DocumentView and images do not report these text counts.',
      'Structured DocumentView alone uses offset_chars/max_chars. For Agent runs, JPEG, PNG, WebP and rendered PDF pages are attached when the model accepts tool result images. Otherwise the Agent receives image metadata only. Images already in context are not attached again.',
      'If a tool-output truncation hint appears, use its tool_output_read call to finish this returned window before following the file next-page hint. Blob character offsets are not file line numbers or DocumentView offsets.',
      `Read the text layer of a PDF at a conversation: or file: locator without OCR. pages="15-18" reads up to ${WORKSPACE_READ_FILE_PDF_MAX_PAGES} pages. find="phrase" searches up to ${WORKSPACE_READ_FILE_PDF_FIND_MAX_PAGES} pages per call, ignoring full/half width, case and whitespace, and lists matching pages. For scans, charts or tables, use view="page_image" with a single page number in pages to render a JPEG. PDF reads do not use offset/limit.`,
      'Office, archives, other binary formats, and unsupported encodings must first be converted with Shell/CLI.',
      'Use inode only for Workspace identity. view="document" is also Workspace-only.',
      'Provide exactly one of locator or inode. Never send both. Text and DocumentView window fields cannot be mixed.',
      'Markdown citations appear as canonical [@XXXXXX] tokens with same-window source metadata.',
    ].join('\n');
  }

  // 模型目录使用各协议共有的顶层 object；互斥身份等跨字段规则由下方正式 admission 执行。
  // 顶层 oneOf 会被 Anthropic 拒绝，不能把执行校验的分支复制到模型输入 schema。
  readonly parameters: ToolParameterSchema = {
    type: 'object',
    properties: {
      locator: {
        type: 'string',
        minLength: 1,
        description:
          '明确的文件 locator：workspace:/...、conversation:/... 或 file:///...。不接受裸路径，也不跨地址空间 fallback。',
      },
      inode: {
        type: 'string',
        minLength: 1,
        description: '已有 Workspace 节点的稳定 inode。与 locator 二选一。',
      },
      offset: {
        type: 'integer',
        minimum: 1,
        description: '普通文本的 1-based 起始行；省略时为 1。图片与 DocumentView 禁止传入。',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: WORKSPACE_READ_FILE_MAX_LIMIT,
        description: `普通文本的最大行数；默认 ${WORKSPACE_READ_FILE_DEFAULT_LIMIT}，最大 ${WORKSPACE_READ_FILE_MAX_LIMIT}。图片与 DocumentView 禁止传入。`,
      },
      offset_chars: {
        type: 'integer',
        minimum: 0,
        description: '仅 DocumentView 使用的字符偏移；省略时为 0。',
      },
      max_chars: {
        type: 'integer',
        minimum: 1,
        maximum: WORKSPACE_READ_FILE_DOCUMENT_MAX_CHARS,
        description: `仅 DocumentView 使用的最大字符数；默认 ${WORKSPACE_READ_FILE_DOCUMENT_DEFAULT_MAX_CHARS}，最大 ${WORKSPACE_READ_FILE_DOCUMENT_MAX_CHARS}。`,
      },
      pages: {
        type: 'string',
        description: `仅 PDF：要读的页，如 "17" 或 "15-18"，一次最多 ${WORKSPACE_READ_FILE_PDF_MAX_PAGES} 页；与 find 同用时是查找范围。`,
      },
      find: {
        type: 'string',
        minLength: 1,
        description: '仅 PDF：查找文字，返回命中页和上下文；忽略全半角、大小写和空白。',
      },
      view: {
        type: 'string',
        enum: ['text', 'document', 'page_image'],
        description: '省略或 text 为普通阅读；document 只用于 Workspace 结构化视图；page_image 把 PDF 的一页（pages 给单页）渲染成图片。',
      },
    },
    required: [],
    additionalProperties: false,
  };

  protected override validateArguments(args: Record<string, unknown>): {
    success: boolean;
    error?: string;
  } {
    if ('locator' in args && !FileLocatorInputSchema.safeParse(args.locator).success) {
      return {
        success: false,
        error:
          '[READ_FILE_LOCATOR_INVALID] locator 必须使用 workspace:/、conversation:/ 或 file:/// 开头的完整地址，路径里不能有 .. 或空的一段。\n修正地址后再调用。最小结构示例：{"locator":"workspace:/report.md"}',
      };
    }
    return validateWorkspaceFileToolArguments({
      args,
      schema: WorkspaceReadFileArgsSchema,
      errorCode: this.argumentValidationErrorCode,
      toolName: this.name,
      example: { locator: 'workspace:/report.md' },
    });
  }

  getExecutionSummary(output: string): string {
    try {
      const parsed = WorkspaceReadFileResultSchema.parse(JSON.parse(output));
      return `read_file：${parsed.data.locator} (${parsed.data.content_type})`;
    } catch {
      return 'read_file：结果格式异常，无法确认读取内容。';
    }
  }

  async run(rawArgs: Record<string, unknown>, context: ToolContext): Promise<string> {
    return readFileForTool({
      args: WorkspaceReadFileArgsSchema.parse(rawArgs),
      rawArgs,
      context,
    });
  }
}
