import { readSession } from './instanceStore.mjs';
import { observeTree, readProcessTable } from './processTree.mjs';

function residentKiB(processes) {
  return [...processes.values()].reduce((total, process) => total + process.rssKiB, 0);
}

export function startExplorerMemorySampling(root, intervalMs = 1000) {
  const samples = [];
  const startedAt = performance.now();
  let readError;
  function sample() {
    try {
      const session = readSession(root);
      const table = readProcessTable();
      const desktop = observeTree(session.electron, table);
      const instance = observeTree(session.supervisor, table);
      if (desktop.size && instance.size) samples.push({
        elapsedMs: Math.round(performance.now() - startedAt),
        desktopRssKiB: residentKiB(desktop), instanceRssKiB: residentKiB(instance),
        desktopProcesses: desktop.size, instanceProcesses: instance.size,
      });
    } catch (error) {
      readError = error.message;
    }
  }
  sample();
  const timer = setInterval(sample, intervalMs);
  return () => {
    clearInterval(timer);
    sample();
    return {
      intervalMs, samples, readError,
      peakDesktopRssKiB: samples.length ? Math.max(...samples.map(item => item.desktopRssKiB)) : null,
      peakInstanceRssKiB: samples.length ? Math.max(...samples.map(item => item.instanceRssKiB)) : null,
    };
  };
}
