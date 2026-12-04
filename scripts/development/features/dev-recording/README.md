# 开发窗口交互录制（macOS）

用 `pnpm run dev:electron` 启动源码 Desktop，在当前主窗口按 **Control + Option + Command + R** 开始，按同一组合结束。菜单和弹窗保持原有焦点，Dock 角标分别显示 `REC`、`…`、`✓`、`!`。快捷键适用于主窗口的网页内容；原生文件选择框和其他应用由系统管理。只有日常开发启动器给本窗口提供控制通道时才安装快捷键。开始前和结束后没有页面观察器、帧订阅或预录。

第一档按开始采集时的 CSS 视口宽高限制图像尺寸，JPEG 质量 60，`everyNthFrame=1`，直接存储 Chromium 提供的 JPEG。实际分辨率逐帧入索引。窗口变大时沿用本段开始时的上限，Electron 重开时按新视口重新取值。以源图像的时间戳回看动态画面。

## 找到刚才的动作

1. 在同一 worktree 执行 `pnpm -s probe recordings list`，或 `pnpm -s probe recordings show latest` 读取最近的录制。Desktop 退出后仍可查询。
2. 用 `pnpm -s probe recordings frames latest --around '#2' --span 240` 查看第 2 个动作附近 240 ms 的拼图。`--around 500` 定位到开始后的 500 ms，`--clip x,y,w,h` 取画面像素区域。结果包含原始帧时间、匹配数和 PNG 路径，最多均匀选 12 张。
3. 对于已经发生的卡顿，按时间对齐动作、应用侧长帧与日志。复现时固定初始状态和节奏，在关闭录制的实例重跑。如果两边都慢，比较同一动作的配对差值。只有录制样本或画面缺帧时，无法判定录制额外开销。

## 会话目录与时间

位置为 `<实例根>/_dev_data/probe-recordings/<时间>-<UUID>/`。自定义 `LINNYA_DEV_INSTANCE_ROOT` 时随实例移动。开始下一次录制会清理已结束超过 3 天的录制；需要长期保留的现场请复制整个会话目录。探针克隆业务数据时跳过录制目录。动作中省略普通输入的字符、正文与剪贴板，输入记录保留类别与长度，密码框省略长度。原图与已有的控制台日志可能含可见内容。

| 文件 | 内容 |
| --- | --- |
| `manifest.json` | `schema_version`、录制 ID、状态、实例与源码身份、画质、起止时间、首帧、观察缺口、页面分段和错误。录制开始、Electron 重连和停止时原子更新。 |
| `frames.jsonl`、`frames/` | 收到的序号、源时间（Unix 秒）、接收时间（Unix 毫秒）、相对时间 `ms`、段号、尺寸、文件名与字节数。索引中的文件已写完。 |
| `actions.jsonl` | 点击、双击、按键、输入、滚动及拖动，含起止相对毫秒、目标与位置。拖动保留稀疏路径和端点，滚动按相邻手势合并。Canvas 目标记录像素视口、元素内坐标及位图尺寸。只有坐标时复现还需相同业务视图与缩放。 |
| `app-timing.jsonl` | 从页面原生 Event Timing（16 ms 阈值）和 Long Animation Frames（超过 50 ms）读取，含交互编号、耗时与长帧脚本。 |
| `renderer-log.jsonl` | 从主窗口已有的按天控制台日志取录制时间段，跨日时一起读取。保留原始时间、序号、日志文件及相对时间。 |
| `capture-health.json` | 收到与写入的帧数、队列峰值、主动舍弃和源时间倒序、接收间隔与启停时间。Chromium 发出前的跳帧数未知。 |

`ms` 使用快捷键按下的时刻为零点。页面保存原始 `performance.timeOrigin` 和事件时间，画面另存源时间及接收序号。启动和停录测量页面时钟与启动器往返误差。完整重载创建新段，页内路由沿用当前段；退出码 75 重开时由启动器保留同一份目录，并标出窗口缺失的区间。Chromium 有时会把更早的帧晚送到。核对源时间、接收顺序、已知缺口和误差，再比较短动效。

## 代码归属与验证

- `orchestration/recordingControl.mjs` 绑定随机回环端口，每个开发启动器使用独立的通道身份。主进程只截取本窗口的快捷键和展示状态。并行实例各自拥有输出目录和控制连接。
- `orchestration/recordWindow.mjs` 接收 CDP 端口、目标页面和新会话目录。它装配独立页面观察环境、应用侧计时和原样画面写入。`definitions/recording.mjs` 定义参数、附件和保留期。
- `infrastructure/capturePageFrames.mjs` 每帧先确认接收，四帧待写上限，拥塞时舍弃并记账。失败保留已写部分。`infrastructure/observePage.mjs` 只在录制期间安装被动观察器，重载重建，停止解除。
- 验收运行 `pnpm run test:desktop-probe`。玩具窗口触发同一次点击、可见变化和控制台消息，验证时间对齐，再验证重载、输入脱敏、部分保存和停录。流畅度需在相同硬件上另做开关配对；60 Hz 的首轮参考预算为交互延迟 P95 和帧间隔 P95 各增加不超过约 1.67 ms，且无可重复的新增 50 ms 长帧。
