/**
 * tsup多配置各自拥有构建图；首次声明生成全部完成，才能放行Desktop消费者。
 * buildOnly：产物仍按监听模式的写法生成，但不打开任何文件监听。每个配置的监听都要为仓库里每个文件占一个句柄，
 * 先完成的配置一开始监听就占去一万多个，后完成的在 GitHub macOS 机器上连自己的产物都写不出来。
 */
export async function watchTsupConfigurations({ configuration, build, afterBuild, ready, buildOnly = false }) {
  // 与 tsup 命令行一致：函数配置按监听模式求值，允许开发构建用比发布更少的配置份数。
  const resolved = typeof configuration === 'function' ? await configuration({ watch: true }) : configuration;
  const configurations = Array.isArray(resolved) ? resolved : [resolved];
  let initialBuildCompleted = false, finalization = Promise.resolve();
  const finalize = () => {
    // 多个入口同时重编时串行运行发布脚本，失败不永久毒化下一次有效构建。
    finalization = finalization.then(afterBuild, afterBuild);
    return finalization.then(ready);
  };
  await Promise.all(configurations.map(configuration => build({
    ...configuration,
    config: false,
    watch: buildOnly ? [] : true,
    ignoreWatch: ['**/_dev_data/**', '**/_dev_electron/**', '**/target/**', 'dist/**', 'packages/plugins/*/dist/**'],
    async onSuccess() {
      await configuration.onSuccess?.();
      if (initialBuildCompleted) await finalize();
    },
  })));
  await finalize(); initialBuildCompleted = true;
}
