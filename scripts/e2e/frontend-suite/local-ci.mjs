import { planChangedQuick, planSuite } from './functions/plan.mjs';

// 干净检出此时还没有 node_modules。选场景只读源码，执行时才加载截图和构建依赖。
const [mode, ...ids] = process.argv.slice(2);
if (mode === '--plan') {
  const { base, reason, selected } = planChangedQuick();
  console.log(JSON.stringify({ base, reason, ids: selected.map(item => item.id) }));
} else if (mode === '--run' && ids.length) {
  // 构建可能写入新文件，参照分支也可能前进。只解析事先选定的 ID，不再次读取差异。
  const options = { suite: 'quick' };
  const plan = planSuite(options).filter(item => ids.includes(item.id));
  if (plan.length !== ids.length || plan.some((item, index) => item.id !== ids[index])) {
    throw new Error(`快速场景与构建前的计划不一致：${ids.join('、')}`);
  }
  const { runSuite } = await import('./orchestration/runSuite.mjs');
  process.exitCode = await runSuite(plan, options);
} else {
  throw new Error('请用 --plan 生成计划或 --run 按顺序传入选中的快速场景 ID');
}
