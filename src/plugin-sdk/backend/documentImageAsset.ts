import type Database from 'better-sqlite3';
import {
  PluginDocumentImageAssetError,
  type PluginDocumentAssetStorageRoot,
  type PluginDocumentImageAssetRuntimePort,
} from '@linnya/plugin-host-contract/backend/documentImageAsset';
import { LINNYA_FLOW_IMAGE_INGRESS_POLICY } from 'src/app-hosts/linnya/adapters/flow/incoming-events/definitions/flowImageIngressPolicy';
import {
  createDocumentImageAssetRuntime as createHostDocumentImageAssetRuntime,
  createSqliteDocumentAssetOwnership,
  DocumentImageAssetRuntimeError,
} from 'src/app-hosts/linnya/application/document-image-assets';
import { createSqliteLocalImageAssetLedger } from 'src/domains/assets/features/local-image-registration';
import { createManagedImageIngress } from 'src/domains/assets/features/managed-image-ingress';
import { readManagedImageStoreBinding } from 'src/domains/assets/features/managed-image-store-binding';
import { createManagedImageStoragePaths } from 'src/domains/assets/shared/managed-image-storage';
import { createWorkspaceVerifiedImageLoader } from 'src/features/workspace/assets/shared/verified-image';
import { getAppDataPath } from 'src/shared/utils/pathManager';
import { requirePluginHostDatabase } from './pluginHostDatabase';

let runtimeByDatabase = new WeakMap<Database.Database, PluginDocumentImageAssetRuntimePort>();
export function readDocumentImageAssetLimits() {
  return { maxImageBytes: LINNYA_FLOW_IMAGE_INGRESS_POLICY.maxImageBytes, maxImagePixels: LINNYA_FLOW_IMAGE_INGRESS_POLICY.maxImagePixels };
}

export function createDocumentImageAssetRuntime(
  databaseValue: unknown,
  storage?: PluginDocumentAssetStorageRoot
): PluginDocumentImageAssetRuntimePort {
  const database = requirePluginHostDatabase(databaseValue, 'Document asset runtime');
  // 显式数据根只给独立进程用，它每个库只装配一次；不进按库共享的缓存，免得同一个库被两套数据根混用。
  if (storage) return assembleDocumentImageAssetRuntime(database, () => storage.appDataRoot);
  const cached = runtimeByDatabase.get(database);
  if (cached) return cached;
  const runtime = assembleDocumentImageAssetRuntime(database, getAppDataPath);
  runtimeByDatabase.set(database, runtime);
  return runtime;
}

function assembleDocumentImageAssetRuntime(
  database: Database.Database,
  readAppDataRoot: () => string
): PluginDocumentImageAssetRuntimePort {
  let concreteRuntime: PluginDocumentImageAssetRuntimePort | null = null;
  const readConcreteRuntime = (): PluginDocumentImageAssetRuntimePort => {
    if (concreteRuntime) return concreteRuntime;
    const appDataRoot = readAppDataRoot();
    const { storeId } = readManagedImageStoreBinding(database);
    const managedPaths = createManagedImageStoragePaths(appDataRoot, storeId);
    concreteRuntime = createHostDocumentImageAssetRuntime({
      imageIngress: createManagedImageIngress({
        appDataRoot,
        storeId,
        maxImageBytes: LINNYA_FLOW_IMAGE_INGRESS_POLICY.maxImageBytes,
        maxImagePixels: LINNYA_FLOW_IMAGE_INGRESS_POLICY.maxImagePixels,
        ledger: createSqliteLocalImageAssetLedger({ db: database }),
      }),
      imageLoader: createWorkspaceVerifiedImageLoader({
        db: database,
        storage: { appDataRoot, contentRoot: managedPaths.contentRoot },
        maxImagePixels: LINNYA_FLOW_IMAGE_INGRESS_POLICY.maxImagePixels,
      }),
      ownership: createSqliteDocumentAssetOwnership(database),
    });
    return concreteRuntime;
  };
  async function runWithSafeFailure<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof DocumentImageAssetRuntimeError) {
        throw new PluginDocumentImageAssetError(error.failure);
      }
      throw new PluginDocumentImageAssetError('store_unavailable');
    }
  }

  const runtime: PluginDocumentImageAssetRuntimePort = {
    prepareImageBytes: input => runWithSafeFailure(() => readConcreteRuntime().prepareImageBytes(input)),
    adoptLocalImage: input =>
      runWithSafeFailure(() => readConcreteRuntime().adoptLocalImage(input)),
    adoptImageBytes: input =>
      runWithSafeFailure(() => readConcreteRuntime().adoptImageBytes(input)),
    describeOwnedImage: input => runWithSafeFailure(() => readConcreteRuntime().describeOwnedImage(input)),
    readOwnedImage: input => runWithSafeFailure(() => readConcreteRuntime().readOwnedImage(input)),
  };
  return runtime;
}

export function resetDocumentImageAssetRuntimeCacheForTest(): void {
  runtimeByDatabase = new WeakMap<Database.Database, PluginDocumentImageAssetRuntimePort>();
}

export type {
  PluginDocumentAssetStorageRoot,
  PluginDocumentImageAsset,
  PluginDocumentImageAssetFailure,
  PluginDocumentImageAssetRuntimePort,
  PluginDocumentImageMediaType,
} from '@linnya/plugin-host-contract/backend/documentImageAsset';
export { PluginDocumentImageAssetError } from '@linnya/plugin-host-contract/backend/documentImageAsset';
