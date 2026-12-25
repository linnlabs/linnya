import assert from 'node:assert/strict';
import { basename } from 'node:path';
import { checkHeaderInvariants, trafficLightsRect } from '../functions/headerInvariants.mjs';
import { rendererStore } from '../functions/rendererStore.mjs';
import { settleExpression } from '../orchestration/probePage.mjs';

/** 条件组合。侧栏 null 表示收起；窗口 980 是主窗口的最小宽度。 */
export const HEADER_SCAN_MATRIX = {
  pages: ['conversation', 'document'],
  windows: [1400, 980],
  fullscreen: [false, true],
  locales: ['zh-CN', 'en-US'],
  updates: ['idle', 'downloading', 'ready', 'installing'],
  sidebars: [null, 200, 230, 260, 320, 400, 500],
};
const WINDOW_HEIGHT = 900;
/**
 * 连续这么多帧测量结果不变才算停稳。标题栏的位置由 ResizeObserver 逐帧量出来，不一定有动画在运行；
 * 首尾相接的两段移动之间也可能有一帧没有动画，只看“没有动画”会提前开始量。
 */
const STILL_FRAMES = 5;

/** 页面内测量：只读矩形、命中、拖动区和文字截断事实，判断留给 checkHeaderInvariants。 */
const measureSource = `() => {
  const header = document.querySelector('.app-header');
  const box = element => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
  const shown = element => Boolean(element) && element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    && element.getBoundingClientRect().width > 0;
  const describe = element => element
    ? element.getAttribute?.('aria-label') || element.className?.toString().split(' ')[0] || element.tagName
    : '空白';
  // 读取实际继承结果。沿祖先查找会把显式恢复初始值的层误判成拖动区。
  const region = element => getComputedStyle(element).getPropertyValue('-webkit-app-region');
  // 左、中、右三点都要点到自己：只查中心点会漏掉被遮住一半的按钮。
  // 唯一的例外是禁用的控件：它被自己的 HoverTooltip 外壳接住算命中正确。renderer-ui 的 HoverTooltip.css
  // 对 .tooltip-trigger > :disabled 设了 pointer-events: none，让外层 .tooltip-trigger 接住悬停去显示
  // “为什么不能用”的提示，点击落在外壳上什么也不触发，这是有意的设计；外壳与控件严丝合缝，于是三点都会
  // 命中外壳而不是控件本身。只认“这个禁用元素的直接父节点就是 .tooltip-trigger”这一种情况：非禁用元素被
  // 外壳挡住、禁用元素被别的东西挡住，照旧报失败。
  const tooltipShell = element => {
    if (!element.matches(':disabled')) return null;
    const parent = element.parentElement;
    return parent?.classList.contains('tooltip-trigger') ? parent : null;
  };
  const hits = element => {
    const r = element.getBoundingClientRect();
    const y = r.top + r.height / 2;
    const shell = tooltipShell(element);
    const missedHits = [];
    let coveredBy;
    for (const x of [r.left + 2, r.left + r.width / 2, r.right - 2]) {
      const top = document.elementFromPoint(x, y);
      if (top && (top === element || element.contains(top) || top === shell)) continue;
      missedHits.push(Math.round(x));
      coveredBy ??= describe(top);
    }
    return { missedHits, coveredBy };
  };
  const text = element => ({
    content: element.textContent.trim(), truncated: element.scrollWidth > element.clientWidth + 1,
    visibleWidth: element.clientWidth, fontSize: parseFloat(getComputedStyle(element).fontSize),
  });
  const elements = [];
  const control = (key, group, element, texts = []) => {
    if (shown(element)) elements.push({ key, group, rect: box(element), appRegion: region(element), ...hits(element), texts });
  };
  control('sidebar-toggle', 'left', header.querySelector('.app-header-left .sidebar-toggle'));
  control('settings', 'left', header.querySelector('.app-header-left .settings-button'));
  control('development-recording', 'left', header.querySelector('.development-recording-button'));
  const pill = header.querySelector('.app-update-entry__pill:not(.app-update-entry__measure)');
  const label = pill?.querySelector('.app-update-entry__label');
  if (pill) control('update-entry', 'update', pill, shown(label) ? [text(label)] : []);
  else control('update-entry', 'update', header.querySelector('.app-update-entry__button'));
  for (const button of header.querySelectorAll('.app-header-right .header-pane__actions button, .app-header-right .workspace-right-toggle button')) {
    control('right:' + describe(button), 'right', button);
  }
  for (const title of header.querySelectorAll('.app-header-right .header-pane__title')) {
    if (!shown(title)) continue;
    elements.push({
      key: title.closest('.header-pane--right') ? 'title:right' : 'title:main', group: 'title', rect: box(title),
      texts: [...title.querySelectorAll('.breadcrumb-segment')].map(text),
    });
  }
  for (const tab of header.querySelectorAll('.document-tab.is-active')) {
    control('document-tab:' + describe(tab), 'tab', tab, [...tab.querySelectorAll('.document-tab__title')].map(text));
  }
  const headerBox = box(header);
  // 透明覆盖层不参与 elementFromPoint，却仍参与 Electron 的原生窗口命中。
  const overlay = header.querySelector('.app-header-right');
  // 不参与判定，只用来看有没有停稳：没有标题的页面里，窗格还在移动时其他测量项可以完全不变。
  const panes = [...header.querySelectorAll('.header-pane')].filter(shown).map(box);
  const dividers = [...document.querySelectorAll('.pane-divider__resize-hit-area')]
    .filter(shown).map(element => ({ key: element.closest('.sidebar-shell__divider') ? '侧栏分隔线' : '分栏分隔线', rect: box(element) }))
    .filter(({ rect }) => rect.top < headerBox.bottom && rect.bottom > headerBox.top);
  return {
    viewport: { width: innerWidth, height: innerHeight }, header: headerBox, panes, dividers, elements,
    headerRegion: region(header), overlay: { rect: box(overlay), appRegion: region(overlay) },
    entry: pill ? (pill.classList.contains('is-compact') ? 'pill-compact' : 'pill') : elements.some(e => e.group === 'update') ? 'icon' : 'none',
  };
}`;

/**
 * 依次设好每档侧栏，等画面稳定再量；一次求值量完一组，省掉每档一次进程往返。
 * 动画结束后还要连续 STILL_FRAMES 帧测量不变，中途变了就从头再等；一直量不稳本身就是问题（例如入口在完整和图标间来回切）。
 */
function measureSidebars(sidebars) {
  return `(async () => {
    const ui = ${rendererStore('ui')};
    const measure = ${measureSource};
    const results = [];
    for (const sidebar of ${JSON.stringify(sidebars)}) {
      ui.setSidebarVisible(sidebar !== null);
      if (sidebar !== null) ui.setSidebarWidth(sidebar);
      let settled;
      let measured;
      let stable = false;
      for (let attempt = 0; attempt < 4 && !stable; attempt += 1) {
        settled = await ${settleExpression};
        measured = measure();
        stable = true;
        for (let frame = 0; frame < ${STILL_FRAMES} && stable; frame += 1) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          stable = JSON.stringify(measure()) === JSON.stringify(measured);
        }
      }
      results.push({ settled, stable, ...measured });
    }
    return results;
  })()`;
}

const label = ({ page, window, fullscreen, locale, update, sidebar }) =>
  `page=${page} window=${window} ${fullscreen ? 'fullscreen' : 'windowed'} locale=${locale} update=${update} sidebar=${sidebar ?? 'collapsed'}`;

/** 这些组合各留一张标题栏截图作证据：无论通过与否，人眼可以对照数值复核。 */
const evidenceShots = new Set([
  'page=conversation window=1400 windowed locale=zh-CN update=ready sidebar=collapsed',
  'page=conversation window=1400 windowed locale=zh-CN update=ready sidebar=200',
  'page=conversation window=1400 windowed locale=zh-CN update=ready sidebar=260',
  'page=conversation window=1400 windowed locale=en-US update=installing sidebar=260',
  'page=conversation window=1400 fullscreen locale=zh-CN update=ready sidebar=200',
  'page=conversation window=1400 windowed locale=zh-CN update=downloading sidebar=200',
  'page=document window=980 windowed locale=en-US update=installing sidebar=500',
  'page=document window=980 windowed locale=zh-CN update=ready sidebar=collapsed',
]);

async function openDocument(run) {
  // 前一组可能留在窄窗、最宽侧栏；先给文档 pane 空间，再扫描各档布局。
  await run('eval', `${rendererStore('ui')}.setSidebarVisible(false)`);
  const fixture = await run('fixture', 'project-overview');
  await run('open', fixture.projectId, '--overview');
  await run('wait', '--expr', `document.querySelectorAll('.project-overview__row').length === ${fixture.documents}`);
  const row = await run('eval', `[...document.querySelectorAll('.project-overview__row')].findIndex(row => row.innerText.includes('行业报告'))`);
  assert.ok(row.value >= 0, '概览里没有夹具文档');
  await run('click', `.project-overview__row:nth-child(${row.value + 1}) .project-overview__name`);
  await run('wait', '--selector', '.app-header-right .document-tab.is-active');
}

/**
 * 标题栏几何不变量扫描：按 HEADER_SCAN_MATRIX 逐组设条件、量矩形、判不变量。
 * 窗口尺寸与全屏走 Main：前者真实改窗口内容区，后者发出系统全屏事件，由产品自己的 Main 处理器通知 Renderer
 * （隐藏窗口不真的进入全屏，红绿灯按全屏时隐藏处理）。语言、侧栏走各自 store action，更新状态用 update-state 夹具。
 */
export async function headerScenario(test, evidence, { matrix = HEADER_SCAN_MATRIX } = {}) {
  const { run } = test;
  const { viteUrl } = await run('status');
  const mainWindow = `require('electron').BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.webContents.getURL().startsWith(${JSON.stringify(viteUrl)}))`;
  const rows = [];
  const failures = [];

  await evidence.check('标题栏各条件组合下互不重叠、不进拖动热区、可点击、文字认得出', async () => {
    for (const page of matrix.pages) {
      if (page === 'conversation') await run('open', 'assistant');
      else await openDocument(run);
      for (const window of matrix.windows) {
        await run('eval', '--main', `${mainWindow}.setContentSize(${window}, ${WINDOW_HEIGHT})`);
        await run('wait', '--expr', `innerWidth === ${window}`);
        for (const fullscreen of matrix.fullscreen) {
          await run('eval', '--main', `${mainWindow}.emit(${JSON.stringify(fullscreen ? 'enter-full-screen' : 'leave-full-screen')})`);
          await run('wait', '--expr', `document.querySelector('.app-header-left').classList.contains('mac-native') === ${!fullscreen}`);
          const buttons = fullscreen ? null : (await run('eval', '--main', `${mainWindow}.getWindowButtonPosition()`)).value;
          for (const locale of matrix.locales) {
            await run('eval', `${rendererStore('localization')}.setCurrentLocale(${JSON.stringify(locale)})`);
            for (const update of matrix.updates) {
              await run('fixture', 'update-state', update);
              const measurements = (await run('eval', measureSidebars(matrix.sidebars))).value;
              for (const [index, sidebar] of matrix.sidebars.entries()) {
                const conditions = { page, window, fullscreen, locale, update, sidebar };
                const name = label(conditions);
                const measured = measurements[index];
                const violations = checkHeaderInvariants({ ...measured, trafficLights: trafficLightsRect(buttons, measured.header) });
                if (!measured.stable) violations.push({ invariant: 'stable', elements: [], detail: '连续测量仍在变化' });
                const row = { conditions: name, entry: measured.entry, settled: measured.settled, violations,
                  elements: measured.elements.map(({ key, rect }) => ({ key, left: rect.left, right: rect.right })) };
                if (violations.length || evidenceShots.has(name)) {
                  // 回到这一档再截；证据目录按顺序给截图加前缀，用原文件名就能对回这组条件。
                  await run('eval', measureSidebars([sidebar]));
                  row.shot = basename((await run('shot', '--clip', `0,0,${window},40`)).artifacts[0].path);
                }
                rows.push(row);
                if (violations.length) failures.push({ conditions: name, violations, shot: row.shot });
              }
            }
          }
        }
      }
    }
    evidence.json('header-scan', { matrix, combinations: rows.length, failed: failures.length, rows });
    const report = failures.slice(0, 12).map(({ conditions, violations }) =>
      `${conditions}\n${violations.map(v => `  - [${v.invariant}] ${v.detail}`).join('\n')}`).join('\n');
    assert.equal(failures.length, 0, `${failures.length}/${rows.length} 组条件违反标题栏不变量：\n${report}`);
    return { combinations: rows.length };
  });
}
