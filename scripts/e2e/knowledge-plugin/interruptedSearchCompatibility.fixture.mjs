import assert from 'node:assert/strict';
import { cpSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const name = 'original-run-compatibility';
const original = 'Read the original instructions.';
const revised = 'Read the revised instructions.';

export async function installCompatibilitySkill(root, prepareJson) {
  const draft = join(root, 'original-skill-draft');
  mkdirSync(draft);
  writeFileSync(join(draft, 'SKILL.md'), `---\nname: ${name}\ndescription: Synthetic recovery fixture\n---\n${original}\n`);
  await prepareJson('/api/v1/skills', { action: 'install', name, source_directory: draft });
}

/** 与桌面相同的 continue 请求；兼容性拒绝发生在激活前，应返回明确的 409。 */
async function expectBlocked({ label, cause, evidence, evaluate, status, requests }) {
  const paused = await status();
  assert.equal(paused.status, 'paused');
  const before = requests();
  const route = `/api/v1/conversation/runs/${paused.run_id}/continue`;
  const command = { conversation_id: paused.conversation_id, expected_execution_id: paused.execution_id, expected_updated_at: paused.updated_at };
  const response = await evaluate(`const auth=await window.electronAPI.invoke('api:get-port');
    const r=await fetch('http://127.0.0.1:'+auth.port+${JSON.stringify(route)}, {method:'POST',
      headers:{'content-type':'application/json','x-api-token':auth.token},body:${JSON.stringify(JSON.stringify(command))}});
    return {status:r.status, body:await r.text()};`);
  assert.equal(response.status, 409, response.body);
  assert.match(JSON.parse(response.body).error, cause);
  const after = await status();
  assert.equal(after.status, 'paused');
  assert.equal(after.execution_id, paused.execution_id);
  assert.equal(after.turn_id, paused.turn_id);
  assert.equal(after.run_id, paused.run_id);
  assert.deepEqual(requests(), before);
  evidence.json(label, { response, run: after.run_id, execution: after.execution_id, before, after: requests() });
}

export async function verifySkillCompatibility({ prepareJson, ...sample }) {
  const edit = (from, to) => prepareJson('/api/v1/skills', { action: 'edit', name, path: 'SKILL.md', old_string: from, new_string: to });
  await sample.evidence.check('仅编辑冻结 Skill 正文时原运行在激活前阻断', async () => {
    await edit(original, revised);
    try { await expectBlocked({ ...sample, label: 'incompatible-skill', cause: /Original run capabilities changed/ }); }
    finally { await edit(revised, original); }
  });
}

/** 热切换会主动取消暂停运行。仅在停止的合成副本中改变实际启用记录，才能单独观测重启兼容校验。 */
export async function verifyPluginCompatibility({ up, run, status, ...sample }) {
  const workspace = join(up.root, 'workspace');
  const seed = join(up.root, 'original-compatible-workspace');
  renameSync(workspace, seed);
  try {
    cpSync(seed, workspace, { recursive: true });
    const db = new DatabaseSync(up.workspaceDb);
    try { assert.equal(db.prepare("DELETE FROM enabled_plugins WHERE plugin_id='canvas'").run().changes, 1); }
    finally { db.close(); }
    const instance = await run('up', '--size', '1440x1000', '--mode', 'bundled', '--no-build');
    await sample.evidence.check('冷启动缺少原插件时原运行在激活前阻断', () =>
      expectBlocked({ ...sample, status: () => status(instance), label: 'incompatible-plugin', cause: /Run plugin unavailable: canvas/ }));
    await sample.evidence.check('在运行时切换插件会取消旧的暂停运行', async () => {
      const before = await status(instance);
      const calls = sample.requests();
      const enabled = await sample.evaluate("return await window.electronAPI.plugins.setEnabled('canvas',true);");
      assert.equal(enabled.success, true);
      const after = await status(instance);
      assert.equal(after.status, 'cancelled');
      assert.equal(after.run_id, before.run_id);
      assert.deepEqual(sample.requests(), calls);
      sample.evidence.json('runtime-change', { before, after, calls });
    });
  } finally {
    await run('stop');
    rmSync(workspace, { recursive: true });
    renameSync(seed, workspace);
  }
}
