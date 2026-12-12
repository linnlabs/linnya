// 两种采样器都按栈顶的源码位置计数，同一函数从不同调用栈进入时合并。
export function frameHotspots() {
  const counts = new Map();
  return {
    add({ source, line, column, name }) {
      const key = JSON.stringify([source, line, column, name]);
      const hit = counts.get(key) ?? { name, source, line, column, samples: 0 };
      hit.samples++;
      counts.set(key, hit);
    },
    top() {
      return [...counts.values()].sort((a, b) => b.samples - a.samples).slice(0, 5);
    },
  };
}
