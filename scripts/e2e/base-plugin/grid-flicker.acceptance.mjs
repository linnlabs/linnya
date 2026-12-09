import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { acceptance } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { repoRoot } from '../../development/features/desktop-probe/definitions/probeContract.mjs';
import { createEvidence } from '../../test-runner/features/acceptance-evidence/createEvidence.mjs';

const exec = promisify(execFile);
const evidence = createEvidence('base-grid-flicker', {
  files: ['scripts/e2e/base-plugin/grid-flicker.acceptance.mjs'],
});
const test = acceptance(`flicker-${process.pid}`, { evidence });
const { run } = test;
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'base-grid-flicker-'));
const failures = [];
const row = index => `.base-grid__row[data-row-index="${index}"]`;
const heading = column => `.base-grid__header-cell[data-column-id="${column}"]`;
const toolbar = name => `[data-toolbar-trigger="${name}"]`;
const cell = (index, column) => `${row(index)} [role="gridcell"][data-column-id="${column}"]`;
const evaluate = async expression => (await run('eval', expression)).value;
const wait = expression => run('wait', '--expr', expression);
const click = selector => run('click', '--selector', selector);
const count = n => `flicker.read().ids.filter(Boolean).length === ${n}`;

// 在 Renderer 中采样，不将探针进程或 RPC 往返的时间算成渲染帧。
function installObserver() {
  function grid() {
    const root = document.querySelector('.base-grid');
    for (let vm = root?.__vueParentComponent; vm; vm = vm.parent) {
      if (vm.exposed?.getCacheStats) return vm;
    }
  }
  const observedGrids = new WeakSet();
  const observedSources = new WeakSet();
  let rowReads = 0;
  function observeRowReads(vm) {
    if (!vm || observedGrids.has(vm)) return;
    observedGrids.add(vm);
    vm.proxy.$watch(
      () => vm.props.table.source,
      source => {
        if (observedSources.has(source)) return;
        observedSources.add(source);
        for (const name of ['count', 'groups', 'readWindow']) {
          const read = source[name];
          source[name] = function (...args) {
            rowReads++;
            return Reflect.apply(read, this, args);
          };
        }
      },
      { immediate: true, flush: 'sync' }
    );
  }
  let widthColumn;
  function read() {
    const viewport = document.querySelector('.base-grid__viewport');
    const rect = viewport?.getBoundingClientRect();
    const rows = [...(viewport?.querySelectorAll('.base-grid__row') ?? [])].filter(el => {
      const rowRect = el.getBoundingClientRect();
      return rowRect.bottom > rect.top && rowRect.top < rect.bottom;
    });
    const vm = grid();
    observeRowReads(vm);
    return {
      ids: rows.map(el => el.dataset.rowId ?? null),
      placeholders: rows
        .flatMap(el => [...el.querySelectorAll('[role="gridcell"]')])
        .filter(el => el.textContent.trim() === '…').length,
      groups: viewport?.querySelectorAll('[data-group-header]').length ?? 0,
      component: vm?.uid,
      view: vm?.props.table.source.layoutTarget?.viewId,
      layoutRevision: vm?.props.table.source.layoutTarget?.expectedLayoutRevision,
      cache: vm?.exposed.getCacheStats(),
      rowReads,
      width: widthColumn && document.querySelector(widthColumn)?.getBoundingClientRect().width,
    };
  }
  let frame;
  let samples;
  let before;
  let started;
  function take(now) {
    samples.push({ ms: Math.round(now - started), ...read() });
    frame = requestAnimationFrame(take);
  }
  function start() {
    started = performance.now();
    frame = requestAnimationFrame(take);
  }
  window.flicker = {
    read,
    arm(event, widthSelector) {
      widthColumn = widthSelector;
      before = read();
      samples = [];
      if (event) window.addEventListener(event, start, { capture: true, once: true });
      else start();
      return before;
    },
    stop() {
      cancelAnimationFrame(frame);
      return { before, samples, after: read() };
    },
  };
}

async function check(
  name,
  action,
  settled,
  { event, firstIndex, layoutOnly = false, widthSelector } = {}
) {
  try {
    await evidence.check(name, async () => {
      const before = await evaluate(
        `flicker.arm(${JSON.stringify(event)}, ${JSON.stringify(widthSelector)})`
      );
      await action();
      await wait(settled);
      await evaluate(
        'new Promise(resolve => { let left = 10; const frame = () => --left ? requestAnimationFrame(frame) : resolve(true); requestAnimationFrame(frame); })'
      );
      const sample = await evaluate('flicker.stop()');
      evidence.json(name, sample);
      assert.ok(sample.samples.length >= 10, '采样帧数不足');
      const failures = sample.samples.filter(
        s => s.ids.length === 0 || s.placeholders || s.ids.includes(null)
      );
      assert.equal(failures.length, 0, JSON.stringify(failures.slice(0, 4)));
      if (firstIndex !== undefined) {
        const moved = before.ids[firstIndex];
        assert.ok(
          sample.samples.every(s => s.ids[0] === moved),
          '松手后拖动行回到原位置'
        );
      }
      if (widthSelector) {
        assert.ok(
          sample.samples.every(s => s.width >= sample.after.width - 1),
          '松手后列宽回跳'
        );
      }
      if (layoutOnly) {
        assert.equal(sample.after.rowReads, before.rowReads, '已加载的行被重取');
      }
    });
  } catch (error) {
    failures.push(error);
    await evaluate('flicker.stop()');
    await run('shot');
  }
}

async function rowDrag(fromIndex, targetIndex) {
  const handle = `${row(fromIndex)} [data-row-drag-handle]`;
  await run('hover', '--selector', `${row(fromIndex)} [role="gridcell"]`);
  const move = await evaluate(`(() => {
    const from = document.querySelector(${JSON.stringify(handle)}).getBoundingClientRect();
    const to = document.querySelector(${JSON.stringify(row(targetIndex))}).getBoundingClientRect();
    return Math.round(to.top + to.height / 4 - (from.top + from.height / 2));
  })()`);
  return () => run('drag', '--selector', handle, `--by=0,${move}`, '--steps', '8');
}

try {
  const up = await run('up', '--size', '1400x900', '--mode', 'dev', '--window', 'hidden');
  evidence.json('candidate', { gitHead: up.gitHead, build: up.build, viewport: up.viewport });
  const cli = async args => {
    const { stdout } = await exec('pnpm', ['-s', 'linnya:cli', ...args], {
      cwd: repoRoot,
      env: { ...process.env, LINNYA_CLI_CONNECTION_FILE: up.connectionFile },
      timeout: 30_000,
    });
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.ok, true, JSON.stringify(parsed));
    return parsed;
  };
  const projectId = (await cli(['projects', 'create', '网格闪烁验收'])).project.project_id;
  const locator = 'workspace:/验收表.base';
  const created = await cli([
    'tools',
    'call',
    'write_file',
    '--project',
    projectId,
    '--args-json',
    JSON.stringify({ locator, content: '' }),
  ]);
  const base = async (argv, payload) => {
    const input = path.join(tmpDir, 'payload.json');
    if (payload) await fs.writeFile(input, JSON.stringify(payload));
    const response = await cli([
      'tools',
      'call',
      'plugin_cli',
      '--conversation',
      created.conversation_id,
      '--args-json',
      JSON.stringify({ plugin_id: 'base', argv }),
      ...(payload ? ['--input-file', input] : []),
    ]);
    const raw = response.tool?.payload?.data?.stdout ?? response.tool?.content;
    const parsed = JSON.parse(raw);
    assert.equal(parsed.ok, true, raw);
    return parsed.result;
  };
  const structure = await base(['read', 'structure', locator]);
  const { tableId } = structure;
  assert.equal(typeof tableId, 'string');
  const viewId = structure.views[0].id;
  const title = structure.columns[0].columnId;
  let revision = structure.revision;
  const attachment = 'conversation:/inputs/payload.json';
  const addColumn = async name => {
    const result = await base(
      ['structure', 'column-add', tableId, String(revision), '--file', attachment],
      {
        viewId,
        name,
        type: 'text',
      }
    );
    revision = result.revision;
    return result.columnId;
  };
  const note = await addColumn('备注');
  const owner = await addColumn('负责人');
  const alternate = 'alternate-grid';
  revision = (
    await base(['structure', 'view-add', tableId, String(revision), '--file', attachment], {
      id: alternate,
      name: '备用表格',
      type: 'grid',
      rowHeight: 56,
      visibleColumns: [title, note, owner].map(columnId => ({ columnId })),
      filter: { kind: 'all', terms: [] },
      order: { hasSort: false, sorts: [] },
      group: null,
    })
  ).revision;
  await base(['structure', 'view-add', tableId, String(revision), '--file', attachment], {
    id: 'gallery-flicker',
    name: '验收画廊',
    type: 'gallery',
    rowHeight: 36,
    visibleColumns: [{ columnId: title }],
    filter: { kind: 'all', terms: [] },
    order: { hasSort: false, sorts: [] },
    group: null,
  });
  const writeBatch = operations =>
    base(['write', 'batch', tableId, '--file', attachment, '--mode', 'atomic'], operations);
  await writeBatch(
    ['乙组', '乙组', '甲组', '甲组', '丙组', '丙组'].map((value, index) => ({
      op: 'add',
      cells: { [title]: value, [note]: `备注 ${index + 1}`, [owner]: '测试' },
    }))
  );

  await run('open', tableId);
  await run('wait', '--selector', `${row(5)}[data-row-id]`, '--state', 'visible');
  await evaluate(`(${installObserver})()`);
  await wait('Boolean(flicker.read().cache)');
  // 等首次订阅补读结束，后续每项都从已填满的窗口开始。
  await wait(count(6));
  const resize = `[data-col-resize-handle][data-column-id="${title}"]`;
  const startRevision = (await evaluate('flicker.read()')).layoutRevision;
  const width = await evaluate(
    `document.querySelector(${JSON.stringify(heading(title))}).getBoundingClientRect().width`
  );
  await check(
    'resize',
    () => run('drag', '--selector', resize, '--by=40,0', '--steps', '8'),
    `flicker.read().layoutRevision > ${startRevision} && flicker.read().width > ${width} && ${count(6)}`,
    { event: 'mouseup', layoutOnly: true, widthSelector: heading(title) }
  );

  await click('[data-toolbar-row-height]');
  await check(
    'row-height',
    () => run('click', 'text=中'),
    `document.querySelector('.base-grid').dataset.rowHeight === '56' && ${count(6)}`,
    { layoutOnly: true }
  );
  const columnMove = await evaluate(`(() => {
    const from = document.querySelector(${JSON.stringify(heading(owner))}).getBoundingClientRect();
    const to = document.querySelector(${JSON.stringify(heading(note))}).getBoundingClientRect();
    return Math.round(to.left + to.width / 4 - (from.left + from.width / 2));
  })()`);
  await check(
    'reorder-columns',
    () => run('drag', '--selector', heading(owner), `--by=${columnMove},0`, '--steps', '8'),
    `document.querySelector(${JSON.stringify(heading(owner))}).getAttribute('aria-colindex') === '2' && ${count(6)}`,
    { event: 'mouseup', layoutOnly: true }
  );

  await click('[data-toolbar-row-height]');
  await run('click', 'text=低');
  await wait(`document.querySelector('.base-grid').dataset.rowHeight === '36' && ${count(6)}`);

  await click('[data-toolbar-group-menu]');
  await check(
    'group',
    () => run('click', 'text=标题'),
    `flicker.read().groups === 3 && ${count(6)}`
  );
  const groupedMoved = (await evaluate('flicker.read()')).ids[1];
  await check(
    'reorder-within-group',
    await rowDrag(2, 1),
    `flicker.read().ids[0] === ${JSON.stringify(groupedMoved)} && ${count(6)}`,
    { event: 'mouseup', firstIndex: 1 }
  );
  await click('[data-toolbar-group-menu]');
  await check(
    'ungroup',
    () => run('click', 'text=不分组'),
    `flicker.read().groups === 0 && ${count(6)}`
  );

  const first = (await evaluate('flicker.read()')).ids[0];
  const moved = (await evaluate('flicker.read()')).ids[2];
  await check(
    'reorder',
    await rowDrag(2, 0),
    `flicker.read().ids[0] === ${JSON.stringify(moved)} && ${count(6)}`,
    { event: 'mouseup', firstIndex: 2 }
  );
  await check(
    'undo',
    () => click(toolbar('undo')),
    `flicker.read().ids[0] === ${JSON.stringify(first)} && ${count(6)}`
  );
  await check(
    'redo',
    () => click(toolbar('redo')),
    `flicker.read().ids[0] === ${JSON.stringify(moved)} && ${count(6)}`
  );

  await click(toolbar('columns'));
  const checkbox = `[data-columns-checkbox="${note}"] input`;
  await check(
    'hide-column',
    () => evaluate(`document.querySelector(${JSON.stringify(checkbox)}).click()`),
    `!document.querySelector(${JSON.stringify(heading(note))}) && ${count(6)}`,
    { layoutOnly: true }
  );
  if (!(await evaluate(`Boolean(document.querySelector(${JSON.stringify(checkbox)}))`)))
    await click(toolbar('columns'));
  await check(
    'show-column',
    () => evaluate(`document.querySelector(${JSON.stringify(checkbox)}).click()`),
    `Boolean(document.querySelector(${JSON.stringify(heading(note))})) && ${count(6)}`,
    { layoutOnly: true }
  );
  await run('press', 'Escape');

  await click(toolbar('sort'));
  await check(
    'sort',
    () => click('[data-sort-add]'),
    `Boolean(document.querySelector('[data-header-sort]')) && ${count(6)}`
  );
  if (!(await evaluate(`Boolean(document.querySelector('[data-sort-clear]'))`)))
    await click(toolbar('sort'));
  await check(
    'clear-sort',
    () => click('[data-sort-clear]'),
    `!document.querySelector('[data-header-sort]') && ${count(6)}`
  );
  await run('press', 'Escape');

  await click(toolbar('filter'));
  await click('[data-filter-add]');
  const input = 'input[data-filter-value-input]';
  await check(
    'filter',
    async () => {
      await click(input);
      await run('type', '乙组');
    },
    count(2)
  );
  await check('clear-filter', () => click('[data-filter-clear]'), count(6));
  await run('press', 'Escape');

  await check('add-row', () => click(toolbar('add-record')), count(7));
  await run('press', 'Escape');
  await run('hover', '--selector', cell(6, title));
  await click(`${row(6)} [data-row-drag-handle]`);
  await check('delete-row', () => click('.base-grid__menu-opt--row-delete'), count(6));
  await check(
    'edit-cell',
    async () => {
      await run('dblclick', '--selector', cell(0, title));
      await run('press', 'Meta+A');
      await run('type', '更新标题');
      await run('press', 'Enter');
    },
    `document.querySelector(${JSON.stringify(cell(0, title))})?.textContent.includes('更新标题') && ${count(6)}`
  );
  await check(
    'agent-push',
    () => writeBatch([{ op: 'add', cells: { [title]: 'Agent 新增' } }]),
    `document.querySelector(${JSON.stringify(cell(6, title))})?.textContent.includes('Agent 新增') && ${count(7)}`
  );

  const tab = name =>
    `Array.from(document.querySelectorAll('[data-view-tab-trigger]')).find(el => el.textContent.includes(${JSON.stringify(name)})).click()`;
  await check(
    'switch-tab',
    () => evaluate(tab('备用表格')),
    `flicker.read().view === '${alternate}' && ${count(7)}`
  );
  const returnToGrid = () => evaluate(`document.querySelector('[data-view-tab-trigger]').click()`);
  await check('return-tab', returnToGrid, `flicker.read().view === '${viewId}' && ${count(7)}`);
  await evaluate(tab('验收画廊'));
  await run('wait', '--selector', '[data-gallery-card-row-id]', '--state', 'visible');
  await check(
    'return-from-gallery',
    returnToGrid,
    `flicker.read().view === '${viewId}' && ${count(7)}`,
    { event: 'click' }
  );
  const logs = await run('logs', '--level', 'error');
  assert.equal(logs.total, 0, JSON.stringify(logs.entries));
} catch (error) {
  failures.push(error);
  evidence.error(error);
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
  try {
    evidence.json('cleanup', await test.finish({ clean: failures.length === 0 }));
  } catch (error) {
    failures.push(error);
    evidence.error(error);
  }
}

console.log(JSON.stringify({ ok: failures.length === 0, ...evidence.finish() }));
if (failures.length) process.exitCode = 1;
