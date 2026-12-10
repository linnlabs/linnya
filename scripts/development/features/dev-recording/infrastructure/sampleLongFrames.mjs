import { cpuSampleIntervalUs } from '../definitions/recording.mjs';

// TimeTicks 是 Chromium 的单调时钟；页面重载会重置 performance.now()，但不会重置它。
export async function sampleLongFrames(cdp, requestedAt) {
  await cdp.send('Performance.enable');
  const before = performance.timeOrigin + performance.now();
  const { metrics } = await cdp.send('Performance.getMetrics');
  const after = performance.timeOrigin + performance.now();
  const ticks = metrics.find(metric => metric.name === 'Timestamp').value;
  const offsetMs = (before + after) / 2 - requestedAt - ticks * 1000;
  await cdp.send('Performance.disable');
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: cpuSampleIntervalUs });
  await cdp.send('Profiler.start');
  return {
    clockUncertaintyMs: (after - before) / 2,
    async stop(frames, journal) {
      const { profile } = await cdp.send('Profiler.stop');
      await cdp.send('Profiler.disable');
      const nodes = new Map(profile.nodes.map(node => [node.id, node.callFrame]));
      frames.sort((a, b) => a.ms - b.ms);
      const counts = frames.map(() => new Map());
      let tick = profile.startTime;
      for (const [i, id] of profile.samples.entries()) {
        tick += profile.timeDeltas[i];
        const ms = offsetMs + tick / 1000;
        // V8 偶尔迟报一个样本，时间戳不保证依次递增。只按样本自身的位置归帧。
        let lo = 0,
          hi = frames.length;
        while (lo < hi) {
          const mid = Math.floor((lo + hi) / 2);
          if (frames[mid].ms <= ms) lo = mid + 1;
          else hi = mid;
        }
        const frame = frames[lo - 1];
        if (!frame || ms >= frame.ms + frame.duration) continue;
        const call = nodes.get(id);
        if (!call?.url) continue;
        // 同一函数可能从不同调用栈进入，按源码位置合计自身采样次数。
        const key = JSON.stringify([
          call.scriptId,
          call.lineNumber,
          call.columnNumber,
          call.functionName,
        ]);
        const hits = counts[lo - 1];
        const hit = hits.get(key) ?? {
          name: call.functionName,
          source: call.url,
          line: call.lineNumber + 1,
          column: call.columnNumber + 1,
          samples: 0,
        };
        hit.samples++;
        hits.set(key, hit);
      }
      for (const [i, frame] of frames.entries()) {
        journal.append({
          segment: frame.segment,
          at: frame.at,
          functions: [...counts[i].values()].sort((a, b) => b.samples - a.samples).slice(0, 5),
        });
      }
    },
  };
}
