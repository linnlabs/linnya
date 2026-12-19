/** 每段对话只留最近一次前台运行的选择。运行描述在终态后会清掉，不能拿来当这份事实。 */
export const CONVERSATION_MODEL_CHOICE_SCHEMAS = [
  `CREATE TABLE IF NOT EXISTS conversation_model_choices (
    conversation_id TEXT PRIMARY KEY REFERENCES conversations(conversation_id) ON DELETE CASCADE,
    choice TEXT NOT NULL
  )`,
];
