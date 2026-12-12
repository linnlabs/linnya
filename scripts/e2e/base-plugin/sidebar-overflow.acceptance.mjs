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
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const evidence = createEvidence('base-sidebar-overflow', {
  files: [
    'scripts/e2e/base-plugin/sidebar-overflow.acceptance.mjs',
    'packages/plugins/base/src/renderer/features/baseDocument/baseTable.css',
    'packages/plugins/base/src/renderer/features/grid/styles/baseGrid.css',
    'packages/plugins/base/src/renderer/features/recordDetail/ui/BaseRecordDetailPanel.vue',
    'packages/renderer-ui/src/features/text-entry/ui/InlineTextInput.vue',
  ],
});

const test = acceptance(`base-sidebar-overflow-${process.pid}`, { evidence });
const { run } = test;
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'base-sidebar-overflow-'));
let failed;

async function sampleTransitionOverflow(selector, triggerExpr, durationMs = 460) {
  const result = await run(
    'eval',
    `(async () => {
      const sel = ${JSON.stringify(selector)};
      const started = performance.now();
      const samples = [];
      let rafId = 0;
      let stopped = false;
      function tick(now) {
        if (stopped) return;
        const el = document.querySelector(sel);
        const overflowPx = el ? el.scrollWidth - el.clientWidth : null;
        samples.push({
          t: Number((now - started).toFixed(1)),
          clientWidth: el ? el.clientWidth : null,
          scrollWidth: el ? el.scrollWidth : null,
          overflowPx,
        });
        rafId = requestAnimationFrame(tick);
      }
      rafId = requestAnimationFrame(tick);
      ${triggerExpr};
      await new Promise(resolve => setTimeout(resolve, ${durationMs}));
      stopped = true;
      cancelAnimationFrame(rafId);
      const maxOverflowPx = samples.reduce((max, s) => Math.max(max, s.overflowPx ?? 0), 0);
      const overflowFrames = samples.filter(s => (s.overflowPx ?? 0) > 0);
      return {
        totalFrames: samples.length,
        overflowFrameCount: overflowFrames.length,
        maxOverflowPx,
        peakSample: overflowFrames[0] ?? null,
      };
    })()`
  );
  return result.value;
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

  const projectId = (await cli(['projects', 'create', '侧栏溢出回归'])).project.project_id;
  const created = await cli([
    'tools',
    'call',
    'write_file',
    '--project',
    projectId,
    '--args-json',
    JSON.stringify({ locator: 'workspace:/回归表.base', content: '' }),
  ]);
  const convId = created.conversation_id;

  const baseCli = async (argv, inputFiles = []) => {
    const extraFlags = [];
    for (const file of inputFiles) {
      const filePath = path.join(tmpDir, file.name);
      await fs.writeFile(filePath, file.text, 'utf8');
      extraFlags.push('--input-file', filePath);
    }
    const res = await cli([
      'tools',
      'call',
      'plugin_cli',
      '--conversation',
      convId,
      '--args-json',
      JSON.stringify({ plugin_id: 'base', argv }),
      ...extraFlags,
    ]);
    const raw = res.tool?.payload?.data?.stdout ?? res.tool?.content;
    const parsed = JSON.parse(raw);
    assert.equal(parsed.ok, true, raw);
    return parsed.result;
  };

  let struct = await baseCli(['read', 'structure', 'workspace:/回归表.base']);
  const tableId = struct.table ?? struct.tableId ?? struct.containerId ?? struct.nodeId ?? struct.id;
  let rev = struct.revision;
  const gridViewId = struct.views[0].id;
  const titleColId = struct.columns[0].columnId;

  const addCol = async spec => {
    const res = await baseCli(
      ['structure', 'column-add', tableId, String(rev), '--file', 'conversation:/inputs/col.json'],
      [{ name: 'col.json', text: JSON.stringify({ viewId: gridViewId, ...spec }) }]
    );
    rev = res.revision;
    return res.columnId;
  };

  const statusColId = await addCol({
    type: 'status',
    name: '进度',
    options: [
      { name: '待办', category: 'todo', color: 'gray' },
      { name: '进行中', category: 'doing', color: 'blue' },
    ],
  });
  const dueColId = await addCol({ type: 'date', name: '截稿' });

  rev = (
    await baseCli(
      ['structure', 'view-add', tableId, String(rev), '--file', 'conversation:/inputs/v.json'],
      [
        {
          name: 'v.json',
          text: JSON.stringify({
            id: 'gallery-check',
            name: '画廊',
            type: 'gallery',
            visibleColumns: [{ columnId: titleColId }, { columnId: statusColId }],
            filter: { kind: 'all', terms: [] },
            order: { hasSort: false, sorts: [] },
            group: null,
            rowHeight: 36,
          }),
        },
      ]
    )
  ).revision;

  struct = await baseCli(['read', 'structure', tableId]);
  const doingId = struct.columns
    .find(c => c.columnId === statusColId)
    .options.find(o => o.name === '进行中').id;

  await baseCli(
    ['write', 'batch', tableId, '--file', 'conversation:/inputs/rows.json', '--mode', 'atomic'],
    [
      {
        name: 'rows.json',
        text: JSON.stringify([
          { op: 'add', cells: { [titleColId]: '短标题示例', [statusColId]: doingId, [dueColId]: '2026-12-15' } },
          {
            op: 'add',
            cells: {
              [titleColId]: '华东跨季度供应链协同改造方案与仓储节点产能调度联合复盘会议纪要汇总',
              [statusColId]: doingId,
              [dueColId]: '2026-12-28',
            },
          },
        ]),
      },
    ]
  );

  await run('open', tableId);
  await run('wait', '--selector', '.base-grid__row[data-row-index="1"]', '--state', 'visible');

  await evidence.check('审阅组打开后，汇总栏仍可命中并使用列汇总菜单', async () => {
    await run('wait', '--selector', '.base-agent-review__bar', '--state', 'visible');
    const countText = (await run('eval', 'document.querySelector("[data-grid-record-count]")?.textContent.trim()')).value;
    assert.match(countText, /共 2 条记录/u);
    const triggerSelector = `[data-summary-column-trigger="${titleColId}"]`;
    await run('click', '--selector', triggerSelector);
    await run('wait', '--expr', `document.querySelector(${JSON.stringify(triggerSelector)})?.getAttribute('aria-expanded') === 'true'`);
    await run('press', 'Escape');
  });

  await evidence.check('详情面板标题使用多行 InlineTextInput 且阅读态与编辑态零位移', async () => {
    for (const rowIndex of [0, 1]) {
      await run(
        'eval',
        `document.querySelector('.base-grid__row[data-row-index="${rowIndex}"] [data-row-action="expand-detail"]')?.click()`
      );
      await run('wait', '--selector', '[data-detail-title-trigger="true"]', '--state', 'visible');
      const readRect = (
        await run(
          'eval',
          `(() => {
            const h2 = document.querySelector('[data-detail-title="true"]');
            const trig = h2.querySelector('[data-detail-title-trigger="true"]');
            const range = document.createRange();
            const tn = document.createTreeWalker(trig, NodeFilter.SHOW_TEXT).nextNode();
            range.setStart(tn, 0);
            range.setEnd(tn, 1);
            const r = h2.getBoundingClientRect();
            return { top: Math.round(r.top), height: Math.round(r.height), left: Math.round(range.getBoundingClientRect().left) };
          })()`
        )
      ).value;
      await run('eval', `document.querySelector('[data-detail-title-trigger="true"]')?.click()`);
      await run('wait', '--selector', '[data-detail-title-editor="true"]', '--state', 'visible');
      const editRect = (
        await run(
          'eval',
          `(() => {
            const h2 = document.querySelector('[data-detail-title="true"]');
            const ed = h2.querySelector('[data-detail-title-editor="true"]');
            const r = h2.getBoundingClientRect();
            const er = ed.getBoundingClientRect();
            const cs = getComputedStyle(ed);
            return {
              tag: ed.tagName,
              hasClass: ed.classList.contains('linnya-inline-input--multiline'),
              top: Math.round(r.top),
              height: Math.round(r.height),
              left: Math.round(er.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft)),
            };
          })()`
        )
      ).value;
      assert.equal(editRect.tag, 'TEXTAREA');
      assert.equal(editRect.hasClass, true);
      assert.equal(editRect.top, readRect.top);
      assert.equal(editRect.height, readRect.height);
      assert.equal(editRect.left, readRect.left);
      await run('press', 'Escape');
      await run('wait', '--selector', '[data-detail-title-trigger="true"]', '--state', 'visible');
      await run('eval', `document.querySelector('[data-detail-close="true"]')?.click()`);
      await run('wait', '--selector', '[data-record-detail-panel="true"]', '--state', 'detached');
    }
  });

  await evidence.check('详情关闭时左右侧栏开合期间横向溢出恒为 0', async () => {
    // 严格复现：开详情 -> 点标题 -> 关详情 -> 两次切右侧栏 -> 两次切左侧栏
    await run('eval', `document.querySelector('.base-grid__row[data-row-index="0"] [data-row-action="expand-detail"]')?.click()`);
    await run('wait', '--selector', '[data-detail-title-trigger="true"]', '--state', 'visible');
    await run('eval', `document.querySelector('[data-detail-title-trigger="true"]')?.click()`);
    await run('wait', '--selector', '[data-detail-title-editor="true"]', '--state', 'visible');
    await run('eval', `document.querySelector('[data-detail-close="true"]')?.click()`);
    await run('wait', '--selector', '[data-record-detail-panel="true"]', '--state', 'detached');

    const metrics = {};
    for (const [name, selector] of [
      ['rightToggle1', 'button[aria-label="展开或收起右侧栏"]'],
      ['rightToggle2', 'button[aria-label="展开或收起右侧栏"]'],
      ['leftToggle1', 'button[aria-label="侧边栏"]'],
      ['leftToggle2', 'button[aria-label="侧边栏"]'],
    ]) {
      const m = await sampleTransitionOverflow(
        '.base-grid__viewport',
        `document.querySelector(${JSON.stringify(selector)})?.click()`
      );
      metrics[name] = m;
      assert.ok(m.totalFrames >= 10, `${name} sampled too few frames: ${m.totalFrames}`);
      assert.equal(m.maxOverflowPx, 0, `${name} overflowed: ${JSON.stringify(m)}`);
      assert.equal(m.overflowFrameCount, 0, `${name} overflow frames: ${JSON.stringify(m)}`);
      await sleep(120);
    }
    evidence.json('detail-closed-overflow', metrics);
  });

  await evidence.check('详情打开时左右侧栏开合与详情开关期间横向溢出恒为 0', async () => {
    const openMetrics = await sampleTransitionOverflow(
      '.base-grid__viewport',
      `document.querySelector('.base-grid__row[data-row-index="0"] [data-row-action="expand-detail"]')?.click()`
    );
    assert.equal(openMetrics.maxOverflowPx, 0, JSON.stringify(openMetrics));
    await run('wait', '--selector', '[data-record-detail-panel="true"]', '--state', 'visible');

    const metrics = { detailOpen: openMetrics };
    for (const [name, selector] of [
      ['rightToggle1', 'button[aria-label="展开或收起右侧栏"]'],
      ['rightToggle2', 'button[aria-label="展开或收起右侧栏"]'],
      ['leftToggle1', 'button[aria-label="侧边栏"]'],
      ['leftToggle2', 'button[aria-label="侧边栏"]'],
    ]) {
      const m = await sampleTransitionOverflow(
        '.base-grid__viewport',
        `document.querySelector(${JSON.stringify(selector)})?.click()`
      );
      metrics[name] = m;
      assert.ok(m.totalFrames >= 10, `${name} sampled too few frames: ${m.totalFrames}`);
      assert.equal(m.maxOverflowPx, 0, `${name} overflowed: ${JSON.stringify(m)}`);
      assert.equal(m.overflowFrameCount, 0, `${name} overflow frames: ${JSON.stringify(m)}`);
      await sleep(120);
    }

    const closeMetrics = await sampleTransitionOverflow(
      '.base-grid__viewport',
      `document.querySelector('[data-detail-close="true"]')?.click()`
    );
    metrics.detailClose = closeMetrics;
    assert.equal(closeMetrics.maxOverflowPx, 0, JSON.stringify(closeMetrics));
    evidence.json('detail-open-overflow', metrics);
  });

  await evidence.check('画廊视图右侧栏开合期间横向溢出恒为 0，且无渲染器报错', async () => {
    await run(
      'eval',
      `Array.from(document.querySelectorAll('[data-view-tab-trigger]')).find(b => b.textContent?.includes('画廊'))?.click()`
    );
    await run('wait', '--selector', '.base-gallery__viewport', '--state', 'visible');
    const g1 = await sampleTransitionOverflow(
      '.base-gallery__viewport',
      `document.querySelector('button[aria-label="展开或收起右侧栏"]')?.click()`
    );
    await sleep(120);
    const g2 = await sampleTransitionOverflow(
      '.base-gallery__viewport',
      `document.querySelector('button[aria-label="展开或收起右侧栏"]')?.click()`
    );
    assert.equal(g1.maxOverflowPx, 0, JSON.stringify(g1));
    assert.equal(g2.maxOverflowPx, 0, JSON.stringify(g2));
    evidence.json('gallery-overflow', { g1, g2 });

    const logs = await run('logs', '--level', 'error');
    assert.equal(logs.total, 0, JSON.stringify(logs.entries));
  });
} catch (error) {
  failed = error;
  if (!evidence.data.checks.some(check => check.status === 'failed')) evidence.error(error);
  try {
    await run('shot');
  } catch (captureError) {
    evidence.error(captureError);
  }
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
  try {
    evidence.json('cleanup', await test.finish({ clean: !failed }));
  } catch (error) {
    failed ??= error;
    evidence.error(error);
  }
}

console.log(
  JSON.stringify({ ok: !failed, ...evidence.finish(), ...(failed ? { error: failed.message } : {}) })
);
if (failed) process.exitCode = 1;
