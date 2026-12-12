import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { connectCdp, findPage } from '../../dev-attach/cdp.mjs';
import { capturePageFrames } from '../infrastructure/capturePageFrames.mjs';
import { sampleRecordingFrames } from '../infrastructure/sampleRecordingFrames.mjs';
import { observePage } from '../infrastructure/observePage.mjs';
import {
  copyRendererLog,
  jsonLines,
  openJournal,
  writeJson,
} from '../infrastructure/recordingFiles.mjs';
import {
  cpuSampleIntervalUs,
  profile,
  recordingFiles as files,
} from '../definitions/recording.mjs';

async function clock(cdp) {
  const before = performance.timeOrigin + performance.now();
  const result = await cdp.send('Runtime.evaluate', {
    expression:
      '({origin:performance.timeOrigin, monotonic:performance.now(), wall:Date.now(), width:innerWidth,height:innerHeight,dpr:devicePixelRatio})',
    returnByValue: true,
  });
  const after = performance.timeOrigin + performance.now();
  return {
    ...result.result.value,
    launcherMidpoint: (after + before) / 2,
    uncertaintyMs: (after - before) / 2 + 1,
  };
}

// 第三个参数是本次会话的专有目录。Desktop 和玩具窗口走同一条录制链。
export async function recordWindow(
  port,
  target,
  directory,
  {
    requestedAt = Date.now(),
    id = basename(directory),
    repository,
    instanceRoot,
    source,
    early = false,
    logDirectory,
  } = {}
) {
  await mkdir(directory, { mode: 0o700 });
  const manifest = {
    schema_version: 1,
    id,
    status: 'recording',
    requestedAt,
    repository,
    instanceRoot,
    platform: process.platform,
    profile,
    cpuSampling: {
      intervalUs: cpuSampleIntervalUs,
      method: 'js-self-profiling',
      overhead:
        '录制期间定期采样主文档同源脚本，可能增加延迟。样本数用于排列热点，实际额外耗时需关闭录制对照测量。',
    },
    segments: [],
    gaps: [],
    errors: [],
    attachments: { ...files, images: 'frames/' },
  };
  const recordError = error => manifest.errors.push(String(error.message ?? error));
  const journals = {};
  let connection,
    writer,
    stopObserving,
    firstAfterAttach,
    received = 0;
  const batches = [];
  const segmentFor = time =>
    firstAfterAttach?.id ?? manifest.segments.findLast(s => s.start <= time)?.id ?? manifest.segments[0]?.id ?? null;
  const locate = time => ({ ms: time - requestedAt, segment: segmentFor(time) });
  let sampler;
  let scroll;
  function flushScroll() {
    if (scroll) journals.actions.append(scroll);
    scroll = undefined;
  }
  function appendAction(row) {
    if (row.kind !== 'scroll') {
      flushScroll();
      journals.actions.append(row);
      return;
    }
    const same =
      scroll &&
      scroll.segment === row.segment &&
      scroll.mode === row.mode &&
      row.ms - scroll.endMs <= 100 &&
      scroll.x === row.x &&
      scroll.y === row.y &&
      scroll.target?.selector === row.target?.selector;
    if (!same) {
      flushScroll();
      scroll = row;
      return;
    }
    scroll.dx += row.dx;
    scroll.dy += row.dy;
    scroll.end = row.end;
    scroll.endMs = row.endMs;
  }
  function accept({ stream, origin, at, ...entry }) {
    const time = origin + at;
    if (stream === 'document') {
      flushScroll();
      if (manifest.segments.at(-1)?.origin === origin) return;
      const previous = manifest.segments.at(-1);
      const start = Math.max(requestedAt, origin, firstAfterAttach?.at ?? 0);
      if (previous) previous.end ??= start;
      const segment = {
        id: firstAfterAttach?.id ?? manifest.segments.length + 1,
        reason: firstAfterAttach?.reason ?? 'reload',
        origin,
        start,
        observedAt: time,
        viewport: entry.viewport,
      };
      manifest.segments.push(segment);
      sampler.document(origin);
      manifest.gaps.push({
        reason: 'observer-start',
        startMs: start - requestedAt,
        endMs: time - requestedAt,
        segment: segment.id,
      });
      firstAfterAttach = undefined;
      return;
    }
    if (time < requestedAt || time > (manifest.stoppedAt ?? Infinity)) return;
    const segment = manifest.segments.findLast(s => s.origin === origin)?.id;
    if (!segment) return;
    const row = { ...entry, origin, at, ms: time - requestedAt, segment };
    if (stream === 'visibility') {
      const owner = manifest.segments.find(s => s.id === segment);
      (owner.visibilityChanges ??= []).push({ ms: row.ms, state: entry.state });
    }
    if (stream === 'action') appendAction({ ...row, endMs: origin + entry.end - requestedAt });
    if (stream === 'timing') {
      journals.timing.append(row);
      if (row.kind === 'long-animation-frame') sampler.frame(row);
    }
  }
  async function attach(port, target, reason) {
    const page = await findPage(port, new URL(target).origin);
    if (!page) throw Error('找不到本实例的主窗口页面');
    connection = await connectCdp(page.webSocketDebuggerUrl);
    firstAfterAttach = {
      id: manifest.segments.length + 1,
      reason,
      at: reason === 'start' ? requestedAt : Date.now(),
    };
    sampler = sampleRecordingFrames(connection, journals.cpu, recordError);
    // 快捷键已在隔离环境接收动作。先请求首图，让 Chromium 在接管动作期间准备画面，
    // 避免刚显示录制就绪才和首次交互争用合成器。首图早于文档消息时使用预留的段号。
    const sample = await clock(connection);
    writer = await capturePageFrames(
      connection,
      directory,
      {
        format: profile.format,
        quality: profile.quality,
        everyNthFrame: profile.everyNthFrame,
        maxWidth: sample.width,
        maxHeight: sample.height,
      },
      {
        sequenceOffset: received,
        locate: (sourceTime, receivedAt) =>
          locate(Number.isFinite(sourceTime) ? sourceTime * 1000 : receivedAt),
      }
    );
    stopObserving = await observePage(connection, accept, early && reason === 'start');
    const segment = manifest.segments.at(-1);
    if (!segment || firstAfterAttach) throw Error('主文档观察器未就绪');
    segment.clockStart = sample;
    await writeJson(directory, 'manifest.json', manifest);
  }
  async function detach(reason) {
    if (!connection) return;
    const disconnected = !connection.connected;
    const segment = manifest.segments.at(-1);
    try {
      if (!disconnected && segment) segment.clockEnd = await clock(connection);
    } catch (error) {
      recordError(error);
    }
    try {
      await stopObserving?.(disconnected);
    } catch (error) {
      recordError(error);
    }
    try {
      await sampler?.stop(disconnected);
    } catch (error) {
      recordError(error);
    } finally {
      sampler = undefined;
    }
    try {
      if (writer) {
        const stats = await writer.stop(disconnected);
        batches.push(stats);
        if (stats.error) recordError(new Error(stats.error));
        received += stats.received;
      }
    } catch (error) {
      recordError(error);
    } finally {
      connection.close();
      connection = undefined;
      writer = undefined;
      stopObserving = undefined;
    }
    if (segment) {
      segment.end = Date.now();
      segment.endReason = reason;
    }
  }
  async function stop(reason = 'shortcut', at = Date.now()) {
    manifest.stoppedAt = at;
    await detach(reason);
    flushScroll();
    const attempt = async fn => {
      try {
        await fn();
      } catch (error) {
        recordError(error);
      }
    };
    if (logDirectory && journals.log)
      await attempt(() => copyRendererLog(logDirectory, requestedAt, at, journals.log, locate));
    for (const journal of Object.values(journals)) await attempt(() => journal.close());
    let last,
      written = 0,
      first,
      gapSum = 0,
      maxGap = 0;
    const backwards = [],
      intervals = [];
    const imagedSegments = new Set();
    await attempt(async () => {
      for await (const frame of jsonLines(join(directory, files.frames))) {
        first ??= frame;
        imagedSegments.add(frame.segment);
        written++;
        if (last && last.segment === frame.segment) {
          const gap = (frame.sourceTime - last.sourceTime) * 1000;
          if (gap < 0)
            backwards.push({ sequence: frame.sequence, ms: frame.ms, previousMs: last.ms });
          const interval = frame.receivedAt - last.receivedAt;
          gapSum += interval;
          maxGap = Math.max(maxGap, interval);
          intervals.push(interval);
        }
        last = frame;
      }
    });
    intervals.sort((a, b) => a - b);
    if (first) {
      manifest.firstFrameMs = first.ms;
      manifest.firstReceivedMs = first.receivedAt - requestedAt;
      // 一个页面录到了图，不代表同一份录制里重载或重开后的页面也有图。
      for (const segment of manifest.segments) {
        if (!imagedSegments.has(segment.id))
          recordError(new Error(`第 ${segment.id} 段未保存画面，请核对窗口可见性和采集记录`));
      }
    } else recordError(new Error('未收到可用画面，请核对主窗口是否可见以及分段内的可见性记录'));
    const health = {
      schema_version: 1,
      written,
      received: batches.reduce((n, b) => n + b.received, 0),
      peakPending: Math.max(0, ...batches.map(b => b.peakPending)),
      dropped: batches.flatMap(b =>
        b.dropped.map(f => ({ ...f, ...locate(f.receivedAt), reason: 'writer-queue-full' }))
      ),
      sourceSkipped: null,
      backwards,
      receivedIntervalsMs: {
        mean: intervals.length ? gapSum / intervals.length : null,
        p95: intervals[Math.ceil(intervals.length * 0.95) - 1] ?? null,
        max: maxGap,
      },
      captures: batches.map(({ requestedAt, startedAt, stopAt, finishedAt, bytes }) => ({
        requestedAt,
        startedAt,
        stopAt,
        finishedAt,
        bytes,
      })),
    };
    await attempt(() => writeJson(directory, files.health, health));
    manifest.status = manifest.errors.length ? (written ? 'partial' : 'failed') : 'complete';
    manifest.stopReason = reason;
    await writeJson(directory, 'manifest.json', manifest);
    return manifest;
  }
  try {
    await writeJson(directory, 'manifest.json', manifest);
    for (const name of ['actions', 'timing', 'cpu', 'log'])
      journals[name] = await openJournal(join(directory, files[name]), recordError);
    await attach(port, target, 'start');
    manifest.source = await source;
    await writeJson(directory, 'manifest.json', manifest);
  } catch (error) {
    recordError(error);
    await stop('start-failed');
    throw error;
  }
  return {
    id,
    stop,
    async suspend() {
      await detach('desktop-relaunch');
      await writeJson(directory, 'manifest.json', manifest);
    },
    async resume(port, target) {
      const gap = {
        reason: 'desktop-relaunch',
        startMs: (manifest.segments.at(-1)?.end ?? Date.now()) - requestedAt,
      };
      manifest.gaps.push(gap);
      try {
        await attach(port, target, 'desktop-relaunch');
      } catch (error) {
        recordError(error);
        throw error;
      } finally {
        gap.endMs = Date.now() - requestedAt;
      }
    },
  };
}
