import { describe, expect, it } from 'vitest';
import {
  analyzeAiCallBoundaryFile,
  findAiSdkImportViolations,
  type AiCallSource,
} from '../guards/model-inference-boundary/functions/analyzeAiCallBoundary';
import { evaluateAiCallBoundary } from '../guards/model-inference-boundary/functions/evaluateAiCallBoundary';
import type { AiCallLegacyAllowlistEntry } from '../guards/model-inference-boundary/definitions/aiCallLegacyAllowlist';

const ruleIds = (file: string, content: string): string[] =>
  analyzeAiCallBoundaryFile(file, content).map(violation => violation.rule);

describe('INFERENCE-28 不记用量的原始端口只能在宿主适配器与登记的装配处创建', () => {
  it('业务代码与插件创建原始端口会失败，改了导入名也一样', () => {
    expect(ruleIds(
      'src/features/example/acquisition.ts',
      [
        "import { createTextGenerationPort as openText } from 'src/app-hosts/linnya/adapters/inference';",
        'export function createPort(inferencePort: unknown) {',
        '  return openText({ inferencePort });',
        '}',
      ].join('\n'),
    )).toEqual(['INFERENCE-28']);

    expect(ruleIds(
      'packages/plugins/example/src/backend/example.ts',
      'export const port = createDefaultHostInferencePort();',
    )).toEqual(['INFERENCE-28']);
  });

  it('解析器和插件可以用拿到的受管端口发起请求', () => {
    const call = [
      "import type { TextGenerationPort } from '@plugin/backend/inferenceRuntime';",
      'export async function run(text: TextGenerationPort) {',
      '  return text.generate({ purpose: "example.summary", modelId: "m", messages: [] });',
      '}',
    ].join('\n');
    expect(ruleIds('packages/plugins/example/src/backend/example.ts', call)).toEqual([]);
    expect(ruleIds('src/features/parsers/example.ts', call)).toEqual([]);
  });

  it('一次性执行器、推理适配器与 Agent 运行装配是合法位置', () => {
    const create = 'export const port = createTextGenerationPort({ inferencePort: createDefaultHostInferencePort() });';
    for (const file of [
      'src/app-hosts/linnya/application/one-shot-generation/orchestration/example.ts',
      'src/app-hosts/linnya/adapters/inference/orchestration/example.ts',
      'src/app-hosts/linnya/adapters/runtime-assembly/graphRuntimeFactory.ts',
    ]) expect(ruleIds(file, create)).toEqual([]);
  });

  it.each([
    ['createEmbeddingPort({ recordUsage })', 'inference'],
    ['createRerankingPort({ recordUsage })', 'inference'],
    ['createImageGenerationPort({ recordUsage })', 'image-generation'],
    ['createDocumentOcrPort({ recordUsage })', 'document-ocr'],
    ['transcribeWithAiSdk(route, request)', 'transcription'],
  ])('%s 只能在自己的宿主适配器里创建', (create, adapter) => {
    const content = `export const port = ${create};`;
    expect(ruleIds(`src/app-hosts/linnya/adapters/${adapter}/orchestration/example.ts`, content)).toEqual([]);
    for (const file of [
      'src/features/example/service.ts',
      'src/app-hosts/linnya/application/example/orchestration/example.ts',
      'src/electron-main/services/serviceInitializer.ts',
      'packages/plugins/knowledge/src/backend/example.ts',
      // 适配器之间也不能互相代建。
      'src/app-hosts/linnya/adapters/runtime-assembly/graphRuntimeFactory.ts',
    ]) expect(ruleIds(file, content)).toEqual(['INFERENCE-28']);
  });

  it('装配处创建受管端口不受限制，知识库开发诊断可以创建向量与重排端口', () => {
    expect(ruleIds(
      'src/electron-main/services/serviceInitializer.ts',
      'export const ports = [createMeteredEmbeddingPort(db), createMeteredTranscriptionPort(db)];',
    )).toEqual([]);
    const diagnostics = 'packages/plugins/knowledge/dev/diagnostics/example.ts';
    expect(ruleIds(diagnostics, 'export const ports = [createEmbeddingPort(deps), createRerankingPort(deps)];')).toEqual([]);
    expect(ruleIds(diagnostics, 'export const port = createTextGenerationPort(deps);')).toEqual(['INFERENCE-28']);
  });

  it('注释和说明字符串不误报', () => {
    expect(ruleIds(
      'src/features/example/notes.ts',
      [
        '// createTextGenerationPort({ inferencePort })',
        '/* textGeneration.generate({ modelId: "m", messages: [] }) */',
        'export const guide = "createDefaultHostInferencePort 与 textGeneration.generate 只能由统一入口使用";',
      ].join('\n'),
    )).toEqual([]);
  });
});

describe('INFERENCE-29 界面生成接口只能由各自 owner 发起', () => {
  it('业务界面直接请求一次性或对话生成接口会失败', () => {
    expect(ruleIds(
      'apps/renderer/domains/editor/features/example/service.ts',
      'export async function run() { await fetch("/api/v1/ai/one-shot", { method: "POST" }); }',
    )).toEqual(['INFERENCE-29']);

    expect(ruleIds(
      'apps/renderer/domains/editor/features/example/service.ts',
      'export async function run(baseUrl: string) { await apiFetch(`${baseUrl}/api/v1/conversation/next`, { method: "POST" }); }',
    )).toEqual(['INFERENCE-29']);

    expect(ruleIds(
      'apps/renderer/domains/editor/features/example/service.ts',
      [
        "import { ONE_SHOT_GENERATION_PATH } from '@app/schemas';",
        'export async function run(baseUrl: string) {',
        '  await apiFetch(`${baseUrl}${ONE_SHOT_GENERATION_PATH}`, { method: "POST" });',
        '}',
      ].join('\n'),
    )).toEqual(['INFERENCE-29']);
  });

  it('一次性入口归 @app/model-inference，对话请求归唯一对话服务', () => {
    expect(ruleIds(
      'apps/renderer/app/model-inference/orchestration/example.ts',
      [
        "import { ONE_SHOT_GENERATION_PATH } from '@app/schemas';",
        'export async function run(baseUrl: string) {',
        '  await fetch(`${baseUrl}/api/v1/ai/one-shot`, { method: "POST" });',
        '  await fetch(`${baseUrl}${ONE_SHOT_GENERATION_PATH}`, { method: "POST" });',
        '}',
      ].join('\n'),
    )).toEqual([]);

    expect(ruleIds(
      'apps/renderer/domains/conversation/services/conversationService.ts',
      'export async function run() { await fetch("/api/v1/conversation/next", { method: "POST" }); }',
    )).toEqual([]);
  });

  it('注释、普通说明字符串和非请求函数不误报', () => {
    expect(ruleIds(
      'apps/renderer/domains/editor/features/example/guide.ts',
      [
        '// 不要再直接请求 /api/v1/conversation/next',
        '/* apiFetch("/api/v1/ai/one-shot") */',
        'export const hint = "生成请求统一经过 /api/v1/ai/one-shot 或 ONE_SHOT_GENERATION_PATH";',
        'export function describe(endpoint: string) { return endpoint; }',
        'describe("/api/v1/conversation/next");',
      ].join('\n'),
    )).toEqual([]);
  });

  it('.vue 的 script setup 直接请求一次性生成接口会失败并报告原文件行号', () => {
    const file = 'apps/renderer/domains/editor/ui/Example.vue';
    const violations = analyzeAiCallBoundaryFile(
      file,
      [
        '<template>',
        '  <button @click="run">Generate</button>',
        '</template>',
        '',
        '<script setup lang="ts">',
        'async function run() {',
        '  await fetch("/api/v1/ai/one-shot", { method: "POST" });',
        '}',
        '</script>',
      ].join('\n'),
    );
    expect(violations).toMatchObject([{
      rule: 'INFERENCE-29',
      file,
      line: 7,
    }]);
  });
});

describe('INFERENCE-30 业务代码不得直接 fetch 供应商模型接口', () => {
  it('业务代码 fetch 供应商模型接口会失败', () => {
    expect(ruleIds(
      'src/features/example/providerRequest.ts',
      'export async function run() { return fetch("https://provider.example/v1/chat/completions", { method: "POST" }); }',
    )).toEqual(['INFERENCE-30']);

    expect(ruleIds(
      'src/features/example/providerRequest.ts',
      [
        'export async function run(baseUrl: string) {',
        '  const url = new URL("audio/transcriptions", `${baseUrl}/`).toString();',
        '  return fetch(url, { method: "POST" });',
        '}',
      ].join('\n'),
    )).toEqual(['INFERENCE-30']);
  });

  it('各模型能力的出口实现目录是合法位置', () => {
    expect(ruleIds(
      'src/app-hosts/linnya/adapters/inference/capabilities/ai-sdk/orchestration/example.ts',
      'export async function run() { return fetch("https://provider.example/v1/chat/completions", { method: "POST" }); }',
    )).toEqual([]);

    expect(ruleIds(
      'src/app-hosts/linnya/adapters/provider-model-discovery/orchestration/example.ts',
      'export async function run() { return fetch("https://ollama.example/api/tags"); }',
    )).toEqual([]);

    expect(ruleIds(
      'packages/linnkit-provider-ai-sdk/src/example.ts',
      'export async function run() { return fetch("https://provider.example/v1/responses", { method: "POST" }); }',
    )).toEqual([]);
  });

  it('注释、提示文案和未发请求的路径字符串不误报', () => {
    expect(ruleIds(
      'src/features/example/hint.ts',
      [
        '// fetch("https://provider.example/v1/chat/completions")',
        '/* fetch("https://provider.example/v1/embeddings") */',
        'export const hint = "基础地址不要包含 /chat/completions、/responses 或 /embeddings";',
        'export const endpoint = "/v1/rerank";',
      ].join('\n'),
    )).toEqual([]);
  });
});

describe('INFERENCE-04 Provider SDK 导入扫描覆盖 packages', () => {
  it('插件包导入 ai 或 @ai-sdk 会失败', () => {
    expect(findAiSdkImportViolations(
      'packages/plugins/knowledge/src/backend/example.ts',
      "import { generateText } from 'ai';\n",
    ).map(violation => violation.rule)).toEqual(['INFERENCE-04']);

    expect(findAiSdkImportViolations(
      'packages/plugins/example/src/backend/example.ts',
      "import { createOpenAI } from '@ai-sdk/openai';\n",
    ).map(violation => violation.rule)).toEqual(['INFERENCE-04']);
  });

  it('正式 adapter package 与 Host ai-sdk capability 是合法 owner', () => {
    expect(findAiSdkImportViolations(
      'packages/linnkit-provider-ai-sdk/src/providers/factoryRegistry.ts',
      "import { streamText } from 'ai';\nimport { createOpenAI } from '@ai-sdk/openai';\n",
    )).toEqual([]);
    expect(findAiSdkImportViolations(
      'src/app-hosts/linnya/adapters/inference/capabilities/ai-sdk/orchestration/example.ts',
      "import { streamText } from 'ai';\n",
    )).toEqual([]);
    expect(findAiSdkImportViolations(
      'src/app-hosts/linnya/adapters/transcription/capabilities/ai-sdk/orchestration/example.ts',
      "import { transcribe } from 'ai';\n",
    )).toEqual([]);
    // 转写功能本身不接触供应商，只有 Host 适配器可以。
    expect(findAiSdkImportViolations(
      'src/features/transcription/example.ts',
      "import { transcribe } from 'ai';\n",
    ).map(violation => violation.rule)).toEqual(['INFERENCE-04']);
  });

  it('注释和字符串里的 import 说明不误报', () => {
    expect(findAiSdkImportViolations(
      'packages/plugins/knowledge/src/backend/note.ts',
      [
        "// import { generateText } from 'ai';",
        "/* import { createOpenAI } from '@ai-sdk/openai'; */",
        'export const sample = "import { streamText } from \'ai\'";',
      ].join('\n'),
    )).toEqual([]);
  });
});

describe('AI 调用存量名单只减不增', () => {
  const allowlistEntry = (
    file: string,
    rule: AiCallLegacyAllowlistEntry['rule'] = 'INFERENCE-28',
    count = 1,
  ): AiCallLegacyAllowlistEntry => ({
    file,
    rule,
    count,
    reason: '测试存量',
    destination: '后续批次迁移',
  });

  const source = (file: string, content: string): AiCallSource => ({ file, content });

  it('登记在存量名单且命中数量一致的旧调用放行', () => {
    const file = 'src/features/example/legacy.ts';
    const violations = evaluateAiCallBoundary(
      [source(file, 'export const port = createDefaultHostInferencePort();')],
      [allowlistEntry(file)],
    );
    expect(violations).toEqual([]);
  });

  it('名单外新增与超出基线数量都会失败', () => {
    const unlisted = evaluateAiCallBoundary(
      [source(
        'src/features/example/newCaller.ts',
        'export const port = createDefaultHostInferencePort();',
      )],
      [],
    );
    expect(unlisted).toMatchObject([{
      rule: 'INFERENCE-28',
      file: 'src/features/example/newCaller.ts',
      detail: expect.stringContaining('未登记在存量名单'),
    }]);

    const file = 'src/features/example/legacy.ts';
    const overBaseline = evaluateAiCallBoundary(
      [source(
        file,
        [
          'export const first = createDefaultHostInferencePort();',
          'export const second = createDefaultHostInferencePort();',
        ].join('\n'),
      )],
      [allowlistEntry(file, 'INFERENCE-28', 1)],
    );
    expect(overBaseline).toMatchObject([{
      rule: 'INFERENCE-28',
      file,
      detail: expect.stringContaining('超出存量基线'),
    }]);
  });

  it('名单里的文件不存在或不再命中会失败并提示删除该条', () => {
    const missing = evaluateAiCallBoundary(
      [source('src/features/example/other.ts', 'export const ok = true;')],
      [allowlistEntry('src/features/example/deleted.ts')],
    );
    expect(missing).toMatchObject([{
      rule: 'INFERENCE-28',
      file: 'src/features/example/deleted.ts',
      detail: expect.stringContaining('文件不存在'),
    }]);
    expect(missing[0]?.detail).toContain('删除该条');

    const noLongerHits = evaluateAiCallBoundary(
      [source('src/features/example/migrated.ts', 'export const ok = true;')],
      [allowlistEntry('src/features/example/migrated.ts')],
    );
    expect(noLongerHits).toMatchObject([{
      rule: 'INFERENCE-28',
      file: 'src/features/example/migrated.ts',
      detail: expect.stringContaining('不再命中'),
    }]);
    expect(noLongerHits[0]?.detail).toContain('删除该条');
  });

  it('命中减少但未收紧 count 也会失败，避免基线偷偷放宽', () => {
    const file = 'src/features/example/legacy.ts';
    const reduced = evaluateAiCallBoundary(
      [source(file, 'export const port = createDefaultHostInferencePort();')],
      [allowlistEntry(file, 'INFERENCE-28', 2)],
    );
    expect(reduced).toMatchObject([{
      rule: 'INFERENCE-28',
      file,
      detail: expect.stringContaining('收紧'),
    }]);
  });
});
