import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { startDeterministicOpenAiChatServer } from '../shell-tool/harness/deterministicOpenAiChatServer.mjs';

const evidence = createEvidence('conversation-benchmark-history', { files: [
  'scripts/e2e/conversation-live/benchmark.acceptance.mjs',
  'scripts/e2e/shell-tool/harness/deterministicOpenAiChatServer.mjs',
  'scripts/development/features/desktop-probe/orchestration/probeFixtures.mjs',
  'apps/linnya-benchmark/src/cases/slidesDesignContractBaseline.ts',
  'apps/linnya-benchmark/src/cases/slidesDesignContractExperiment.ts',
] });
// 只复核已完成回答的排版和历史回读。固定回环回答不能用于评价生成文稿的质量。
const answer = '## 两组储能方案\n\n**方案甲** 先验证可用容量，再核算成本。\n\n- 试点规模为 8 MWh\n- 对照组为 12 MWh';
const server = await startDeterministicOpenAiChatServer({ sessions: {
  benchmark: [{ kind: 'assistant_text', id: 'summary', content: answer }],
} });
const test = acceptance(`benchmark-history-${process.pid}`, { evidence });
const { run } = test;
let failed;
try {
  const up = await run('up', '--size', '1400x900');
  const { projectId } = await run('fixture', 'project-overview');
  const model = {
    api_format: 'openai_compatible', provider_name: 'Benchmark', base_url: server.apiBaseFor('benchmark'),
    api_key: 'fixture-key', endpoint_model_id: 'benchmark', display_name: 'Benchmark',
    context_window_tokens: 64000, max_output_tokens: 2048, supports_image_input: false,
  };
  const { value: modelId } = await run('eval', `(async () => {
    const session = await window.electronAPI.invoke('api:get-port');
    const response = await fetch('http://127.0.0.1:' + session.port + '/api/v1/custom-api-onboarding/models', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-api-token': session.token },
      body: JSON.stringify(${JSON.stringify(model)}),
    });
    if (!response.ok) throw new Error(await response.text());
    return (await response.json()).model_id;
  })()`);
  assert.ok(modelId);
  await evidence.check('通过 Benchmark 报告的会话 ID 打开历史，回答的标题、强调和列表可读', async () => {
    const { stdout } = await promisify(execFile)(process.execPath, [
      '--import', 'tsx', 'apps/linnya-benchmark/src/main.ts', 'run', 'slides_design_contract_baseline_v1',
      '--project', projectId, '--model', modelId, '--output', join(evidence.directory, 'benchmark'),
    ], { env: { ...process.env, LINNYA_CLI_CONNECTION_FILE: up.connectionFile }, timeout: 90_000 });
    const result = JSON.parse(stdout);
    evidence.json('benchmark-run', result);
    assert.equal(result.outcome, 'completed');
    const { opened } = await run('open', result.conversation_id);
    assert.equal(opened.kind, 'conversation');
    await run('wait', '--expr', `document.querySelector('.answer-body')?.innerText.includes('12 MWh')`);
    const { value: content } = await run('eval', `[...document.querySelectorAll('.answer-body :is(h2,strong,li)')].map(node => node.innerText.trim())`);
    assert.deepEqual(content, ['两组储能方案', '方案甲', '试点规模为 8 MWh', '对照组为 12 MWh']);
    await test.screen('benchmark-answer', '--selector', '.answer-body');
  });
} catch (error) {
  failed = error;
  if (!evidence.data.checks.some(check => check.status === 'failed')) evidence.error(error);
  try { await run('shot'); } catch (captureError) { evidence.error(captureError); }
} finally {
  try { evidence.json('cleanup', await test.finish({ clean: !failed })); }
  catch (error) { failed ??= error; evidence.error(error); }
  await server.close();
  console.log(JSON.stringify(evidence.finish()));
}
if (failed) throw failed;
