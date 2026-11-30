# 内置灵感

`ppt_direction` 发给 Agent 的灵感。每个灵感是一整套可以照用的视觉系统：Agent 照用颜色、字体和版面骨架，
按本稿内容挑页型、换成真实内容。发放规则与声明合同见
[designDirection README](../../src/shared/designDirection/README.md)。

这里的文件运行时由 `src/backend/features/designInspirations` 读取，不打进 backend 入口包；
读不到或元数据不合法时 `ppt_direction` 直接报错，不悄悄改发手法卡。

## 一个灵感一个目录

目录名就是灵感编号（小写字母、数字和连字符），里面三个文件：

| 文件 | 内容 |
|---|---|
| `inspiration.json` | 元数据：编号、版本、名称、一句话、家族、适配场景与权重、大胆度、用图多少、强调色来源、封面写法。字段口径见 `src/shared/designDirection/definitions/inspirationContract.ts`。 |
| `inspiration.md` | 给 Agent 的说明，原样交出。现有灵感的结构：什么时候用、视觉系统（照用）、可变项（强调色从照片取时）、页型、样张没有的页怎么做、不要做、素材准备、写进 deck.js。 |
| `sample.js` | 能直接编译的占位样张。顶部是 `direction` 对象（`drawId: "sample"`），颜色和字体都从样张的常量取；占位文字写成〈…〉并在行尾注明长度，占位图片写成 `REPLACE`。 |

`inspiration.json` 的每种封面写法对应样张里的一页（`slideKey`），第一种是默认写法。

## 新增或修改

- 原创：可以从现实里的版面体裁（展厅、报纸、图录、实验记录）学结构，但不照搬任何具体作品的版面、插图、
  装饰、标志或文字，也不仿真实公司或机构的品牌。
- 封面写法都用图片（照片、实物或画作），只有基本不用照片（`imageUse: "none"`）的灵感可以做纯文字封面。
- 样张不带图片素材，只放占位；需要的装饰图形用代码画。
- 说明与样张合计控制在约 8–10k token：每份稿子发一次，整份进 Agent 上下文。多一页样张约多 1k token。
- 说明、样张或元数据改动后，`version` 加 1。
- 改完运行 `src/backend/__tests__/builtinInspirations.test.ts`：样张要按 Agent 的写稿链路建稿成功，没有阻断级问题，
  字号不低于阅读方式下限，方向声明与元数据一致且全稿贯彻，每种封面写法都能在样张里找到。
  版式好坏不靠测试，造灵感时渲染出来看。
