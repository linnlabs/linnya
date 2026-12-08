export const MANAGEMENT_CREATE_MESSAGES_ZH = {
  newTable: '新建表',
  newTableTitle: '新建表',
  newTableNameLabel: '表名',
  newTableNamePlaceholder: '输入表名，如：项目进度',
  newTableNameRequired: '请输入表名。',
  newTableConfirm: '新建并打开',
  newTableCreating: '正在创建表…',
  newTableCancel: '取消',
} as const;

export const MANAGEMENT_CREATE_MESSAGES_EN: Record<
  keyof typeof MANAGEMENT_CREATE_MESSAGES_ZH,
  string
> = {
  newTable: 'New table',
  newTableTitle: 'New table',
  newTableNameLabel: 'Table name',
  newTableNamePlaceholder: 'Enter table name, e.g. Project tracker',
  newTableNameRequired: 'Please enter a table name.',
  newTableConfirm: 'Create and open',
  newTableCreating: 'Creating table…',
  newTableCancel: 'Cancel',
};

export type ManagementCreateMessageKey = keyof typeof MANAGEMENT_CREATE_MESSAGES_ZH;

export function isManagementCreateMessageKey(key: string): key is ManagementCreateMessageKey {
  return Object.prototype.hasOwnProperty.call(MANAGEMENT_CREATE_MESSAGES_ZH, key);
}

export function resolveManagementCreateMessage(
  key: ManagementCreateMessageKey,
  locale?: string
): string {
  return locale?.startsWith('en')
    ? MANAGEMENT_CREATE_MESSAGES_EN[key]
    : MANAGEMENT_CREATE_MESSAGES_ZH[key];
}
