/**
 * PptInspectTool
 *
 * 检查 PPT 的布局质量。
 * 内部构建完整 feedback
 * （artifact / pageSummaries / sceneGraph / spatialAnalysis / buildStatus / findings），
 * 用它拼出给 AI 的标准化 finding observation；返回给 UI 的 data 只保留轻量摘要。
 */

import { PptInspectToolDefinition, MAX_PAGES_PER_CALL } from './definitions/PptInspectToolDefinition';
import type { ToolContext } from '@plugin/backend/toolRuntime';
import { formatWorkspaceFileLocator, parseFileLocator } from '@app/schemas/file-locator';
import {
  PptInspectToolArgsSchema,
  PptInspectToolResultSchema,
  type PptInspectToolArgs,
  type PptInspectToolResult,
} from '@plugin/slides/shared';
import {
  projectDiagnosticFindings,
  summarizeDiagnosticProjection,
} from '../features/presentationInspection';
import {
  buildInspectObservation,
  type PptInspectObservationData,
} from './inspectObservation';
import {
  requirePresentationCoordinator,
  requirePresentationInspectTargetResolver,
} from './toolSupport';
import type { ResolvedPresentationInspectTarget } from './types';

export class PptInspectTool extends PptInspectToolDefinition {
  protected override validateArguments(args: Record<string, unknown>): {
    success: boolean;
    error?: string;
  } {
    const parsed = PptInspectToolArgsSchema.safeParse(args);
    if (parsed.success) return { success: true };
    return {
      success: false,
      error: `PPT_INSPECT_ARGUMENTS_INVALID: ${parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`)
        .join('; ')}`,
    };
  }

  getExecutionSummary(output: string): string {
    try {
      const result = PptInspectToolResultSchema.parse(JSON.parse(output));
      const pages = formatSlideNumbers(result.data.selection.shownSlideNumbers);
      const summary = result.data.findingSummary;
      return `ppt_inspect：${result.data.document.title}`
        + `（${result.data.artifact.presentationId}@${result.data.artifact.versionId}），`
        + `已查 ${result.data.selection.shownSlideNumbers.length}/${result.data.artifact.slideCount} 页（${pages}），`
        + `所查范围 finding ${summary.uniqueFindingCount}/${summary.rawFindingCount}，`
        + `根因组 ${summary.rootGroupCount}，`
        + `P0/P1/P2=${summary.p0Count}/${summary.p1Count}/${summary.p2Count}。`;
    } catch {
      return 'ppt_inspect：结果无法解析。';
    }
  }

  async run(args: Record<string, unknown>, context: ToolContext): Promise<string> {
    const input = PptInspectToolArgsSchema.parse(args);

    const coordinator = requirePresentationCoordinator(context);
    const target = await resolveInspectTarget(input, context);
    const presentationId = target.presentationId;

    const inspection = await coordinator.inspectPresentation({
      presentationId,
      selection: input.slideNumber === undefined
        ? { kind: 'all' }
        : input.endSlide === undefined
          ? { kind: 'single', slideNumber: input.slideNumber }
          : {
              kind: 'range',
              fromSlideNumber: input.slideNumber,
              toSlideNumber: input.endSlide,
            },
      maxSlides: MAX_PAGES_PER_CALL,
      includeHeuristics: input.heuristics === true,
      ...(input.focus ? { focus: input.focus } : {}),
    });
    const { feedback, renderModel: limitedModel, truncated } = inspection;
    if (truncated) {
      const requested = inspection.requestedSlideNumbers;
      const ranges: string[] = [];
      for (let index = 0; index < requested.length; index += MAX_PAGES_PER_CALL) {
        const batch = requested.slice(index, index + MAX_PAGES_PER_CALL);
        ranges.push(`slideNumber=${batch[0]},endSlide=${batch[batch.length - 1]}`);
      }
      // 未完整检查的请求没有可交付的成功统计，防止前半稿的 P0=0 被当作整稿通过。
      throw new Error(`PPT_INSPECT_SCOPE_REQUIRED: presentation=${presentationId}, version=${inspection.versionId}, `
        + `totalSlides=${inspection.totalSlideCount}, requestedSlides=${requested.length}. `
        + `每次最多检查 ${MAX_PAGES_PER_CALL} 页。请依次调用 ${ranges.join('；')}。`
        + '本次未返回完整检查结果，不能据此宣称任何请求范围已验收。');
    }

    const observationData: PptInspectObservationData = {
      presentationId: limitedModel.presentationId,
      slideCount: inspection.totalSlideCount,
      truncated,
      ...feedback,
    };

    const observation = [buildInspectObservation(observationData), ...(inspection.manualEditWarnings ?? [])].join('\n');
    const findingSummary = summarizeDiagnosticProjection(
      projectDiagnosticFindings(feedback.findings),
    );
    const shownSlideNumbers = feedback.pageSummaries.map((page) => page.slideNumber);
    const toolResult: PptInspectToolResult = {
      data: {
        artifact: {
          presentationId: limitedModel.presentationId,
          versionId: inspection.versionId,
          slideCount: inspection.totalSlideCount,
        },
        document: {
          title: limitedModel.title,
          ...(target.path ? { locator: formatWorkspaceFileLocator(target.path) } : {}),
          ...(target.inode ? { inode: target.inode } : {}),
        },
        selection: {
          requestedSlideNumbers: [...inspection.requestedSlideNumbers],
          shownSlideNumbers,
          truncated,
        },
        pages: feedback.pageSummaries.map((page) => ({
          slideNumber: page.slideNumber,
          layoutKey: page.layoutKey,
          elementCount: page.elementCount,
          editableTargetCount: page.editableTargets.length,
        })),
        buildStatus: { state: 'ready' },
        findingSummary,
      },
      observation,
      observationPreviewMeta: {
        document_name: limitedModel.title,
        doc_type: 'slides/inspection',
      },
    };
    return JSON.stringify(PptInspectToolResultSchema.parse(toolResult));
  }
}

async function resolveInspectTarget(
  input: PptInspectToolArgs,
  context: ToolContext,
): Promise<ResolvedPresentationInspectTarget> {
  if (input.presentation_id !== undefined) {
    return { presentationId: input.presentation_id };
  }

  const path = input.locator ? (() => {
    const parsed = parseFileLocator(input.locator);
    if (parsed.kind !== 'workspace') {
      throw new Error('ppt_inspect 的 locator 必须使用 workspace: scheme。');
    }
    return parsed.path;
  })() : undefined;

  return requirePresentationInspectTargetResolver(context)({
    ...(path ? { path } : {}),
    ...(input.inode ? { inode: input.inode } : {}),
  });
}

function formatSlideNumbers(slideNumbers: readonly number[]): string {
  if (slideNumbers.length === 0) return '无';
  const first = slideNumbers[0];
  const last = slideNumbers[slideNumbers.length - 1];
  const contiguous = slideNumbers.every(
    (slideNumber, index) => slideNumber === first + index,
  );
  return contiguous && first !== last ? `${first}-${last}` : slideNumbers.join(',');
}
