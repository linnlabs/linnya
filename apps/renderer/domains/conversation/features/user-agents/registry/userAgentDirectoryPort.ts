import { computed } from 'vue';
import type {
  UserAgentDirectoryPort,
  UserAgentEntry,
  UserAgentProjectSummary,
} from '../definitions/userAgentDirectory';

const EMPTY_AGENTS = computed<readonly UserAgentEntry[]>(() => []);
const EMPTY_PROJECTS = computed<readonly UserAgentProjectSummary[]>(() => []);
const ALWAYS_READY = computed<boolean>(() => true);
const EMPTY_DIRECTORY: UserAgentDirectoryPort = {
  agents: EMPTY_AGENTS,
  ready: ALWAYS_READY,
  projects: EMPTY_PROJECTS,
  resolveDeletedAgentName: async () => null,
};

let registeredPort: UserAgentDirectoryPort | null = null;

export function registerUserAgentDirectoryPort(port: UserAgentDirectoryPort | null): void {
  registeredPort = port;
}

/** 未装配（夹具、单测）时当作空名录，查找会走统一的已删除兜底。 */
export function findUserAgentDirectoryPort(): UserAgentDirectoryPort {
  return registeredPort ?? EMPTY_DIRECTORY;
}
