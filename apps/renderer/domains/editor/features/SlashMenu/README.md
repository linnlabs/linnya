未来可能的slashmenu的相关定义
src/
└── renderer/
    ├── components/
    │   └── SlashMenu/
    │       ├── SlashMenuView.vue          # 主视图组件
    │       ├── SlashMenuItem.vue          # 单个菜单项组件
    │       ├── SlashMenuGroup.vue         # 菜单分组组件
    │       ├── SlashMenuSearch.vue        # 搜索输入组件
    │       └── SlashMenuHint.vue          # 键盘快捷键提示组件
    │
    ├── extensions/
    │   └── slashMenu/
    │       ├── index.js                   # 扩展主入口
    │       ├── SlashMenuExtension.js      # Tiptap扩展主类
    │       ├── SlashMenuPlugin.js         # ProseMirror插件
    │       │
    │       ├── items/                     # 菜单项定义目录
    │       │   ├── index.js               # 统一导出
    │       │   ├── BaseItems.js           # 基础块项目(段落、标题)
    │       │   ├── ListItems.js           # 列表相关项目
    │       │   ├── MediaItems.js          # 媒体相关项目
    │       │   ├── AIItems.js             # AI功能相关项目
    │       │   └── CustomItems.js         # 用户自定义项目
    │       │
    │       ├── providers/                 # 菜单数据提供者
    │       │   ├── index.js               # 统一导出
    │       │   ├── BasicProvider.js       # 基础类型提供者
    │       │   ├── ConversionProvider.js  # 与menubar转换功能整合
    │       │   └── AIProvider.js          # AI功能提供者
    │       │
    │       ├── utils/                     # 工具函数
    │       │   ├── MenuPosition.js        # 菜单位置计算
    │       │   ├── KeyboardNavigation.js  # 键盘导航逻辑
    │       │   ├── SearchFilter.js        # 搜索过滤器
    │       │   └── IconRegistry.js        # 图标注册
    │       │
    │       ├── commands/                  # 菜单命令
    │       │   ├── index.js               # 统一导出
    │       │   ├── BlockCommands.js       # 块操作命令
    │       │   ├── AICommands.js          # AI相关命令
    │       │   └── IntegrationCommands.js # 与其他功能集成的命令
    │       │
    │       └── types/                     # 类型定义
    │           └── SlashMenuTypes.js      # 菜单类型定义
    │
    └── hooks/
        └── useSlashMenu.js                # 组合式API，提供菜单状态和方法
    
└── assets/
    └── styles/
        └── components/
            └── slashMenu/
                ├── SlashMenu.css          # 主菜单样式 
                ├── SlashMenuItem.css      # 菜单项样式
                ├── SlashMenuGroup.css     # 分组样式
                ├── SlashMenuSearch.css    # 搜索框样式
                └── animations.css         # 动画效果样式

## 搜索与别名（当前实现）

[条目清单](./definitions/slashMenuItems.js)与它引入的[图表条目](../../blocks/ChartBlock/menu/chartSlashItems.ts)负责提供中文名称和同义词。补充“数学”“文献”等搜索入口只改条目的 `aliases`，拼音由中文推导，不另存全拼或首字母。

[匹配函数](./functions/matchSlashMenuItem.ts)把菜单里看得见的标题和快捷符号、看不见的标识和别名分开交给 Renderer UI 的[文本搜索](../../../../../../packages/renderer-ui/docs/usage-guide.md#文本搜索)。标识和别名只按词首命中，单个字母只看标题和它的拼音。短命令允许跳字，例如“cblk”找到代码块。匹配只决定条目是否出现，分组和顺序仍由斜杠扩展控制。

## 定位与动效（当前实现）

斜杠菜单、@ 文档引用菜单和文献引用（`[@`、`[^`、`\cite`）的小菜单与对话输入框的 @ 引用共用 [`shared/suggestion-popup`](../../../../shared/suggestion-popup/README.md) 的 `SuggestionPopup`：
以光标矩形为虚拟锚点，经 renderer-ui 的 `useAnchoredPosition` 定位（下方优先、离光标 6px、放不下翻上方、跟随滚动）。定位样式带着按实际落点算出的
`--linnya-popup-*` 动效变量，继承给菜单里的 `CustomSelect`，进场由它自带的 `DropdownTransition` 从贴着光标的那个角长出来；调用方不再传展开方向。不再使用 tippy，也不在菜单外层另写动画。
编辑器三种菜单共同的宽度、列表高度和没有匹配时的提示外观在 `styles/components/SuggestionPopup.css`。

挂载、筛选期间保持候选、没有匹配时放行回车、按 Esc 或点别处关闭都来自同一目录的 `createSuggestionPopupRenderer`，规则见其 README；这里只另外负责菜单打开期间不让所在的块被渲染虚拟化回收。
