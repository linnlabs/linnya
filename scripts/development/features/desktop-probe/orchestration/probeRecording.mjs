import { frameSheet } from '../infrastructure/frameSheet.mjs';
import { createHash } from 'node:crypto';
import { ProbeError } from '../definitions/probeContract.mjs';
import { numberOption, usage } from '../functions/parseProbeArgs.mjs';
import { measureCurve } from '../functions/animationMetrics.mjs';
import { evaluate, unwrapCdpResult } from '../infrastructure/cdpClient.mjs';
import { writeArtifact } from '../infrastructure/instanceStore.mjs';
import { performAction } from './probeActions.mjs';
import { captureViewport } from './probeObservation.mjs';
import { resolveTarget } from './probePage.mjs';

async function call(cdp, objectId, fn, values = []) {
  return unwrapCdpResult(await cdp.send('Runtime.callFunctionOn', {
    objectId, functionDeclaration: fn.toString(),
    arguments: values.map(value => ({ value })), returnByValue: true,
  }));
}

async function recordingObject(cdp, target) {
  if (target.ref) return resolveTarget(cdp, target);
  const response = await cdp.send('Runtime.evaluate', { expression: 'window', objectGroup: 'probe' });
  unwrapCdpResult(response);
  return response.result.objectId;
}

async function beginCurve(cdp, target, properties, duration) {
  // 返回仅存活于本次 CDP 会话的采样对象。selector 可在动作之后才出现。
  const prepare = function (selector, props, duration) {
    const anchor = selector ? null : this;
    const started = performance.now();
    let frameId;
    const samples = [];
    function sample(now) {
      const element = anchor ?? document.querySelector(selector);
      let values;
      let box;
      if (element?.isConnected && element.checkVisibility()) {
        const style = getComputedStyle(element);
        values = Object.fromEntries(props.map(property => [property, style.getPropertyValue(property)]));
        const rect = element.getBoundingClientRect();
        box = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      }
      samples.push({ t: now - started, values, box });
      if (now - started < duration) frameId = requestAnimationFrame(sample);
    }
    frameId = requestAnimationFrame(sample);
    return { finish() { cancelAnimationFrame(frameId); return samples; } };
  };
  const response = await cdp.send('Runtime.callFunctionOn', {
    objectId: await recordingObject(cdp, target),
    functionDeclaration: prepare.toString(),
    arguments: [target.selector ?? null, properties, duration].map(value => ({ value })),
    objectGroup: 'probe',
  });
  unwrapCdpResult(response);
  return response.result.objectId;
}

async function recordCurve(cdp, session, target, values, action) {
  const duration = numberOption(values.duration ?? '800', '--duration', { min: 50, max: 10_000 });
  const properties = (values.props ?? 'opacity,transform,width').split(',').map(value => value.trim()).filter(Boolean);
  if (!properties.length || properties.length > 12) usage('--props 需要 1 至 12 个 CSS 属性');
  const collector = await beginCurve(cdp, target, properties, duration);
  let samples;
  try {
    await performAction(cdp, action, false);
    await evaluate(cdp, `new Promise(resolve => setTimeout(resolve, ${duration}))`, duration + 2000);
  } finally {
    samples = await call(cdp, collector, function () { return this.finish(); });
  }
  if (!samples.some(sample => sample.values)) throw new ProbeError('NOT_VISIBLE', '录制期间未看到目标元素');
  const metrics = Object.fromEntries(properties.map(property => [property, measureCurve(samples, property)]));
  const maxFrameGapMs = samples.reduce((gap, sample, index) =>
    index ? Math.max(gap, sample.t - samples[index - 1].t) : gap, 0);
  const artifact = writeArtifact(session.root, 'curve', 'json', JSON.stringify({ properties, samples, metrics, maxFrameGapMs }));
  return { frames: samples.length, maxFrameGapMs, metrics, artifacts: [artifact] };
}

async function freezeAnimations(cdp, target) {
  const freeze = async function (selector) {
    const anchor = selector ? null : this;
    // Vue 等框架会先挂载元素，再在后续绘制帧创建 CSS transition。
    const animations = await new Promise(resolve => {
      let frame;
      const timer = setTimeout(() => {
        cancelAnimationFrame(frame);
        resolve([]);
      }, 300);
      function poll() {
        const element = anchor ?? document.querySelector(selector);
        const active = element?.getAnimations({ subtree: true }).filter(animation =>
          animation.playState === 'running' || animation.playState === 'paused');
        if (active?.length) {
          clearTimeout(timer);
          resolve(active);
        } else {
          frame = requestAnimationFrame(poll);
        }
      }
      poll();
    });
    const states = animations.map(animation => ({ animation, running: animation.playState === 'running', time: animation.currentTime }));
    for (const state of states) state.animation.pause();
    await Promise.all(states.map(state => state.animation.ready));
    return {
      count: states.length,
      seek(time) {
        for (const { animation } of states) animation.currentTime = time;
        const element = anchor ?? document.querySelector(selector);
        const { left, top, width, height } = element.getBoundingClientRect();
        return {
          viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
          clip: [left - 4, top - 4, width + 8, height + 8],
        };
      },
      restore() {
        for (const state of states) {
          state.animation.currentTime = state.time;
          if (state.running) state.animation.play();
        }
      },
    };
  };
  const response = await cdp.send('Runtime.callFunctionOn', {
    objectId: await recordingObject(cdp, target), functionDeclaration: freeze.toString(),
    arguments: [{ value: target.selector ?? null }],
    objectGroup: 'probe', awaitPromise: true,
  });
  unwrapCdpResult(response);
  return response.result.objectId;
}

async function recordFrames(cdp, session, target, values, action) {
  const times = (values.at ?? '0,40,80,160,300').split(',').map(value =>
    numberOption(value, '--at', { max: 10_000 }));
  if (times.length > 12) usage('定格拼图最多 12 帧');
  // 先启动调试域，再触发过渡。大页面登记已加载脚本的时间可能长过动效本身。
  await cdp.send('Debugger.enable');
  let controller, breakpoint;
  const paused = Promise.withResolvers();
  const off = cdp.onEvent(event => {
    if (event.method === 'Debugger.paused') paused.resolve();
  });
  const frames = [];
  try {
    await performAction(cdp, action, false);
    controller = await freezeAnimations(cdp, target);
    const count = await call(cdp, controller, function () { return this.count; });
    if (!count) throw new ProbeError('NOT_FOUND', '目标上没有 CSS 或 WAAPI 动效', 'JS 驱动的动效请用 record curve');
    // 定格 WAAPI 只停了合成动效。暂停页面脚本才能保住 Vue 在定时器里移除的离场节点；
    // 此时只能同步读取几何和设置动画时间，不能再等页面 rAF 或 Promise。
    breakpoint = cdp.send('Runtime.evaluate', { expression: 'debugger;' }, 60_000);
    await Promise.race([paused.promise, breakpoint.then(() => { throw Error('未能暂停页面脚本'); })]);
    for (const t of times) {
      const { viewport, clip } = await call(cdp, controller, function (t) { return this.seek(t); }, [t]);
      // 半个 CSS 像素处的边缘在 Chromium 缩到 1× 时可能相差一个色阶。哈希比较设备原图，只有拼图需要缩放。
      frames.push({ t, ...await captureViewport(cdp, viewport, clip, { device: true }) });
    }
  } finally {
    try {
      if (controller) await call(cdp, controller, function () { this.restore(); });
    } finally {
      off();
      await cdp.send('Debugger.disable');
      await breakpoint;
    }
  }
  return {
    frames: frames.map(frame => ({ t: frame.t, sha256: createHash('sha256').update(frame.buffer).digest('hex') })),
    artifacts: [await frameSheet(session.root, frames)],
  };
}

export function recordAnimation(cdp, session, kind, values, action) {
  const target = values.target.startsWith('@') ? { ref: values.target } : { selector: values.target };
  if (kind === 'curve') return recordCurve(cdp, session, target, values, action);
  if (kind === 'frames') return recordFrames(cdp, session, target, values, action);
  usage('record 只接受 curve 或 frames');
}
