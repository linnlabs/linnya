import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repoRoot } from '../definitions/probeContract.mjs';
import { waitFor } from '../infrastructure/cdpClient.mjs';
import { sameProcess, signalOwner } from '../infrastructure/processTree.mjs';
import { acceptance } from './probeAcceptance.mjs';

const test = acceptance(`real-${process.pid}`);
const { run, probe } = test;
async function checkSettingsTooltip() {
  await run('hover', '--selector', '[data-linnya-tooltip="设置"]');
  await run('wait', '--expr', `[...document.querySelectorAll('[role="tooltip"]')]
    .some(tooltip => tooltip.textContent.trim() === '设置' && tooltip.checkVisibility({ opacityProperty: true }))`);
}
const dist = join(repoRoot, 'dist');
function buildFiles() {
  return readdirSync(dist, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => {
    const path = join(entry.parentPath, entry.name);
    const { size, mtimeMs } = statSync(path);
    return [path, size, mtimeMs];
  }).sort(([left], [right]) => left.localeCompare(right));
}
const initialBuild = buildFiles();
const evidence = mkdtempSync(join(tmpdir(), 'linnya-probe-real-'));
let result;
try {
  // 本验收要证明探针不改动构建产物，因此不让它自动重建；产物过期时会明确报 BUILD_STALE。
  const up = await run('up', '--size', '1400x900', '--mode', 'dev', '--no-build');
  assert.ok(up.readyMs < 10_000, `冷启动 ${up.readyMs}ms`);
  assert.equal(up.options.mode, 'dev');
  assert.deepEqual(up.viewport, { width: 1400, height: 900 });
  assert.equal(up.sizeAdjusted, false);
  await checkSettingsTooltip();
  const snapshot = await run('snapshot', '--json');
  assert.ok(Buffer.byteLength(snapshot.snapshot) < 2048);
  assert.deepEqual([snapshot.page.width, snapshot.page.height], [1400, 900]);
  const kb = snapshot.entries.find(entry => entry.role === 'button' && entry.name === '知识库');
  assert.ok(kb?.ref);
  await run('click', kb.ref);
  await run('wait', '--text', '新建知识库');
  const fixture = await run('fixture', 'project-overview');
  const opened = await run('open', fixture.projectId, '--overview');
  assert.equal(opened.opened.kind, 'overview');
  // 导航完成时文件行可能还在加载，先等夹具全部出现再读取文字和字体。
  await run('wait', '--expr', `document.querySelectorAll('.project-overview__row').length === ${fixture.documents}`);
  const fonts = await run('fonts', 'text=行业报告');
  assert.ok(fonts.fonts[0].rendered.length > 0);
  assert.ok((await run('snapshot', '--grep', '演示稿')).snapshot.includes('演示稿'));
  const overview = await run('snapshot', '--within', '.project-overview', '--all', '--max-lines', '100');
  assert.match(overview.snapshot, /行业报告/);
  assert.match(overview.snapshot, /演示稿/);
  copyFileSync(overview.artifacts[0].path, join(evidence, 'overview.txt'));
  const panel = '.project-overview-filter-button__panel';
  const frames = await run('record', 'frames', '--target', panel, '--at', '20,75,130', '--',
    'click', '--selector', '.project-overview-filter-button button');
  assert.equal(new Set(frames.frames.map(frame => frame.sha256)).size, 3, '真实筛选弹层的三个定格时刻应呈现不同画面');
  copyFileSync(frames.artifacts[0].path, join(evidence, 'overview-filter-frames.png'));
  await run('press', 'Escape');
  await run('wait', '--selector', panel, '--state', 'detached');
  // 位置列默认不显示：先在“显示的列”里打开，表格里才有下面要用的两行“资料”。
  const columnsButton = '.project-overview-toolbar button[aria-label="显示的列"]';
  await run('click', '--selector', columnsButton);
  await run('eval', `[...document.querySelectorAll('.project-overview-columns__item')].find(item => item.textContent.trim() === '位置').click()`);
  await run('click', '--selector', columnsButton);
  await run('wait', '--selector', '.project-overview__cell--location', '--state', 'visible');
  // 两行的“位置”都是“资料”：分不出时报歧义并给出 @引用；位置选择框打开时，菜单项优先于表格里的同名文字。
  const ambiguous = await probe('click', 'text=资料');
  assert.equal(ambiguous.error?.code, 'AMBIGUOUS_TARGET', JSON.stringify(ambiguous));
  assert.match(ambiguous.error.hint, /@n\d+ .*；@n\d+ /);
  await run('click', '--selector', '.project-overview-filter-button button');
  await run('wait', '--selector', panel, '--state', 'visible');
  // 位置列已显示，列头和筛选框都是带展开状态的同名按钮。
  const locationFilter = (await run('snapshot', '--within', panel, '--grep', '位置', '--json')).entries
    .find(entry => entry.role === 'button' && entry.name === '位置' && 'expanded' in entry.states);
  assert.ok(locationFilter?.ref, '找不到位置选择框');
  await run('click', locationFilter.ref);
  await run('wait', '--selector', '[role="listbox"]', '--state', 'visible');
  await run('click', 'text=资料');
  // 选中后弹层不关，筛选按钮带上条件个数；再从这一行清除。
  await run('wait', '--expr', `document.querySelector('.project-overview-filter-button .project-overview-toolbar__count')?.textContent.trim() === '1'`);
  await run('click', '--selector', `${panel} button[aria-label="清除位置条件"]`);
  await run('wait', '--expr', `!document.querySelector('.project-overview-filter-button .project-overview-toolbar__count')`);
  await run('press', 'Escape');
  await run('wait', '--selector', panel, '--state', 'detached');
  const handle = '.project-overview__resize';
  const divider = `(() => {const r=document.querySelector('${handle}').getBoundingClientRect();return r.x+r.width/2})()`;
  const drag = await run('drag', handle, '--by', '80,0', '--steps', '8', '--sample', divider, '--expect-follow', 'x');
  assert.equal(drag.samples.length, 8);
  const shot = await run('shot', '--selector', '.project-overview__table', '--pad', '4');
  copyFileSync(shot.artifacts[0].path, join(evidence, 'overview.png'));
  const rowIndex = (await run('eval', `[...document.querySelectorAll('.project-overview__row')].findIndex(row=>row.innerText.includes('演示稿'))`)).value;
  assert.ok(rowIndex >= 0);
  await run('click', `.project-overview__row:nth-child(${rowIndex + 1}) .project-overview__name`);
  await run('wait', '--selector', '.slides-page');
  const slides = await run('shot', '--selector', '.slides-page');
  copyFileSync(slides.artifacts[0].path, join(evidence, 'slides.png'));
  const logs = await run('logs', '--level', 'error');
  assert.equal(logs.total, 0, JSON.stringify(logs.entries));
  signalOwner(up.supervisor, 'SIGKILL');
  await waitFor(() => !sameProcess(up.supervisor), '看管进程强制退出', 5000);
  assert.ok(sameProcess(up.electron));
  const orphanStop = await run('stop');
  assert.deepEqual(orphanStop.cleanup.remaining, []);
  // inactive 仍会在桌面显示窗口，只有显式验收该模式时才启用。
  const compactWindow = process.argv.includes('--inactive') ? ['--window', 'inactive'] : [];
  const compact = await run('up', ...compactWindow, '--size', '800x600');
  assert.equal(compact.sizeAdjusted, true);
  assert.ok(compact.viewport.width > 800);
  const page = (await run('snapshot')).page;
  assert.deepEqual(compact.viewport, { width: page.width, height: page.height });
  await checkSettingsTooltip();
  assert.deepEqual(buildFiles(), initialBuild, '探针启动不能重写 dist');
  result = {
    readyMs: up.readyMs, snapshotBytes: Buffer.byteLength(snapshot.snapshot), fixture, drag: drag.samples,
    evidence, distUnchanged: true, compactViewport: compact.viewport, orphanCleanup: orphanStop.cleanup,
  };
} catch (error) {
  console.error(error);
  throw error;
} finally {
  const exit = await test.finish({ clean: Boolean(result) });
  if (result) console.log(JSON.stringify({ ok: true, ...result, ...exit }));
}
