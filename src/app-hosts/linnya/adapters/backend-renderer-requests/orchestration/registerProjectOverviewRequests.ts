import { isSemanticRetypeChange } from 'src/domains/semantic-layer';
import {
  PROJECT_OVERVIEW_CHANNEL,
  PROJECT_OVERVIEW_MATCH_CHANNEL,
  PROJECT_OVERVIEW_SET_FIELD_CHANNEL,
  PROJECT_SAVED_FILTERS_CHANNEL,
  ProjectOverviewMatchRequestSchema,
  ProjectOverviewRequestSchema,
  ProjectOverviewSetFieldRequestSchema,
  ProjectSavedFiltersRequestSchema,
  SEMANTIC_SCHEMA_MANAGE_CHANNEL,
  SemanticSchemaManageRequestSchema,
  type SemanticSchemaManageRequest, type SemanticSchemaManageResult,
} from '@app/schemas';
import {
  handleProjectSavedFilters,
  listProjectSavedFilters,
  matchProjectFields,
  readProjectOverview,
  setProjectField,
} from 'src/app-hosts/linnya/application/project-overview';
import { manageSemanticSchema } from 'src/app-hosts/linnya/application/semantic-schema';
import type Database from 'better-sqlite3';
import type { BackendRendererRequestRegistryPort } from '../definitions/backendRendererRequest';

export function registerProjectOverviewRequests(
  db: Database.Database,
  registry: BackendRendererRequestRegistryPort,
  execution: {
    manage(request: SemanticSchemaManageRequest, signal?: AbortSignal): Promise<SemanticSchemaManageResult>;
    write<T>(operation: () => T, signal?: AbortSignal): Promise<T>;
  },
): void {
  registry.handle(PROJECT_OVERVIEW_CHANNEL, request => readProjectOverview(
    db,
    ProjectOverviewRequestSchema.parse(request),
  ));
  registry.handleWithContext(PROJECT_SAVED_FILTERS_CHANNEL, (context, raw) => {
    const request = ProjectSavedFiltersRequestSchema.parse(raw);
    return request.action === 'list'
      ? listProjectSavedFilters(db, request.project_id, run => execution.write(run, context?.signal))
      : execution.write(() => handleProjectSavedFilters(db, request), context?.signal);
  });
  registry.handle(PROJECT_OVERVIEW_MATCH_CHANNEL, request => matchProjectFields(
    db,
    ProjectOverviewMatchRequestSchema.parse(request),
  ));
  registry.handleWithContext(SEMANTIC_SCHEMA_MANAGE_CHANNEL, (context, raw) => {
    const request = SemanticSchemaManageRequestSchema.parse(raw);
    const retype = request.action === 'undo'
      ? isSemanticRetypeChange(db, request.change_id)
      : (request.action === 'preview' || request.action === 'apply') && request.operation.op === 'change_property_type';
    if (retype) return execution.manage(request, context?.signal);
    const execute = () => manageSemanticSchema(db, request);
    const needsWriter = request.action === 'apply' || request.action === 'undo' || request.action === 'set_tag_fields'
      || (request.action === 'preview' && request.operation.op === 'update_options');
    return needsWriter ? execution.write(execute, context?.signal) : execute();
  });
  registry.handleWithContext(PROJECT_OVERVIEW_SET_FIELD_CHANNEL, (context, raw) => {
    const request = ProjectOverviewSetFieldRequestSchema.parse(raw);
    return execution.write(() => setProjectField(db, request), context?.signal);
  });
}
