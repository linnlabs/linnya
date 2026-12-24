const imagePath = '/api/v1/workspace/assets/images/probe-asset/content';
const names = { image: '合成图片.png', text: '合成附件.txt' };
const imageBytes = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGNQSFuAFTEMLQkAmGxJgeMcDNMAAAAASUVORK5CYII=';
const textBytes = '探针合成附件\n用于验证附件预览。';
const css = selector => ({ selector });

async function exerciseTreeDrop(run, projectId) {
  const folder = await run.treeItem('资料');
  const child = await run.treeItem('访谈').catch(async error => {
    if (error.code !== 'NOT_FOUND') throw error;
    await run.action('展开合成文件夹', 'click', css(`${folder.selector} .expand-icon`));
    return run.treeItem('访谈');
  });
  await run.action('展开嵌套合成文件夹', 'click', css(`${child.selector} .expand-icon`));
  const targetParent = run.readNode(projectId, '访谈');
  const dragged = await run.treeItem('计划.md');
  const drop = await run.treeItem('纪要.md');
  await run.action('拖入展开目录的文档区', 'drag', dragged, { to: drop, steps: 8 });
  run.check('business-assertion', '合成文件拖入后属于目标目录',
    run.readNode(projectId, '计划.md')?.parent_id === targetParent?.id);
  await run.action('通过展开的文件夹打开合成文档', 'click', await run.treeItem('纪要.md'));
}

export async function exerciseSidebarAssets(run, projectId) {
  const project = (await run.scene()).entries.find(entry => entry.role === 'button' && entry.name.startsWith('Probe Explore 001'));
  // 当前 VFS 不再把资源库投影到侧栏。只在这份 Renderer 副本补回两个合成旧节点，真实预览仍按原有入口读取字节。
  await run.evaluate(`(async () => {
    const { workspaceGateway } = await import('/apps/renderer/shared/ipc/workspaceGateway.ts');
    const list = workspaceGateway['list-vfs-nodes'].bind(workspaceGateway);
    const read = workspaceGateway['read-vfs-node'].bind(workspaceGateway);
    const fetch = window.fetch;
    const project = ${JSON.stringify(projectId)};
    const base = { project_id: project, parent_id: null, icon: null, created_at: 1, updated_at: 1,
      last_opened_at: null, deleted_at: null, access_count: 0, is_virtual: true, source: 'resource_library' };
    const image = { ...base, id: 'probe-asset', inode: 'probe:asset', name: ${JSON.stringify(names.image)},
      type: 'asset_image', payload: { imagePreviewAccess: 'verified_asset', assetId: 'probe-asset' } };
    const text = { ...base, id: 'probe-text', inode: 'probe:text', name: ${JSON.stringify(names.text)}, type: 'asset_file' };
    const replies = { image: null, corrupt: false };
    workspaceGateway['list-vfs-nodes'] = async args => {
      const result = await list(args);
      return result.success && args.projectId === project && !args.parentId
        ? { ...result, data: [...result.data, image, text] } : result;
    };
    workspaceGateway['read-vfs-node'] = async args => args.projectId === project && args.inode === text.inode
      ? { success: true, data: { ok: true, node: text, contentType: 'text/plain', text: ${JSON.stringify(textBytes)}, truncated: false } }
      : read(args);
    window.fetch = function (input, init) {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      if (url.pathname !== ${JSON.stringify(imagePath)}) return fetch.call(this, input, init);
      const bytes = Uint8Array.from(atob(${JSON.stringify(imageBytes)}), char => char.charCodeAt(0));
      if (replies.corrupt) return Promise.resolve(new Response(bytes.subarray(0, 5), { headers: { 'content-type': 'image/png' } }));
      return new Promise(resolve => {
        replies.image = () => {
          replies.image = null;
          resolve(new Response(bytes, { headers: { 'content-type': 'image/png' } }));
        };
      });
    };
    window.__probeSidebarAssets = { replies, restore() {
      replies.image?.();
      workspaceGateway['list-vfs-nodes'] = list;
      workspaceGateway['read-vfs-node'] = read;
      window.fetch = fetch;
    } };
  })()`);
  const click = (label, target, opts) => run.action(label, 'click', target, opts);
  const retain = selector => ({
    retains: true, verify: () => run.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`),
  });
  try {
    await run.action('悬停合成项目', 'hover', { entry: project });
    await click('打开合成项目文件树', css(`${project.selector} .project-row-actions button:first-child`));
    await click('进入合成项目文件页', css('.project-nav-tabs [data-option-value="files"]'));
    // 项目导航可能复用已加载的树。用公开加载动作重新读取本分叉的合成资源投影。
    await run.evaluate(`(async () => {
      const { useWorkspaceTree } = await import('/apps/renderer/domains/workspace/tree.ts');
      await useWorkspaceTree().loadProjectTree(${JSON.stringify(projectId)});
    })()`);
    await run.match(`[...document.querySelectorAll('.file-tree-view .item-name')].some(
      item => item.textContent.trim() === ${JSON.stringify(names.text)})`, '合成附件进入文件树');
    const text = () => run.treeItem(names.text);
    const image = () => run.treeItem(names.image);
    const imageOverlay = '.sidebar-asset-image-preview';
    await click('打开合成文本附件', await text());
    await run.match('document.querySelector(".asset-text-preview-content")?.textContent.includes("探针合成附件")', '合成文本字节显示');
    await click('操作文本预览内层', css('.asset-text-preview-content'), retain('.asset-text-preview-content'));
    await click('关闭文本预览', css('.asset-preview-close'));
    await click('重开文本预览以验证点击遮罩', await text());
    const point = await run.evaluate(`(() => {
      const backdrop = document.querySelector('.asset-preview-backdrop');
      return [[20,20],[innerWidth-20,20],[20,innerHeight-20]].find(([x,y]) => document.elementFromPoint(x,y) === backdrop);
    })()`);
    await click('通过遮罩关闭附件', { point });
    await click('打开合成图片附件', await image());
    await run.match('Boolean(window.__probeSidebarAssets.replies.image)', '图片进入加载状态');
    const loading = `${imageOverlay} .sidebar-asset-preview-state`;
    await click('操作图片加载提示', css(loading), retain(loading));
    await run.evaluate('window.__probeSidebarAssets.replies.image()');
    await run.match(`Boolean(document.querySelector('${imageOverlay} img')?.naturalWidth)`, '合成图片字节可解码');
    await run.checkpoint('合成图片字节已显示');
    await run.action('退出图片预览', 'press', undefined, { key: 'Escape' });
    await run.evaluate('window.__probeSidebarAssets.replies.corrupt = true');
    await click('打开损坏字节的合成图片', await image());
    await run.match(`Boolean(document.querySelector('${imageOverlay} .is-error'))`, '损坏图片提示可见');
    const corrupt = `${imageOverlay} .is-error`;
    await click('操作图片错误提示', css(corrupt), retain(corrupt));
    await run.action('退出损坏图片预览', 'press', undefined, { key: 'Escape' });
  } finally {
    await run.evaluate('window.__probeSidebarAssets.restore(); delete window.__probeSidebarAssets');
  }
  await exerciseTreeDrop(run, projectId);
  const conversation = () => run.match(`(() => {
    const row = [...document.querySelectorAll('.chat-list-item')].find(item =>
      item.getClientRects().length && item.innerText.includes('合成报价甲'));
    return row?.innerText.includes('合成报价甲');
  })()`, '合成对话显示在侧栏');
  const pickConversation = async label => {
    await conversation();
    const { entries } = await run.scene();
    const row = entries.find(entry => entry.at && entry.name.includes('合成报价甲') &&
      entry.sourceIds.some(id => id.includes('SidebarChatList.vue')));
    await click(label, { entry: row });
  };
  await click('切回项目的对话页', css('.project-nav-tabs [data-option-value="chat"]'));
  await run.evaluate(`(async () => {
    const { useHistoryList } = await import('/apps/renderer/domains/conversation/history/list.ts');
    await useHistoryList().loadScopeList({ kind: 'project', projectId: ${JSON.stringify(projectId)} }, { refresh: true });
  })()`);
  await pickConversation('在项目对话页选中合成对话');
  await click('回到合成项目列表', { name: '返回', role: 'button' });
  const outer = (await run.scene()).entries.find(entry => entry.role === 'button' && entry.name.startsWith('Probe Explore 001'));
  if (!await run.projectExpanded(css(outer.selector))) await click('展开项目列表的合成对话', { entry: outer });
  await pickConversation('在展开的项目行中选中合成对话');
}
