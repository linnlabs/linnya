import { once } from 'node:events';
import { runLocalCi } from '../../bin/local-ci';
import { withLocalCiLock } from '../../orchestration/withLocalCiLock';

const [mode, root, ...args] = process.argv.slice(2);
if (!root) throw new Error('需要临时仓库路径');

// 用管道控制首个进程持锁多久。强杀时它没有工作流子进程，不会在测试机上留下后台任务。
process.exitCode = mode === 'hold'
  ? await withLocalCiLock(root, async commit => {
      process.stdin.resume();
      console.log(commit);
      await once(process.stdin, 'end');
      return 0;
    })
  : await runLocalCi(root, args);
