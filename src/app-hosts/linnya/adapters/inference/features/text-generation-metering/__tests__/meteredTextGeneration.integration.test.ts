import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanonicalInferencePort } from '@linnlabs/linnkit/ports';
import type { CanonicalLlmUsage } from '@linnlabs/linnkit/contracts';
import { createScriptedInferenceHarness, type ScriptedInferenceScript } from '@linnlabs/linnkit/testkit';
import type { DocumentOcrPort } from '@linnya/plugin-host-contract/backend/inferenceRuntime';
import { modelCatalog } from 'src/domains/model-catalog';
import { TextGenerationFailure } from 'src/domains/model-inference';
import * as databaseModule from 'src/electron-main/services/database';
import { createTextPdf } from 'src/features/parsers/pdfParser/testkit/createTextPdf';
import { parsePluginDocument } from 'src/plugin-sdk/backend/documentParsingRuntime';
import { getPluginInferencePort } from 'src/plugin-sdk/backend/inferenceRuntime';
import { Logger } from 'src/shared/logger';
import { createInferenceWorkerRequestHandler } from '../../../worker-requests/createInferenceWorkerRequestHandler';

// 只替换供应商。插件 SDK、解析器、Worker 请求处理和用量表都是正式实现。
const provider = vi.hoisted((): { port?: CanonicalInferencePort } => ({}));
vi.mock('../../../orchestration/createDefaultHostInferencePort', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../orchestration/createDefaultHostInferencePort')>();
  return { ...actual, createDefaultHostInferencePort: () => provider.port ?? actual.createDefaultHostInferencePort() };
});

const modelId = 'vision';
const usage: CanonicalLlmUsage = {
  inputTokens: 10, outputTokens: 4, source: 'provider-response-usage', confidence: 'actual',
};
const documentOcr: DocumentOcrPort = {
  resolveModelProfile: async () => undefined,
  recognizeDocument: async () => { throw new Error('unexpected document OCR'); },
};
let directory: string;
let database: databaseModule.DatabaseService;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'linnya-metered-text-'));
  database = new databaseModule.DatabaseService(join(directory, 'workspace.sqlite'));
  database.initialize();
  vi.spyOn(databaseModule, 'getDatabaseService').mockReturnValue(database);
});
afterEach(() => {
  provider.port = undefined;
  vi.restoreAllMocks();
  database.close();
  rmSync(directory, { recursive: true, force: true });
});

function script(turns: ScriptedInferenceScript) {
  const ai = createScriptedInferenceHarness(turns);
  provider.port = ai.getInferencePort();
  return ai;
}
function totals() {
  return database.getDb().prepare('SELECT * FROM one_shot_usage ORDER BY purpose').all();
}
function parseScannedPdf(textGeneration = getPluginInferencePort().textGeneration) {
  return parsePluginDocument({
    bytes: createTextPdf([null]), filename: 'scan.pdf', documentId: 'scan',
    temporaryDirectory: directory, pdfOcrModelId: modelId, forceVisionMode: true,
  }, { textGeneration, documentOcr });
}

describe('解析器与插件的文字请求由 Host 记用量', () => {
  it('PDF 识别一页失败后由解析器重试成功，两次请求都入账且用量相加', async () => {
    script([
      { canonicalUsage: usage, throwAfterEvents: new TextGenerationFailure('provider', 'provider_http_503', true, '繁忙') },
      { canonicalUsage: usage, contentChunks: ['扫描件正文'] },
    ]);
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const info = vi.spyOn(Logger.prototype, 'info');

    const parsed = await parseScannedPdf();

    expect(parsed.blocks[0]?.text).toBe('扫描件正文');
    expect(totals()).toMatchObject([{
      purpose: 'pdf_ocr', model_id: modelId, calls: 2, successes: 1, failures: 1, cancellations: 0,
      input_tokens: 20, output_tokens: 8,
    }]);
    expect(warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      purpose: 'pdf_ocr', modelId, kind: 'provider', code: 'provider_http_503',
    }));
    expect(info).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      purpose: 'pdf_ocr', modelId, outcome: 'success', inputTokens: 10, outputTokens: 4,
    }));
    expect(inspect([warn.mock.calls, info.mock.calls], { depth: null })).not.toContain('扫描件正文');
  });

  it('图片描述按自己的用途入账', async () => {
    script([{ canonicalUsage: usage, contentChunks: ['一只猫'] }]);
    const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } }).png().toBuffer();
    const parsed = await parsePluginDocument({
      bytes, filename: 'cat.png', documentId: 'cat', temporaryDirectory: directory, imageVisionModelId: modelId,
    }, { textGeneration: getPluginInferencePort().textGeneration, documentOcr });
    expect(parsed.blocks[0]?.text).toBe('一只猫');
    expect(totals()).toMatchObject([{ purpose: 'image_description', calls: 1, successes: 1, input_tokens: 10 }]);
  });

  it('调用方中途取消记为取消，已经报告的用量保留；开始前已取消则不请求', async () => {
    const controller = new AbortController();
    const ai = script([{ canonicalUsage: usage, contentChunks: ['半段'], assertCall: () => controller.abort() }]);
    const request = {
      purpose: 'example.summary', modelId, signal: controller.signal,
      messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: '正文' }] }],
    };
    const { textGeneration } = getPluginInferencePort();
    await textGeneration.generate(request).catch(() => undefined);
    expect(totals()).toMatchObject([{
      purpose: 'example.summary', calls: 1, successes: 0, failures: 0, cancellations: 1, input_tokens: 10,
    }]);
    await expect(textGeneration.generate(request)).rejects.toThrow();
    expect(ai.getCalls()).toHaveLength(1);
    expect(totals()).toMatchObject([{ calls: 1 }]);
  });

  it('写账失败时结束生成，解析器不会因此再次请求模型', async () => {
    const ai = script([{ canonicalUsage: usage, contentChunks: ['正文'] }]);
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const { textGeneration } = getPluginInferencePort();
    database.getDb().exec('DROP TABLE one_shot_usage');
    await expect(parseScannedPdf(textGeneration)).rejects.toThrow();
    expect(ai.getCalls()).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      purpose: 'pdf_ocr', code: 'generation_failed', unexpected: 'SqliteError:SQLITE_ERROR',
    }));
  });

  it('模型准入拒绝没有发出请求，不入账', async () => {
    vi.spyOn(modelCatalog, 'getModel').mockReturnValue(undefined);
    await expect(getPluginInferencePort().textGeneration.generate({
      purpose: 'example.summary', modelId: 'removed', messages: [{ role: 'system', content: '摘要' }],
    })).rejects.toMatchObject({ code: 'inference.model_not_found' });
    expect(totals()).toEqual([]);
  });

  it('旧插件的 Worker 请求没有用途时照常执行并记为 unspecified，用途写法不合格则在请求前拒绝', async () => {
    const ai = script([{ canonicalUsage: usage, contentChunks: ['[]'] }]);
    const handler = createInferenceWorkerRequestHandler(getPluginInferencePort(), {
      allowedOperations: new Set(['text']), modelIds: new Set([modelId]), inputFiles: [],
    });
    const context = { signal: new AbortController().signal, progress: () => undefined };
    const messages = [{ role: 'system', content: '抽取' }];
    await expect(handler.execute('text', { modelId, messages }, context)).resolves.toMatchObject({ text: '[]' });
    await expect(handler.execute('text', { modelId, messages, purpose: '用户的正文' }, context)).rejects.toThrow();
    expect(ai.getCalls()).toHaveLength(1);
    expect(totals()).toMatchObject([{ purpose: 'unspecified', calls: 1, successes: 1, input_tokens: 10 }]);
  });

  it('不合格的 purpose 被拒绝时不把原文写进日志，也不记用量', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const invalidPurpose = '用户的私密用途';
    await expect(getPluginInferencePort().textGeneration.generate({
      purpose: invalidPurpose, modelId, messages: [{ role: 'system', content: '摘要' }],
    })).rejects.toMatchObject({ code: 'invalid_request' });

    expect(totals()).toEqual([]);
    const logged = inspect(warn.mock.calls, { depth: null, maxStringLength: null });
    expect(logged).toContain('invalid_request');
    expect(logged).not.toContain(invalidPurpose);
    expect(logged).not.toContain(modelId);
  });
});
