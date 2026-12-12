import { unreachable, type Unavailable } from './pathPolicy';

interface Pending {
  start: () => void;
}

/** 超时只结束请求方的等待。底层系统调用返回前不能归还槽位，也不能在迟到时执行 Shell。 */
export function createProbeQueue() {
  const pending = new Set<Pending>();
  let active = 0;

  function drain() {
    for (const next of pending) {
      if (active >= 4) return;
      pending.delete(next);
      next.start();
    }
  }
  function schedule<T>(deadline: number, work: () => Promise<T>): Promise<T | Unavailable> {
    return new Promise(resolve => {
      function timeout() {
        pending.delete(item);
        resolve(unreachable('timeout'));
      }
      const item = {
        start() {
          if (Date.now() >= deadline) {
            clearTimeout(timer);
            timeout();
            return;
          }
          active++;
          void work().then(
            result => resolve(Date.now() < deadline ? result : unreachable('timeout')),
            () => resolve(unreachable('io_error')),
          ).finally(() => {
            clearTimeout(timer);
            active--;
            drain();
          });
        },
      };
      const timer = setTimeout(timeout, Math.max(0, deadline - Date.now()));
      pending.add(item);
      drain();
    });
  }
  return { schedule, fits: (count: number) => pending.size + count <= 256 + (4 - active) };
}
