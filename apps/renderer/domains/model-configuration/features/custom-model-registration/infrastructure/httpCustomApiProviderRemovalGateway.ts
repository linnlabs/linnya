import { CustomApiProviderRemovalResponseSchema } from '@app/schemas/custom-api-onboarding';
import type { CustomApiProviderRemovalGateway } from '../definitions/customApiProviderRemoval';
import { requestCustomApiOnboarding } from './requestCustomApiOnboarding';

export const httpCustomApiProviderRemovalGateway: CustomApiProviderRemovalGateway = {
  removeProvider: command => requestCustomApiOnboarding('providers', 'DELETE', command, CustomApiProviderRemovalResponseSchema),
};
