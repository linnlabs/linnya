import { afterEach, describe, expect, it } from 'vitest';
import {
  registerMessageCatalogs,
  resolveRegisteredMessage,
  SUPPORTED_LINNYA_LOCALES,
  unregisterMessageCatalogOwner,
} from '@app/localization';
import { SLIDES_MESSAGE_CATALOGS } from './slidesMessageCatalogs';
import {
  registerSlidesRendererPorts,
  unregisterSlidesRendererPorts,
} from './registerSlidesRendererPorts';

afterEach(() => {
  SLIDES_MESSAGE_CATALOGS.forEach(catalog => unregisterMessageCatalogOwner(catalog.owner));
});

describe('Slides 文案表注册', () => {
  it('插件激活后，每一张表的每一条文案在两种界面语言下都取得到', () => {
    SLIDES_MESSAGE_CATALOGS.forEach(registerMessageCatalogs);

    const missing = SLIDES_MESSAGE_CATALOGS.flatMap(({ owner, catalogs }) =>
      SUPPORTED_LINNYA_LOCALES.flatMap(locale =>
        Object.keys(catalogs['zh-CN'] ?? {})
          .filter(key => resolveRegisteredMessage(locale, key) !== catalogs[locale]?.[key]
            || catalogs[locale]?.[key] === undefined)
          .map(key => `${owner} ${locale} ${key}`)));

    expect(missing).toEqual([]);
  });

  it('插件停用注销后可再次激活注册而不报重复 owner 错误', () => {
    registerSlidesRendererPorts();
    unregisterSlidesRendererPorts();
    expect(() => registerSlidesRendererPorts()).not.toThrow();
    unregisterSlidesRendererPorts();
  });
});
