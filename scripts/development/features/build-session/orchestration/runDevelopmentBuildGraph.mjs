/**
 * 每个节点只有一次初始构建；后继节点等待成功事件，不读取历史 dist 猜测 ready。
 *
 * concurrency 限制同时进行的首轮构建数。每个 tsup/Vite 首轮构建要占几百 MB 到 1 GB 多内存，
 * 依赖放开后会有二十多个同时开始；小内存机器（GitHub macOS 为 3 核 7 GB）因此换页，
 * 单个插件从几秒拖到几分钟，产物自检随之超时。只有依赖已就绪的节点才占名额，
 * 等依赖的节点不占，所以不会互相卡死。
 */
export async function runDevelopmentBuildGraph(tasks, start, { concurrency }) {
  if (!(concurrency >= 1)) throw new Error(`开发构建并行数必须至少为 1: ${concurrency}`);
  const byId = new Map(tasks.map(task => [task.id, task]));
  if (byId.size !== tasks.length) throw new Error('开发构建任务 ID 重复');
  const running = new Map();
  let active = 0;
  const waiting = [];
  async function withSlot(run) {
    if (active < concurrency) active += 1;
    else await new Promise(resolve => waiting.push(resolve));
    try {
      return await run();
    } finally {
      // 名额直接交给排队最久的节点；没有人排队才归还。
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  }
  function visit(id, ancestors = []) {
    if (ancestors.includes(id)) throw new Error(`开发构建依赖循环: ${[...ancestors, id].join(' -> ')}`);
    if (running.has(id)) return running.get(id);
    const task = byId.get(id);
    if (!task) throw new Error(`缺少开发构建任务: ${id}`);
    const dependencies = (task.dependencies ?? []).map(dependency => visit(dependency, [...ancestors, id]));
    const ready = Promise.all(dependencies).then(() => withSlot(() => start(task).ready));
    running.set(id, ready);
    return ready;
  }
  await Promise.all(tasks.map(task => visit(task.id)));
}
