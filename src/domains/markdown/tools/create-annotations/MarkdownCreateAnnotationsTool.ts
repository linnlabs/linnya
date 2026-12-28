/**
 * @file MarkdownCreateAnnotationsTool.ts
 * @description 审阅用的 Markdown 评论工具：按段落短编号和可选原文写入一条或多条评论。
 * 定位复用评论定位器，写入经统一批注用例提交为一个文档版本；找不到的编号跳过，原文对不上的改为评论整段。
 */

import { DocumentCommentBodySchema } from '@app/schemas';
import { z } from 'zod';
import { DocumentCommentError } from 'src/domains/comments';
import {
  BaseTool,
  type StructuredToolResult,
  type ToolContext,
  type ToolParameterSchema,
} from '../../../../tools/types';
import {
  createMarkdownAnnotations,
  type MarkdownAnnotationCreationDraft,
} from '../../features/annotations';
import { createMarkdownCommentLocator } from '../../features/document-comments';
import { MarkdownDocumentService } from '../../features/document-storage';

const MarkdownCommentInputSchema = z.object({
  ref: z.string().trim().min(1),
  quote: z.string().trim().optional(),
  comment: DocumentCommentBodySchema,
}).strict();

const MarkdownCreateAnnotationsArgsSchema = z.object({
  comments: z.array(MarkdownCommentInputSchema).min(1),
}).strict();

interface AnnotationResult {
  ref: string;
  status: 'created' | 'skipped';
  annotationId?: string;
  quoteMatched?: boolean;
}

interface MarkdownCreateAnnotationsResultData {
  documentId: string;
  results: AnnotationResult[];
  createdCount: number;
  skippedCount: number;
}

interface ReviewToolContextFields {
  document_id?: string;
  expected_document_version?: number;
  review_run_id?: string;
  agent_id?: string;
  agent_name?: string;
  chunk_index?: number;
  total_chunks?: number;
}

function readReviewToolContextFields(context: ToolContext): ReviewToolContextFields {
  const fields: ReviewToolContextFields = {};
  const value: unknown = context;
  if (!value || typeof value !== 'object') return fields;
  if ('document_id' in value && typeof value.document_id === 'string') {
    fields.document_id = value.document_id;
  }
  if (
    'expected_document_version' in value
    && typeof value.expected_document_version === 'number'
  ) {
    fields.expected_document_version = value.expected_document_version;
  }
  if ('review_run_id' in value && typeof value.review_run_id === 'string') {
    fields.review_run_id = value.review_run_id;
  }
  if ('agent_id' in value && typeof value.agent_id === 'string') {
    fields.agent_id = value.agent_id;
  }
  if ('agent_name' in value && typeof value.agent_name === 'string') {
    fields.agent_name = value.agent_name;
  }
  if ('chunk_index' in value && typeof value.chunk_index === 'number') {
    fields.chunk_index = value.chunk_index;
  }
  if ('total_chunks' in value && typeof value.total_chunks === 'number') {
    fields.total_chunks = value.total_chunks;
  }
  return fields;
}

function formatArgumentIssues(error: z.ZodError): string {
  const details = error.issues
    .map(issue => `${issue.path.length > 0 ? issue.path.map(String).join('.') : 'arguments'}: ${issue.message}`)
    .join('；');
  return `comments 参数不符合要求：${details}`;
}

export class MarkdownCreateAnnotationsTool extends BaseTool {
  readonly name = 'markdown_create_annotations';

  get description() {
    return `在当前审阅的文档里写评论，一次可以写多条。

参数 comments 是一个列表，每条包含：
- ref：要评论的段落，用 document_fragment 里的短编号，例如 #aZ3kP9。不要猜测编号。
- quote（可选）：这一段里被评论的原文，从几个字到一两句。照抄原文，不要改写，不要跨段。针对某几个字或某句话时填写；针对整段时不填。
- comment：评论内容，直接写问题和建议，不使用 Markdown 格式。

同一段里有几个不同的问题，就写成几条，各自给出 quote。
编号找不到的那条不会写入；quote 对不上原文的那条会改为评论整段。结果里会说明是哪几条。`;
  }

  readonly parameters: ToolParameterSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      comments: {
        type: 'array',
        minItems: 1,
        description: '要写的评论，按在文档里出现的先后排列',
        items: {
          type: 'object',
          description: '单条评论',
          additionalProperties: false,
          properties: {
            ref: { type: 'string', description: '段落的短编号，例如 #aZ3kP9' },
            quote: { type: 'string', description: '这一段里被评论的原文，照抄；评论整段时不填' },
            comment: { type: 'string', description: '评论内容' },
          },
          required: ['ref', 'comment'],
        },
      },
    },
    required: ['comments'],
  };

  protected override validateArguments(args: Record<string, unknown>): {
    success: boolean;
    error?: string;
  } {
    const parsed = MarkdownCreateAnnotationsArgsSchema.safeParse(args);
    return parsed.success
      ? { success: true }
      : { success: false, error: formatArgumentIssues(parsed.error) };
  }

  async run(args: Record<string, unknown>, context: ToolContext): Promise<string> {
    const validation = this.validateArguments(args);
    if (!validation.success) {
      return this.buildErrorResult(validation.error ?? 'Invalid arguments');
    }
    const { comments } = MarkdownCreateAnnotationsArgsSchema.parse(args);

    const databaseService = context.databaseService;
    if (!databaseService) {
      return this.buildErrorResult('Workspace database not available in tool context.');
    }

    const reviewContext = readReviewToolContextFields(context);
    const documentId = reviewContext.document_id;
    const expectedDocumentVersion = reviewContext.expected_document_version;
    const reviewRunId = reviewContext.review_run_id;
    const agentId = reviewContext.agent_id;
    const agentName = reviewContext.agent_name;
    const chunkIndex = reviewContext.chunk_index;

    if (typeof documentId !== 'string' || documentId.trim().length === 0) {
      return this.buildErrorResult('当前审阅上下文缺少 document_id（应由 ReviewRequestEnricher 自动注入）');
    }
    if (
      typeof expectedDocumentVersion !== 'number'
      || !Number.isSafeInteger(expectedDocumentVersion)
      || expectedDocumentVersion <= 0
    ) {
      return this.buildErrorResult('当前审阅上下文缺少有效的 expected_document_version');
    }
    if (typeof agentName !== 'string' || agentName.trim().length === 0) {
      return this.buildErrorResult('当前审阅上下文缺少 agent_name（应由 ReviewRequestEnricher 自动注入）');
    }

    try {
      const db = databaseService.getDb();
      const documentService = new MarkdownDocumentService(db);
      const locate = await createMarkdownCommentLocator({ store: documentService, documentId });

      const results: AnnotationResult[] = [];
      const drafts: MarkdownAnnotationCreationDraft[] = [];
      const createdResultIndexes: number[] = [];
      const unmatchedQuoteRefs: string[] = [];
      const ambiguousQuoteRefs: string[] = [];
      const skippedRefs: string[] = [];

      for (const item of comments) {
        const quote = item.quote && item.quote.length > 0 ? item.quote : null;
        let located: Awaited<ReturnType<typeof locate>>;
        try {
          located = await locate(item.ref, quote);
        } catch (error) {
          if (error instanceof DocumentCommentError && error.code === 'part_not_found') {
            results.push({
              ref: item.ref,
              status: 'skipped',
              ...(quote !== null ? { quoteMatched: false } : {}),
            });
            skippedRefs.push(item.ref);
            continue;
          }
          throw error;
        }

        if (quote === null) {
          const resultIndex = results.length;
          results.push({ ref: item.ref, status: 'created' });
          createdResultIndexes.push(resultIndex);
          drafts.push({ blockId: located.part, content: item.comment });
          continue;
        }

        if (located.match?.status === 'ok') {
          const resultIndex = results.length;
          results.push({ ref: item.ref, status: 'created', quoteMatched: true });
          createdResultIndexes.push(resultIndex);
          drafts.push({ blockId: located.part, content: item.comment, quote: located.match.quote });
          continue;
        }

        if (located.match?.status === 'not_found') unmatchedQuoteRefs.push(item.ref);
        else if (located.match?.status === 'ambiguous') ambiguousQuoteRefs.push(item.ref);
        const resultIndex = results.length;
        results.push({ ref: item.ref, status: 'created', quoteMatched: false });
        createdResultIndexes.push(resultIndex);
        drafts.push({ blockId: located.part, content: item.comment });
      }

      const creation = createMarkdownAnnotations({
        store: documentService,
        documentId,
        expectedDocumentVersion,
        drafts,
        author: agentName,
        meta: {
          source: 'review',
          ...(reviewRunId ? { reviewRunId } : {}),
          ...(agentId ? { agentId } : {}),
          ...(chunkIndex !== undefined ? { chunkIndex } : {}),
        },
      });
      creation.created.forEach((created, index) => {
        const resultIndex = createdResultIndexes[index];
        const result = resultIndex === undefined ? undefined : results[resultIndex];
        if (!result) return;
        results[resultIndex] = { ...result, annotationId: created.annotation.id };
      });

      const createdCount = creation.created.length;
      const skippedCount = skippedRefs.length;
      const resultData: MarkdownCreateAnnotationsResultData = {
        documentId,
        results,
        createdCount,
        skippedCount,
      };
      const toolResult: StructuredToolResult<MarkdownCreateAnnotationsResultData> = {
        data: resultData,
        observation: this.buildObservationText({
          createdCount,
          unmatchedQuoteRefs,
          ambiguousQuoteRefs,
          skippedRefs,
        }),
      };
      return JSON.stringify(toolResult, null, 2);
    } catch (error) {
      return this.buildErrorResult(error instanceof Error ? error.message : 'Unknown error');
    }
  }

  private buildErrorResult(message: string): string {
    const data: MarkdownCreateAnnotationsResultData = {
      documentId: '',
      results: [],
      createdCount: 0,
      skippedCount: 0,
    };
    const result: StructuredToolResult<MarkdownCreateAnnotationsResultData> = {
      data,
      observation: `写评论失败: ${message}`,
    };
    return JSON.stringify(result, null, 2);
  }

  private buildObservationText(input: {
    readonly createdCount: number;
    readonly unmatchedQuoteRefs: readonly string[];
    readonly ambiguousQuoteRefs: readonly string[];
    readonly skippedRefs: readonly string[];
  }): string {
    const lines: string[] = [];
    if (input.createdCount > 0) {
      lines.push(`已写入 ${input.createdCount} 条评论。`);
    }
    if (input.unmatchedQuoteRefs.length > 0) {
      lines.push(`其中 ${input.unmatchedQuoteRefs.join('、')} 的 quote 在原文里找不到，已改为评论整段，不用重写。`);
    }
    if (input.ambiguousQuoteRefs.length > 0) {
      lines.push(`其中 ${input.ambiguousQuoteRefs.join('、')} 的 quote 在原文里出现多次，已改为评论整段，不用重写。`);
    }
    if (input.skippedRefs.length > 0) {
      lines.push(`${input.skippedRefs.join('、')} 在当前文档里找不到，没有写入。`);
    }
    return lines.join('\n');
  }

  getExecutionSummary(output: string): string {
    try {
      const parsed: unknown = JSON.parse(output);
      if (parsed && typeof parsed === 'object' && 'data' in parsed) {
        const data = parsed.data;
        if (
          data
          && typeof data === 'object'
          && 'createdCount' in data
          && typeof data.createdCount === 'number'
        ) {
          return `已写入 ${data.createdCount} 条评论。`;
        }
      }
      return '执行了评论创建工具。';
    } catch {
      return '执行 markdown_create_annotations 工具。';
    }
  }
}
