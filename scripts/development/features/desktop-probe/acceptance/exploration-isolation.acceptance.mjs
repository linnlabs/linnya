import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeArtifact } from '../infrastructure/instanceStore.mjs';
import { acceptance } from './probeAcceptance.mjs';

function pasteboardCount() {
  // 只读取系统变化计数，不读取、导出或覆盖用户剪贴板的内容。
  return Number(execFileSync('/usr/bin/swift', ['-e', 'import AppKit; print(NSPasteboard.general.changeCount)'], {
    encoding: 'utf8', timeout: 30_000,
  }).trim());
}

const fixture = acceptance(`exploration-isolation-${process.pid}`);
const { run } = fixture;
let evidence;
try {
  const desktop = await run('up', '--fresh', '--explore');
  const home = join(desktop.root, 'home');
  const paths = await run('eval', '--main', '[require("node:os").homedir(), require("electron").app.getPath("home")]');
  assert.deepEqual(paths.value, [home, home]);
  mkdirSync(join(home, '.codex'), { mode: 0o700 });
  const project = await run('fixture', 'project-overview');
  await run('open', project.projectId, '--overview');

  const snapshot = await run('snapshot', '--json', '--grep', '设置');
  const settings = snapshot.entries.find(entry => entry.role === 'button' && entry.name === '设置');
  assert.ok(settings);
  await run('click', settings.ref);
  await run('click', 'text=外部 Agent');
  await run('click', '[data-testid="agent-skill-install-codex"]');
  await run('wait', '--selector', '[data-testid="agent-skill-install-codex"]', '--state', 'detached');
  assert.match(readFileSync(join(home, '.codex', 'skills', 'linnya', 'SKILL.md'), 'utf8'), /name: linnya/u);

  const nativeBefore = pasteboardCount();
  assert.ok(Number.isSafeInteger(nativeBefore));
  await run('click', '[data-testid="agent-skill-copy-prompt"]');
  assert.equal((await run('eval', 'navigator.clipboard.readText().then(text => text.includes("agent-setup skill"))')).value, true);
  // 标准输入元素保留 Chromium 的文本编辑行为，并使用与产品复制按钮相同的本地剪贴板。
  await run('eval', `(() => {
    const input = document.createElement('input');
    input.id = 'probe-clipboard-field';
    input.style.cssText = 'position:fixed;top:20px;left:20px;z-index:2147483647';
    document.querySelector('[role="dialog"]').append(input);
    input.focus();
  })()`);
  await run('type', 'Synthetic clipboard');
  await run('press', 'Meta+A');
  await run('press', 'Meta+C');
  await run('press', 'Meta+X');
  assert.equal((await run('eval', 'document.querySelector("#probe-clipboard-field").value')).value, '');
  await run('press', 'Meta+V');
  await run('wait', '--expr', 'document.querySelector("#probe-clipboard-field").value === "Synthetic clipboard"');
  await run('eval', '--main', 'new (require("electron").Notification)({title:"Probe fixture"}).show()');
  assert.equal(pasteboardCount(), nativeBefore);
  const { entries } = await run('effects');
  const effects = entries.filter(entry => entry.method.startsWith('renderer.clipboard.') || entry.method === 'Notification.show');
  assert.deepEqual(effects.map(({ method, args }) => [method, args]), [
    ['renderer.clipboard.writeText', []], ['renderer.clipboard.copy', []],
    ['renderer.clipboard.cut', []], ['renderer.clipboard.paste', []], ['Notification.show', []],
  ]);
  evidence = writeArtifact(desktop.root, 'isolation-ledger', 'json', JSON.stringify({
    entries: ['temporary-home-skill-install', ...effects.map(entry => entry.method)].map(id => ({ id, status: 'verified' })),
    pasteboardChangeCountUnchanged: true, effects,
  }, null, 2));
} finally {
  const stopped = await fixture.finish();
  if (evidence) console.log(JSON.stringify({ ok: true, evidence, stopped }));
}
