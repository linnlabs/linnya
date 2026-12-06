export const profile = Object.freeze({ format: 'jpeg', quality: 60, scale: 1, everyNthFrame: 1 });
export const recordingFiles = Object.freeze({
  frames: 'frames.jsonl',
  actions: 'actions.jsonl',
  timing: 'app-timing.jsonl',
  log: 'renderer-log.jsonl',
  health: 'capture-health.json',
});
export const recordingRootName = 'probe-recordings';
export const recordingRetentionDays = 3;
