# Renderer 表面投影规则

本目录只放表面级纯规则。菜单动作由 createCanvasPageCommands 连接现有表面能力，卡片、连线及布局业务仍在各 feature。

canvasSelectionToolbarStyle 将世界选区投到屏幕：浮条位于上方10px；与顶部胶囊不足8px时改到选区下方10px，不通过向内钳位遮住卡片。默认尺寸对应现有工具栏CSS，调用方可传实测 toolbarHeight/capsuleBottom；缩放只影响选区，不改变屏幕间距。

canvasMenuActions 复用 renderer-ui 正式 children 子菜单合同。canvasColorMenuOptions 是卡片菜单/浮条的同源颜色标签，菜单值为 color:<颜色>，color字段供浮条转换为正式CanvasColor。连线颜色仍由 connections owner 的独立菜单解析；颜色动作不绕开表面正式用户提交。所选自动排布和空白自动排布共用现有 arrange，选择范围由表面读取当前选择决定。

readCanvasChrome 把 Renderer UI 主题 token 解析成画布内的界面色（选中、底色、墨色）。复杂画布打开一次要调用三百多次，每次都插探针元素会反复强制计算样式，所以根元素属性不变时直接返回上次结果。缓存键是根元素的全部属性，与 installCanvasDisplayProjection 观察外观变化的范围一致；主题若改为在根元素以外切换，这里和那边要一起改，否则画布会沿用旧颜色。

浏览器已经算成不透明 sRGB 的颜色直接由 Color Core 读取通道，避免首次打开为取色启动 2D 绘图。半透明色和其他色彩空间仍经 1×1 画布读取，保留浏览器的像素舍入和色域转换。
