const PROFILE_ID = 'ppt_compose';
const POLICY_VERSION = 'v1';
const ALLOWED_CAPABILITIES = new Set([
  'host.compose',
  'host.log',
  'host.metric',
  'host.timer',
]);

export const pptComposeSettings = {
  id: PROFILE_ID,
  policyVersion: POLICY_VERSION,
  allowedCapabilities: ALLOWED_CAPABILITIES,
} as const;
