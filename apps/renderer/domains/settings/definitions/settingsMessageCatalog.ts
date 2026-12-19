import type { MessageCatalogContribution } from '@app/localization';

export const SETTINGS_MESSAGE_FALLBACKS = {
  'settings.addModel.capability.displayNamePlaceholder': '留空使用模型 ID',
  'settings.addModel.capability.manualModels':
    '此类型不提供模型列表；已手动添加的模型会保留，可在添加模型中继续添加。',

  'settings.addModel.modelKind.label': '模型类型',
  'settings.addModel.modelKind.chat': '对话',
  'settings.addModel.modelKind.embedding': '嵌入',
  'settings.addModel.modelKind.rerank': '重排',
  'settings.addModel.modelKind.documentOcr': '文档识别（OCR）',
  'settings.addModel.modelKind.imageGeneration': '图片生成',
  'settings.addModel.capability.modelId': '模型 ID',
  'settings.addModel.capability.layoutModelIdHint':
    '此接口的模型由服务地址决定；ID 用于本地标识，不会作为 model 参数发送。',
  'settings.addModel.capability.modelIdHint':
    '填写服务商提供的模型 ID；这类接口通常不提供模型列表。',
  'settings.addModel.capability.cancelHint':
    '取消仅停止本地等待和后续调用；服务已受理的任务可能继续处理或计费。',
  'settings.addModel.capability.cancelTest': '取消测试',
  'settings.addModel.capability.testing': '正在测试…',
  'settings.addModel.capability.test': '测试调用',
  'settings.addModel.capability.testHint': '发送少量示例内容验证调用，可能产生服务费用。',
  'settings.addModel.capability.imageSizes': '允许的图片尺寸',
  'settings.addModel.capability.imageSizesHint':
    '用逗号分隔，例如 1024x1024, 1536x1024；留空时由服务端校验。',
  'settings.addModel.capability.ocrMode': '输入方式',
  'settings.addModel.capability.documentUpload': '整份文档',
  'settings.addModel.capability.pageImage': '逐页图片',

  'settings.addModel.provider.connected': '已连接',
  'settings.modelPicker.refreshingModels': '正在更新模型列表…',
  'settings.modelPicker.refreshUnavailable':
    '此连接尚未接入在线模型查询，当前显示随应用发布的目录。',
  'settings.modelPicker.localRefreshUnavailable':
    '本地模型请在“添加模型”的 Ollama 本地入口查询和添加。',
  'settings.modal.title': '设置',
  'settings.modal.close': '关闭设置',
  'settings.groups.general': '通用',
  'settings.groups.models': '模型',
  'settings.groups.documentTypes': '文档与插件',
  'settings.tabs.appearance': '外观',
  'settings.tabs.conversation': '对话',
  'settings.tabs.modelConfig': '模型配置',
  'settings.tabs.modelManagement': '模型管理',
  'settings.tabs.addModel': '添加模型',
  'settings.modelPicker.description': '控制对话输入框中显示哪些模型供应商和模型。',
  'settings.modelPicker.loading': '正在读取模型可见性...',
  'settings.modelPicker.failure': '无法读取模型可见性。',
  'settings.modelPicker.empty': '尚未配置可用于对话的模型供应商或自定义模型。',
  'settings.modelPicker.sourceSearch': '搜索模型供应商',
  'settings.modelPicker.modelSearch': '搜索模型',
  'settings.modelPicker.noMatchingModels': '没有匹配的模型',
  'settings.modelPicker.customModels': '自定义模型',
  'settings.modelPicker.credentialUnavailable': '凭据不可用，请删除后重新添加。',
  'settings.modelPicker.credentialReason.missing': '未找到本机凭据。请删除后重新添加。',
  'settings.modelPicker.credentialReason.updateApiKey': '未找到本机 API Key。请先更新 API Key。',
  'settings.modelPicker.credentialReason.connectionMissing':
    '本机连接已不存在。请删除该供应商后重新添加。',
  'settings.modelPicker.removeProvider': '删除供应商',
  'settings.modelPicker.removeProvider.confirm':
    '将删除该供应商的配置、凭据及其已启用模型，后续可重新添加。',
  'settings.modelPicker.deleteConfirm': '删除',
  'settings.modelPicker.removeProvider.failed': '删除供应商失败，请稍后重试。',
  'settings.modelPicker.modelsRemovedSyncFailed':
    '模型已删除，但列表同步失败，请重新打开模型管理。',
  'settings.modelPicker.removeProvider.partialFailed':
    '已删除 {removed}/{total} 个模型，剩余项删除失败，请刷新后重试。',
  'settings.modelPicker.runtimeUnavailable': '当前不可用',
  'settings.modelPicker.imageGeneration': '图片生成',
  'settings.tabs.about': '关于',
  'settings.tabs.webSearch': '网络搜索',
  'settings.tabs.commandPermission': '命令权限',
  'settings.tabs.storageSpace': '存储空间',
  'settings.tabs.externalAgents':
    '外部 Agent',
  'settings.agentSkill.loading':
    '正在读取安装状态...',
  'settings.agentSkill.unavailable':
    '暂无法读取安装状态，请稍后重试。',
  'settings.agentSkill.retry':
    '重试',
  'settings.agentSkill.prompt.title':
    '在外部 Agent 中使用 Linnya',
  'settings.agentSkill.prompt.description':
    '将下方提示词发送给支持在本机运行命令的外部 Agent（如 Claude Code、Codex），Agent 会自动保存 Linnya Skill。配置完成后即可直接让它使用 Linnya 处理任务。',
  'settings.agentSkill.prompt.copy':
    '复制提示词',
  'settings.agentSkill.prompt.copied':
    '已复制',
  'settings.agentSkill.prompt.text':
    '我装了 Linnya，想让你能用它。\n\n请运行下面这条命令，把它输出的全部内容保存成你自己的技能，名字叫 linnya；你没有技能功能的话，保存成长期规则或记忆。以后我说“用 Linnya 做……”时照它来。\n\n{command}',
  'settings.agentSkill.entryUnavailable':
    '本机尚未创建 Linnya 命令入口，上述命令暂无法运行。入口由安装版 Linnya 启动时自动创建，源码运行模式不提供。',
  'settings.agentSkill.install.title':
    '一键安装',
  'settings.agentSkill.install.description':
    '直接安装到以下 Agent 的 Skill 目录，效果与发送提示词一致。Linnya 升级后可在此处更新。',
  'settings.agentSkill.state.missing':
    '未安装',
  'settings.agentSkill.state.notDetected':
    '本机未检测到 {agent}',
  'settings.agentSkill.state.current':
    '已安装',
  'settings.agentSkill.state.outdated':
    '有新版本',
  'settings.agentSkill.state.modified':
    '此 Skill 已被本地修改，Linnya 不会自动覆盖',
  'settings.agentSkill.action.install':
    '安装',
  'settings.agentSkill.action.update':
    '更新',
  'settings.agentSkill.installFailed':
    '未能安装至 {agent}：无法写入 {path}。',
  'settings.agentSkill.trust.title':
    '安装前须知',
  'settings.agentSkill.trust.access':
    '安装此 Skill 后，外部 Agent 将通过本机 linnya 命令操作 Linnya，可读写全部项目内容，并调用 Linnya 内置 Agent 执行任务（消耗当前配置的模型额度）。',
  'settings.agentSkill.trust.review':
    '对文档正文的修改将标记为待确认修订，需逐项接受或拒绝；对演示文稿的修改直接生效，可通过版本历史恢复。',
  'settings.agentSkill.trust.approval':
    '外部 Agent 在 Linnya 中执行需审批命令时，默认仅限你在应用内批准，可在“命令权限”中调整。',
  'settings.agentSkill.trust.sameUser':
    '以你的系统账户在本机运行的任何程序都能调用这条命令，Linnya 无法区分调用来源。请只交给可信任的 Agent。',
  'settings.tabs.skills': 'Skill',
  'settings.tabs.componentGallery': '设置组件示例',
  'settings.commandPermission.title': '命令权限',
  'settings.commandPermission.loading': '正在读取命令权限...',
  'settings.commandPermission.unavailable': '命令权限配置不可用。',
  'settings.commandPermission.status.saved': '命令权限已更新，将从下一次运行开始生效。',
  'settings.commandPermission.status.revisionConflict':
    '设置已在其他页面更改。已显示最新设置，请重新选择。',
  'settings.commandPermission.status.writeFailed': '更新失败，原设置未改变。请稍后重试。',
  'settings.commandPermission.status.saveFailed': '无法更新命令权限设置。',
  'settings.commandPermission.confirmExpansion.standard.title': '开启标准权限',
  'settings.commandPermission.confirmExpansion.standard.message':
    'Linnya 将能够在无需逐条许可的情况下，在这台计算机上运行普通命令、访问互联网，以及在允许范围内创建和编辑文件。\n\nLinnya 会拦截常见高风险命令并等待你的审批，但无法识别所有脚本和外部工具行为。\n\n这包括但不限于：',
  'settings.commandPermission.confirmExpansion.standard.messageWithoutWriteBoundary':
    'Linnya 将能够在无需逐条许可的情况下，在这台计算机上运行普通命令、访问互联网，以及创建和编辑文件。在这台计算机上，标准权限不限制写入位置：命令可以修改你的账户能修改的任何文件。\n\nLinnya 会拦截常见高风险命令并等待你的审批，但无法识别所有脚本和外部工具行为。\n\n这包括但不限于：',
  'settings.commandPermission.confirmExpansion.standard.files.title': '文件和文件夹',
  'settings.commandPermission.confirmExpansion.standard.files.scope':
    '读取文件，以及在允许范围内创建或修改文件',
  'settings.commandPermission.confirmExpansion.standard.files.scopeWithoutWriteBoundary':
    '读取文件，以及创建或修改你的账户能修改的任何文件',
  'settings.commandPermission.confirmExpansion.standard.files.riskyOperations':
    '常见的上传、删除、剪切或移动操作会等待审批',
  'settings.commandPermission.confirmExpansion.standard.commands.title': '终端命令',
  'settings.commandPermission.confirmExpansion.standard.commands.run':
    '运行命令、调用软件和更改部分设置',
  'settings.commandPermission.confirmExpansion.standard.commands.network':
    '访问互联网、下载文件、发送数据等',
  'settings.commandPermission.confirmExpansion.standard.risk':
    '仍可能带来敏感数据丢失、泄露、提示词注入等风险。',
  'settings.commandPermission.confirmExpansion.fullAccess.title': '开启完全访问',
  'settings.commandPermission.confirmExpansion.fullAccess.message':
    'Linnya 将能够在未经你许可的情况下，在这台计算机上运行任何命令、访问互联网、创建和编辑文件。\n\n这包括但不限于：',
  'settings.commandPermission.confirmExpansion.fullAccess.files.title': '文件和文件夹',
  'settings.commandPermission.confirmExpansion.fullAccess.files.operations':
    '读取、创建、修改、上传或删除文件',
  'settings.commandPermission.confirmExpansion.fullAccess.commands.title': '终端命令',
  'settings.commandPermission.confirmExpansion.fullAccess.commands.run':
    '运行命令、安装软件和更改系统设置',
  'settings.commandPermission.confirmExpansion.fullAccess.commands.network':
    '访问互联网、下载文件、发送数据等',
  'settings.commandPermission.confirmExpansion.fullAccess.risk':
    '这会带来敏感数据丢失、泄露、提示词注入等风险。',
  'settings.commandPermission.confirmExpansion.internalData.title':
    '允许插件命令访问 Linnya 内部数据',
  'settings.commandPermission.confirmExpansion.internalData.message':
    '开启后，Linnya 插件命令可按其声明访问内部数据。此开关不限制其他 Shell 程序读取本机文件。',
  'settings.commandPermission.confirmExpansion.confirm': '接受风险，确认开启',
  'settings.commandPermission.confirmExpansion.cancel': '取消',
  'settings.commandPermission.level.title': '权限级别',
  'settings.commandPermission.reduction.title': '同步调低单独设置的权限档位',
  'settings.commandPermission.reduction.message': '有 {count} 个对话单独设置的权限档位高于新的全局设置“{level}”。\n\n可一并调整为“{level}”；保持不变则继续按原档位运行。',
  'settings.commandPermission.reduction.messageWithTasks': '有 {count} 个对话和 {taskCount} 个定时任务单独设置的权限档位高于新的全局设置“{level}”。\n\n可一并调整为“{level}”；保持不变则继续按原档位运行。',
  'settings.commandPermission.reduction.messageTasksOnly': '有 {taskCount} 个定时任务设置的权限档位高于新的全局设置“{level}”。\n\n可一并调整为“{level}”；保持不变则继续按原档位运行。',
  'settings.commandPermission.reduction.apply': '一并调整为{level}',
  'settings.commandPermission.reduction.globalOnly': '仅修改全局设置',
  'settings.commandPermission.reduction.partial': '已调低 {count} 个对话，全局档位保存失败。再次选择目标档位可重试。',
  'settings.commandPermission.reduction.partialWithTasks': '已调低 {count} 个对话和 {taskCount} 个定时任务，全局档位保存失败。再次选择目标档位可重试。',
  'settings.commandPermission.reduction.partialTasksOnly': '已调低 {taskCount} 个定时任务，全局档位保存失败。再次选择目标档位可重试。',
  'settings.commandPermission.level.readOnly': '只读',
  'settings.commandPermission.level.readOnlyDescription':
    '默认只允许读取；超出权限的操作需要批准。',
  'settings.commandPermission.level.standard': '标准',
  'settings.commandPermission.level.standardDescription': '命中固定高风险规则的命令需要批准。',
  'settings.commandPermission.level.fullAccess': '完全访问',
  'settings.commandPermission.level.fullAccessDescription': '自动允许所有命令，但会极大增加风险。',
  'settings.commandPermission.internalData.title': 'Linnya 内部数据',
  'settings.commandPermission.internalData.label': '允许插件命令访问 Linnya 内部数据',
  'settings.commandPermission.internalData.description':
    '仅控制 Linnya 插件命令的数据访问，不限制其他 Shell 程序读取本机文件。',
  'settings.commandPermission.externalApproval.title': '命令审批',
  'settings.commandPermission.externalApproval.label': '允许命令行代为批准命令',
  'settings.commandPermission.externalApproval.description':
    '关闭时，通过 linnya 命令行操作 Linnya 的外部 Agent 仅可查看或拒绝待审批命令，批准操作须由你在对话中完成。',
  'settings.commandPermission.externalApproval.saved': '已更新，立即生效。',
  'settings.commandPermission.confirmExpansion.externalApproval.title': '允许命令行代为批准命令',
  'settings.commandPermission.confirmExpansion.externalApproval.message':
    '开启后，通过 linnya 命令行连接本机 Linnya 的程序和外部 Agent 都能代你批准命令，命令可能在你查看前就已执行。设置立即生效，可随时关闭。',
  'settings.storageSpace.title': '存储空间',
  'settings.storageSpace.loading': '正在读取存储空间...',
  'settings.storageSpace.unavailable': '暂时无法读取存储空间，请稍后重试。',
  'settings.storageSpace.total': '总占用',
  'settings.storageSpace.categories': '分类占用',
  'settings.storageSpace.measuredAt': '统计时间',
  'settings.storageSpace.actions.refresh': '刷新',
  'settings.storageSpace.actions.refreshing': '正在刷新...',
  'settings.storageSpace.category.conversationWorkFiles': '对话工作文件',
  'settings.storageSpace.category.workspace': '项目文件',
  'settings.storageSpace.category.attachments': '附件',
  'settings.storageSpace.category.temporaryOutputs': '临时命令输出',
  'settings.storageSpace.category.diagnosticLogs': '诊断日志',
  'settings.storageSpace.category.applicationData': '其他应用数据',
  'settings.webSearch.engine.title': '搜索引擎',
  'settings.webSearch.engine.experimental': '实验性',
  'settings.webSearch.engine.parallelFree.name': 'Parallel Free',
  'settings.webSearch.engine.parallelFree.description': '面向 AI 的免费搜索 API，无需 Key。',
  'settings.webSearch.engine.duckDuckGo.name': 'DuckDuckGo',
  'settings.webSearch.engine.duckDuckGo.description': '免费网页搜索，依赖非官方 HTML 接口。',
  'settings.webSearch.engine.searxng.name': 'SearXNG',
  'settings.webSearch.engine.searxng.description': '连接你自行部署的开源聚合搜索服务。',
  'settings.webSearch.engine.baiduQianfan.name': '百度千帆',
  'settings.webSearch.engine.baiduQianfan.description':
    '中文检索质量更稳定，需要配置百度千帆 API Key。',
  'settings.webSearch.engine.serper.name': 'Serper',
  'settings.webSearch.engine.serper.description': 'Google 搜索结果，需要配置 Serper API Key。',
  'settings.webSearch.engine.jinaSearch.name': 'Jina Search',
  'settings.webSearch.engine.jinaSearch.description':
    '面向大模型的搜索结果与正文摘要，注册后可使用免费额度。',
  'settings.webSearch.engine.tavily.name': 'Tavily',
  'settings.webSearch.engine.tavily.description':
    '面向 AI Agent 的搜索 API，注册后可使用免费额度。',
  'settings.webSearch.engine.freeHint':
    '免费服务可能受到共享限流影响；重度使用建议切换到需要 API Key 的搜索服务。',
  'settings.webSearch.apiKey.label': 'API Key',
  'settings.webSearch.apiKey.placeholder': '请输入 API Key',
  'settings.webSearch.apiKey.savedPlaceholder': '已保存，留空则继续使用',
  'settings.webSearch.apiKey.savedDescription': '新输入会替换已保存的 Key。',
  'settings.webSearch.apiKey.obtain': '获取 API Key',
  'settings.webSearch.searxng.title': 'SearXNG 服务',
  'settings.webSearch.searxng.urlLabel': '服务地址',
  'settings.webSearch.searxng.urlPlaceholder': 'https://search.example.com',
  'settings.webSearch.actions.save': '保存',
  'settings.webSearch.actions.saving': '正在保存...',
  'settings.webSearch.actions.test': '测试连接',
  'settings.webSearch.actions.testing': '正在测试...',
  'settings.webSearch.validation.apiKeyRequired': '请输入 API Key。',
  'settings.webSearch.validation.searxngUrlRequired': '请输入 SearXNG 服务地址。',
  'settings.webSearch.status.saved': '网络搜索设置已保存。',
  'settings.webSearch.status.connectionOk': '连接成功，耗时 {tookMs} ms。',
  'settings.webRead.render.title': '网页解析',
  'settings.webRead.render.label': 'Linnya 默认',
  'settings.webRead.reader.title': '第三方网页解析',
  'settings.webRead.reader.metaso.name': '秘塔网页解析',
  'settings.webRead.reader.metaso.description': '使用秘塔服务解析网页内容。',
  'settings.webRead.reader.jina.name': 'Jina 网页解析',
  'settings.webRead.reader.jina.description': '使用 Jina 服务解析网页内容。',
  'settings.webRead.credential.title': 'API 凭证',
  'settings.webRead.apiKey.label': 'API Key',
  'settings.webRead.apiKey.placeholder': '请输入 API Key',
  'settings.webRead.apiKey.availablePlaceholder': '已有可用凭证，留空则继续使用',
  'settings.webRead.apiKey.savedDescription': 'Key 已保存在本机；新输入会替换当前服务的 Key。',
  'settings.webRead.apiKey.registryDescription': '当前服务已有可用的本机凭证。',
  'settings.webRead.apiKey.obtain': '获取 API Key',
  'settings.webRead.actions.save': '保存',
  'settings.webRead.actions.saving': '正在保存...',
  'settings.webRead.actions.test': '测试连接',
  'settings.webRead.actions.testing': '正在测试...',
  'settings.webRead.validation.apiKeyRequired': '请输入 API Key。',
  'settings.webRead.status.saved': '网页解析设置已保存。',
  'settings.webRead.status.connectionOk': '连接成功，耗时 {tookMs} ms。',
  'settings.appearance.theme.title': '主题',
  'settings.appearance.theme.label': '选择主题',
  'settings.appearance.theme.description': '跟随系统时，随系统外观在浅色与深色之间自动切换。',
  'settings.appearance.theme.system': '跟随系统',
  'settings.appearance.theme.light': '浅色',
  'settings.appearance.theme.moonBlue': '月白蓝',
  'settings.appearance.theme.dark': '深色',
  'settings.appearance.fontSmoothing.title': '文字渲染',
  'settings.appearance.fontSmoothing.label': '字体抗锯齿',
  'settings.appearance.fontSmoothing.description':
    '让文字边缘更平滑、笔画更纤细，仅在 macOS 上有明显差别。关闭后使用系统默认渲染，文字会略粗。',
  'settings.appearance.language.title': '语言',
  'settings.appearance.language.selectTitle': '选择语言',
  'settings.appearance.language.description': '切换 Linnya 的界面语言。',
  'settings.appearance.language.zhCN': '简体中文',
  'settings.appearance.language.enUS': 'English',
  'settings.conversation.title': '对话',
  'settings.conversation.automaticTitle.label': '自动生成对话标题',
  'settings.conversation.automaticTitle.description':
    '新对话首次发送后，用对话标题辅助模型生成标题。',
  'settings.conversation.revisions.title': '改动修订',
  'settings.conversation.revisions.description':
    'Agent 修改 Markdown 文档时直接写入正文，需要退回时可以让 Agent 恢复到之前的版本。关闭时，改动先标为修订，由你确认。',
  'settings.conversation.revisions.autoAccept': '自动接受所有 AI 的改动',
  'settings.conversation.revisions.unavailable': '改动修订设置当前不可用。',
  'settings.conversation.revisions.saveFailed': '改动修订设置保存失败，已恢复原来的设置。',
  'settings.conversation.notifications.title': '通知',
  'settings.conversation.notifications.label': '需要你处理时发送通知',
  'settings.conversation.notifications.description':
    '对话停下等你批准命令、回答提问或处理决策卡时提醒你。Linnya 不在前台时发系统通知，在前台时显示应用内提示。定时任务的完成、失败和暂停通知不受影响。',
  'settings.conversation.notifications.unavailable': '通知设置当前不可用。',
  'settings.conversation.notifications.saveFailed': '通知设置保存失败，请稍后重试。',
  'settings.modelGroups.system': '系统模型',
  'settings.modelGroups.provider': '模型供应商',
  'settings.modelGroups.custom': '自定义模型',
  'settings.modelCapability.chat': '对话',
  'settings.modelCapability.imageInput': '支持视觉识别',
  'settings.addModel.imageInput.description':
    '声明该模型能够理解图片。关闭后仍可使用图片生成工具。',
  'settings.addModel.quick.title': '选择模型供应商',
  'settings.addModel.quick.description': '选择常用供应商，或从其他供应商中选择。',
  'settings.addModel.quick.other': '其他供应商',
  'settings.addModel.quick.otherPlaceholder': '选择其他供应商',
  'settings.addModel.quick.otherSelectTitle': '选择其他供应商',
  'settings.addModel.quick.otherEmpty': '暂无可用的其他供应商。',
  'settings.addModel.quick.customApi': '自定义 API',
  'settings.addModel.quick.back': '返回供应商选择',
  'settings.protocol.auto': '自动检测',
  'settings.protocol.googleGenerativeAi': 'Google Generative AI',
  'settings.modelConfig.selection.title': '模型选择',
  'settings.modelConfig.primary.label': '主模型',
  'settings.modelConfig.primary.placeholder': '请选择主模型',
  'settings.modelConfig.primary.selectTitle': '选择主模型',
  'settings.modelConfig.primary.description': '用于回答、推理和生成主要内容',
  'settings.modelConfig.auxiliary.title': '辅助模型',
  'settings.modelConfig.auxiliary.placeholder': '请选择辅助模型',
  'settings.modelConfig.auxiliary.selectTitle': '选择辅助模型',
  'settings.modelConfig.auxiliary.default.primaryModel': '使用主模型',
  'settings.modelConfig.auxiliary.documentSpecificHint':
    '文档专用 AI 功能请在对应插件或文档设置中配置。',
  'settings.modelConfig.other.title': '其他模型',
  'settings.modelConfig.auxiliary.purposes.autocomplete.label': '自动补全',
  'settings.modelConfig.auxiliary.purposes.autocomplete.description':
    '用于编辑器输入时的即时续写建议；默认模型由辅助用途注册表指定。',
  'settings.modelConfig.auxiliary.purposes.translation.label': '翻译',
  'settings.modelConfig.auxiliary.purposes.translation.description':
    '用于文本和音频转录翻译；默认模型由辅助用途注册表指定。',
  'settings.modelConfig.auxiliary.purposes.audioSummary.label': '音频摘要',
  'settings.modelConfig.auxiliary.purposes.audioSummary.description':
    '用于从音频转录生成纪要；选择“使用主模型”时会随主模型变化。',
  'settings.modelConfig.auxiliary.purposes.writing.label': 'AI 写作',
  'settings.modelConfig.auxiliary.purposes.writing.description':
    '用于编辑器内生成正文；选择“使用主模型”时会随主模型变化。',
  'settings.modelConfig.auxiliary.purposes.annotation.label': '批注',
  'settings.modelConfig.auxiliary.purposes.annotation.description':
    '用于根据批注生成后续内容；选择“使用主模型”时会随主模型变化。',
  'settings.modelConfig.auxiliary.purposes.review.label': '审阅',
  'settings.modelConfig.auxiliary.purposes.review.description':
    '用于文档审阅和建议生成；选择“使用主模型”时会随主模型变化。',
  'settings.modelConfig.auxiliary.purposes.conversationTitle.label': '对话标题',
  'settings.modelConfig.auxiliary.purposes.conversationTitle.description':
    '用于新对话首次发送后自动生成标题；默认“使用主模型”，会随主模型变化。',
  'settings.modelConfig.auxiliary.purposes.knowledgeGraphExtraction.label': '知识图谱抽取',
  'settings.modelConfig.auxiliary.purposes.knowledgeGraphExtraction.description':
    '知识库开启图谱构建后使用此模型抽取图谱：新上传文档会记录当前选择，补建旧文档以及继续解析的新页面也采用当前配置。无默认模型，未选择时不构建图谱。',
  'settings.modelConfig.imageGeneration.label': '图片生成模型',
  'settings.modelConfig.imageGeneration.placeholder': '请选择图片生成模型',
  'settings.modelConfig.imageGeneration.selectTitle': '选择图片生成模型',
  'settings.modelConfig.imageGeneration.description': '用于根据文本描述生成图片',
  'settings.modelConfig.embedding.label': '知识库嵌入模型',
  'settings.modelConfig.embedding.placeholder': '请选择知识库嵌入模型',
  'settings.modelConfig.embedding.selectTitle': '选择知识库嵌入模型',
  'settings.modelConfig.embedding.description':
    '用于新文档向量化与语义检索。已建索引的知识库将继续使用构建索引时的模型检索。',
  'settings.modelConfig.embedding.editConfirm.title': '修改嵌入模型',
  'settings.modelConfig.embedding.editConfirm.message':
    '这次修改会改变 {count} 个知识库的向量来源。保存后，请在知识库中使用“重建检索索引”，原文和关联会保留。受影响：{names}',
  'settings.modelConfig.embedding.editConfirm.unavailable':
    '暂时无法核对已有知识库索引。这次修改可能需要重建检索索引；请在知识库可用后使用“重建检索索引”，原文和关联会保留。',
  'settings.modelConfig.embedding.editConfirm.confirm': '保存配置',
  'settings.modelConfig.embedding.changeConfirm.title': '切换知识库嵌入模型',
  'settings.modelConfig.embedding.changeConfirm.message':
    '当前已有 {count} 个知识库使用其他嵌入模型建立索引。切换后，请在这些知识库中使用“重建检索索引”，原文和关联会保留。受影响：{names}',
  'settings.modelConfig.embedding.changeConfirm.confirm': '继续切换',
  'settings.modelConfig.embedding.changeConfirm.cancel': '取消',
  'settings.modelConfig.rerank.label': '知识库重排模型',
  'settings.modelConfig.rerank.placeholder': '请选择知识库重排模型',
  'settings.modelConfig.rerank.selectTitle': '选择知识库重排模型',
  'settings.modelConfig.rerank.description': '用于知识库搜索结果重排序。',
  'settings.modelConfig.pdfOcr.label': 'PDF OCR 模型',
  'settings.modelConfig.pdfOcr.placeholder': '请选择 PDF OCR 模型',
  'settings.modelConfig.pdfOcr.selectTitle': '选择 PDF OCR 模型',
  'settings.modelConfig.pdfOcr.description': '用于扫描页和复杂版面 PDF 的 OCR 解析。',
  'settings.modelConfig.imageVision.label': '图片视觉模型',
  'settings.modelConfig.imageVision.placeholder': '请选择图片视觉模型',
  'settings.modelConfig.imageVision.selectTitle': '选择图片视觉模型',
  'settings.modelConfig.imageVision.description': '用于图片文件识别与描述。',
  'settings.modelConfig.transcription.label': '语音识别模型',
  'settings.modelConfig.transcription.placeholder': '请选择语音识别模型',
  'settings.modelConfig.transcription.selectTitle': '选择语音识别模型',
  'settings.modelConfig.transcription.description': '用于将音频转换为文字',
  'settings.modelConfig.error.fetchFailed': '获取模型列表失败',
  'settings.modelConfig.error.deleteFailed': '删除模型失败',
  'settings.modelConfig.error.updateFailed': '更新模型失败',
  'settings.addModel.provider.title': '模型供应商',
  'settings.addModel.provider.label': '模型供应商',
  'settings.addModel.provider.description':
    '选择模型供应商；下方只显示当前接入方式需要填写的内容。',
  'settings.addModel.provider.selectTitle': '选择模型供应商',
  'settings.addModel.provider.customOption': '自定义模型供应商',
  'settings.addModel.connection.label': '接入方案',
  'settings.addModel.connection.description':
    '同一供应商的不同方案使用各自的地址、凭据和额度，互不覆盖。',
  'settings.addModel.connection.placeholder': '请选择接入方案',
  'settings.addModel.connection.selectTitle': '选择接入方案',
  'settings.addModel.account.label': '账号',
  'settings.addModel.account.description': '将在浏览器中完成登录，Linnya 不会读取或保存账号密码。',
  'settings.addModel.account.loading': '正在检查登录状态...',
  'settings.addModel.account.connect': '使用 {provider} 登录',
  'settings.addModel.account.connecting': '等待浏览器授权...',
  'settings.addModel.account.connected': '已连接 {provider}',
  'settings.addModel.account.disconnect': '退出登录',
  'settings.addModel.modelName.label': '模型名称',
  'settings.addModel.api.modelName.placeholder': '例如：deepseek-chat',
  'settings.addModel.api.modelName.description': '模型的原始名称，用于 API 调用。',
  'settings.addModel.displayName.label': '自定义名称（选填）',
  'settings.addModel.displayName.placeholder': '默认使用模型名称',
  'settings.addModel.displayName.description': '在应用中显示的自定义名称，留空则使用模型名称。',
  'settings.addModel.apiKey.label': 'API Key',
  'settings.addModel.apiKey.providerDescription':
    '连接后自动启用最多三个近期模型（稳定版优先）；其他模型可在“模型管理”中按需启用。',
  'settings.addModel.apiKey.obtain': '获取此接入方式的 API Key',
  'settings.addModel.apiKey.placeholder': '请输入 API Key',
  'settings.addModel.apiKey.optionalReuseDescription':
    '首次配置必填；相同 API 地址和格式已有凭据时可留空复用。',
  'settings.addModel.apiUrl.label': 'API 地址',
  'settings.addModel.apiUrl.placeholder': '例如：https://api.openai.com/v1',
  'settings.addModel.apiUrl.descriptionLine1':
    '填写到版本号路径即可（如 /v1），不要包含 /chat/completions 或 /responses。',
  'settings.addModel.apiUrl.descriptionLine2':
    '按照服务文档选择 API 格式；大多数标注 OpenAI 兼容的服务使用 Chat Completions。',
  'settings.addModel.compatibility.label': 'API 格式',
  'settings.addModel.compatibility.selectTitle': '选择兼容格式',
  'settings.addModel.compatibility.description':
    '按照自定义 API 的接口文档选择；具体 SDK 路由由 Linnya 内部处理。',
  'settings.addModel.compatibility.openaiCompatible': 'OpenAI 兼容',
  'settings.addModel.compatibility.openaiResponses': 'OpenAI Responses',
  'settings.addModel.compatibility.anthropicCompatible': 'Anthropic 兼容',
  'settings.addModel.submit.add': '添加',
  'settings.addModel.submit.adding': '添加中...',
  'settings.addModel.submit.success': '添加成功',
  'settings.addModel.error.apiUrlInvalid': '请输入有效的 API 地址。',
  'settings.addModel.ollama.url.label': '本地 URL',
  'settings.addModel.ollama.url.description': 'Ollama 服务的监听地址，请确保 Ollama 服务正在运行。',
  'settings.addModel.ollama.model.placeholder': '请选择模型',
  'settings.addModel.ollama.model.selectTitle': '选择 Ollama 模型',
  'settings.addModel.ollama.refreshTitle': '刷新模型列表',
  'settings.addModel.ollama.savedSyncFailed': '模型已保存，但本地模型目录同步失败。请点击下方的“重试同步”。',
  'settings.addModel.ollama.retrySync': '重试同步',
  'settings.addModel.discover.button': '获取可用模型',
  'settings.addModel.discover.fetching': '获取中...',
  'settings.addModel.discover.empty': '未找到可用模型',
  'settings.addModel.discover.success': '已获取 {count} 个模型',
  'settings.addModel.customProvider.label': '供应商分组',
  'settings.addModel.customProvider.placeholder': '例如：linnya.com',
  'settings.addModel.customProvider.description':
    '该模型归属的供应商分组，默认自动根据 API 地址提取。',
  'settings.addModel.discoveredModels.title': '已发现模型（共 {count} 个）',
  'settings.addModel.discoveredModels.enableAll': '全部启用',
  'settings.modelPicker.refreshModels': '获取新模型',
  'settings.modelPicker.synchronizeModels': '同步模型列表',
  'settings.modelPicker.refreshedSyncFailed':
    '“{source}”的模型已刷新，但列表同步失败，请重新打开模型管理。',
  'settings.modelPicker.customProviders': '自定义模型供应商',
  'settings.modelPicker.editProvider': '编辑供应商',
  'settings.modelPicker.editCustomProvider.title': '编辑自定义模型供应商',
  'settings.modelPicker.editCustomProvider.description': '修改会同时作用于该供应商下的全部模型。',
  'settings.modelPicker.editCustomProvider.apiKeyHint':
    '留空则沿用当前 API Key；填写后只替换该供应商使用的 Key。',
  'settings.modelPicker.editCustomProvider.apiKeyPlaceholder': '留空沿用当前 Key',
  'settings.modelPicker.editCustomProvider.failed': '保存供应商设置失败，请稍后重试。',
  'settings.modelPicker.removeCustomProvider.title': '删除自定义模型供应商',
  'settings.modelPicker.removeCustomProvider.confirm':
    '将删除自定义模型供应商“{providerName}”及其下的 {count} 个模型，并清除仅由这些模型使用的 API Key。此操作无法撤销。',
  'settings.modelPicker.replaceApiKey': '更新 API Key',
  'settings.modelPicker.invalid.title': '配置无效（{count}）',
  'settings.modelPicker.invalid.sourceCount': '{count} 个无效',
  'settings.modelPicker.invalid.flag': '配置无效',
  'settings.modelPicker.invalid.description.repairable':
    '启动校验未通过，已停用且无法在对话中选择。可点击刷新按 {providerName} 最新定义重新生成，或直接删除。',
  'settings.modelPicker.invalid.description.disabled': '启动校验未通过，已停用且无法在对话中选择。',
  'settings.modelPicker.invalid.description.removeOnly':
    '启动校验未通过，已停用且无法在对话中选择。可删除后重新添加。',
  'settings.modelPicker.invalid.repair': '刷新修复',
  'settings.modelPicker.invalid.remove': '删除 {modelName}',
  'settings.modelPicker.invalid.reason.multiple_routes':
    '旧版本遗留配置，同时声明了多种调用方式',
  'settings.modelPicker.invalid.reason.route_endpoint_mismatch': '调用方式与所关联的连接配置不匹配',
  'settings.modelPicker.invalid.reason.endpoint_missing': '未找到所关联的连接配置',
  'settings.modelPicker.invalid.reason.invalid_route': '调用方式配置缺失或格式无效',
  'settings.modelPicker.invalid.reason.credential_declaration':
    '使用了旧版本密钥声明格式，当前版本不再支持',
  'settings.modelPicker.invalid.reason.invalid_structure': '该配置条目格式无效',
  'settings.modelPicker.invalid.reason.unexpected': '校验该配置时发生错误',
  'settings.modelPicker.unassigned.group': '其他',
  'settings.modelPicker.unassigned.title': '未归类的配置',
  'settings.modelPicker.unassigned.description':
    '原所属供应商已删除，但其配置、连接和 API Key 仍保留在本机。删除后将一并清除。',
  'settings.modelPicker.removeProvider.invalidSection':
    '另有 {count} 个配置无效的模型也会一并删除（含原配置和连接）',
  'settings.modelPicker.removeCustomProvider.invalidSection':
    '另有 {count} 个配置无效的模型也会一并删除（含原配置、连接和 API Key）',
  'settings.modelPicker.replaceApiKey.title': '更新 {providerName} 的 API Key',
  'settings.modelPicker.replaceApiKey.description':
    '新 Key 会替换该供应商当前保存的 Key，已启用的模型、可见性和用途绑定保持不变。',
  'settings.modelPicker.replaceApiKey.failed': 'API Key 更新失败，请稍后重试。',
  'settings.modelPicker.dialog.cancel': '取消',
  'settings.modelPicker.dialog.save': '保存',
  'settings.modelPicker.dialog.saving': '保存中...',
  'settings.addModel.ollama.model.description': '获取已安装的 Ollama 模型，仅支持添加对话模型。',
  'settings.addModel.ollama.loading': '正在加载...',
  'settings.addModel.ollama.empty': '请先刷新或检查 URL',
  'settings.addModel.ollama.urlRequired': '请输入 Ollama 服务 URL。',
  'settings.addModel.ollama.noModels':
    'Ollama 服务连接成功，但未找到任何已下载的模型。\n请确认你已使用 `ollama pull <model_name>` 下载模型。',
  'settings.addModel.ollama.connectionFailed':
    '无法连接到指定的 Ollama 服务地址，\n请检查服务是否正在运行且 URL 正确。',
  'settings.addModel.ollama.connectionTarget': '\n目标: ({target})。',
  'settings.addModel.ollama.timeout': '连接 Ollama 服务超时。\n请检查服务是否正在运行且网络通畅。',
  'settings.addModel.ollama.statusFailed':
    '无法从 Ollama 服务获取模型列表。\n请检查 Ollama 服务状态和日志。',
  'settings.addModel.ollama.statusCode': ' (状态码: {statusCode})  ',
  'settings.addModel.ollama.unknownRefreshError': '获取 Ollama 模型列表时发生未知错误。',
  'settings.addModel.error.unknown': '发生未知错误',
  'settings.addModel.discoveredModels.disableAll': '全部关闭',
  'settings.addModel.discover.failed': '获取模型列表失败，请检查连接后重试。',
  'settings.addModel.error.invalidDiscoveredModels': '模型配置无效，请重新获取模型列表。',
  'settings.addModel.savedSyncFailed': '模型已保存，但列表同步失败，请到模型管理刷新。',
  'settings.modelPicker.removedSyncFailed': '分组已删除，但列表同步失败，请重新打开模型管理。',
  'settings.addModel.error.modelNameRequired': '模型名称不能为空。',
  'settings.addModel.error.apiKeyRequired': 'API Key 不能为空。',
  'settings.addModel.error.providerGroupRequired': '供应商分组不能为空。',
  'settings.addModel.error.modelIdRequired': '模型 ID 不能为空。',
  'settings.addModel.error.imageSizesInvalid': '图片尺寸请用逗号分隔，不要留空项。',
  'settings.addModel.capability.error.invalidConfiguration': '请检查模型配置。',
  'settings.addModel.capability.testCancelled': '测试已取消',
  'settings.addModel.capability.testCancelledKept': '测试已取消，表单内容已保留。',
  'settings.addModel.capability.callFailed': '调用未完成，请检查连接后重试',
  'settings.addModel.capability.added': '模型已添加，可在模型配置中选择用途。',
  'settings.addModel.error.providerRequired': '请选择模型供应商。',
  'settings.addModel.error.ollamaModelRequired': '请选择一个模型名称。',
  'settings.modelCapacity.contextWindow.label': '上下文窗口',
  'settings.modelCapacity.contextWindow.placeholder': '例如：128000',
  'settings.modelCapacity.contextWindow.description':
    '模型一次请求可使用的最大 token 容量，请按当前模型供应商和模型版本填写。',
  'settings.modelCapacity.maxOutput.label': '最大输出',
  'settings.modelCapacity.maxOutput.placeholder': '例如：16384',
  'settings.modelCapacity.maxOutput.description':
    '模型单次响应允许生成的最大 token 数，包含模型供应商计入输出的推理 token。',
  'settings.modelCapacity.validation.positiveIntegers': '上下文窗口和最大输出必须是正整数。',
  'settings.modelDetails.title': '模型详情',
  'settings.modelDetails.displayName.label': '自定义名称',
  'settings.modelDetails.displayName.placeholder': '请输入自定义名称（必填）',
  'settings.modelDetails.modelName.label': '模型名称',
  'settings.modelDetails.modelName.placeholder': '例如：gpt-4o',
  'settings.modelDetails.apiKey.label': 'API Key',
  'settings.modelDetails.apiAddress.label': 'API 地址',
  'settings.modelDetails.apiAddress.placeholder': '例如：https://api.example.com/v1',
  'settings.modelDetails.protocol.label': 'API 格式',
  'settings.modelDetails.protocol.selectTitle': '选择 API 格式',
  'settings.modelDetails.delete': '删除模型',
  'settings.modelDetails.deleteConfirm': '删除',
  'settings.modelDetails.save': '保存并关闭',
  'settings.modelDetails.saving': '保存中...',
  'settings.modelDetails.confirmDelete': '将永久删除模型“{modelName}”，此操作无法撤销。',
  'settings.modelDetails.scheduledTasksUseModel': '有 {count} 个定时任务指定了这个模型。删除后，它们的下次运行会记为失败并通知你，不会自动切换到其他模型。',
  'settings.modelDetails.deleteFailed': '删除模型失败',
  'settings.modelDetails.displayNameRequired': '自定义名称不能为空。',
  'settings.modelDetails.modelNameRequired': '模型名称不能为空。',
  'settings.modelDetails.apiAddressRequired': 'API 地址不能为空。',
  'settings.modelDetails.inferenceRouteMissing': '该模型缺少正式推理路由，请删除后重新添加。',
  'settings.modelDetails.updateFailed': '更新模型失败',
  'settings.about.release.title': 'Linnya v{version}',
  'settings.about.release.note.scheduledTasks':
    '新增定时任务：按计划时间自动新建对话并由 Agent 执行，结果按项目归入对话并标记未读。',
  'settings.about.release.note.pluginStore':
    '自由画布随包提供并默认启用；开放插件商店，官方插件可远程安装、更新、卸载和重装。',
  'settings.about.release.note.knowledgePlugin':
    '知识库改为官方插件，按需安装；原有知识库升级后直接接管，照常检索。',
  'settings.about.release.note.documentTabs':
    '文档改为标签页，Markdown 工具栏移到文档底部；新配色，侧栏直接显示每个对话的运行状态。',
  'settings.about.release.note.conversationControls':
    '每个对话可单独设置命令权限；Agent 运行中也能继续发消息，下一步送达。',
  'settings.about.release.note.customModels':
    '可添加向量、重排、OCR 与图片生成等自定义模型；后台出错时给出可操作的提示。',
  'settings.about.release.note.modelSetup':
    '在线模型与 API 凭据由用户自行配置，当前不提供 Linnya Cloud 模型服务。',
  'settings.about.contact.title': '联系我们',
  'settings.about.contact.intro': '产品目前仍处于内测阶段，功能与体验将持续优化。',
  'settings.about.contact.feedbackGuidance':
    '使用过程中如遇故障、卡顿、崩溃或有改进建议，欢迎随时反馈；如有条件，请附上复现步骤、截图或录屏及系统版本，以便快速定位问题。',
  'settings.about.contact.emailLabel': '反馈邮箱',
  'settings.about.contact.websiteLabel': '官方网站',
  'settings.about.contact.tutorialLabel': '教程',
  'settings.about.contact.labelSeparator': '：',
} as const satisfies Readonly<Record<string, string>>;

export type SettingsMessageKey = keyof typeof SETTINGS_MESSAGE_FALLBACKS;

export const SETTINGS_MESSAGE_CATALOG: MessageCatalogContribution = {
  owner: 'settings',
  catalogs: {
    'zh-CN': SETTINGS_MESSAGE_FALLBACKS,
    'en-US': {
      'settings.addModel.capability.displayNamePlaceholder': 'Leave empty to use the model ID',
      'settings.addModel.capability.manualModels':
        'This model type uses manually entered IDs. Saved models are preserved; add more in Add model.',
      'settings.addModel.modelKind.label': 'Model type',
      'settings.addModel.modelKind.chat': 'Chat',
      'settings.addModel.modelKind.embedding': 'Embedding',
      'settings.addModel.modelKind.rerank': 'Rerank',
      'settings.addModel.modelKind.documentOcr': 'Document recognition (OCR)',
      'settings.addModel.modelKind.imageGeneration': 'Image generation',
      'settings.addModel.capability.modelId': 'Model ID',
      'settings.addModel.capability.layoutModelIdHint':
        'This endpoint determines the deployed model. The ID is a local label, not a model request parameter.',
      'settings.addModel.capability.modelIdHint': 'Enter the exact model ID accepted by this API.',
      'settings.addModel.capability.ocrMode': 'OCR input',
      'settings.addModel.capability.documentUpload': 'Upload document',
      'settings.addModel.capability.pageImage': 'Page image',
      'settings.addModel.capability.imageSizes': 'Image sizes',
      'settings.addModel.capability.imageSizesHint':
        'Optional. Separate supported sizes with commas.',
      'settings.addModel.capability.test': 'Test connection',
      'settings.addModel.capability.cancelHint':
        'Cancel stops local waiting and further calls. Accepted remote jobs may continue processing or incur charges.',
      'settings.addModel.capability.cancelTest': 'Cancel test',
      'settings.addModel.capability.testing': 'Testing…',
      'settings.addModel.capability.testHint':
        'Sends a small synthetic request. Your provider may charge for this test. It does not save the configuration.',
      'settings.modelConfig.embedding.editConfirm.title': 'Change embedding model',
      'settings.modelConfig.embedding.editConfirm.message':
        'This change affects the vector source of {count} knowledge base(s). After saving, use Rebuild search index in the knowledge base; source documents and links are preserved. Affected: {names}',
      'settings.modelConfig.embedding.editConfirm.unavailable':
        'Existing knowledge base indexes cannot be checked right now. This change may require rebuilding their search indexes. Use Rebuild search index when the knowledge base is available; source documents and links are preserved.',
      'settings.modelConfig.embedding.editConfirm.confirm': 'Save configuration',
      'settings.addModel.provider.connected': 'Connected',
      'settings.modelPicker.refreshingModels': 'Updating model list…',
      'settings.modelPicker.refreshUnavailable':
        'Online model discovery is not integrated for this connection. The bundled catalog is shown.',
      'settings.modelPicker.localRefreshUnavailable':
        'Discover and add local models through Ollama Local in Add model.',
      'settings.modal.title': 'Settings',
      'settings.modal.close': 'Close settings',
      'settings.groups.general': 'General',
      'settings.groups.models': 'Models',
      'settings.groups.documentTypes': 'Documents & plugins',
      'settings.tabs.appearance': 'Appearance',
      'settings.tabs.conversation': 'Conversation',
      'settings.tabs.modelConfig': 'Model configuration',
      'settings.tabs.modelManagement': 'Model management',
      'settings.tabs.addModel': 'Add model',
      'settings.modelPicker.description':
        'Choose which Providers and models appear beside the conversation input.',
      'settings.modelPicker.loading': 'Loading model visibility...',
      'settings.modelPicker.failure': 'Model visibility could not be loaded.',
      'settings.modelPicker.empty': 'No configured Provider or custom chat model is available yet.',
      'settings.modelPicker.sourceSearch': 'Search Providers',
      'settings.modelPicker.modelSearch': 'Search models',
      'settings.modelPicker.noMatchingModels': 'No matching models',
      'settings.modelPicker.customModels': 'Custom models',
      'settings.modelPicker.credentialUnavailable':
        'The credential is unavailable. Delete it and add the Provider again.',
      'settings.modelPicker.credentialReason.missing':
        'The local credential was not found. Delete it and add the Provider again.',
      'settings.modelPicker.credentialReason.updateApiKey':
        'No local API key was found. Update the API key to continue.',
      'settings.modelPicker.credentialReason.connectionMissing':
        'The local connection is missing. Delete the Provider and add it again.',
      'settings.modelPicker.removeProvider': 'Delete Provider',
      'settings.modelPicker.removeProvider.confirm':
        'This will delete the provider configuration, credentials, and enabled models. You can add the provider again afterward.',
      'settings.modelPicker.deleteConfirm': 'Delete',
      'settings.modelPicker.removeProvider.failed': 'Provider deletion failed. Try again later.',
      'settings.modelPicker.modelsRemovedSyncFailed':
        'Models were deleted, but the list could not be updated. Reopen model management.',
      'settings.modelPicker.removeProvider.partialFailed':
        'Deleted {removed}/{total} models. The remaining deletion failed. Refresh before trying again.',
      'settings.modelPicker.runtimeUnavailable': 'Currently unavailable',
      'settings.modelPicker.imageGeneration': 'Image generation',
      'settings.tabs.about': 'About',
      'settings.tabs.webSearch': 'Web search',
      'settings.tabs.commandPermission': 'Command permissions',
      'settings.tabs.storageSpace': 'Storage',
      'settings.tabs.externalAgents':
        'External agents',
      'settings.agentSkill.loading':
        'Reading install status...',
      'settings.agentSkill.unavailable':
        'Install status is unavailable right now. Try again later.',
      'settings.agentSkill.retry':
        'Retry',
      'settings.agentSkill.prompt.title':
        'Use Linnya in external agents',
      'settings.agentSkill.prompt.description':
        'Send the prompt below to an external agent that can run commands on this computer (such as Claude Code or Codex). The agent will save the Linnya skill automatically, allowing it to work with Linnya.',
      'settings.agentSkill.prompt.copy':
        'Copy prompt',
      'settings.agentSkill.prompt.copied':
        'Copied',
      'settings.agentSkill.prompt.text':
        'I have Linnya installed and I want you to be able to use it.\n\nRun the command below and save everything it prints as a skill of your own named linnya. If you have no skills feature, save it as a persistent rule or memory. Follow it whenever I ask you to make something in Linnya.\n\n{command}',
      'settings.agentSkill.entryUnavailable':
        'This computer does not have the Linnya command entry yet, so the command above cannot run. The installed Linnya app creates it on startup; a source run does not.',
      'settings.agentSkill.install.title':
        'One-click install',
      'settings.agentSkill.install.description':
        'Installs directly into the skill directories of the agents below, with the same effect as sending the prompt. Updates appear here when Linnya is upgraded.',
      'settings.agentSkill.state.missing':
        'Not installed',
      'settings.agentSkill.state.notDetected':
        '{agent} was not found on this computer',
      'settings.agentSkill.state.current':
        'Installed',
      'settings.agentSkill.state.outdated':
        'Update available',
      'settings.agentSkill.state.modified':
        'Locally modified; Linnya will not overwrite it',
      'settings.agentSkill.action.install':
        'Install',
      'settings.agentSkill.action.update':
        'Update',
      'settings.agentSkill.installFailed':
        'Could not install into {agent}: {path} is not writable.',
      'settings.agentSkill.trust.title':
        'Before installing',
      'settings.agentSkill.trust.access':
        'An agent with this skill operates Linnya through the local linnya command. It can read and write content across all projects and run Linnya agents using your configured models.',
      'settings.agentSkill.trust.review':
        'Edits to document text appear as pending revisions to accept or reject individually. Edits to presentations take effect immediately and can be restored from version history.',
      'settings.agentSkill.trust.approval':
        'When a command it runs in Linnya needs approval, only you can approve it by default. You can change that under Command permissions.',
      'settings.agentSkill.trust.sameUser':
        'Any program running under your system account on this computer can invoke this command, and Linnya cannot distinguish between callers. Share it only with trusted agents.',
      'settings.tabs.skills': 'Skills',
      'settings.tabs.componentGallery': 'Settings component examples',
      'settings.commandPermission.title': 'Command permissions',
      'settings.commandPermission.loading': 'Loading command permissions...',
      'settings.commandPermission.unavailable': 'Command permission settings are unavailable.',
      'settings.commandPermission.status.saved':
        'Command permissions were updated and will apply to the next run.',
      'settings.commandPermission.status.revisionConflict':
        'These settings changed in another page. The latest settings are shown; select the permission again.',
      'settings.commandPermission.status.writeFailed':
        'The update failed. The previous settings were not changed. Try again.',
      'settings.commandPermission.status.saveFailed':
        'Command permission settings could not be updated.',
      'settings.commandPermission.confirmExpansion.standard.title': 'Enable standard permissions',
      'settings.commandPermission.confirmExpansion.standard.message':
        'Linnya will be able to run ordinary commands, access the internet, and create or edit files within allowed locations without asking for each action.\n\nLinnya will stop common high-risk commands for your approval, but it cannot identify every script or external tool behavior.\n\nThis includes, but is not limited to:',
      'settings.commandPermission.confirmExpansion.standard.messageWithoutWriteBoundary':
        'Linnya will be able to run ordinary commands, access the internet, and create or edit files without asking for each action. On this computer, standard permissions do not limit where commands can write: commands can change any file your account can change.\n\nLinnya will stop common high-risk commands for your approval, but it cannot identify every script or external tool behavior.\n\nThis includes, but is not limited to:',
      'settings.commandPermission.confirmExpansion.standard.files.title': 'Files and folders',
      'settings.commandPermission.confirmExpansion.standard.files.scope':
        'Read files and create or modify files within allowed locations',
      'settings.commandPermission.confirmExpansion.standard.files.scopeWithoutWriteBoundary':
        'Read files and create or modify any file your account can change',
      'settings.commandPermission.confirmExpansion.standard.files.riskyOperations':
        'Common upload, delete, cut, or move operations will require approval',
      'settings.commandPermission.confirmExpansion.standard.commands.title': 'Terminal commands',
      'settings.commandPermission.confirmExpansion.standard.commands.run':
        'Run commands, invoke software, and change some settings',
      'settings.commandPermission.confirmExpansion.standard.commands.network':
        'Access the internet, download files, and send data',
      'settings.commandPermission.confirmExpansion.standard.risk':
        'This may still cause sensitive data loss, disclosure, prompt injection, or other risks.',
      'settings.commandPermission.confirmExpansion.fullAccess.title': 'Enable full access',
      'settings.commandPermission.confirmExpansion.fullAccess.message':
        'Without asking for your permission, Linnya will be able to run any command on this computer, access the internet, and create or edit files.\n\nThis includes, but is not limited to:',
      'settings.commandPermission.confirmExpansion.fullAccess.files.title': 'Files and folders',
      'settings.commandPermission.confirmExpansion.fullAccess.files.operations':
        'Read, create, modify, upload, or delete files',
      'settings.commandPermission.confirmExpansion.fullAccess.commands.title': 'Terminal commands',
      'settings.commandPermission.confirmExpansion.fullAccess.commands.run':
        'Run commands, install software, and change system settings',
      'settings.commandPermission.confirmExpansion.fullAccess.commands.network':
        'Access the internet, download files, and send data',
      'settings.commandPermission.confirmExpansion.fullAccess.risk':
        'This can cause sensitive data loss, disclosure, prompt injection, or other risks.',
      'settings.commandPermission.confirmExpansion.internalData.title':
        'Allow plugin commands to access Linnya internal data',
      'settings.commandPermission.confirmExpansion.internalData.message':
        'Linnya plugin commands may access internal data as declared. This switch does not restrict other Shell programs from reading local files.',
      'settings.commandPermission.confirmExpansion.confirm': 'Accept risk and enable',
      'settings.commandPermission.confirmExpansion.cancel': 'Cancel',
      'settings.commandPermission.level.title': 'Permission level',
      'settings.commandPermission.reduction.title': 'Lower custom permission levels',
      'settings.commandPermission.reduction.message': '{count} conversations have a custom permission level higher than the new global setting “{level}”.\n\nYou can lower them to “{level}” as well; otherwise they continue running at their current level.',
      'settings.commandPermission.reduction.messageWithTasks': '{count} conversations and {taskCount} scheduled tasks have a custom permission level higher than the new global setting “{level}”.\n\nYou can lower them to “{level}” as well; otherwise they continue running at their current level.',
      'settings.commandPermission.reduction.messageTasksOnly': '{taskCount} scheduled tasks have a permission level higher than the new global setting “{level}”.\n\nYou can lower them to “{level}” as well; otherwise they continue running at their current level.',
      'settings.commandPermission.reduction.apply': 'Lower all to {level}',
      'settings.commandPermission.reduction.globalOnly': 'Change global setting only',
      'settings.commandPermission.reduction.partial': 'Lowered {count} conversations. The global setting could not be saved. Select the target level again to retry.',
      'settings.commandPermission.reduction.partialWithTasks': 'Lowered {count} conversations and {taskCount} scheduled tasks. The global setting could not be saved. Select the target level again to retry.',
      'settings.commandPermission.reduction.partialTasksOnly': 'Lowered {taskCount} scheduled tasks. The global setting could not be saved. Select the target level again to retry.',
      'settings.commandPermission.level.readOnly': 'Read only',
      'settings.commandPermission.level.readOnlyDescription':
        'Read access is allowed by default; other operations require approval.',
      'settings.commandPermission.level.standard': 'Standard',
      'settings.commandPermission.level.standardDescription':
        'Commands matching fixed high-risk rules require approval.',
      'settings.commandPermission.level.fullAccess': 'Full access',
      'settings.commandPermission.level.fullAccessDescription':
        'Automatically allow all commands, with substantially greater risk.',
      'settings.commandPermission.internalData.title': 'Linnya internal data',
      'settings.commandPermission.internalData.label':
        'Allow plugin commands to access Linnya internal data',
      'settings.commandPermission.internalData.description':
        'Controls data access by Linnya plugin commands only; it does not restrict other Shell programs from reading local files.',
      'settings.commandPermission.externalApproval.title': 'Command approval',
      'settings.commandPermission.externalApproval.label': 'Allow the command line to approve commands',
      'settings.commandPermission.externalApproval.description':
        'When off, external agents that operate Linnya through the linnya command line can only view and deny commands awaiting approval; you approve them in the conversation.',
      'settings.commandPermission.externalApproval.saved': 'Updated. This takes effect immediately.',
      'settings.commandPermission.confirmExpansion.externalApproval.title':
        'Allow the command line to approve commands',
      'settings.commandPermission.confirmExpansion.externalApproval.message':
        'Programs and external agents that connect to Linnya on this computer through the linnya command line will be able to approve commands for you, so a command may run before you see it. This takes effect immediately and can be turned off at any time.',
      'settings.storageSpace.title': 'Storage',
      'settings.storageSpace.loading': 'Reading storage usage...',
      'settings.storageSpace.unavailable':
        'Storage usage is temporarily unavailable. Try again later.',
      'settings.storageSpace.total': 'Total usage',
      'settings.storageSpace.categories': 'Usage by category',
      'settings.storageSpace.measuredAt': 'Measured at',
      'settings.storageSpace.actions.refresh': 'Refresh',
      'settings.storageSpace.actions.refreshing': 'Refreshing...',
      'settings.storageSpace.category.conversationWorkFiles': 'Conversation work files',
      'settings.storageSpace.category.workspace': 'Workspace files',
      'settings.storageSpace.category.attachments': 'Attachments',
      'settings.storageSpace.category.temporaryOutputs': 'Temporary command output',
      'settings.storageSpace.category.diagnosticLogs': 'Diagnostic logs',
      'settings.storageSpace.category.applicationData': 'Other application data',
      'settings.webSearch.engine.title': 'Search engine',
      'settings.webSearch.engine.experimental': 'Experimental',
      'settings.webSearch.engine.parallelFree.name': 'Parallel Free',
      'settings.webSearch.engine.parallelFree.description':
        'A free search API designed for AI, with no key required.',
      'settings.webSearch.engine.duckDuckGo.name': 'DuckDuckGo',
      'settings.webSearch.engine.duckDuckGo.description':
        'Free web search through an unofficial HTML endpoint.',
      'settings.webSearch.engine.searxng.name': 'SearXNG',
      'settings.webSearch.engine.searxng.description':
        'Connect to your self-hosted open-source metasearch service.',
      'settings.webSearch.engine.baiduQianfan.name': 'Baidu Qianfan',
      'settings.webSearch.engine.baiduQianfan.description':
        'Stronger Chinese search using your Baidu Qianfan API key.',
      'settings.webSearch.engine.serper.name': 'Serper',
      'settings.webSearch.engine.serper.description':
        'Google search results using your Serper API key.',
      'settings.webSearch.engine.jinaSearch.name': 'Jina Search',
      'settings.webSearch.engine.jinaSearch.description':
        'LLM-oriented search results and page summaries with a free allowance after signup.',
      'settings.webSearch.engine.tavily.name': 'Tavily',
      'settings.webSearch.engine.tavily.description':
        'A search API for AI agents with a free allowance after signup.',
      'settings.webSearch.engine.freeHint':
        'Free services may share rate limits. For heavier use, switch to a search service that uses an API key.',
      'settings.webSearch.apiKey.label': 'API key',
      'settings.webSearch.apiKey.placeholder': 'Enter API key',
      'settings.webSearch.apiKey.savedPlaceholder': 'Saved; leave blank to keep using it',
      'settings.webSearch.apiKey.savedDescription': 'Entering a new value replaces the saved key.',
      'settings.webSearch.apiKey.obtain': 'Get API key',
      'settings.webSearch.searxng.title': 'SearXNG service',
      'settings.webSearch.searxng.urlLabel': 'Service URL',
      'settings.webSearch.searxng.urlPlaceholder': 'https://search.example.com',
      'settings.webSearch.actions.save': 'Save',
      'settings.webSearch.actions.saving': 'Saving...',
      'settings.webSearch.actions.test': 'Test connection',
      'settings.webSearch.actions.testing': 'Testing...',
      'settings.webSearch.validation.apiKeyRequired': 'Enter an API key.',
      'settings.webSearch.validation.searxngUrlRequired': 'Enter the SearXNG service URL.',
      'settings.webSearch.status.saved': 'Web search settings saved.',
      'settings.webSearch.status.connectionOk': 'Connected in {tookMs} ms.',
      'settings.webRead.render.title': 'Web page parsing',
      'settings.webRead.render.label': 'Linnya default',
      'settings.webRead.reader.title': 'Third-party page parsing',
      'settings.webRead.reader.metaso.name': 'Metaso page parsing',
      'settings.webRead.reader.metaso.description': 'Use Metaso to parse web pages.',
      'settings.webRead.reader.jina.name': 'Jina page parsing',
      'settings.webRead.reader.jina.description': 'Use Jina to parse web pages.',
      'settings.webRead.credential.title': 'API credentials',
      'settings.webRead.apiKey.label': 'API key',
      'settings.webRead.apiKey.placeholder': 'Enter API key',
      'settings.webRead.apiKey.availablePlaceholder':
        'A credential is available; leave blank to keep using it',
      'settings.webRead.apiKey.savedDescription':
        "The key is saved on this device. A new value replaces this service's key.",
      'settings.webRead.apiKey.registryDescription':
        'An on-device credential is available for this service.',
      'settings.webRead.apiKey.obtain': 'Get API key',
      'settings.webRead.actions.save': 'Save',
      'settings.webRead.actions.saving': 'Saving...',
      'settings.webRead.actions.test': 'Test connection',
      'settings.webRead.actions.testing': 'Testing...',
      'settings.webRead.validation.apiKeyRequired': 'Enter an API key.',
      'settings.webRead.status.saved': 'Web page parsing settings saved.',
      'settings.webRead.status.connectionOk': 'Connected in {tookMs} ms.',
      'settings.appearance.theme.title': 'Theme',
      'settings.appearance.theme.label': 'Theme',
      'settings.appearance.theme.description':
        'System switches between light and dark with your system appearance.',
      'settings.appearance.theme.system': 'System',
      'settings.appearance.theme.light': 'Light',
      'settings.appearance.theme.moonBlue': 'Moon blue',
      'settings.appearance.theme.dark': 'Dark',
      'settings.appearance.fontSmoothing.title': 'Text rendering',
      'settings.appearance.fontSmoothing.label': 'Font smoothing',
      'settings.appearance.fontSmoothing.description':
        'Smooths text edges for finer strokes. Only visibly different on macOS. Turn it off to use the system default, which renders text slightly bolder.',
      'settings.appearance.language.title': 'Language',
      'settings.appearance.language.selectTitle': 'Choose language',
      'settings.appearance.language.description': 'Change the Linnya interface language.',
      'settings.appearance.language.zhCN': '简体中文',
      'settings.appearance.language.enUS': 'English',
      'settings.conversation.title': 'Conversation',
      'settings.conversation.automaticTitle.label': 'Automatically generate conversation titles',
      'settings.conversation.automaticTitle.description':
        'After the first message in a new conversation, generate a title with the conversation title auxiliary model.',
      'settings.conversation.revisions.title': 'Change review',
      'settings.conversation.revisions.description':
        'Agent edits to Markdown documents are applied directly. Ask an agent to restore an earlier version if needed. When off, changes are marked for your review first.',
      'settings.conversation.revisions.autoAccept': 'Automatically accept all AI changes',
      'settings.conversation.revisions.unavailable': 'Change review settings are currently unavailable.',
      'settings.conversation.revisions.saveFailed': 'Couldn’t save the change review setting. Your previous setting has been restored.',
      'settings.conversation.notifications.title': 'Notifications',
      'settings.conversation.notifications.label': 'Notify when your attention is needed',
      'settings.conversation.notifications.description':
        'Notify when a conversation pauses for command approval, a question, or a decision card awaiting your choice. Sends system notifications in the background and in-app notices while viewing elsewhere. Does not affect scheduled tasks’ own completion, failure, or pause notifications.',
      'settings.conversation.notifications.unavailable': 'Notification settings are currently unavailable.',
      'settings.conversation.notifications.saveFailed': 'Failed to save notification settings. Try again later.',
      'settings.modelGroups.system': 'System models',
      'settings.modelGroups.provider': 'Model providers',
      'settings.modelGroups.custom': 'Custom models',
      'settings.modelCapability.chat': 'Chat',
      'settings.modelCapability.imageInput': 'Supports vision',
      'settings.addModel.imageInput.description':
        'Declares that this model understands images. Image generation remains available when disabled.',
      'settings.addModel.quick.title': 'Choose a model provider',
      'settings.addModel.quick.description':
        'Choose a popular provider, or browse other providers.',
      'settings.addModel.quick.other': 'Other providers',
      'settings.addModel.quick.otherPlaceholder': 'Choose another provider',
      'settings.addModel.quick.otherSelectTitle': 'Choose another provider',
      'settings.addModel.quick.otherEmpty': 'No other providers are currently available.',
      'settings.addModel.quick.customApi': 'Custom API',
      'settings.addModel.quick.back': 'Back to provider choices',
      'settings.protocol.auto': 'Auto detect',
      'settings.protocol.googleGenerativeAi': 'Google Generative AI',
      'settings.modelConfig.selection.title': 'Model selection',
      'settings.modelConfig.primary.label': 'Primary model',
      'settings.modelConfig.primary.placeholder': 'Choose primary model',
      'settings.modelConfig.primary.selectTitle': 'Choose primary model',
      'settings.modelConfig.primary.description':
        'Used for answers, reasoning, and main content generation.',
      'settings.modelConfig.auxiliary.title': 'Auxiliary models',
      'settings.modelConfig.auxiliary.placeholder': 'Choose auxiliary model',
      'settings.modelConfig.auxiliary.selectTitle': 'Choose auxiliary model',
      'settings.modelConfig.auxiliary.default.primaryModel': 'Use primary model',
      'settings.modelConfig.auxiliary.documentSpecificHint':
        'Configure document-specific AI features in each plugin or document settings.',
      'settings.modelConfig.other.title': 'Other models',
      'settings.modelConfig.auxiliary.purposes.autocomplete.label': 'Autocomplete',
      'settings.modelConfig.auxiliary.purposes.autocomplete.description':
        'Used for instant editor continuation suggestions. The default model is specified by the auxiliary purpose registry.',
      'settings.modelConfig.auxiliary.purposes.translation.label': 'Translation',
      'settings.modelConfig.auxiliary.purposes.translation.description':
        'Used for text and audio transcript translation. The default model is specified by the auxiliary purpose registry.',
      'settings.modelConfig.auxiliary.purposes.audioSummary.label': 'Audio summary',
      'settings.modelConfig.auxiliary.purposes.audioSummary.description':
        'Used to summarize audio transcripts. "Use primary model" follows the current primary model.',
      'settings.modelConfig.auxiliary.purposes.writing.label': 'AI writing',
      'settings.modelConfig.auxiliary.purposes.writing.description':
        'Used for in-editor content generation. "Use primary model" follows the current primary model.',
      'settings.modelConfig.auxiliary.purposes.annotation.label': 'Annotation',
      'settings.modelConfig.auxiliary.purposes.annotation.description':
        'Used to generate follow-up content from annotations. "Use primary model" follows the current primary model.',
      'settings.modelConfig.auxiliary.purposes.review.label': 'Review',
      'settings.modelConfig.auxiliary.purposes.review.description':
        'Used for document review and suggestion generation. "Use primary model" follows the current primary model.',
      'settings.modelConfig.auxiliary.purposes.conversationTitle.label': 'Conversation title',
      'settings.modelConfig.auxiliary.purposes.conversationTitle.description':
        'Used to generate a title after the first message in a new conversation. Defaults to "Use primary model", which follows the current primary model.',
      'settings.modelConfig.auxiliary.purposes.knowledgeGraphExtraction.label':
        'Knowledge graph extraction',
      'settings.modelConfig.auxiliary.purposes.knowledgeGraphExtraction.description':
        'Used to build knowledge graphs once a knowledge base enables it: captured with each upload, and the current choice is also used for existing documents and re-parsed pages. There is no default; without a choice no graph is built.',
      'settings.modelConfig.imageGeneration.label': 'Image generation model',
      'settings.modelConfig.imageGeneration.placeholder': 'Choose image generation model',
      'settings.modelConfig.imageGeneration.selectTitle': 'Choose image generation model',
      'settings.modelConfig.imageGeneration.description':
        'Used to generate images from text prompts.',
      'settings.modelConfig.embedding.label': 'Knowledge base embedding model',
      'settings.modelConfig.embedding.placeholder': 'Choose knowledge base embedding model',
      'settings.modelConfig.embedding.selectTitle': 'Choose knowledge base embedding model',
      'settings.modelConfig.embedding.description':
        'Used to vectorize new documents and run semantic search. Existing indexes keep using the embedding model they were built with.',
      'settings.modelConfig.embedding.changeConfirm.title': 'Change knowledge base embedding model',
      'settings.modelConfig.embedding.changeConfirm.message':
        '{count} knowledge base(s) already have indexes built with another embedding model. After switching, they need their search indexes rebuilt while preserving source documents before search can continue. Affected: {names}',
      'settings.modelConfig.embedding.changeConfirm.confirm': 'Continue',
      'settings.modelConfig.embedding.changeConfirm.cancel': 'Cancel',
      'settings.modelConfig.rerank.label': 'Knowledge base rerank model',
      'settings.modelConfig.rerank.placeholder': 'Choose knowledge base rerank model',
      'settings.modelConfig.rerank.selectTitle': 'Choose knowledge base rerank model',
      'settings.modelConfig.rerank.description': 'Used to rerank knowledge base search results.',
      'settings.modelConfig.pdfOcr.label': 'PDF OCR model',
      'settings.modelConfig.pdfOcr.placeholder': 'Choose PDF OCR model',
      'settings.modelConfig.pdfOcr.selectTitle': 'Choose PDF OCR model',
      'settings.modelConfig.pdfOcr.description':
        'Used to parse scanned pages and complex-layout PDFs.',
      'settings.modelConfig.imageVision.label': 'Image vision model',
      'settings.modelConfig.imageVision.placeholder': 'Choose image vision model',
      'settings.modelConfig.imageVision.selectTitle': 'Choose image vision model',
      'settings.modelConfig.imageVision.description': 'Used to recognize and describe image files.',
      'settings.modelConfig.transcription.label': 'Speech recognition model',
      'settings.modelConfig.transcription.placeholder': 'Choose speech recognition model',
      'settings.modelConfig.transcription.selectTitle': 'Choose speech recognition model',
      'settings.modelConfig.transcription.description': 'Used to convert audio into text.',
      'settings.modelConfig.error.fetchFailed': 'Failed to fetch model list',
      'settings.modelConfig.error.deleteFailed': 'Failed to delete model',
      'settings.modelConfig.error.updateFailed': 'Failed to update model',
      'settings.addModel.provider.title': 'Provider',
      'settings.addModel.provider.label': 'Provider',
      'settings.addModel.provider.description':
        'Choose a Provider. Only the fields required for that connection are shown below.',
      'settings.addModel.provider.selectTitle': 'Choose a Provider',
      'settings.addModel.provider.customOption': 'Custom Provider',
      'settings.addModel.connection.label': 'Connection',
      'settings.addModel.connection.description':
        'Each connection uses its own endpoint, credentials, and quota.',
      'settings.addModel.connection.placeholder': 'Choose a connection',
      'settings.addModel.connection.selectTitle': 'Choose a connection',
      'settings.addModel.account.label': 'Account',
      'settings.addModel.account.description':
        'Sign in through your browser. Linnya never reads or stores your account password.',
      'settings.addModel.account.loading': 'Checking sign-in status...',
      'settings.addModel.account.connect': 'Sign in with {provider}',
      'settings.addModel.account.connecting': 'Waiting for browser authorization...',
      'settings.addModel.account.connected': 'Connected to {provider}',
      'settings.addModel.account.disconnect': 'Sign out',
      'settings.addModel.modelName.label': 'Model name',
      'settings.addModel.api.modelName.placeholder': 'Example: deepseek-chat',
      'settings.addModel.api.modelName.description': 'The original model name used for API calls.',
      'settings.addModel.displayName.label': 'Display name (optional)',
      'settings.addModel.displayName.placeholder': 'Use model name by default',
      'settings.addModel.displayName.description':
        'Custom name shown in the app. Leave blank to use the model name.',
      'settings.addModel.apiKey.label': 'API key',
      'settings.addModel.apiKey.providerDescription':
        'Connects up to three recent models, preferring stable releases. Enable others in Model Management.',
      'settings.addModel.apiKey.obtain': 'Get an API key for this connection',
      'settings.addModel.apiKey.placeholder': 'Enter API key',
      'settings.addModel.apiKey.optionalReuseDescription':
        'Required for the first setup; leave blank to reuse an existing credential for the same API URL and format.',
      'settings.addModel.apiUrl.label': 'API URL',
      'settings.addModel.apiUrl.placeholder': 'Example: https://api.openai.com/v1',
      'settings.addModel.apiUrl.descriptionLine1':
        'Enter the version root path only, such as /v1. Do not include /chat/completions or /responses.',
      'settings.addModel.apiUrl.descriptionLine2':
        'Choose the API format documented by the service. Most OpenAI-compatible services use Chat Completions.',
      'settings.addModel.compatibility.label': 'API format',
      'settings.addModel.compatibility.selectTitle': 'Choose a compatible format',
      'settings.addModel.compatibility.description':
        'Choose the format documented by the custom API. Linnya owns the internal SDK routing.',
      'settings.addModel.compatibility.openaiCompatible': 'OpenAI compatible',
      'settings.addModel.compatibility.openaiResponses': 'OpenAI Responses',
      'settings.addModel.compatibility.anthropicCompatible': 'Anthropic compatible',
      'settings.addModel.submit.add': 'Add',
      'settings.addModel.submit.adding': 'Adding...',
      'settings.addModel.submit.success': 'Added',
      'settings.addModel.error.apiUrlInvalid': 'Enter a valid API URL.',
      'settings.addModel.ollama.url.label': 'Local URL',
      'settings.addModel.ollama.url.description':
        'The Ollama service address. Make sure Ollama is running.',
      'settings.addModel.ollama.model.placeholder': 'Choose a model',
      'settings.addModel.ollama.model.selectTitle': 'Choose Ollama model',
      'settings.addModel.ollama.refreshTitle': 'Refresh model list',
      'settings.addModel.ollama.savedSyncFailed':
        'The model was saved, but the local model catalog did not sync. Select Retry sync below.',
      'settings.addModel.ollama.retrySync': 'Retry sync',
      'settings.addModel.discover.button': 'Fetch available models',
      'settings.addModel.discover.fetching': 'Fetching...',
      'settings.addModel.discover.empty': 'No available models found',
      'settings.addModel.discover.success': 'Fetched {count} models',
      'settings.addModel.customProvider.label': 'Provider group',
      'settings.addModel.customProvider.placeholder': 'e.g. linnya.com',
      'settings.addModel.customProvider.description':
        'Provider group for the models, extracted from URL by default.',
      'settings.addModel.discoveredModels.title': 'Discovered Models ({count})',
      'settings.addModel.discoveredModels.enableAll': 'Enable all',
      'settings.modelPicker.refreshModels': 'Discover new models',
      'settings.modelPicker.synchronizeModels': 'Sync model list',
      'settings.modelPicker.refreshedSyncFailed':
        'Models for {source} were refreshed, but the lists could not be synchronized. Reopen model management.',
      'settings.modelPicker.customProviders': 'Custom Providers',
      'settings.modelPicker.editProvider': 'Edit provider',
      'settings.modelPicker.editCustomProvider.title': 'Edit custom provider',
      'settings.modelPicker.editCustomProvider.description':
        'Changes apply to every model under this provider.',
      'settings.modelPicker.editCustomProvider.apiKeyHint':
        'Leave blank to keep the current API key. A new key replaces only the key used by this provider.',
      'settings.modelPicker.editCustomProvider.apiKeyPlaceholder':
        'Leave blank to keep the current key',
      'settings.modelPicker.editCustomProvider.failed':
        'Saving provider settings failed. Try again later.',
      'settings.modelPicker.removeCustomProvider.title': 'Delete custom provider',
      'settings.modelPicker.removeCustomProvider.confirm':
        'This will delete the custom provider "{providerName}" and its {count} models, along with API keys used only by them. This action cannot be undone.',
      'settings.modelPicker.replaceApiKey': 'Update API key',
      'settings.modelPicker.invalid.title': 'Invalid configuration ({count})',
      'settings.modelPicker.invalid.sourceCount': '{count} invalid',
      'settings.modelPicker.invalid.flag': 'Invalid',
      'settings.modelPicker.invalid.description.repairable':
        'These did not pass the startup check, so they are disabled and cannot be selected in conversations. Refreshing rebuilds them from the latest {providerName} model definitions, or you can delete them.',
      'settings.modelPicker.invalid.description.disabled':
        'These did not pass the startup check, so they are disabled and cannot be selected in conversations.',
      'settings.modelPicker.invalid.description.removeOnly':
        'These did not pass the startup check, so they are disabled and cannot be selected in conversations. Delete them and add them again.',
      'settings.modelPicker.invalid.repair': 'Refresh to repair',
      'settings.modelPicker.invalid.remove': 'Delete {modelName}',
      'settings.modelPicker.invalid.reason.multiple_routes':
        'Left by an older version; it declares more than one way to call the model',
      'settings.modelPicker.invalid.reason.route_endpoint_mismatch':
        'Its call settings do not match the connection it uses',
      'settings.modelPicker.invalid.reason.endpoint_missing':
        'The connection it uses cannot be found',
      'settings.modelPicker.invalid.reason.invalid_route':
        'Its call settings are missing or malformed',
      'settings.modelPicker.invalid.reason.credential_declaration':
        'Uses a legacy API key format that is no longer supported',
      'settings.modelPicker.invalid.reason.invalid_structure':
        'This configuration entry is malformed',
      'settings.modelPicker.invalid.reason.unexpected': 'Checking this configuration failed',
      'settings.modelPicker.unassigned.group': 'Other',
      'settings.modelPicker.unassigned.title': 'Unassigned configurations',
      'settings.modelPicker.unassigned.description':
        'The provider these belonged to was deleted, but their configuration, connection and API key are still on this device. Deleting them removes all of these.',
      'settings.modelPicker.removeProvider.invalidSection':
        '{count} invalid models will also be deleted, including their configuration and connection',
      'settings.modelPicker.removeCustomProvider.invalidSection':
        '{count} invalid models will also be deleted, including their configuration, connection and API key',
      'settings.modelPicker.replaceApiKey.title': 'Update API key for {providerName}',
      'settings.modelPicker.replaceApiKey.description':
        'The new key replaces the key saved for this provider. Enabled models, visibility, and purpose bindings stay unchanged.',
      'settings.modelPicker.replaceApiKey.failed': 'Updating the API key failed. Try again later.',
      'settings.modelPicker.dialog.cancel': 'Cancel',
      'settings.modelPicker.dialog.save': 'Save',
      'settings.modelPicker.dialog.saving': 'Saving...',
      'settings.addModel.ollama.model.description':
        'Fetch installed Ollama models. Only chat models can be added.',
      'settings.addModel.ollama.loading': 'Loading...',
      'settings.addModel.ollama.empty': 'Refresh first or check the URL',
      'settings.addModel.ollama.urlRequired': 'Enter the Ollama service URL.',
      'settings.addModel.ollama.noModels':
        'Connected to Ollama, but no downloaded models were found.\nMake sure you have downloaded one with `ollama pull <model_name>`.',
      'settings.addModel.ollama.connectionFailed':
        'Could not connect to the specified Ollama service address.\nCheck that the service is running and the URL is correct.',
      'settings.addModel.ollama.connectionTarget': '\nTarget: ({target}).',
      'settings.addModel.ollama.timeout':
        'Connection to the Ollama service timed out.\nCheck that the service is running and the network is reachable.',
      'settings.addModel.ollama.statusFailed':
        'Could not fetch the model list from Ollama.\nCheck the Ollama service status and logs.',
      'settings.addModel.ollama.statusCode': ' (status code: {statusCode})  ',
      'settings.addModel.ollama.unknownRefreshError':
        'An unknown error occurred while fetching the Ollama model list.',
      'settings.addModel.error.unknown': 'An unknown error occurred',
      'settings.addModel.discoveredModels.disableAll': 'Disable all',
      'settings.addModel.discover.failed':
        'Could not load models. Check the connection and try again.',
      'settings.addModel.error.invalidDiscoveredModels':
        'Invalid model configuration. Fetch the model list again.',
      'settings.addModel.savedSyncFailed':
        'Models were saved, but the list could not be updated. Refresh it in model management.',
      'settings.modelPicker.removedSyncFailed':
        'The group was deleted, but the list could not be updated. Reopen model management.',
      'settings.addModel.error.modelNameRequired': 'Model name is required.',
      'settings.addModel.error.apiKeyRequired': 'API key is required.',
      'settings.addModel.error.providerGroupRequired': 'Provider group is required.',
      'settings.addModel.error.modelIdRequired': 'Model ID is required.',
      'settings.addModel.error.imageSizesInvalid':
        'Separate image sizes with commas and leave no empty entries.',
      'settings.addModel.capability.error.invalidConfiguration': 'Check the model configuration.',
      'settings.addModel.capability.testCancelled': 'Test cancelled',
      'settings.addModel.capability.testCancelledKept': 'Test cancelled. Your form is unchanged.',
      'settings.addModel.capability.callFailed': 'The call did not finish. Check the connection and try again.',
      'settings.addModel.capability.added': 'Model added. Choose its purpose in Model configuration.',
      'settings.addModel.error.providerRequired': 'Choose a Provider.',
      'settings.addModel.error.ollamaModelRequired': 'Choose a model name.',
      'settings.modelCapacity.contextWindow.label': 'Context window',
      'settings.modelCapacity.contextWindow.placeholder': 'Example: 128000',
      'settings.modelCapacity.contextWindow.description':
        'Maximum token capacity available to one request. Use the limit for the current provider and model version.',
      'settings.modelCapacity.maxOutput.label': 'Max output',
      'settings.modelCapacity.maxOutput.placeholder': 'Example: 16384',
      'settings.modelCapacity.maxOutput.description':
        'Maximum tokens the model may generate in one response, including reasoning tokens counted as output by the provider.',
      'settings.modelCapacity.validation.positiveIntegers':
        'Context window and max output must be positive integers.',
      'settings.modelDetails.title': 'Model details',
      'settings.modelDetails.displayName.label': 'Display name',
      'settings.modelDetails.displayName.placeholder': 'Enter display name (required)',
      'settings.modelDetails.modelName.label': 'Model name',
      'settings.modelDetails.modelName.placeholder': 'Example: gpt-4o',
      'settings.modelDetails.apiKey.label': 'API key',
      'settings.modelDetails.apiAddress.label': 'API address',
      'settings.modelDetails.apiAddress.placeholder': 'Example: https://api.example.com/v1',
      'settings.modelDetails.protocol.label': 'API format',
      'settings.modelDetails.protocol.selectTitle': 'Choose API format',
      'settings.modelDetails.delete': 'Delete model',
      'settings.modelDetails.deleteConfirm': 'Delete',
      'settings.modelDetails.save': 'Save and close',
      'settings.modelDetails.saving': 'Saving...',
      'settings.modelDetails.confirmDelete': 'This will permanently delete model "{modelName}". This action cannot be undone.',
      'settings.modelDetails.scheduledTasksUseModel': '{count} scheduled tasks use this model. After it is deleted, their next run is recorded as failed and you are notified; they do not switch to another model.',
      'settings.modelDetails.deleteFailed': 'Failed to delete model',
      'settings.modelDetails.displayNameRequired': 'Display name is required.',
      'settings.modelDetails.modelNameRequired': 'Model name is required.',
      'settings.modelDetails.apiAddressRequired': 'API address is required.',
      'settings.modelDetails.inferenceRouteMissing':
        'This model has no explicit inference route. Delete it and add it again.',
      'settings.modelDetails.updateFailed': 'Failed to update model',
      'settings.about.release.title': 'Linnya v{version}',
      'settings.about.release.note.scheduledTasks':
        'New scheduled tasks start a conversation for the Agent on schedule. Results are saved in the project and marked unread.',
      'settings.about.release.note.pluginStore':
        'The free-form canvas is bundled and enabled. The plugin store is open: install, update, uninstall and reinstall official plugins remotely.',
      'settings.about.release.note.knowledgePlugin':
        'The knowledge base is now an official plugin installed when needed. Existing knowledge bases are taken over on upgrade and stay searchable.',
      'settings.about.release.note.documentTabs':
        'Documents open in tabs and the Markdown toolbar moves to the bottom. A new color scheme, and the sidebar shows each conversation\'s run state.',
      'settings.about.release.note.conversationControls':
        'Set command permissions per conversation, and keep sending messages while the Agent runs; they arrive at its next step.',
      'settings.about.release.note.customModels':
        'Add custom embedding, reranking, OCR and image generation models. Background failures now come with steps you can take.',
      'settings.about.release.note.modelSetup':
        'Configure your own online models and API credentials. Linnya Cloud model services are currently unavailable.',
      'settings.about.contact.title': 'Contact us',
      'settings.about.contact.intro':
        'The product is still in beta, and both features and experience will continue to improve.',
      'settings.about.contact.feedbackGuidance':
        'If you encounter bugs, lag, crashes, or have suggestions, please send feedback. Reproduction steps, screenshots or recordings, and your system version help us locate issues faster.',
      'settings.about.contact.emailLabel': 'Feedback email',
      'settings.about.contact.websiteLabel': 'Website',
      'settings.about.contact.tutorialLabel': 'Tutorials',
      'settings.about.contact.labelSeparator': ': ',
    },
  },
};
