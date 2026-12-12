export function createDesktopCapabilityRegistry<T extends object>(name: string) {
  let installed: T | null = null;
  return {
    install(port: T): void {
      // 重复装配同一个实例是幂等的；另一实例意味着 owner 冲突。
      if (installed && installed !== port) {
        throw new Error(`${name} 当前 App owner 已安装另一实现`);
      }
      installed = port;
    },
    get(): T {
      if (!installed) throw new Error(`${name} 尚未由 App composition 安装`);
      return installed;
    },
    clearForTesting(): void {
      installed = null;
    },
  };
}
