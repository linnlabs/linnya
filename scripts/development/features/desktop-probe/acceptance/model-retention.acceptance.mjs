import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createEvidence } from '../../../../test-runner/features/acceptance-evidence/createEvidence.mjs';
import { acceptance } from './probeAcceptance.mjs';

const evidence = createEvidence('probe-model-retention', {
  files: ['scripts/development/features/desktop-probe/acceptance/model-retention.acceptance.mjs'],
});
// 只在全新的合成实例中移除凭据。证据只记录模型目录指纹，不收集凭据或探针请求。
const test = acceptance(`models-${randomUUID()}`);
const { run, probe } = test;
const evaluate = async body => (await run('eval', `(async () => {
  const { port, token } = await window.electronAPI.invoke('api:get-port');
  const api = async (route, options) => {
    const response = await fetch('http://127.0.0.1:' + port + '/api/v1/' + route, {
      ...options, headers: { 'Content-Type': 'application/json', 'X-API-Token': token },
    });
    if (!response.ok) throw Error(route + ' HTTP ' + response.status);
    return response.json();
  };
  ${body}
})()`)).value;

function catalogFiles(directory) {
  return readdirSync(directory).filter(name => name.endsWith('.json')).sort().map(name => {
    const path = join(directory, name);
    return { name, mtimeMs: statSync(path).mtimeMs, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') };
  });
}

try {
  const up = await run('up', '--window', 'hidden');
  const models = join(up.root, 'workspace', 'Models');
  const credentials = join(up.root, 'user-data', 'AIService', 'config', 'credentials.json');
  const id = await evaluate(`return (await api('custom-api-onboarding/models', {
    method: 'POST', body: JSON.stringify({
      api_format: 'openai_compatible', provider_name: 'Synthetic', base_url: 'http://127.0.0.1:42819/v1',
      api_key: 'fixture-key', endpoint_model_id: 'synthetic', display_name: 'Synthetic',
      context_window_tokens: 64000, max_output_tokens: 2048, supports_image_input: false,
    }),
  })).model_id`);
  const availability = () => evaluate(`return (await api('model-picker')).custom_models
    .find(model => model.model_config_id === ${JSON.stringify(id)})?.runtime_available`);
  assert.equal(await availability(), true);
  const original = catalogFiles(models);
  evidence.json('catalog', original);

  await evidence.check('普通重启保留工作区模型与可用凭据', async () => {
    await run('restart');
    assert.deepEqual(catalogFiles(models), original);
    assert.equal(await availability(), true);
  });
  await evidence.check('重启不能清空正在使用的实例', async () => {
    const current = await run('status');
    const result = await probe('restart', '--fresh');
    assert.deepEqual(catalogFiles(models), original);
    assert.ok(existsSync(credentials));
    assert.equal(result.error?.code, 'USAGE');
    assert.equal((await run('status')).supervisor.pid, current.supervisor.pid);
  });
  await evidence.check('缺凭据启动保留原模型和配置文件，只将模型标为不可用', async () => {
    await run('stop');
    unlinkSync(credentials);
    await run('restart');
    assert.equal(await availability(), false);
    assert.deepEqual(catalogFiles(models), original);
    assert.ok(!existsSync(credentials));
  });
  await evidence.check('已清理的实例不能通过重启变成空实例', async () => {
    await run('stop', '--clean');
    assert.equal((await probe('restart')).error?.code, 'NOT_FOUND');
    assert.ok(!existsSync(up.root));
  });
} finally {
  try { evidence.json('cleanup', await test.finish({ clean: true })); }
  catch (error) { evidence.error(error); process.exitCode = 1; }
  console.log(JSON.stringify(evidence.finish()));
}
