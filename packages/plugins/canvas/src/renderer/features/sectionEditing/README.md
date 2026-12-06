# 分区标题编辑与归类

`createCanvasSectionEditing` 拥有分区标题的行内编辑：`begin(id)` 打开标题输入框，`save(value)` 用正式用户提交改 `title`，`cancel()` 放弃。`group(ids)` 把选中的卡放进新分区（菜单“放进新分区”与 ⌘G）：一次提交 `addSection` 并带 members，随后选中新分区并开始命名。已在分区内的卡会换到新分区；选区里的分区与锁定卡不放进去。 `create(point)` 在空白处新建一个不带成员的分区（空白处右键菜单“新建分区”）：按默认尺寸把左上角放在给定位置，同样选中并开始命名。`createInView(place)` 给顶部工具条的“新建分区”用：没有点击位置，按默认尺寸向页面要一块视口中心附近、不压住已有卡片和分区的空地（与工具条新建文字卡同一条落点规则，见 `functions/findCanvasOpenPlacement.ts`）。

`CanvasSectionTitleEditor.vue` 按相机把输入框叠在分区标题条上，颜色取分区染纸色板。输入框的宽度跟着文字走，最宽到分区内沿；原标题仍画在它底下，所以编辑期间不窄于刚开始时的宽度，删字不会露出原标题。从右键菜单进入命名时，菜单收起不把焦点还给画布（`createCanvasSurfaceOperations` 的 `closeContext`），否则输入框一失焦就提交。双击标题条、选中后按 Enter 或菜单“编辑”都进入改名。

拖动卡片进出分区不在这里处理：统一用户提交入口（`createCanvasDocumentMutations`）调用 shared 的 `assignCanvasSections`，按卡片中心落点决定归属；随分区一起移动的成员不换区，显式给出的 `parentId` 不改。
