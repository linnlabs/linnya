import { SandboxProfileRegistry } from 'src/features/sandbox/SandboxProfileRegistry';
import { SandboxService } from 'src/features/sandbox/SandboxService';
import { createSandboxEvaluatorTestRunner } from 'src/features/sandbox/testing/createSandboxEvaluatorTestRunner';
import {
  buildDeckSpecFromDirectInput,
  compileFlexInput,
  initYoga,
  isFlexComposeInput,
} from '@plugin/slides/backend-codegen';
import { pptComposeProfile, readPptComposeRawPayload } from '@plugin/slides/backend-sandbox';
import { RenderModelMapper } from '../../engine/parser/RenderModelMapper';
import { resolveDeckReadingMode } from '@plugin/slides/shared/readingMode';
import { classifyDiagnosticPriority } from '../../engine/quality/definitions';
import { collectFindings, evaluateQualityAnalysis } from '../../tools/inspectFeedback/diagnostics';
import { buildSceneGraph } from '../../tools/inspectFeedback/sceneGraph';

/** 在 ppt_compose 沙箱里执行 deck.js，取回 compose() 的原始载荷。 */
export async function executeDeckSource(stem: string, source: string) {
  const registry = new SandboxProfileRegistry();
  registry.register(pptComposeProfile);
  const sandbox = new SandboxService(registry, createSandboxEvaluatorTestRunner());
  const result = await sandbox.execute({
    profileId: 'ppt_compose',
    language: 'javascript',
    source,
    inputs: { SLIDE_W: 10, SLIDE_H: 5.625, CHART_PRESETS: [] },
  });
  if (!result.success) throw new Error(`${stem} sandbox execution failed: ${result.error?.message ?? 'unknown error'}`);
  const payload = readPptComposeRawPayload(result.value);
  if (!payload || !isFlexComposeInput(payload.rawPayload)) throw new Error(`${stem} is not a Flex compose payload`);
  return payload.rawPayload;
}

/** compose() 真正放进文稿的各页 slideKey（没写的页不计）。 */
export async function composedSlideKeys(stem: string, source: string): Promise<string[]> {
  const payload = await executeDeckSource(stem, source);
  return payload.slides.flatMap(slide => (slide.slideKey ? [slide.slideKey] : []));
}

/**
 * 把一份写给 Agent 看的 deck.js（技能示例）当作生成稿走一遍：沙箱执行、编译、映射成渲染模型，
 * 再跑和 inspect 同一套检查。不接管图片与 SVG，只适合不含这两类节点的示例；含图片或 SVG 的稿子
 * 用 ppt-coordinator-harness 走真实写稿链路。
 */
export async function inspectDeckSource(stem: string, source: string) {
  const rawPayload = await executeDeckSource(stem, source);
  await initYoga();
  const compiled = compileFlexInput(rawPayload);
  if (!compiled.input) throw new Error(`${stem} compile failed: ${compiled.error ?? 'unknown'}`);
  const deckSpec = buildDeckSpecFromDirectInput(compiled.input);
  const layout = rawPayload.layout;
  const size = typeof layout === 'object' && layout !== null && 'width' in layout
    ? { width: layout.width, height: layout.height }
    : { width: 10, height: 5.625 };
  const model = new RenderModelMapper().fromGeneratedDeck(stem, 1, stem, deckSpec, size);
  const direction = deckSpec.theme?.direction;
  const readingMode = resolveDeckReadingMode('generated', deckSpec.theme);
  const findings = collectFindings(
    evaluateQualityAnalysis(model, { fontTarget: 'office', readingMode, ...(direction ? { direction } : {}) }),
    buildSceneGraph(model),
    [],
  );
  return { model, findings, direction };
}

/** P0 / P1 级别的检查结果，写成“级别 code 第几页”，断言失败时一眼看出是哪页。 */
export function blockingFindings(findings: Awaited<ReturnType<typeof inspectDeckSource>>['findings']): string[] {
  return findings
    .map(finding => ({ finding, priority: classifyDiagnosticPriority(finding) }))
    .filter(({ priority }) => priority === 'P0' || priority === 'P1')
    .map(({ finding, priority }) => `${priority} ${finding.code} 第 ${finding.slides.join(',')} 页`);
}
