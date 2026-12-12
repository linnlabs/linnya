import { CustomApiProviderRefreshResponseSchema } from '@app/schemas/custom-api-onboarding';
import type { CustomApiProviderRefreshGateway } from '../definitions/customApiProviderRefresh';
import { requestCustomApiOnboarding } from './requestCustomApiOnboarding';

export const httpCustomApiProviderRefreshGateway: CustomApiProviderRefreshGateway = {
  refreshProvider: command => requestCustomApiOnboarding('providers/refresh', 'POST', command, CustomApiProviderRefreshResponseSchema),
};
