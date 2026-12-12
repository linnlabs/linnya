import {
  CustomApiModelRegistrationResponseSchema,
  CustomApiProviderUpdateResponseSchema,
  CustomCapabilityTestResultSchema,
  type CustomCapabilityModelRequest,
  type CustomCapabilityProviderUpdateCommand,
} from '@app/schemas/custom-api-onboarding';
import { requestCustomApiOnboarding } from './requestCustomApiOnboarding';

export const httpCustomCapabilityGateway = {
  updateProvider: (request: CustomCapabilityProviderUpdateCommand) =>
    requestCustomApiOnboarding('capabilities/providers', 'PUT', request, CustomApiProviderUpdateResponseSchema),
  test: (request: CustomCapabilityModelRequest, signal: AbortSignal) =>
    requestCustomApiOnboarding('capabilities/test', 'POST', request, CustomCapabilityTestResultSchema, { signal }),
  register: (request: CustomCapabilityModelRequest, signal: AbortSignal) =>
    requestCustomApiOnboarding('capabilities/models', 'POST', request, CustomApiModelRegistrationResponseSchema, { signal }),
};
