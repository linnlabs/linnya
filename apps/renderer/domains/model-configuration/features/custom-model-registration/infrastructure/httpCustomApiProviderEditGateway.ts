import { CustomApiProviderUpdateResponseSchema } from '@app/schemas/custom-api-onboarding';
import type { CustomApiProviderEditGateway } from '../definitions/customApiProviderEdit';
import { requestCustomApiOnboarding } from './requestCustomApiOnboarding';

export const httpCustomApiProviderEditGateway: CustomApiProviderEditGateway = {
  updateProvider: command => requestCustomApiOnboarding('providers', 'PUT', command, CustomApiProviderUpdateResponseSchema),
};
