export const profile = Object.freeze({ format: 'jpeg', quality: 60, scale: 1, everyNthFrame: 1 });
export const cpuSampleIntervalUs = 10_000;
export const recordingFiles = Object.freeze({
  frames: 'frames.jsonl',
  actions: 'actions.jsonl',
  cpu: 'long-frame-cpu.jsonl',
  timing: 'app-timing.jsonl',
  log: 'renderer-log.jsonl',
  health: 'capture-health.json',
});
export const recordingRootName = 'probe-recordings';
export const recordingRetentionDays = 3;
