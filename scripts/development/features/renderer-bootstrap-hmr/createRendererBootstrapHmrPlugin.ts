import path from 'node:path';
import { normalizePath, type EnvironmentModuleNode, type Plugin } from 'vite';

/** App拥有页面级port；在旧页面中再次执行setup会把新装配与旧单例混合。 */
export function createRendererBootstrapHmrPlugin(repositoryRoot: string): Plugin {
  const bootstrap = normalizePath(path.resolve(repositoryRoot, 'apps/renderer/app/App.vue'));
  return {
    name: 'linnya-renderer-bootstrap-hmr',
    apply: 'serve',
    enforce: 'post',
    // 使用 Vite 6 hotUpdate（而非只响应 change 的 handleHotUpdate），
    // 让原子保存/重命名触发的 unlink/add 同样先整页重载，避免绕过边界重执行 App.vue。
    hotUpdate: {
      order: 'post',
      handler(options) {
        if (this.environment.name !== 'client') return;
        const visited = new Set<EnvironmentModuleNode>();
        const reachesBootstrap = (module: EnvironmentModuleNode): boolean => {
          if (visited.has(module) || module.type === 'css') return false;
          visited.add(module);
          if (module.file === bootstrap) return true;
          // Vue子组件及显式依赖接纳会结束传播，不为普通组件修改重载整页。
          if (module.isSelfAccepting) return false;
          return [...module.importers].some(
            importer => !importer.acceptedHmrDeps.has(module) && reachesBootstrap(importer),
          );
        };
        if (!options.modules.some(reachesBootstrap)) return;
        this.environment.hot.send({ type: 'full-reload', path: '*' });
        return [];
      },
    },
  };
}
