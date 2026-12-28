/**
 * 自定义 Agent 的三张表，和项目文档同在工作区数据库。
 *
 * - `custom_agents`：当前状态。`name_key` 是 NFKC 加小写后的比较键，只在未删除行上唯一；
 *   软删除后名字立刻释放。`definition_json` 清理后置空，只保留名字、图标、颜色和删除时间。
 * - `custom_agent_versions`：每次定义变化保留一版，`restored_from` 记录恢复来源版本号。
 * - `custom_agent_projects`：当前项目标签，项目删除时级联去掉，不产生新版本。
 */
export const CUSTOM_AGENT_SCHEMAS = [
  `CREATE TABLE IF NOT EXISTS custom_agents (
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    icon_json TEXT NOT NULL,
    color TEXT NOT NULL,
    definition_json TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_custom_agents_active_name_key
    ON custom_agents(name_key) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS idx_custom_agents_active_updated
    ON custom_agents(updated_at DESC, id) WHERE deleted_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS custom_agent_versions (
    agent_id TEXT NOT NULL REFERENCES custom_agents(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    definition_json TEXT NOT NULL,
    changed_by_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    restored_from INTEGER,
    PRIMARY KEY (agent_id, version)
  )`,
  `CREATE TABLE IF NOT EXISTS custom_agent_projects (
    agent_id TEXT NOT NULL REFERENCES custom_agents(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    PRIMARY KEY (agent_id, project_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_custom_agent_projects_project
    ON custom_agent_projects(project_id, agent_id)`,
] as const;
