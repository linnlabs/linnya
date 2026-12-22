import type { CustomAgents } from 'src/domains/custom-agents';
import type { IconLibrary } from 'src/domains/icon-library';

/** 用户自己建的 Agent 和图标，界面与命令行共用。 */
export interface UserCustomizations {
  readonly customAgents: CustomAgents;
  readonly iconLibrary: IconLibrary;
}

export interface UserCustomizationsPublisher {
  readonly publishCustomAgentsChanged: () => void;
  readonly publishIconLibraryChanged: () => void;
}
