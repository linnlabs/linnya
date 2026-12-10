import { mkdir, readdir, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { repoRoot, ProbeError } from '../definitions/probeContract.mjs';
import { numberOption, usage } from '../functions/parseProbeArgs.mjs';
import { frameSheet } from '../infrastructure/frameSheet.mjs';
import {
  recordingFiles as files,
  recordingRootName,
} from '../../dev-recording/definitions/recording.mjs';
import { jsonLines } from '../../dev-recording/infrastructure/recordingFiles.mjs';

async function rows(dir, file) {
  const result = [];
  for await (const row of jsonLines(join(dir, file))) result.push(row);
  return result;
}
async function list(root) {
  let dirs;
  try {
    dirs = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const sessions = [];
  for (const dir of dirs.filter(d => d.isDirectory())) {
    const directory = join(root, dir.name);
    let manifest;
    try {
      manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (manifest.id === dir.name) sessions.push({ manifest, directory });
  }
  return sessions.sort((a, b) => b.manifest.requestedAt - a.manifest.requestedAt);
}
export async function readRecordings([command, id = 'latest', ...extra], options) {
  if (extra.length || !['list', 'show', 'frames'].includes(command))
    usage(
      'recordings list | show [latest|编号] | frames <编号> --around <#动作序号|毫秒> [--span 毫秒] [--clip x,y,w,h]'
    );
  const root = resolve(repoRoot, process.env.LINNYA_DEV_INSTANCE_ROOT?.trim() || '.');
  const sessions = await list(join(root, '_dev_data', recordingRootName));
  if (command === 'list')
    return {
      recordings: sessions.map(({ manifest: m, directory }) => ({
        id: m.id,
        status: m.status,
        requestedAt: m.requestedAt,
        durationMs: m.stoppedAt === undefined ? null : m.stoppedAt - m.requestedAt,
        directory,
      })),
    };
  const session = id === 'latest' ? sessions[0] : sessions.find(s => s.manifest.id === id);
  if (!session) throw new ProbeError('NOT_FOUND', `找不到录制 ${id}`);
  const { manifest, directory } = session;
  const actions = (await rows(directory, files.actions))
    .sort((a, b) => a.ms - b.ms)
    .map((row, i) => ({ ...row, number: i + 1 }));
  if (command === 'show') {
    const timing = await rows(directory, files.timing);
    const longFrames = timing.filter(t => t.kind === 'long-animation-frame');
    if (manifest.attachments?.cpu) {
      const samples = await rows(directory, files.cpu);
      const byFrame = new Map(samples.map(row => [`${row.segment}/${row.at}`, row.functions]));
      for (const frame of longFrames) frame.functions = byFrame.get(`${frame.segment}/${frame.at}`);
    }
    const firstActions = new Map();
    for (const action of actions) {
      if (!firstActions.has(action.segment)) firstActions.set(action.segment, action.number);
    }
    let health;
    try {
      health = JSON.parse(await readFile(join(directory, files.health), 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    return {
      manifest,
      directory,
      health,
      longFrames,
      actions: actions.map(a => ({
        ...a,
        firstInSegment: firstActions.get(a.segment) === a.number,
        // 首次输入与截图启动重叠时，只能关录重跑来区分应用耗时和采集带来的延迟。
        beforeFirstImageReceived: Number.isFinite(manifest.firstReceivedMs)
          ? a.ms < manifest.firstReceivedMs
          : null,
        timing: timing.filter(
          t => a.segment === t.segment && t.ms + t.duration >= a.ms - 100 && t.ms <= a.endMs + 100
        ),
      })),
    };
  }
  const raw = options.around;
  if (!raw) usage('frames 需要 --around <#动作序号|毫秒>');
  const action = raw.startsWith('#')
    ? actions[numberOption(raw.slice(1), '动作序号', { min: 1, integer: true }) - 1]
    : undefined;
  if (raw.startsWith('#') && !action) usage('动作序号超出范围');
  const at = action?.ms ?? numberOption(raw, '--around');
  const span = numberOption(options.span ?? '200', '--span', { min: 1 });
  let clip;
  if (options.clip) {
    const parts = options.clip.split(',');
    if (parts.length !== 4) usage('--clip 需要 x,y,w,h');
    const [x, y, width, height] = parts.map((v, i) =>
      numberOption(v, '--clip', { integer: true, min: i > 1 ? 1 : 0 })
    );
    clip = { x, y, width, height };
  }
  const frames = (await rows(directory, files.frames))
    .filter(f => Math.abs(f.ms - at) <= span / 2 && (!action || action.segment === f.segment))
    .sort((a, b) => a.ms - b.ms || a.sequence - b.sequence);
  if (!frames.length)
    throw new ProbeError(
      'NOT_FOUND',
      '这个时间段没有可用画面',
      '查看 show 的采集缺口，或扩大 --span'
    );
  const selected =
    frames.length <= 12
      ? frames
      : Array.from({ length: 12 }, (_, i) => frames[Math.round((i * (frames.length - 1)) / 11)]);
  const material = await Promise.all(
    selected.map(async f => {
      if (!/^frames\/\d+\.jpg$/.test(f.file)) throw Error('录制索引的帧路径无效');
      if (clip && (clip.x + clip.width > f.width || clip.y + clip.height > f.height))
        usage('--clip 超出画面');
      return {
        buffer: await readFile(join(directory, f.file)),
        width: clip?.width ?? f.width,
        height: clip?.height ?? f.height,
        clip,
        t: Math.round(f.ms),
      };
    })
  );
  const artifactsRoot = join(root, '_dev_electron', 'runtime', 'probe-attach');
  await mkdir(join(artifactsRoot, 'artifacts'), { recursive: true });
  return {
    id: manifest.id,
    at,
    matched: frames.length,
    frames: selected,
    artifacts: [await frameSheet(artifactsRoot, material)],
  };
}
