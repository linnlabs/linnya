# 定时任务（Renderer）

到点由 App Server 自动运行 Agent 对话或本地命令。时间表计算、名额、补跑、自动暂停、通知时机都归 App Server；
Renderer 只读写合同 `@app/schemas/scheduled-tasks`，结果一律按合同解析，不自己推算下次运行时间。

- `adapters/scheduledTasksClient`：经 preload（`window.electronAPI.scheduledTasks`）调用各 channel（含本地命令控制 `controlCommand`），返回前按 schema 解析。
- `store`：最近一次读取的任务列表、并发设置、运行中数量与“定时器是否打开”。侧栏角标、整页视图、对话列表折叠行共读这一份。
- `orchestration`：
  - `startScheduledTasksAppLifecycle` 在 App 启动时订阅变化推送并读一次全量；Main 在窗口位于前台时转来的通知，交给调用方显示为应用内提示。
  - `refreshScheduledTasks` 合并连续的推送：正在读时再收到只在读完后补读一次，不并发。
- `functions`：纯函数。`scheduleDraft` 负责周期草稿与本地命令快捷分钟频率，`commandDraft` 负责本地命令草稿、独立参数边界校验、只读命令展示与创建/更新请求构造，`presentScheduledTask` 负责任务状态、运行记录与本地命令进程结果呈现，`formatScheduledTaskNotification` 负责应用内提示文案。本地命令结果的一句话说法 `describeScheduledCommandResult` 放在 `@app/schemas/scheduled-tasks`，运行记录、应用内提示和系统通知共用。时间表的一句话说法 `describeSchedule` 与“与预设等价的 cron”判断 `presetFromCron` 也在那里（插件的周期列也从那里取）：Agent 常用 `--cron` 建的任务若与某个预设完全等价，按预设显示和编辑，保存后存成预设；认不出的保持“自定义”。将来时刻写法（今天 / 明天 / 带星期的日期）用 `@app/localization` 的 `useHistoryTime`。
- `ui`：整页视图 `ScheduledTasksView` 在列表和单个任务的详情之间切换，新建与编辑是弹窗 `ScheduledTaskEditorDialog`；
  另有运行记录 `ScheduledTaskRuns`、本地命令运行详情 `ScheduledCommandRunInspector`、删除确认和“更多”菜单。开关、立即运行、本地命令审批/停止、删除共用 `useScheduledTaskActions`。立即运行真正开始后不另弹成功提示（任务运行状态已反映），只有进入排队时提示已排队，失败只保留失败提示。

## 交互约定

- 列表页头与知识库、插件市场共用 `PageSectionHeader`。列表一直挂着，从详情返回时滚动位置不变。
- 布局场景的 `visit` 每进来一次就变：停在详情时再点侧栏回到列表，再点同一个任务的通知重新打开它。
- 列表行默认写下次运行时间，指到或聚焦时换成开关和“更多”；状态要用户处理时，在原位写明原因。
- 列表和详情的开关只看任务的 `enabled`，不从运行状态推断：手动运行已暂停的任务时，开关仍是关。
- 新建表单支持在“交给 Agent”与“运行本地命令”之间切换；编辑已有任务时执行方式只读，按合同不混用字段。本地命令隐藏提示词、Agent 与模型，编辑程序、可选入口、独立参数列表（保留每个参数的原始字符边界，不做 Shell 拆分）、工作目录与超时（1–600 秒）；无对话、无可用模型时仍可保存。
- 编辑表单里重复方式、钟点、间隔、星期、几号与自定义写法这一组控件是 `@linnya/renderer-ui` 的 `RecurrenceFields`，表单草稿就是它的 `RecurrenceDraft`（小时间隔收窄到合同允许的几档）；本地命令模式另外提供 5/10/15/30 分钟快捷频率并向 `previewSchedule` 传入 `execution: 'command'`（最短 5 分钟，Agent 保持最短 1 小时）。草稿与时间表合同的互转、一次性任务的日子、月历和校验仍在本 domain。
- 本地命令运行记录可逐行选中并在下方展开 `ScheduledCommandRunInspector`：分别呈现进程结果与接收方回执，待批准时显示命令快照，非零退出或异常终止时显示标准错误摘要。“耗时”不含等待批准的时间，等待中就被拒绝或停止的写“—”。经批准放宽过的运行，“运行权限”写明这次使用的档位和原来的档位。真实提交逐批显示表、规则、批次及结果，重送不重复累计，没有回执时不推断已写入。运行中可停止，待批准可选择“本次按标准权限允许”、拒绝或停止。
- 只有用户点击“立即运行”才真实触发一次执行，不在表单里把真实执行包装成只读试跑。
- 删除本地命令任务时说明运行记录将清除、不删除本地文件，不显示“保留定时对话”；存在待批准命令时说明删除会取消审批。
- 编辑表单随改随调 `previewSchedule`，显示下一次运行或错误原因；保存前再按当前草稿查一次。
- 表单里的月历标出会运行的日子，由同一次 `previewSchedule` 的 `run_days_in` 返回，翻月时重查。“仅一次”直接在月历上选日子。
- 弹窗点空白处不关闭，避免丢掉没保存的内容。Esc 先关打开着的下拉、日期或时间面板，再关弹窗。
- 保存后按应用内提示告知，新建后进入该任务的详情。
- 新任务的命令权限默认与全局一致但最高到“标准”；选“完全访问”沿用设置页的确认框，并在风险提示后追加定时任务专用警告。
- 修改带 `expected_revision`；冲突时重读列表并按新版本重开表单。
- 删除只在界面上做。任务正在运行时可勾选“同时停止正在运行的这次”，默认不停。已产生的对话保留。
- 开发环境默认不开定时器（`LINNYA_SCHEDULED_TASKS=1` 才开），视图顶部提示，仍可“立即运行”手动试。
