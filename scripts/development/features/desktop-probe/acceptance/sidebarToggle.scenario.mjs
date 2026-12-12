import assert from 'node:assert/strict';

/** 允许的边缘偏差（CSS 像素）：几何取整误差以内。 */
const EDGE_TOLERANCE_PX = 1;

/**
 * 页面内一次收放：按钮点击后逐帧（rAF）读侧栏右缘、标题栏侧栏延伸右缘与正文左缘。
 * reverseAfterMs 不为 null 时在过渡途中再点一次（快速反向）。点击用 element.click()：
 * 这里验的是两段过渡的起跑与逐帧几何，与输入来源无关，页面内点击的时刻也比命令行逐条发送准。
 */
const toggleAndSample = reverseAfterMs => `new Promise(resolve => {
  const button = document.querySelector('.app-header-left .sidebar-toggle');
  const edge = (selector, side) => {
    const element = document.querySelector(selector);
    if (!element || getComputedStyle(element).display === 'none') return null;
    return Math.round(element.getBoundingClientRect()[side] * 10) / 10;
  };
  const samples = [];
  let clickAt = null;
  const tick = now => {
    samples.push({
      t: clickAt === null ? null : Math.round((now - clickAt) * 10) / 10,
      sidebar: edge('.sidebar-shell', 'right'),
      header: edge('.app-header .sidebar-extension', 'right'),
      content: edge('.app-layout > .main-container > .content-area', 'left'),
    });
    if (clickAt !== null && now - clickAt > 700) { resolve(samples); return; }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(now => {
    clickAt = now;
    button.click();
    if (${reverseAfterMs} !== null) setTimeout(() => button.click(), ${reverseAfterMs});
    requestAnimationFrame(tick);
  });
})`;

function assertEdgesTogether(samples) {
  const shown = samples.filter(sample => sample.sidebar !== null);
  // 侧栏要真的动过一段：否则说明没点到按钮，逐帧比较没有意义。
  const contents = samples.map(sample => sample.content);
  assert.ok(Math.max(...contents) - Math.min(...contents) >= 150, `正文左缘没有随收放移动：${JSON.stringify(contents)}`);
  assert.ok(shown.length >= 10, `侧栏可见的帧太少：${shown.length}`);
  for (const sample of shown) {
    assert.ok(Math.abs(sample.sidebar - sample.content) <= EDGE_TOLERANCE_PX,
      `点击后 ${sample.t}ms 侧栏右缘 ${sample.sidebar}px 与正文左缘 ${sample.content}px 不重合`);
    assert.ok(Math.abs(sample.header - sample.sidebar) <= EDGE_TOLERANCE_PX,
      `点击后 ${sample.t}ms 标题栏侧栏延伸右缘 ${sample.header}px 与侧栏右缘 ${sample.sidebar}px 不重合`);
  }
}

/** 左侧栏按钮收放：侧栏、标题栏里的侧栏延伸与正文同一帧起步、逐帧边缘重合，快速反向时也一样。 */
export async function sidebarToggleScenario({ run }, evidence) {
  await run('wait', '--selector', '.sidebar-shell', '--state', 'visible');
  await run('wait', '--settle');
  // 顺序依次接上一步的终态：展开 → 收起 → 收起 → 展开 → 展开。
  const cases = [
    ['收起侧栏', null],
    ['展开途中反向收起', 120],
    ['展开侧栏', null],
    ['收起途中反向展开', 120],
  ];
  for (const [name, reverseAfterMs] of cases) {
    await evidence.check(`${name}：侧栏右缘与正文左缘逐帧重合`, async () => {
      const { value: samples } = await run('eval', toggleAndSample(reverseAfterMs));
      evidence.json(`${name}-逐帧边缘`, samples);
      assertEdgesTogether(samples);
    });
    await run('wait', '--settle');
  }
}
