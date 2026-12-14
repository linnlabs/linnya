// 最短路径仅走实测过的边。窗口重开后的 DOM 看起来一样也不能沿用另一分叉里的文档写入或撤销栈。
export function editorAuditManifest(images, actions) {
  const paths = new Map();
  const branches = Map.groupBy(actions.filter(action => action.screenshot), action => action.branch);
  for (const steps of branches.values()) {
    const edges = new Map();
    let from = null;
    for (const action of steps) {
      if (!edges.has(from)) edges.set(from, []);
      edges.get(from).push(action);
      from = action.screenshot;
    }
    const discovered = new Map([[null, []]]);
    for (const [id, prefix] of discovered) {
      for (const { label, screenshot } of edges.get(id) ?? []) {
        if (discovered.has(screenshot)) continue;
        const path = [...prefix, label];
        discovered.set(screenshot, path);
        if (!paths.has(screenshot) || paths.get(screenshot).length > path.length) paths.set(screenshot, path);
      }
    }
  }
  return images.map(({ id, file, width, height, theme, screen, actionIndex, label }) => {
    // 只在等待异步内容后出现的检查点没有独立输入，保留到前一动作的路径及等待说明。
    const steps = actionIndex === null ? [] : paths.get(id) ?? [...paths.get(actions[actionIndex].screenshot), `等待 · ${label}`];
    return { id, file: file.slice('states/'.length), screen, steps, theme, width, height };
  });
}
