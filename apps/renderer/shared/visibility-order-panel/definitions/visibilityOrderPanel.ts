import type { Component } from 'vue';

/**
 * 显隐排序面板的一条记录。
 * `icon` 为可选图标组件，不传时不留图标槽位。
 */
export interface VisibilityOrderPanelItem<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly icon?: Component;
  readonly visible: boolean;
}
