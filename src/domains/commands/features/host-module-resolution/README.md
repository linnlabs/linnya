# Host Module Resolution

## 定位

该 feature 只为 Plugin CLI 解析宿主固定 external module。它解决“插件 CLI 需要一个随 App 发布的模块”这一问题，不是通用插件依赖注入，也不是 Shell 的 CLI 管理器。

## 合同

- 模块名白名单写在 host 代码中，模型、manifest 和用户参数不能提供 package specifier。
- 调用方必须绑定当前插件 CLI 和允许目录。
- 宿主只接管 CommonJS 的 `require` 和 `require.resolve`。插件 CLI 产物不能用原生 `import()` 按包名加载宿主模块，按需加载也要编译成延迟执行的 `require`。
- `fontkit`、Yoga、HarfBuzz、Sharp 等随 App 发布的重型运行时由 Host 解析；包自己的传递依赖继续按
  Host `node_modules` 闭包加载，插件 artifact 不复制这些依赖。
- 插件停用、目录身份不匹配、模块不在白名单或发布版路径不完整时关闭解析。
- Shell、Python、npm、brew、pnpm 等普通 CLI 不经过这里，也不由 Linnya 安装或升级。

路径归属与固定依赖定位复用 `src/shared/host-module-resolution`；CLI 仍持有自己的名单、CJS 接线与生命周期，不继承 Worker 的运行配置。

## 为什么独立

Plugin CLI 有固定插件语义和发布物；把它和任意 Shell 模块解析混合，会让插件命令绕过 Shell 审批或让 Shell 继承不适用的 artifact policy。

## 测试

覆盖固定模块、specifier 注入、目录越界、插件停用、发布版路径、native 模块缺失和 Windows/macOS 路径差异。
