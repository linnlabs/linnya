export type {
  UserAgentDirectoryPort,
  UserAgentEntry,
  UserAgentLookup,
} from './definitions/userAgentDirectory';
export { findUserAgent } from './functions/findUserAgent';
export {
  findUserAgentDirectoryPort,
  registerUserAgentDirectoryPort,
} from './registry/userAgentDirectoryPort';
export { default as UserAgentIdentity } from './ui/UserAgentIdentity.vue';
