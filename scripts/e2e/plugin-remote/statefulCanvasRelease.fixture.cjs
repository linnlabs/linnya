// 仅给本机目录的验收制品使用。真实 apply 完成事务后停在工具回执之前，给商店升级一个确定的断点。
// 启动清单也用它包装，这时传入占位：断点的闭包只能存在于首次使用才加载的完整后端里。
module.exports = function instrumentCanvas(original, version, migration, releaseFile, placeholder) {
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
      prepare: placeholder ?? (input => {
        if (input.argv[0] === 'upgrade-state') return { status: 'ready', plan: {
          access: { internalDataAccess: 'none', conversationFiles: 'none', externalFiles: 'denied',
            network: 'denied', guiControl: 'denied', localIpcControl: 'denied' },
          async execute() {
            return { exitCode: 0, stdout: JSON.stringify({ pid: process.pid, version, waiting, settled }), stderr: '' };
          },
        } };
        const prepared = original.pluginCli.prepare(input);
        if (migration || heldOnce || input.argv[0] !== 'apply' || input.argv.at(-1) !== 'in-flight' || prepared.status !== 'ready') return prepared;
        return { status: 'ready', plan: { ...prepared.plan, async execute(ctx) {
          const result = await prepared.plan.execute(ctx);
          if (result.exitCode !== 0) return result;
          heldOnce = true;
          waiting = { runId: ctx.agentRunId, result: JSON.parse(result.stdout) };
          try {
            const deadline = Date.now() + 25_000;
            while (!require('node:fs').existsSync(releaseFile)) {
              if (Date.now() >= deadline) throw new Error('Test did not release Canvas request');
              await require('node:timers/promises').setTimeout(50, undefined, { signal: ctx.signal });
            }
            return result;
          } finally {
            settled = { runId: ctx.agentRunId, aborted: ctx.signal.aborted };
            waiting = null;
          }
        } } };
      }),
    },
  };
};
