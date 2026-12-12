# 生产插件分发与信任边界

本文档定义 Linnya packaged 产品加载官方插件时必须遵守的稳定安全边界。它不定义具体插件业务，也不开放第三方代码执行。

## 当前支持范围

Linnya Core 只理解通用插件合同，不保存具体插件 ID、业务名称、Agent、Prompt、文档类型或产品语义。源码是否公开、是否与 Core 同仓，也不能证明一个插件是官方插件。

packaged 产品只允许两类来源：

| 来源 | 身份依据 | packaged 行为 |
| --- | --- | --- |
| `bundled-official` | 受保护产品装配清单锁定的不可变 artifact | 允许 |
| `catalog-official` | 发布方签名 catalog 锁定的版本、摘要和兼容范围 | 只对通过发行验签的官方 Desktop 允许；源码运行与社区打包不连接官方服务 |
| `development-direct` | 开发者显式指定的本地目录 | 拒绝 |
| `third-party-signed` | 未来第三方信任模型 | 当前拒绝 |
| `unknown` | 没有可信来源证明 | 拒绝 |

开发态可以从 workspace 或显式目录直载插件。这项能力只服务开发、测试和受控 artifact smoke，不能通过普通环境变量带入 packaged 生产模式。

Desktop 发行身份和插件 artifact 来源是两层不同证明。官方 Desktop 既提供随包插件，也从
已验签的 catalog 按需安装 remote 分发的插件（当前集合见下文“当前 Desktop 发行集合”）。
远程检查与安装只对通过发行验签的官方 Desktop 开放；源码运行与社区打包在发出网络请求前
拒绝，服务状态由 Host 随商店列表投影，界面不显示安装入口，也不自动检查更新，随包插件
仍可启停、查看介绍和使用。

官方 Desktop 身份只决定能否连接官方服务；下载的插件仍须单独通过本文件定义的
catalog/artifact 信任链，不能继承 Desktop 身份。开发态本地插件能力不变。

## 不变量

1. `plugin.json` 只能声明插件能力，不能声明或提升自身官方身份。
2. 同一个 `pluginId@version` 只能对应一份不可变 artifact；回滚和撤回移动指针，不覆盖已发布字节。
3. SHA512 只证明下载字节与清单一致，不证明清单由 Linnya 发布方签发。
4. packaged 模式是不可降级的运行事实，开发直载目录和下载地址覆盖不能改变生产准入结果。
5. 下载或安装成功不等于允许执行；backend、Renderer、CLI、migration、IPC 和 hidden worker 启动前都必须通过来源准入。
6. 未知、验签失败、摘要不符、版本不符、兼容性不符或已撤回的 artifact 必须在执行前失败关闭。
7. 拒绝未知 artifact 时保留用户文档和插件数据；删除或恢复必须走独立、明确、可恢复的流程。
8. Core 不得为产品策略引入具体插件 ID allowlist 或私有插件语义。
9. 签名私钥、生产写入凭据、私有源码和内部发布地址不进入公共仓；通用验证逻辑、schema 和验证公钥可以公开。
10. 普通进程环境变量不能改写 official Desktop 的插件下载地址，也不能让
    `source` / `community` 获得官方远端服务准入。

## Bundled 来源

每次桌面产品构建都应生成产品装配 manifest，锁定应用版本、来源 commit、插件 ID、版本、artifact 摘要、兼容范围和安装包内相对位置。

启动 seed 只接收清单中声明且字节一致的 artifact。位于 `extraResources/plugins` 或其他受扫描目录中，不会自动获得官方身份。开发 smoke 可以生成明确标记为 development 的同结构 fixture，但它不能成为生产信任输入。

## Remote 分发与插件声明

package 在 `linnya.release.distribution` 声明 `remote` 时只通过已验签 catalog 分发，不进入 `extraResources/plugins`；安装包改为在 `resources/plugin-declarations/<id>/` 携带它的 `plugin.json`（无代码，按需插件另有 `.install-on-demand`）。声明与随包目录同样由 Desktop 冻结，用于：

- 未安装时判断本机是否已有该插件的资料、解析数据根与数据清理；
- 按需插件的自动恢复：本机已有资料（例如从内置该功能的旧版本升级）但尚未安装、且用户没有主动卸载时，App Server 启动后在后台从 catalog 安装，逐个进行，进度照常推给商店；没有资料的用户不下载，失败只记诊断、下次启动再试；
- 已安装版的来源授权：远程版没有随包副本，版本目录有经验签 catalog 的安装回执（同一信任环、含后续撤回）时，与随包安装同等获得旧数据根接管与 Plugin CLI。

本次运行从未加载过的插件（首次安装）安装后直接登记，不需要重启；替换已加载的旧版本仍需重启。远程运行时组件（如 Qdrant）同样不进入安装包，Windows 组件自带 VC 运行库。

## Catalog 与远程安装

远程安装必须遵循以下顺序：

1. 获取 catalog 原始字节并验证发布方签名；
2. 从已验签 entry 选择精确版本和下载位置；
3. 下载到隔离暂存区；
4. 校验摘要、安全解压、文件白名单、manifest 身份和兼容范围；
5. 写入可回溯 catalog digest、key ID、artifact digest 和来源类别的安装回执；
6. 安装到不可变版本目录；
7. 执行迁移与激活事务：安装状态、迁移与 activating 账本在同一个 SQLite 事务里提交（与随包安装相同）；提交后写 `active.json` 失败时仍按已安装返回，由启动对账按账本续做，不能把已迁移的数据改回未安装；
8. 启动或切换前再次完成来源准入。

任何失败都必须保留原 active version，不能让半安装 artifact 进入执行目录。Catalog 未完成发布方签名以前，现有 `latest.json` 与 SHA512 链路只能视为完整性机制，不能描述成完整的官方身份验证。

当前公共实现已落地 Desktop 发行身份门禁与上述 catalog 来源证明：官方 Desktop 只从
`https://download.linnya.com/plugins/catalog/<channel>.json` 读取由独立插件密钥签名的 catalog，
安装回执与启动准入按同一信任环复核。`isOfficialPluginRemoteServiceEnabled` 只对通过发行验签的官方 Desktop 开放，
源码运行与社区打包不连接官方服务，不接受环境变量覆盖（开发 catalog 只对源码运行、只接受回环地址）。
未签名的 `latest.json` 只用于开发与 R2 smoke，不产生安装回执。

Catalog 验签合同与实现见 [`src/features/plugins/catalog`](../../src/features/plugins/catalog/README.md)：
独立插件发布密钥签名的信封、https 下载地址、有效期上限与序号防回放；生产公钥加入前任何 catalog 都无法通过验签。
远程安装暂存后写入含签名信封的安装回执；启动准入复核回执签名、artifact 摘要、版本目录身份与后续撤回，
通过后才算 `catalog-official` 来源。

## 第三方插件

当前插件 backend 是受信任的 Node 代码，可以接触数据库、文件系统、网络、IPC、CLI、migration 和原生能力。Renderer 插件共享同一页面，同页调用无法证明 JS 模块身份。Manifest 权限声明不提供进程隔离。

桌面文件链接单独执行 `localFileLinks` 准入。App Server 依据启用状态、版本、Renderer 与 Backend 同源和可信装配授予资格，Main 核对当前窗口主框架与资格。隔离 Preload 限制真实输入事件，打开和定位仅接受单次手势。链接授权按插件、数据工作区和具体地址保存在本机。导入、搬库、Agent 写入的地址不能自动发放授权。

插件可用 `queryAuthorizations` 从内存统计待确认的地址。用户在原生框里同意时只授权所列地址，文件缺失或外接盘离线不影响这份同意。为兼容云盘等通过符号链接访问的目录，首次探测只检查末段本身是否为符号链接，普通文件或目录通过路径策略检查后绑定真实目标。末段是链接或已绑定的目标改指时返回 `target_changed`，保留原授权并提示重选。选择器、可信拖入或粘贴的磁盘文件当场绑定。直接打开限普通目录和受支持的文档、图片及音视频类型，状态查询的打开方式预判不能替代实际打开检查。详见[本机文件链接合同](../../packages/plugin-host-contract/README.md#桌面本机文件链接)。

开放第三方插件前，必须另行完成进程隔离、Renderer 边界、强制权限执行、签名者注册与吊销、密钥轮换、数据迁移隔离和权限变更确认。在这些能力落地前，即使第三方 artifact 带有签名，packaged 产品也必须拒绝执行。

## Owner

- 插件结构和运行合同：[`docs/plugins/README.md`](./README.md)
- 插件生命周期：[`docs/plugins/guides/14-lifecycle.md`](./guides/14-lifecycle.md)
- Artifact 与发布：[`docs/plugins/guides/15-release.md`](./guides/15-release.md)
- 插件商店投影：[`docs/plugins/guides/18-store-presentation.md`](./guides/18-store-presentation.md)
- 公共/私有文档边界：[`docs/documentation-governance.md`](../documentation-governance.md)

## 当前 Desktop 发行集合

随包提供 Slides、Canvas 和多维表格，新用户与升级的老用户都默认安装、可卸载并从随包重装；知识库为 remote 分发（插件与 Qdrant 运行时组件均从 catalog 下载，安装包只带声明）；Decision 保留源码和开发入口，不进入默认生产集合。随包插件内容变化时必须提升版本号：老用户本机已有同版本目录，同版本不同内容会被拒绝覆盖，该插件停在本机已装内容（没有已装版本时缺失），也拿不到随包身份的信任。
发行装配由 `scripts/release/plugin-release-targets.mjs` 拥有，Core 不维护插件身份特判。
未加载插件的既有文档和表不会因此被删除；本版本不能编辑其文档类型。
