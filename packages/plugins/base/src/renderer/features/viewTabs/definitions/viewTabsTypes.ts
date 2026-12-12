import type { BaseView } from '@plugin/base/shared';

export type BaseViewTabKind = BaseView['type'];

export interface BaseViewTabItem {
  readonly id: string;
  readonly name: string;
  readonly type: BaseViewTabKind;
}

export interface BaseViewTabRenamePayload {
  readonly viewId: string;
  readonly name: string;
}
