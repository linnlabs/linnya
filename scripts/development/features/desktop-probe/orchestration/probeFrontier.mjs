import { createHash } from 'node:crypto';
import { targetUnavailable } from '../functions/probeExplorerRules.mjs';
import { frontierCandidates, frontierPriority, sampleInput } from '../functions/explorerFrontier.mjs';

const escape = run => run.action('复原 · 关闭浮层', 'press', undefined, { key: 'Escape', restoration: 'escape' });

function describe(candidate) {
  const { entry, operation } = candidate;
  return `${operation} · ${entry.name || entry.menuValue || entry.context.placeholder || entry.context.editorLabel || entry.role}`.slice(0, 96);
}

function stateId(scene, choices) {
  const controls = [...choices.values()].map(({ key, entry }) => [key, entry.disabled, entry.context.selected]);
  return createHash('sha256').update(JSON.stringify([scene.route, scene.activeTab, scene.layers, controls])).digest('hex').slice(0, 16);
}

async function perform(run, target, current, restoration) {
  const { operation, entry } = target;
  const label = describe(target);
  if (!entry.at && !entry.context.row) {
    const revealed = await run.reveal({ selector: entry.selector }, label);
    if (revealed) current = revealed.after;
  }
  const options = { current, restoration };
  if (operation === 'fill') return run.fill(entry.context.editorTarget ? `${label} → ${sampleInput(entry)}` : label, { entry }, sampleInput(entry), options);
  if (operation === 'contextmenu') return run.action(label, 'click', { entry }, { ...options, button: 'right' });
  if (operation === 'drag') return run.action(label, 'drag', { entry }, { ...options, by: [12, 0], steps: 4 });
  if (operation === 'scroll') return run.action(label, 'scroll', { entry }, { ...options, dx: 0, dy: 160 });
  return run.action(label, operation, { entry }, { ...options, retains: entry.context.editorRepeated });
}

export async function exploreFrontier(run, { pilot, seed, inventory, frontier, queue: work, branch, enter }) {
  run.startFrontier();
  const catalog = new Map(inventory.map(row => [row.id, row]));
  const choices = scene => frontierCandidates(scene, pilot, catalog);
  const { pending, finished, blocked } = work;
  const isMenu = scene => scene.entries.some(entry => entry.at && entry.menuValue !== null);
  const usable = candidate => candidate && !candidate.blocked;
  // 恢复菜单时可以再点触发器，不能重复创建同名文件夹或提交同一表单。
  const replayable = target => usable(target) && !target.destructive &&
    !/^(新建文件夹|创建副本|创建项目|保存|确定)$/u.test(target.entry.name);
  const done = key => {
    finished.add(key);
    pending.delete(key);
  };

  function discover(scene, path) {
    const available = choices(scene);
    const state = stateId(scene, available);
    for (const target of available.values()) {
      const { key, entry, ids, destructive } = target;
      if (finished.has(key)) continue;
      if (destructive && run.actions.some(action => action.phase === 'regression' &&
        action.outcome === 'pass' && action.direct.some(id => ids.includes(id)))) {
        done(key);
        continue;
      }
      if (target.blocked) {
        if (!pending.has(key)) {
          blocked.set(key, { target: describe(target), ids, reason: target.blocked });
          run.coverage.exercise(ids, { blocked: target.blocked });
        }
        continue;
      }
      blocked.delete(key);
      const prior = pending.get(key);
      // 菜单退场期间仍能扫到选项。此时外层已回到根路径，不能用空路径覆盖曾经打开菜单的步骤。
      const losesTrigger = entry.menuValue !== null && !path.length;
      if (!prior || !losesTrigger && prior.path.length > path.length) {
        pending.set(key, { key, state, path, ids, destructive, activeTab: scene.activeTab, label: describe(target),
          priority: frontierPriority(target) });
      }
    }
    return available;
  }

  async function landing() {
    if (enter) await enter();
    if (pilot === 'overview') {
      await run.openOverview(seed.primary.id);
      await run.match('Boolean(document.querySelector(".project-overview"))', '概览就绪');
    }
    if (pilot === 'settings' && !(await run.scene()).activeTab) {
      await run.action('复原 · 打开设置', 'click', { selector: '[aria-label="设置"],[aria-label="Settings"]' }, { restoration: 'open' });
    }
    return run.scene();
  }

  // 复原只重放已成功的前置输入，每一步重新定位，禁止把失效的 nth-child 坐标用于另一个按钮。
  async function restore(job, scene) {
    const route = [...job.path, job.key];
    let current = scene;
    // 同一张表单里选择下一项时，先找离它最近的触发器，避免重放把刚打开的面板又关掉。
    const trigger = choices(current).get(job.path.at(-1));
    if (!usable(choices(current).get(job.key)) && replayable(trigger) &&
      trigger.entry.at && !trigger.entry.context.tab && !isMenu(current)) {
      current = (await perform(run, trigger, current, 'replay')).after;
      discover(current, job.path);
    }
    for (let i = 0; i < 3 && !usable(choices(current).get(job.key)); i++) {
      if (!isMenu(current) && current.layers.length <= (pilot === 'settings' ? 1 : 0)) break;
      current = (await escape(run)).after;
    }
    if (!usable(choices(current).get(job.key))) {
      if (pilot === 'sidebar') {
        const back = [...choices(current).values()].find(item => item.entry.name === '返回' && item.entry.at);
        if (back) current = (await perform(run, back, current, 'back')).after;
      }
      if (pilot !== 'sidebar') current = await landing();
    }
    // 设置的起点是已装配回环夹具的对话模型页。关闭、重开设置会保留上次页签，空路径也要恢复起点。
    if (pilot === 'settings' && job.activeTab && job.activeTab !== current.activeTab && !usable(choices(current).get(job.key))) {
      const tab = [...choices(current).values()].find(item => item.entry.context.tab === job.activeTab);
      if (replayable(tab)) current = (await perform(run, tab, current, 'tab')).after;
    }
    for (let index = 0; index < route.length - 1; index++) {
      const available = choices(current);
      if (usable(available.get(job.key))) break;
      const next = available.get(route[index]);
      if (!replayable(next)) continue;
      if (next.entry.context.tab !== current.activeTab || !current.activeTab) {
        current = (await perform(run, next, current, 'replay')).after;
      }
      // 模型页的列表、供应商选择和表单是同一页的几层状态，路径起点可能停在表单里，逐级退回再找。
      while (next.entry.context.tab && !usable(choices(current).get(route[index + 1]))) {
        const back = [...choices(current).values()].find(item =>
          item.entry.sourceIds.some(id => id.includes('SettingsPage.vue')) && item.entry.role === 'button');
        if (!usable(back)) break;
        current = (await perform(run, back, current, 'back')).after;
      }
      discover(current, route.slice(0, index + 1));
    }
    return current;
  }

  let scene = await landing();
  let path = [];
  try {
    while (true) {
      const available = discover(scene, path);
      const menu = isMenu(scene);
      const queue = [...pending.values()].sort((a, b) =>
        Number(a.destructive) - Number(b.destructive) || a.priority - b.priority || a.path.length - b.path.length);
      if (!queue.length) break;
      const accessible = job => {
        const target = available.get(job.key);
        return usable(target) && (!menu || target.entry.menuValue !== null) &&
          (target.entry.at || !target.entry.inView);
      };
      const live = queue.find(job => !job.destructive && accessible(job));
      const sibling = !menu && queue.find(job => !job.destructive && job.path.length &&
        job.priority < (live?.priority ?? 9) && job.priority <= 1 &&
        usable(available.get(job.path.at(-1))) && available.get(job.path.at(-1)).entry.at);
      const job = sibling || live || queue[0];
      done(job.key);
      const attempt = { target: job.label, ids: job.ids, branch, origin: job.state, depth: job.path.length, destructive: job.destructive };
      frontier.attempts.push(attempt);
      try {
        if (job !== live) scene = await restore(job, scene);
        // 只在已观察的落点复用当前视图。菜单关闭、标签页切换后按前置路径重新开到对应入口。
        const fresh = await run.scene();
        const targets = choices(fresh);
        const candidate = targets.get(job.key);
        if (!usable(candidate) || (candidate.destructive && !job.destructive)) {
          attempt.reason = candidate?.blocked ?? 'restore-missing';
          run.coverage.exercise(job.ids, { blocked: attempt.reason });
          scene = fresh;
          continue;
        }
        attempt.before = stateId(fresh, targets);
        attempt.actionIndex = run.actions.length;
        const result = await perform(run, candidate, fresh, job === live ? 'observed' : 'restored');
        scene = result.after;
        attempt.outcome = result.finding ? 'finding' : 'exercised';
        const opened = [...job.path, job.key];
        path = candidate.entry.context.tab ? [job.key] : opened;
        const next = job.destructive ? choices(scene) : discover(scene, path);
        attempt.after = stateId(scene, next);
        // 破坏性选择只在分叉的末尾执行。确认框继承同一分叉，随后立刻由外层停止并丢弃。
        if (job.destructive) {
          const confirm = [...next.values()].find(item => usable(item) && item.entry.at &&
            /^(删除|永久删除|确认删除|移除|确认移除|确定)$/u.test(item.entry.name) && item.entry.menuValue === null &&
            !targets.has(item.key));
          if (confirm) {
            attempt.confirmIndex = run.actions.length;
            await perform(run, confirm, scene, 'disposable-confirm');
            done(confirm.key);
          }
          break;
        }
        if (candidate.operation === 'fill' && !candidate.entry.context.createProject && !candidate.entry.context.editorTarget) {
          const field = next.get(job.key);
          if (usable(field) && field.entry.at) {
            scene = (await run.fill('复原 · 输入前的值', { entry: field.entry }, candidate.entry.context.value ?? '',
              { current: scene, restoration: 'input' })).after;
            path = job.path;
          }
        } else if (menu && isMenu(scene) && !candidate.entry.opensSubmenu) {
          scene = (await escape(run)).after;
          path = job.path.slice(0, -1);
        }
      } catch (error) {
        if (error.code === 'ACTION_BUDGET') {
          attempt.reason = 'budget';
          run.coverage.exercise(job.ids, { blocked: attempt.reason });
        }
        if (!targetUnavailable(error)) throw error;
        attempt.reason = error.code;
        run.coverage.exercise(job.ids, { blocked: error.code });
        scene = await run.scene();
      }
    }
  } finally {
    frontier.blocked = [...blocked.values()];
    frontier.pending = [...pending.values()].map(({ label, ids, destructive }) => ({
      target: label, ids, reason: destructive ? 'requires-disposable-fork' : 'budget',
    }));
    for (const item of frontier.pending) run.coverage.exercise(item.ids, { blocked: item.reason });
  }
}

// 前置动作由试点提供，复原、预算和破坏性动作的分叉边界由同一条队列决定。
export async function exploreSurfaces(run, options, check, surfaces) {
  const { queue, frontier } = options;
  run.startFrontier();
  queue.surface ??= 0;
  while (queue.surface < surfaces.length) {
    const { label, enter, region } = surfaces[queue.surface];
    run.setRegion(region, label);
    let completed = false;
    await check(label, async () => {
      await exploreFrontier(run, { ...options, enter });
      completed = true;
    });
    if (!completed) {
      // 前置入口消失时不要在下一个界面消费这批旧目标，也不能循环重开同一页直到耗尽预算。
      for (const job of queue.pending.values()) {
        queue.blocked.set(job.key, { target: job.label, ids: job.ids, reason: 'restore-missing' });
        run.coverage.exercise(job.ids, { blocked: 'restore-missing' });
      }
      queue.pending.clear();
    }
    const last = frontier.attempts.at(-1);
    if (!queue.pending.size) queue.surface++;
    queue.moreSurfaces = queue.surface < surfaces.length;
    if (last?.destructive && last.branch === options.branch && last.outcome) return;
  }
}
