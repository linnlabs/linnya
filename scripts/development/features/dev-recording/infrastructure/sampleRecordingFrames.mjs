import { cpuSampleIntervalUs } from '../definitions/recording.mjs';
import { frameHotspots } from '../functions/frameHotspots.mjs';

// 只有主文档的同源采样才能解析应用的调用栈。由 CDP 持有返回的闭包，不在页面上暴露全局变量或绑定。
// 长时间没有长帧时只保留最近两批，避免缓冲区满后漏掉后续卡顿，以及跨批次的同一帧。
function startSampling(sampleInterval) {
  let previous;
  function start() {
    const profiler = new globalThis.Profiler({ sampleInterval, maxBufferSize: 1000 });
    profiler.addEventListener('samplebufferfull', () => {
      if (current !== profiler) return;
      previous = profiler.stop();
      current = start();
    });
    return profiler;
  }
  let current = start();
  return function take(stop) {
    const trace = current.stop();
    current = stop ? null : start();
    const traces = previous ? [previous, trace] : [trace];
    previous = undefined;
    return Promise.all(traces);
  };
}

function unpack(response) {
  if (response.exceptionDetails) throw Error(response.exceptionDetails.exception.description);
  return response.result;
}

function* samples(traces) {
  for (const { frames, samples, stacks, resources } of traces) {
    for (const { timestamp, stackId } of samples) {
      const stack = stacks[stackId];
      if (!stack) continue;
      const { resourceId, name, line, column } = frames[stack.frameId];
      if (resources[resourceId]) yield { at: timestamp, source: resources[resourceId], name, line, column };
    }
  }
}

export function sampleRecordingFrames(cdp, journal, onError) {
  let handle;
  let pending = [];
  let tail = Promise.resolve();
  function queue(operation) {
    tail = tail.then(operation).catch(onError);
  }
  async function take(stop) {
    const result = await cdp.send('Runtime.callFunctionOn', {
      objectId: handle,
      functionDeclaration: 'function(stop) { return this(stop); }',
      arguments: [{ value: stop }],
      awaitPromise: true,
      returnByValue: !stop,
    });
    return unpack(result).value;
  }
  return {
    document(origin) {
      // 重载会销毁上个文档的句柄。先校验时钟原点，不能把排队中的旧段请求装到新文档上。
      queue(async () => {
        handle = undefined;
        pending = [];
        const result = await cdp.send('Runtime.evaluate', {
          expression: `performance.timeOrigin === ${origin} && (${startSampling})(${cpuSampleIntervalUs / 1000})`,
        });
        handle = unpack(result).objectId;
      });
    },
    frame(frame) {
      queue(async () => {
        if (!handle) return;
        // 取样完成前下一帧可能已经开始，不能把那一段样本跟本帧一起扔掉。
        const end = frame.at + frame.duration;
        pending.push(...samples(await take(false)));
        const hits = frameHotspots();
        for (const { at, ...call } of pending) {
          if (at >= frame.at && at < end) hits.add(call);
        }
        pending = pending.filter(sample => sample.at >= end);
        journal.append({ segment: frame.segment, at: frame.at, functions: hits.top() });
      });
    },
    async stop(disconnected) {
      await tail;
      if (!disconnected && handle) await take(true);
    },
  };
}
