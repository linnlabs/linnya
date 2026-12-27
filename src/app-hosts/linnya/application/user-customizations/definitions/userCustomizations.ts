import type { CustomAgents } from 'src/domains/custom-agents';

/** 用户自己建的 Agent，界面与命令行共用。 */
export interface UserCustomizations {
  readonly customAgents: CustomAgents;
}

export interface UserCustomizationsPublisher {
  readonly publishCustomAgentsChanged: () => void;
}
