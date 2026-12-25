import { dragTarget, clickTarget } from '../../development/features/desktop-probe/orchestration/probeActions.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** 在隔离 Desktop 上验证真实 preload/Backend、导航与表格，不操作开发者数据。 */
export async function runProjectOverviewScenario({ cdp, evaluate, waitFor, projectId, openNodeDatabase, evidence, tempRoot }) {
  const installation = await evaluate(cdp, `window.electronAPI.plugins.installFromRemote('knowledge')`);
  assert.equal(installation.success, true, JSON.stringify(installation));
  const entries = await evaluate(cdp, `window.electronAPI.plugins.rendererEntries()`);
  assert.equal(entries.data.find(entry => entry.pluginId === 'knowledge')?.sourceKind, 'active');
  const value = JSON.stringify(projectId);
  const fixtures = await evaluate(cdp, `(async () => {
    const { workspaceGateway: gateway } = await import('/apps/renderer/shared/ipc/workspaceGateway.ts');
    const folder = await gateway['create-folder']({projectId:${value}, name:'报告'});
    if (!folder.success) throw new Error(JSON.stringify(folder));
    const documents = [];
    for (const [name, parentId] of [['行业报告',folder.data.folderId], ['访谈纪要',null]]) {
      const content = {type:'doc',content:[{type:'rootBlock',attrs:{id:crypto.randomUUID()},content:[{type:'baseBlock',attrs:{id:crypto.randomUUID(),blockType:'base'},content:[{type:'text',text:name === '行业报告' ? '储能需求增长' : '访谈原文'}]}]}]};
      const result = await gateway['create-document']({projectId:${value}, name, parentId});
      if (!result.success) throw new Error(JSON.stringify(result));
      const saved = await gateway['save-document']({documentId: result.data.documentId, content});
      if (!saved.success) throw new Error(JSON.stringify(saved));
      documents.push(result.data.documentId);
    }
    return documents;
  })()`);
  // 复用真实持久化合同，只给隔离 fixture 补来源对话和旧修改时间，不调用付费模型。
  const db = openNodeDatabase();
  try {
    const conversation = db.prepare('SELECT conversation_id FROM conversations WHERE project_id = ? ORDER BY title LIMIT 1').get(projectId);
    db.prepare("UPDATE action_ledger_entries SET actor_kind = 'run', run_id = 'overview-fixture', root_run_id = 'overview-fixture', conversation_id = ? WHERE document_id = ?").run(conversation.conversation_id, fixtures[0]);
    const old = Date.now() - 40 * 86_400_000;
    db.prepare('UPDATE workspace_nodes SET created_at = ?, updated_at = ? WHERE id = ?').run(old, old, fixtures[1]);
    db.prepare('UPDATE action_ledger_entries SET recorded_at = ? WHERE document_id = ?').run(old, fixtures[1]);
  } finally { db.close(); }
  const openOverview = () => evaluate(cdp, `(async () => { const { getWorkspaceNavigationPort }=await import('/apps/renderer/shared/ports/workspaceNavigationPort.ts'); await getWorkspaceNavigationPort().openProjectOverview(${value}); })()`);
  const setSearch = text => evaluate(cdp, `(() => { const input=document.querySelector('.project-overview__search-input'); input.value=${JSON.stringify(text)}; input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  // 条件都在工具条“筛选”弹层里，按字段一行：1 类型、2 修改时间、3 位置、4 标签。选完弹层不关，可以接着改别的行。
  const filterRow = row => `.project-overview-filter-panel__row:nth-child(${row})`;
  const openFilterPanel = async () => {
    await evaluate(cdp, `document.querySelector('.project-overview-filter-button__panel') || document.querySelector('.project-overview-filter-button button').click()`);
    await waitFor(() => evaluate(cdp, `Boolean(document.querySelector('.project-overview-filter-panel'))`), '筛选弹层');
  };
  const selectFilter = async (row, match) => {
    await openFilterPanel();
    await evaluate(cdp, `document.querySelector('${filterRow(row)} button[aria-haspopup]').click()`);
    const option = `Array.from(document.querySelectorAll('[role="listbox"] [role="option"]')).find(el=>el.textContent.trim()${match.startsWith('~') ? `.includes(${JSON.stringify(match.slice(1))})` : `===${JSON.stringify(match)}`})`;
    await waitFor(() => evaluate(cdp, `Boolean(${option})`), `筛选选项 ${match}`);
    await evaluate(cdp, `${option}.click()`);
  };
  // 每行选回第一项“全部 / 不限”就是清除这一项条件。
  const clearFilter = async row => {
    await openFilterPanel();
    await evaluate(cdp, `document.querySelector('${filterRow(row)} button[aria-haspopup]').click()`);
    // 正在退场的旧菜单带 inert，要避开。
    const first = `Array.from(document.querySelectorAll('[role="listbox"] [role="option"]')).find(el=>!el.closest('[inert]'))`;
    await waitFor(() => evaluate(cdp, `Boolean(${first})`), '筛选选项“全部”');
    await evaluate(cdp, `${first}.click()`);
  };
  const columnsButton = `document.querySelector('.project-overview-toolbar button[aria-label="显示的列"]')`;
  const chooseHeaderMenu = async (header, label) => {
    await evaluate(cdp, `document.querySelector('${header} .project-overview__header-button').click()`);
    const item = `Array.from(document.querySelectorAll('[role="menuitem"]')).find(el=>el.textContent.trim()===${JSON.stringify(label)})`;
    await waitFor(() => evaluate(cdp, `Boolean(${item})`), `列头菜单 ${label}`);
    await evaluate(cdp, `${item}.click()`);
  };
  await openOverview();
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.project-overview__row').length === 2`), '概览真实文档');
  assert.equal(await evaluate(cdp, `document.querySelector('.project-nav-overview-entry')?.getAttribute('aria-current')`), 'page');
  const screenshot = async name => {
    const result = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const target = join(tempRoot, `linnya-project-overview-${name}.png`);
    writeFileSync(target, Buffer.from(result.data, 'base64'));
    evidence.artifact(target);
  };
  await screenshot('light');
  await evaluate(cdp, `(async () => {
    const { useUIStore } = await import('/apps/renderer/shared/stores/ui.ts'); useUIStore().setTheme('dark');
  })()`);
  await waitFor(() => evaluate(cdp, `document.documentElement.getAttribute('data-linnya-ui-theme') === 'dark'`), '暗色主题');
  await screenshot('dark');
  await evaluate(cdp, `${columnsButton}.click()`);
  await waitFor(() => evaluate(cdp, `document.querySelector('.visibility-order-panel')?.getBoundingClientRect().height > 0`), '列设置');
  await screenshot('columns');
  const originalOrder = await evaluate(cdp, `Array.from(document.querySelectorAll('.project-overview__header-cell'),el=>el.textContent.trim())`);
  await evaluate(cdp, `(() => { const items=document.querySelectorAll('.visibility-order-panel__item'); const transfer=new DataTransfer(); items[0].dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:transfer})); items[1].dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:transfer})); })()`);
  assert.deepEqual(await evaluate(cdp, `Array.from(document.querySelectorAll('.project-overview__header-cell'),el=>el.textContent.trim())`), [originalOrder[0], originalOrder[2], originalOrder[1], ...originalOrder.slice(3)]);
  await evaluate(cdp, `document.querySelector('.visibility-order-panel__reset').click()`);
  assert.deepEqual(await evaluate(cdp, `Array.from(document.querySelectorAll('.project-overview__header-cell'),el=>el.textContent.trim())`), originalOrder);

  await evaluate(cdp, `document.querySelector('.visibility-order-panel__item').click()`);
  assert.equal(await evaluate(cdp, `document.querySelectorAll('.project-overview__header-cell').length`), 5);
  await evaluate(cdp, `${columnsButton}.click()`);
  await evaluate(cdp, `(() => { const input=document.querySelector('.project-overview__search-input'); input.value='行业'; input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.project-overview__row').length === 1`), '名称搜索');
  await evaluate(cdp, `(() => { const input=document.querySelector('.project-overview__search-input'); input.value=''; input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.project-overview__row').length === 2`), '清除搜索');
  await setSearch('储能');
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.project-overview__row').length === 1 && document.querySelector('.project-overview__row').textContent.includes('行业报告')`), '正文搜索');
  await setSearch('');
  const filterCount = `(document.querySelector('.project-overview-filter-button .project-overview-toolbar__count')?.textContent.trim() ?? '0')`;
  await selectFilter(1, '文档');
  await waitFor(() => evaluate(cdp, `${filterCount} === '1'`), '类型筛选');
  await clearFilter(1);
  await selectFilter(2, '今天');
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.project-overview__row').length === 1 && document.querySelector('.project-overview__row').textContent.includes('行业报告')`), '今天筛选');
  await clearFilter(2);
  await selectFilter(3, '~根目录');
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.project-overview__row').length === 1 && document.querySelector('.project-overview__row').textContent.includes('访谈纪要')`), '根目录筛选');
  await clearFilter(3);
  await waitFor(() => evaluate(cdp, `${filterCount} === '0' && document.querySelectorAll('.project-overview__row').length === 2`), '清除位置筛选');
  await evaluate(cdp, `document.querySelector('.project-overview-filter-button button').click()`);
  await clickTarget(cdp, { selector: '.project-overview__knowledge-base' });
  await waitFor(() => evaluate(cdp, `Array.from(document.querySelectorAll('.project-knowledge-base-modal-body .kb-item button')).some(el=>el.textContent.trim()==='关联')`), '知识库弹窗加载');
  await evaluate(cdp, `Array.from(document.querySelectorAll('.project-knowledge-base-modal-body .kb-item button')).find(el=>el.textContent.trim()==='关联').click()`);
  await evaluate(cdp, `document.querySelector('.project-knowledge-base-modal-body .project-kb-footer button').click()`);
  await waitFor(() => evaluate(cdp, `document.querySelector('.project-overview__knowledge-base-count').textContent.trim()==='1'`), '保存知识库关联后数量刷新');
  await screenshot('knowledge-linked');

  await evaluate(cdp, `(async () => {
    const { workspaceGateway: gateway } = await import('/apps/renderer/shared/ipc/workspaceGateway.ts');
    const result = await gateway['rename-node']({nodeId:${JSON.stringify(fixtures[0])},newName:'更新报告'});
    if (!result.success) throw new Error(JSON.stringify(result));
  })()`);
  await waitFor(() => evaluate(cdp, `document.querySelector('.project-overview__body')?.textContent.includes('更新报告')`), '修改后自动刷新');
  await evaluate(cdp, `document.querySelector('.project-overview__conversation').click()`);
  await waitFor(() => evaluate(cdp, `!document.querySelector('.project-overview') && document.body.innerText.includes('E2E 对话 A 回答')`), '打开生成对话');
  await openOverview();
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.project-overview__row').length === 2`), '从对话返回概览');
  // 行交互：点行内非链接处只选中，不打开；双击打开；文件名是链接，单击打开。
  await evaluate(cdp, `Array.from(document.querySelectorAll('.project-overview__row')).find(el=>el.textContent.includes('更新报告')).querySelector('.project-overview__cell:not(.project-overview__cell--name)').click()`);
  await waitFor(() => evaluate(cdp, `Boolean(document.querySelector('.project-overview__row.is-selected')) && Boolean(document.querySelector('.project-overview'))`), '单击行只选中');
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(await evaluate(cdp, `Boolean(document.querySelector('.project-overview'))`), true, '单击行不应打开文件');
  await evaluate(cdp, `Array.from(document.querySelectorAll('.project-overview__row')).find(el=>el.textContent.includes('更新报告')).dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  await waitFor(() => evaluate(cdp, `!document.querySelector('.project-overview') && Boolean(document.querySelector('.tiptap'))`), '双击行打开文件');
  await evaluate(cdp, `document.querySelector('.project-nav-overview-entry').click()`);
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.project-overview__row').length === 2`), '再次返回概览');
  await evaluate(cdp, `Array.from(document.querySelectorAll('.project-overview__row')).find(el=>el.textContent.includes('更新报告')).querySelector('.project-overview__name').click()`);
  await waitFor(() => evaluate(cdp, `!document.querySelector('.project-overview') && Boolean(document.querySelector('.tiptap'))`), '点击文件进入编辑器');
  await evaluate(cdp, `document.querySelector('.project-nav-overview-entry').click()`);
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.project-overview__row').length === 2`), '返回概览');
  await chooseHeaderMenu('.project-overview__header-cell.project-overview__cell--name', '升序');
  const sorted = await evaluate(cdp, `Array.from(document.querySelectorAll('.project-overview__name'),el=>el.textContent.trim())`);
  await chooseHeaderMenu('.project-overview__header-cell.project-overview__cell--name', '降序');
  assert.deepEqual(await evaluate(cdp, `Array.from(document.querySelectorAll('.project-overview__name'),el=>el.textContent.trim())`), sorted.reverse());
  // 同探针 CLI 使用一套真实鼠标驱动，并验证每一步跟随而非只比较最终宽度。
  assert.equal(await evaluate(cdp, `(() => { const s=document.querySelector('.project-overview__scroll'); return s.scrollWidth <= s.clientWidth + 1; })()`), true, '默认列宽不应出现水平滚动');
  assert.equal(await evaluate(cdp, `document.querySelector('.project-overview__scroll-host').hasAttribute('data-overlayscrollbars')`), true, '应使用共享滚动条');
  const handle = { selector: '.project-overview__resize' };
  const divider = `(() => {const r=document.querySelector('.project-overview__resize').getBoundingClientRect();return r.x+r.width/2})()`;
  const headerWidth = `document.querySelector('.project-overview__resize').parentElement.getBoundingClientRect().width`;
  const initialWidth = await evaluate(cdp, headerWidth);
  const secondHeader = `document.querySelectorAll('.project-overview__header-cell')[1].getBoundingClientRect().x`;
  const secondHeaderX = await evaluate(cdp, secondHeader);
  await dragTarget(cdp, handle, { by: [40, 0], steps: 4, sample: divider, follow: 'x' });
  assert.ok(Math.abs(await evaluate(cdp, secondHeader) - secondHeaderX - 40) < 2, '右侧列应整体平移');
  await waitFor(async () => Math.abs(await evaluate(cdp, headerWidth) - initialWidth - 40) < 2, '鼠标调整列宽');
  await dragTarget(cdp, handle, { by: [-60, 0], steps: 6, sample: divider, follow: 'x' });
  await waitFor(async () => Math.abs(await evaluate(cdp, headerWidth) - initialWidth + 20) < 2, '鼠标缩窄列宽');
  await clickTarget(cdp, handle, { count: 2 });
  assert.equal(await evaluate(cdp, headerWidth), initialWidth);
  const added = await evaluate(cdp, `(async () => {const {workspaceGateway:g}=await import('/apps/renderer/shared/ipc/workspaceGateway.ts');const r=await g['create-document']({projectId:${value},name:'临时文件'});if(!r.success)throw new Error(r.error);return r.data.documentId})()`);
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.project-overview__row').length === 3`), '新建自动刷新');
  await evaluate(cdp, `(async () => {const {workspaceGateway:g}=await import('/apps/renderer/shared/ipc/workspaceGateway.ts');const r=await g['delete-node']({nodeId:${JSON.stringify(added)}});if(!r.success)throw new Error(r.error)})()`);
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.project-overview__row').length === 2`), '删除自动刷新');
  const timeOrigin = await evaluate(cdp, 'performance.timeOrigin');
  await cdp.send('Page.reload', { ignoreCache: true });
  await waitFor(() => evaluate(cdp, `performance.timeOrigin !== ${timeOrigin} && Boolean(document.querySelector('.project-row, .project-chat-panel'))`), '重新加载');
  await openOverview();
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.project-overview__row').length === 2`), '重载概览');
  assert.equal(await evaluate(cdp, `document.querySelectorAll('.project-overview__header-cell').length`), 5, '列偏好应保留');
  const largeDb = openNodeDatabase();
  try {
    const insert = largeDb.prepare("INSERT INTO workspace_nodes (id, project_id, type, name, created_at, updated_at) VALUES (?, ?, 'document', ?, 1, 1)");
    largeDb.transaction(() => {for(let i=0;i<5000;i++) insert.run(`overview-large-${i}`, projectId, `批量文件-${String(i).padStart(4,'0')}`)})();
  } finally { largeDb.close(); }
  // 离开再进入，以正常快照加载大量数据；不直接写 renderer store。
  await evaluate(cdp, `document.querySelector('.project-overview__conversation').click()`);
  await waitFor(() => evaluate(cdp, `!document.querySelector('.project-overview')`), '离开概览');
  await openOverview();
  await waitFor(() => evaluate(cdp, `document.querySelector('.project-overview__stats')?.textContent.includes('5002')`), '5,002 份文件首屏');
  assert.ok(await evaluate(cdp, `document.querySelectorAll('.project-overview__row').length < 60`), '表格必须虚拟渲染');
  await evaluate(cdp, `(() => { const s=document.querySelector('.project-overview__scroll');s.scrollTop=s.scrollHeight; })()`);
  await waitFor(() => evaluate(cdp, `document.querySelector('.project-overview__body')?.textContent.includes('批量文件-4999')`), '大表滚到底');
  await setSearch('行业');
  await waitFor(() => evaluate(cdp, `document.querySelector('.project-overview__clear-all')`), '无结果状态');
  await setSearch('更新报告');
  await waitFor(() => evaluate(cdp, `document.querySelectorAll('.project-overview__row').length === 1`), '大表滚动后筛选');
  console.log('[project-overview] 真实 Desktop 浅色/暗色、导航、名称/正文搜索、三个筛选、排序、列拖序/调宽/重置/持久化、知识库关联、修改/新建/删除刷新、文件/对话打开和 5,002 行虚拟列表通过');

}
