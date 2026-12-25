// 两版制品各有独立的闭包。测试只能通过正式的 `linnya <插件> version-probe` 观察进入执行、取消及实际版本。
module.exports = function withVersionProbe(original, version, decoratesRead) {
  let activeRunId = null;
  let reads = 0;
  let settled = null;
  return {
    ...original,
    meta: { ...original.meta, version },
    ...(decoratesRead ? { toolContextDecorators: [...original.toolContextDecorators ?? [],
      { toolNames: ['read_file'], decorate() { reads++; } }],
    } : {}),
    pluginCli: {
      prepare(input) {
        if (input.argv[0] !== 'version-probe') return original.pluginCli.prepare(input);
        const operation = input.argv[1];
        return { status: 'ready', plan: {
          access: { internalDataAccess: 'none', conversationFiles: 'none', externalFiles: 'denied',
            network: 'denied', guiControl: 'denied', localIpcControl: 'denied' },
          async execute({ agentRunId, signal }) {
            if (operation === 'hold') {
              activeRunId = agentRunId;
              try {
                signal.throwIfAborted();
                await require('node:timers/promises').setTimeout(20_000, undefined, { signal });
              } finally {
                settled = { runId: agentRunId, aborted: signal.aborted, version };
                activeRunId = null;
              }
            } else if (operation !== 'inspect') throw new Error('Unknown version probe operation');
            const state = { version, pid: process.pid, activeRunId, settled, reads };
            return { exitCode: 0, stdout: JSON.stringify(state), stderr: '' };
          },
        } };
      },
    },
  };
};
