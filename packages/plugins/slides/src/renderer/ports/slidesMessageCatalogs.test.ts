import { describe, expect, it } from 'vitest';
import {
  registerMessageCatalogs,
  resolveRegisteredMessage,
  SUPPORTED_LINNYA_LOCALES,
} from '@app/localization';
import { SLIDES_MESSAGE_CATALOGS } from './slidesMessageCatalogs';

describe('Slides 文案表注册', () => {
  it('插件激活后，每一张表的每一条文案在两种界面语言下都取得到', () => {
    SLIDES_MESSAGE_CATALOGS.forEach(registerMessageCatalogs);

    // 注册表按 owner 整张覆盖：任何一张表被同名 owner 顶掉，英文界面就会退回中文兜底。
    const missing = SLIDES_MESSAGE_CATALOGS.flatMap(({ owner, catalogs }) =>
      SUPPORTED_LINNYA_LOCALES.flatMap(locale =>
        Object.keys(catalogs['zh-CN'] ?? {})
          .filter(key => resolveRegisteredMessage(locale, key) !== catalogs[locale]?.[key]
            || catalogs[locale]?.[key] === undefined)
          .map(key => `${owner} ${locale} ${key}`)));

    expect(missing).toEqual([]);
  });
});
