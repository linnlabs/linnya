import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// 只模拟套件的进程合同，时序、干净检出、复用和总回执走真实 CI 入口。
const [mode, ...ids] = process.argv.slice(2);
const home = process.env.HOME;
appendFileSync(join(home, 'frontend'), `${[mode, ...ids].join(' ')}\n`);
if (mode === '--plan') {
  const selected = existsSync('built') ? ['polluted'] : existsSync('plugin') ? ['card', 'reader'] : [];
  console.log(JSON.stringify({ base: 'abc123', reason: '合成改动', ids: selected }));
} else if (mode === '--run') {
  if (!existsSync(join(home, 'jobs'))) throw new Error('工作流还没执行');
  // 模拟一次漏跑，进程照常返回 0。之前同一份代码的成功结果不能补上这条回执。
  if (existsSync(join(home, 'omit'))) ids.pop();
  writeFileSync(join(process.env.ACCEPTANCE_EVIDENCE_DIR, 'summary.json'), JSON.stringify({
    suite: 'quick', baseline: { update: false }, results: ids.map(id => ({ id, status: 'passed' })),
  }));
}
