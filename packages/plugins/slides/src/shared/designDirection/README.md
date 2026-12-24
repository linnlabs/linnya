# designDirection

新建整稿时由程序发出的视觉方向：灵感与手法卡、发放规则、给 Agent 的说明，以及 deck.js 声明回来的
`theme.direction` 合同。它解决的是“同一题目、不同用户做出的稿子长得一样”：用哪套视觉系统由程序按权重随机给出，
不由 Agent 挑，多样性才不会在最后一步塌缩成最稳妥的那个。

发出的东西有两种：

- **灵感**（优先）：一整套可以照用的视觉系统，由说明、能运行的占位样张和元数据组成。颜色、字体和版面骨架
  照用，Agent 只按内容挑页型、换成真实内容。程序只读元数据，说明和样张原样交给 Agent。
- **手法卡**（过渡期）：只讲方法（手法、配色逻辑、色相、字体与图片策略、封面构图、内容母题），具体颜色值、
  字体、构图由 Agent 按内容决定。场景还没有合适的灵感时才发；每类场景都有至少两个灵感后删除这条路。

用户界面上这一步叫“寻找灵感”，发出灵感时显示“发现灵感 · 名称”和一句话；方向如何产生不对用户展示。

## 结构

```text
designDirection/
├── definitions/
│   ├── coverComposition.ts        # 封面构图编号（不进 build Worker）
│   ├── directionOptions.ts        # 场景与大胆度选项，供启动期工具登记和正式校验共用
│   ├── directionContract.ts       # 场景、大胆度、各轴 id、手法卡类型、发放请求与 theme.direction 声明 schema
│   ├── directionToolContract.ts   # ppt_direction 参数、轻量 data（灵感 / 手法卡两种）与结果 schema
│   └── inspirationContract.ts     # 灵感元数据：适配场景、大胆度、用图多少、强调色来源、封面写法
├── pool/
│   ├── techniqueCards.ts          # 手法卡（按 8 个家族）：借用的体裁、适用场景权重、兼容的轴、贯彻办法与常见失败
│   └── axes.ts                    # 配色逻辑、字体策略、图片策略、封面构图、12 档色相；同质化吸引子与大胆度权重
├── functions/
│   ├── drawInspiration.ts         # 发灵感：场景 × 大胆度 × 本机历史降权，另备不同家族的两个，选封面写法
│   ├── formatInspirationForAgent.ts # 给 Agent 的灵感：用法、声明怎么写，再附说明与样张原文
│   ├── drawDirection.ts           # 发手法卡：场景 × 大胆度 × 本机历史降权 × 吸引子降权，批内去重
│   ├── buildDirectionHistory.ts   # 最近用过的方向 → 灵感、封面写法、卡片与色相历史
│   ├── formatDirectionDraw.ts     # 给 Agent 的方向说明（不出现“签”“抽取”）
│   └── resolveDeckDirection.ts    # 只有生成稿把 theme.direction 交给 inspect
└── __tests__/
```

## 规则

- 方向只决定“用什么方法表达”。内容要求、数据核对、字号下限与 Skill 的手艺底线不变。
- 发放是可复现的：同一 `seed`、同一历史得到同一方向。正常调用不传 `seed`，由工具随机生成；provider
  参数目录不暴露 `seed`，只有基准与 CLI 直接调用时使用。
- 先发灵感，场景里没有可发的灵感时才发手法卡。Agent 带理由退回的编号（`rejected[].id`）本次不再发出。
- 灵感的权重：
  - 场景权重（0 不进入该场景）乘以大胆度权重，与手法卡同一张表；
  - 本机最近 5 份用过的灵感乘 0.15，6–15 份乘 0.5；
  - 用图：传了 `requireImages` 时不发基本不用照片（`imageUse: none`）的灵感；没传时也不发以照片为主
    （`heavy`）的灵感，免得一份以数据和图表为主的汇报被推去找一整套照片；
  - 封面写法：同一灵感最近 3 份用过的写法乘 0.3；
  - 另备最多两个备选，与推荐及彼此分属不同家族；灵感少的场景可能不足两个。
- 灵感的说明、样张或元数据改动后递增它的 `version`；稿子记下编号与版本，基准按版本对账。
- 手法卡的权重：
  - 卡片按场景权重（0 不进入该场景）乘以大胆度权重；
  - 本机最近 5 份用过的卡片乘 0.15，6–15 份乘 0.5；
  - 色相按场景适配：商务（投研、汇报）不发梅紫、胭脂，紫色乘 0.3；学术的梅紫、胭脂乘 0.3；
  - 湖蓝/靛蓝色相乘 0.35，染纸底配墨色乘 0.5，最近 3 份用过的色相乘 0.4；
  - 封面构图（标题与主体的位置）：左题右图乘 0.25；图片策略基本无图时不发多格拼贴；
  - 母题越常见越不容易被选中（`(1 − typicality)² + 0.05`）。
- 一次发多个方向时，任意两个至少在家族、配色逻辑、图片策略中两项不同。
- Agent 传 `requireImages`（用户要求配图，或内容离不开图片）时，不发“只用图解”“以字为画”，也不发只有这两种图片策略的卡。
- “生成插画”只在明确有生图模型时进入；当前工具上下文拿不到这项能力，第 1 期一律不发。
- 12 档主色相的分界是 OKLCH，与 color-core 的色相名一致；给 Agent 的是名称和参考色，不写度数（模型会按 HSL 理解度数）；参考色每档有深、中、浅三个，按稿随机给一个。主色相对面 150°–210° 覆盖过半的档写进说明，本稿不用，inspect 按 accents 第一个颜色检查。
- 卡片、轴或权重变化时递增 `DIRECTION_POOL_VERSION`，基准按版本对账。

## 与其他模块的关系

- `backend/tools/PptDirectionTool.ts` 调用 `drawDirections`，本机历史来自
  `PresentationRepository.listRecentDirectionUses`（按新建时间读最近文稿 `deck_spec_json` 里的
  `theme.direction`，走 `presentation_documents.created_at` 索引，不扫行内 PPTX）。历史读取失败按无历史
  处理，不阻断建稿。
- 内置灵感的正文在插件资源 `resources/inspirations/<id>/`（格式与要求见该目录 README），由
  `backend/features/designInspirations` 运行时读取并校验；不打进 backend 入口包。样张本身的质量由
  `backend/__tests__/builtinInspirations.test.ts` 按 Agent 的写稿链路建稿、inspect 来守。
- deck.js 在 `compose({ theme: { direction } })` 声明方向：`drawId` 加上 `inspiration: { id, version, cover }`
  或 `cardId` 二者之一；`styleParsers` 用 `DirectionDeclarationSchema` 严格校验，存入 `ThemeSpec.direction`，
  不写入 PPTX。配色固定的灵感写 `imagePalette: { source: "inspiration" }`，排除色相检查对它不适用。
- inspect 用 `resolveDeckDirection` 取得声明，交给 quality 的方向贯彻检查
  （`direction_background_off`、`direction_font_undeclared`、`direction_color_off_palette`、
  `direction_color_excluded_hue`、`direction_image_palette_missing`），
  见 [quality README](../../backend/engine/quality/README.md)。
- 依赖方向：本目录只依赖 `zod`，不依赖 backend、renderer 或 Core。
