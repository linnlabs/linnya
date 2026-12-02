// 仅给本机目录的验收制品使用。真实 apply 完成事务后停在工具回执之前，给商店升级一个确定的断点。
module.exports = function instrumentCanvas(original, version, migration) {
  let waiting = null;
  let settled = null;
  let heldOnce = false;
  return {
    ...original,
    meta: { ...original.meta, version },
    pluginMigrations: migration
      ? [...original.pluginMigrations, { ...migration, up(db) { db.exec(migration.sql); } }]
      : original.pluginMigrations,
    pluginCli: {
      prepare(input) {
        if (input.argv[0] === 'upgrade-state') return {
          status: 'completed',
          result: { exitCode: 0, stdout: JSON.stringify({ pid: process.pid, version, waiting, settled }), stderr: '' },
        };
        const prepared = original.pluginCli.prepare(input);
        if (migration || heldOnce || input.argv[0] !== 'apply' || input.argv.at(-1) !== 'in-flight' || prepared.status !== 'ready') return prepared;
        return { status: 'ready', plan: { ...prepared.plan, async execute(ctx) {
          const result = await prepared.plan.execute(ctx);
          if (result.exitCode !== 0) return result;
          heldOnce = true;
          waiting = { runId: ctx.agentRunId, result: JSON.parse(result.stdout) };
          try {
            await require('node:timers/promises').setTimeout(30_000, undefined, { signal: ctx.signal });
            return result;
          } finally {
            settled = { runId: ctx.agentRunId, aborted: ctx.signal.aborted };
            waiting = null;
          }
        } } };
      },
    },
  };
};
