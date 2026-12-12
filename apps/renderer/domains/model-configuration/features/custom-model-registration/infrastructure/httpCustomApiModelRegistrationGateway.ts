import {
  CustomApiModelRegistrationResponseSchema,
  ModelDiscoveryResponseSchema,
  ModelDiscoveryErrorResponseSchema,
} from '@app/schemas';
import type { CustomApiModelRegistrationGateway } from '../definitions/customApiModelRegistrationGateway';
import { requestCustomApiOnboarding } from './requestCustomApiOnboarding';

export const httpCustomApiModelRegistrationGateway: CustomApiModelRegistrationGateway = {
  register: command => requestCustomApiOnboarding('models', 'POST', command, CustomApiModelRegistrationResponseSchema),
  discoverModels: (request, signal) => requestCustomApiOnboarding('discover', 'POST', request, ModelDiscoveryResponseSchema, {
    signal, failure: ModelDiscoveryErrorResponseSchema,
  }),
};
