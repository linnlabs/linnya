# Brush Artwork Generation

该 feature 是 p5.brush 的浏览器执行 adapter。隐藏 Renderer 只负责接收 Host 请求；每个真实生成任务都会
新建一个 job-scoped Dedicated Worker，完成、失败或取消后立即销毁，避免上游模块级 target/compositor
状态跨任务泄漏。

输入是严格、自包含的 Brush render request，输出是不透明 PNG 字节。这里不访问数据库、Workspace、网络
或 presentation ownership；Host 侧 `presentationImageOwnership` 是唯一的持久资产 owner。

解释器按 layer 清空全部 stroke/fill/wash/mass/hatch/field 状态，再把 0–100 局部坐标投影为目标像素。
公开 mark 只映射到 pinned p5.brush 的固定原语；这里不接收 recipe、raw JS、自定义笔刷或 field 回调。

生产 bundle 使用 npm 精确版本 `p5.brush@3.3.0` 的 standalone 入口，对应上游 commit `2b8d8c6b8bf7d2eb740875bf08853d66d31f9dbf`。已经画好的画是文稿定稿，升级上游不会重画旧画：绑定身份使用固定命名空间（见 backend `engine/brushArtwork`），升级只影响以后新画或改过参数的画；旧稿想要新笔触，需要改那幅画的参数（例如 seed）。MIT 许可证随
插件资源分发于 `resources/third-party/p5.brush-LICENSE.md`，升级上游时必须同步复核并更新该文件。
