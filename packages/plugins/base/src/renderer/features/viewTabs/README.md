# Base 视图页签条

本目录承载 `@plugin/base` 的多视图页签条组件 [`BaseViewTabs`](./ui/BaseViewTabs.vue)，与网格、看板、画廊平级；组件只负责视图切换与操作呈现，**不直接持久化视图变更，所有操作均以窄事件向上派发**。

## 合同与事件

- **Props**：
  - `views: readonly BaseViewTabItem[]`（`{ id, name, type: 'grid' | 'kanban' | 'gallery' }`）
  - `activeViewId?: string | null`
  - `disabled?: boolean`
  - `canDeleteLast?: boolean`（默认 `false`，仅剩最后一个视图时禁用删除）
  - `ariaLabel?: string`
  - `translate?: GridTranslateFn`
- **Emits**：
  - `select(viewId: string)`：切换到另一视图页签
  - `create(type: 'grid' | 'kanban' | 'gallery')`：从末尾「＋」菜单选择类型新建视图
  - `rename({ viewId: string, name: string })`：在当前页签通过共享 `InlineTextInput` 就地重命名提交后发出（空值或未改动不发出）
  - `duplicate(viewId: string)`：从当前页签菜单点击「复制」发出
  - `delete(viewId: string)`：从当前页签菜单点击「删除」发出
