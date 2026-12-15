import { ref, type Ref } from 'vue';
import {
  SUPPORTED_LINNYA_LOCALES,
  type LinnyaLocale,
} from '../definitions/locale';
import type {
  MessageCatalog,
  MessageCatalogContribution,
} from '../definitions/messageCatalog';

const catalogsByOwner = new Map<string, Map<LinnyaLocale, MessageCatalog>>();
const contributionsByOwner = new Map<string, MessageCatalogContribution>();
const localizationRegistryRevision = ref(0);

function bumpRevision(): void {
  localizationRegistryRevision.value += 1;
}

function assertNonEmpty(value: string, field: string): void {
  if (!value.trim()) {
    throw new Error(`[localizationRegistry] ${field} 不能为空`);
  }
}

function findConflictingOwner(
  locale: LinnyaLocale,
  key: string,
): string | null {
  for (const [registeredOwner, catalogs] of catalogsByOwner.entries()) {
    const catalog = catalogs.get(locale);
    if (catalog && Object.prototype.hasOwnProperty.call(catalog, key)) {
      return registeredOwner;
    }
  }
  return null;
}

function validateCatalogContribution(contribution: MessageCatalogContribution): void {
  assertNonEmpty(contribution.owner, 'owner');
  if (catalogsByOwner.has(contribution.owner)) {
    throw new Error(`[localizationRegistry] owner 重复注册: ${contribution.owner}`);
  }

  for (const locale of SUPPORTED_LINNYA_LOCALES) {
    const catalog = contribution.catalogs[locale];
    if (!catalog) {
      continue;
    }

    for (const key of Object.keys(catalog)) {
      assertNonEmpty(key, 'message key');
      const conflictOwner = findConflictingOwner(locale, key);
      if (conflictOwner) {
        throw new Error(
          `[localizationRegistry] message key 冲突: ${locale}/${key} (${conflictOwner} / ${contribution.owner})`,
        );
      }
    }
  }
}

export function registerMessageCatalogs(contribution: MessageCatalogContribution): void {
  // 已发布的旧版插件停用时不注销文案，再启用会交来同一个对象；内容没有变，不算重复注册。
  // 同名但不是同一个对象的仍然报错，否则先注册的整张表会被静默替换。
  if (contributionsByOwner.get(contribution.owner) === contribution) return;
  validateCatalogContribution(contribution);

  const ownerCatalogs = new Map<LinnyaLocale, MessageCatalog>();
  for (const locale of SUPPORTED_LINNYA_LOCALES) {
    const catalog = contribution.catalogs[locale];
    if (catalog) {
      ownerCatalogs.set(locale, catalog);
    }
  }

  catalogsByOwner.set(contribution.owner, ownerCatalogs);
  contributionsByOwner.set(contribution.owner, contribution);
  bumpRevision();
}

export function unregisterMessageCatalogOwner(owner: string): void {
  contributionsByOwner.delete(owner);
  if (catalogsByOwner.delete(owner)) {
    bumpRevision();
  }
}

export function resolveRegisteredMessage(locale: LinnyaLocale, key: string): string | null {
  for (const catalogs of catalogsByOwner.values()) {
    const message = catalogs.get(locale)?.[key];
    if (message !== undefined) {
      return message;
    }
  }
  return null;
}

export function useLocalizationRegistryRevision(): Readonly<Ref<number>> {
  return localizationRegistryRevision;
}

export function clearLocalizationRegistryForTest(): void {
  catalogsByOwner.clear();
  contributionsByOwner.clear();
  bumpRevision();
}
