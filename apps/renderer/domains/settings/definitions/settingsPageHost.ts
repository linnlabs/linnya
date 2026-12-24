import type { InjectionKey, Ref } from 'vue';

/** 离开设置页前的检查：返回 false 就停在原处。需要问用户时由页面自己弹确认框并等结果。 */
export type SettingsPageLeaveCheck = () => boolean | Promise<boolean>;

/** 设置壳提供给当前设置页的能力。壳不认识具体页面，页面也不碰壳的 DOM。 */
export interface SettingsPageHost {
  /** 登记离开前检查，返回解除函数。同一时间只有一个设置页，所以只留最后登记的一个。 */
  registerLeaveCheck(check: SettingsPageLeaveCheck): () => void;
  /** 设置内容区的滚动容器。 */
  readonly scrollElement: Readonly<Ref<HTMLElement | null>>;
}

export const SETTINGS_PAGE_HOST: InjectionKey<SettingsPageHost> = Symbol('settings-page-host');
