import { menuOptionMarker } from '../functions/vueSourceEntries.mjs';

const css = selector => ({ selector });
const option = value => css(`[${menuOptionMarker}=${JSON.stringify(value)}]`);
const filesPage = '.project-overview__pages [role=tab]:nth-child(1)';
const conversationsPage = '.project-overview__pages [role=tab]:nth-child(2)';
const card = '.linnya-ui-board__card:not(.linnya-ui-board__card--floating)';
const peek = '.project-overview__peek';
const saved = '.project-overview__saved';

export async function exerciseEmptyBoard(run, projectId) {
  await run.openOverview(projectId);
  await run.match(`Boolean(document.querySelector(".project-overview__files-toolbar") ?? document.querySelector("${filesPage}"))`, '概览页可见');
  const click = (label, target) => run.action(label, 'click', target);
  await click('打开没有分列字段的看板', { name: '看板', role: 'button' });
  await click('从空看板进入标签与字段管理', { name: '管理标签与字段', role: 'button' });
  await run.action('退出标签与字段管理', 'press', undefined, { key: 'Escape' });
  await click('通过空看板按钮回到表格', { name: '回到表格', role: 'button' });
}

export async function exerciseOverviewCoverage(run, projectId) {
  const click = (label, target) => run.action(label, 'click', target);
  const press = (label, key) => run.action(label, 'press', undefined, { key });
  const ready = selector => run.match(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`, selector);
  const enterFiles = async () => {
    await run.openOverview(projectId);
    await ready(filesPage);
    await click('打开概览文件页', css(filesPage));
  };
  await enterFiles();
  // 固定条件与看板共用 Agent 建议的种子。改条件之后，再从本次点击实际展示的卡片打开菜单。
  await click('打开合成 Agent 建议列表', css(`${saved} .project-overview__saved-suggest button`));
  await ready('.project-overview-suggestions__item button');
  await click('选择合成看板筛选', css('.project-overview-suggestions__item button'));
  await ready(card);
  await click('查看看板筛选里的固定条件', css('.project-overview-filter-button button'));
  await ready('.project-overview-filter-panel__row--fixed button');
  await click('逐项清除固定条件', css('.project-overview-filter-panel__row--fixed button'));
  await press('退出固定条件面板', 'Escape');
  await run.action('悬停合成看板卡片', 'hover', css(card));
  await click('打开合成看板卡片菜单', css(`${card} .linnya-ui-board__more`));
  await click('从卡片菜单打开预览', option('action:peek'));
  await ready(peek);
  await click('打开预览字段选择器', css(`${peek} .select-trigger`));
  const choice = (await run.scene()).entries.find(entry => entry.at && entry.menuValue !== null &&
    entry.role === 'menuitem' && entry.name === '完成' && !entry.disabled);
  if (choice) await click('修改卡片预览字段值', { entry: choice });
  else await press('关闭字段选择器', 'Escape');
  await click('关闭卡片预览', css(`${peek} button[aria-label*="关闭"]`));
  await ready(card);
  await run.action('重新悬停卡片', 'hover', css(card));
  await click('重新打开卡片菜单', css(`${card} .linnya-ui-board__more`));
  const move = (await run.scene()).entries.find(entry => entry.at && entry.menuValue?.startsWith('move:') && !entry.disabled);
  if (move) await click('从卡片菜单调整进度', { entry: move });
  else await press('关闭卡片菜单', 'Escape');
  await ready(card);
  await click('通过卡片标题打开文档', css(`${card} .linnya-ui-board__title`));
}

export async function exerciseSavedFilterEdits(run, projectId) {
  const click = (label, target) => run.action(label, 'click', target);
  const key = (label, value) => run.action(label, 'press', undefined, { key: value });
  await run.openOverview(projectId);
  await click('回到文件过滤页面', css(filesPage));
  await click('选择固定合成筛选', { name: '合成任务', role: 'tab' });
  await click('切换已保存筛选的布局', { name: '看板', role: 'button' });
  await click('打开看板分列选项', css('.project-overview-toolbar button[aria-label^="分列"]'));
  await click('选择真实单选分列字段', { name: '进度', role: 'menuitem' });
  await click('打开更改筛选的另存为', { name: '另存为新筛选', role: 'button' });
  await key('取消另存为新筛选', 'Escape');
  await click('保存已固定筛选的修改', { name: '保存修改', role: 'button' });
  await click('再次打开 Agent 建议', css(`${saved} .project-overview__saved-suggest button`));
  // 建议列表由传送浮层单独挂载。焦点移到实际选项，Escape 才会经过列表内的关闭监听。
  await run.evaluate('document.querySelector(".project-overview-suggestions__item button")?.focus()');
  await key('用键盘退出建议列表', 'Escape');
  await click('打开文件过滤面板', css('.project-overview-filter-button button'));
  await run.evaluate('document.querySelector(".project-overview-filter-button__panel")?.focus()');
  await key('在筛选面板内按键关闭', 'Escape');
}

export async function exerciseOverviewConversations(run, projectId) {
  const click = (label, target) => run.action(label, 'click', target);
  const ready = selector => run.match(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`, selector);
  await run.openOverview(projectId);
  await ready(conversationsPage);
  await click('打开合成对话列表', css(conversationsPage));
  const queryA = '.project-conversations__row[data-conversation-id="query-a"]';
  await ready(queryA);
  await click('选中有工作文件的合成对话', css(queryA));
  const detail = '.project-conversations__detail';
  await ready(`${detail} .project-conversations__storage`);
  const storage = `${detail} .project-conversations__storage .project-conversations__link`;
  await ready(storage);
  await click('打开工作文件清理确认', css(storage));
  await run.action('保留合成工作文件', 'press', undefined, { key: 'Escape' });
  const changed = `${detail} .project-conversations__doc`;
  await ready(changed);
  await click('打开合成对话实际改动的文档', css(changed));
  await run.openOverview(projectId);
  await ready(filesPage);
  await click('回到概览文件页继续探索', css(filesPage));
}
