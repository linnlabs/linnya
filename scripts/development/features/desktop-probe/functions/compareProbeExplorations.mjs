import { ProbeError } from '../definitions/probeContract.mjs';

export function compareProbeExplorations(before, after) {
  const configuration = report => [report.version, report.pilot, Boolean(report.checksOnly), report.seed?.size, report.seed?.projects, report.seed?.documents];
  if (before.version !== 1 || JSON.stringify(configuration(before)) !== JSON.stringify(configuration(after))) {
    throw new ProbeError('COMPARISON_MISMATCH', '对账需要相同试点、执行范围和种子规模');
  }
  if (before.failure || after.failure || before.budgetExhausted || after.budgetExhausted) {
    throw new ProbeError('COMPARISON_INCOMPLETE', '两份试点报告均需跑完才能比较');
  }
  const a = new Map(before.rows.map(row => [row.id, row.status]));
  const b = new Map(after.rows.map(row => [row.id, row.status]));
  const left = new Map(before.checkpoints.map(({ label, ...state }) => [label, state]));
  const right = new Map(after.checkpoints.map(({ label, ...state }) => [label, state]));
  const checkpoints = [...new Set([...left.keys(), ...right.keys()])].flatMap(label => {
    const original = left.get(label);
    const candidate = right.get(label);
    if (!original || !candidate) return [{ label, missing: original ? 'candidate' : 'baseline' }];
    const changes = Object.keys(original).filter(key => JSON.stringify(original[key]) !== JSON.stringify(candidate[key]));
    return changes.length ? [{ label, changes }] : [];
  });
  return {
    commits: [before.gitHead, after.gitHead], pilot: before.pilot, checkpoints,
    added: [...b.keys()].filter(id => !a.has(id)),
    removed: [...a.keys()].filter(id => !b.has(id)),
    changedCoverage: [...a].filter(([id, status]) => b.has(id) && b.get(id) !== status)
      .map(([id, status]) => ({ id, before: status, after: b.get(id) })),
  };
}
