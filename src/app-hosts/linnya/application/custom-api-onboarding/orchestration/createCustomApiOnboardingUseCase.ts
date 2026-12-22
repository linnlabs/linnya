import type Database from 'better-sqlite3';
import type {
  CustomApiOnboardingUseCase,
  CustomApiOnboardingDependencies,
} from '../definitions/customApiOnboardingPorts';
import { removeCustomApiProvider } from './removeCustomApiProvider';
import { registerCustomApiModels } from './registerCustomApiModels';
import { refreshCustomApiProvider } from './refreshCustomApiProvider';
import { updateCustomApiProvider } from './updateCustomApiProvider';
import { testCustomCapabilityModel } from './testCustomCapabilityModel';

export interface CreateCustomApiOnboardingUseCaseDependencies extends CustomApiOnboardingDependencies {
  /** 连接测试会真正请求供应商，用量记入当前工作区。 */
  readonly readDb: () => Database.Database;
}

export function createCustomApiOnboardingUseCase(
  dependencies: CreateCustomApiOnboardingUseCaseDependencies
): CustomApiOnboardingUseCase {
  return Object.freeze<CustomApiOnboardingUseCase>({
    updateCapabilityProvider: command => updateCustomApiProvider(command, dependencies),
    registerCapabilityModel: command => registerCustomApiModels(command, dependencies),
    testCapabilityModel: (command, signal) => testCustomCapabilityModel(command, signal, dependencies.readDb()),
    removeProvider: command => removeCustomApiProvider(command, dependencies),
    registerModel: command => registerCustomApiModels(command, dependencies),
    refreshProvider: command => refreshCustomApiProvider(command, dependencies),
    updateProvider: command => updateCustomApiProvider(command, dependencies),
  });
}
