export const CSV_MESSAGES_ZH = {
  'base.csv.file': '文件',
  'base.csv.chooseFile': '选择文件',
  'base.csv.columns': '列',
  'base.csv.dismiss': '取消',
  'base.csv.import': '导入 CSV',
  'base.csv.export': '导出 CSV',
  'base.csv.rows': '条记录',
  'base.csv.save': '保存',
  'base.csv.invalid': '无法解析的单元格',
  'base.csv.create': '新建列',
  'base.csv.skipInvalid': '跳过有错误的记录',
  'base.csv.percentPlainCells': '个单元格不带 %',
  'base.csv.percentChoose': '选择这些数值的读取方式',
  'base.csv.percentAsPercent': '按百分数：25 即 25%',
  'base.csv.percentAsFraction': '按小数：0.25 即 25%',
  'base.csv.skippedRows': '跳过的记录数',
  'base.csv.close': '关闭',
  'base.csv.match': '匹配已有列',
  'base.csv.skip': '跳过',
  'base.csv.sample': '预览前 20 条记录',
  'base.csv.cancel': '停止导入',
  'base.csv.missingAssets': '无法读取的附件文件名',
  'base.csv.loss': '关联列导出为标题，图片列仅导出文件名，文件列仅导出路径。',

  'base.csv.matchLabel': '按列更新已有记录',
  'base.csv.matchNone': '不匹配，全部新增',
  'base.csv.matchUnique': '不允许重复',
  'base.csv.matchHintUnique': '有相同值的记录更新，没有的新增，其余记录不变。',
  'base.csv.matchHintPlain':
    '有相同值的记录更新，没有的新增，其余记录不变。此列允许重复，同一个值对应多条记录时，该行会跳过。',
  'base.csv.undoUnavailableHint': '超过 {limit} 条记录的导入无法撤销。',
  'base.csv.countRecordOne': '{count} 条记录',
  'base.csv.countRecords': '{count} 条记录',
  'base.csv.countCreated': '新增 {count}',
  'base.csv.countUpdated': '更新 {count}',
  'base.csv.countSkipped': '跳过 {count}',
  'base.csv.resultCreated': '新增 {count}',
  'base.csv.resultUpdated': '更新 {count}',
  'base.csv.resultSkipped': '跳过 {count}',
  'base.csv.skipRowOne': '跳过以下 {count} 条记录，导入其余记录',
  'base.csv.skipRows': '跳过以下 {count} 条记录，导入其余记录',
  'base.csv.issuesUnlisted': '另有 {count} 条未列出。',
  'base.csv.untitledRecord': '未命名记录',
  'base.csv.recordTitle': '“{title}”',
  'base.csv.recordTitleSeparator': '、',

  'base.csv.issueLine': '第 {row} 行 · {column}：{detail}',
  'base.csv.issueRowOnly': '第 {row} 行：{detail}',
  'base.csv.claimantConversation': '对话“{conversation}”',
  'base.csv.claimantAgentInConversation': '{agent}（对话“{conversation}”）',
  'base.csv.claimantExternal': '外部 Agent',
  'base.csv.claimantGeneric': '其他对话',

  'base.csv.issue.invalidMatchValue': '{column}为空，无法匹配。',
  'base.csv.issue.invalidMatchValueGeneric': '匹配列为空，无法匹配。',
  'base.csv.issue.duplicateMatchValueLine': '「{value}」与第 {line} 行重复，请合并后再导入。',
  'base.csv.issue.duplicateMatchValue': '「{value}」在文件中出现多次，请合并后再导入。',
  'base.csv.issue.duplicateMatchLineOnly': '该匹配值与第 {line} 行重复，请合并后再导入。',
  'base.csv.issue.duplicateMatchGeneric': '该匹配值在文件中出现多次，请合并后再导入。',
  'base.csv.issue.ambiguousMatch': '「{value}」对应多条记录：{titles}，无法确定更新哪一条。',
  'base.csv.issue.ambiguousMatchNoValue': '该值对应多条记录：{titles}，无法确定更新哪一条。',
  'base.csv.issue.ambiguousMatchNoTitles': '「{value}」对应多条记录，无法确定更新哪一条。',
  'base.csv.issue.ambiguousMatchGeneric': '该值对应多条记录，无法确定更新哪一条。',
  'base.csv.issue.uniqueConflictRecord': '该值已用于{titles}，此列不允许重复。',
  'base.csv.issue.uniqueConflictLine': '与第 {line} 行的值相同，此列不允许重复。',
  'base.csv.issue.uniqueConflictGeneric': '该值已存在，此列不允许重复。',
  'base.csv.issue.invalidCellValueType': '「{value}」不符合{type}列格式，请修改后再导入。',
  'base.csv.issue.invalidCellValue': '「{value}」格式无效，请修改后再导入。',
  'base.csv.issue.invalidCellType': '单元格内容不符合{type}列格式，请修改后再导入。',
  'base.csv.issue.invalidCellGeneric': '单元格内容无效，请修改后再导入。',
  'base.csv.issue.agentEditDisabled': '此列不允许 Agent 编辑，请由用户在表格中修改。',
  'base.csv.issue.alreadyClaimedRecordAt':
    '记录{titles}已由{claimant}于 {time} 领取，领取期间不能修改此列，请等待领取结束后再导入。',
  'base.csv.issue.alreadyClaimedRecord':
    '记录{titles}已由{claimant}领取，领取期间不能修改此列，请等待领取结束后再导入。',
  'base.csv.issue.alreadyClaimedAt':
    '该任务已由{claimant}于 {time} 领取，领取期间不能修改此列，请等待领取结束后再导入。',
  'base.csv.issue.alreadyClaimed':
    '该任务已由{claimant}领取，领取期间不能修改此列，请等待领取结束后再导入。',
  'base.csv.issue.approvalRequiredRecord':
    '记录{titles}设有验收列，仅用户才能确认完成，请交付后等待审核。',
  'base.csv.issue.approvalRequired':
    '本表设有验收列，仅用户才能确认完成，请交付后等待审核。',
  'base.csv.issue.taskActionRequiredRecord':
    '记录{titles}的任务状态不可清空，请填写有效状态后再导入。',
  'base.csv.issue.taskActionRequired': '任务状态不可清空，请填写有效状态后再导入。',
  'base.csv.issue.notClaimantRecord':
    '记录{titles}由当前对话的另一条执行线持有，不能代为修改任务状态，请由当前持有者操作或先接手任务。',
  'base.csv.issue.notClaimant':
    '该任务由当前对话的另一条执行线持有，不能代为修改任务状态，请由当前持有者操作或先接手任务。',
  'base.csv.issue.userInterfaceRequiredRecord':
    '修改记录{titles}的状态将结束当前领取，无法通过导入直接生效。请先在表格状态格中确认更改，或将此列设为跳过后再导入。',
  'base.csv.issue.userInterfaceRequired':
    '修改任务状态将结束当前领取，无法通过导入直接生效。请先在表格状态格中确认更改，或将此列设为跳过后再导入。',
  'base.csv.issue.missingStatusOption':
    '任务状态列缺少待办类别的选项，请先在列设置中添加待办选项后再导入。',
  'base.csv.issue.generatedColumnReadonly': '此列为生成列，不支持直接导入，请将此列设为跳过。',
  'base.csv.issue.selfPrerequisite': '任务不能把自己设为前置任务，请从此单元格中移除此任务。',
  'base.csv.issue.unknownCell': '该单元格无法导入，请核对内容后再导入。',
  'base.csv.issue.unknownRow': '该记录无法导入，请核对内容后再导入。',
} as const;

export type CsvMessageKey = keyof typeof CSV_MESSAGES_ZH;

export const CSV_MESSAGES_EN: Readonly<Record<CsvMessageKey, string>> = {
  'base.csv.file': 'File',
  'base.csv.chooseFile': 'Choose file',
  'base.csv.columns': 'Columns',
  'base.csv.dismiss': 'Cancel',
  'base.csv.import': 'Import CSV',
  'base.csv.export': 'Export CSV',
  'base.csv.rows': 'records',
  'base.csv.save': 'Save',
  'base.csv.invalid': 'Invalid cells',
  'base.csv.create': 'New column',
  'base.csv.skipInvalid': 'Skip records with invalid cells',
  'base.csv.percentPlainCells': 'cells without %',
  'base.csv.percentChoose': 'Choose how to read these values',
  'base.csv.percentAsPercent': 'As percent: 25 means 25%',
  'base.csv.percentAsFraction': 'As fraction: 0.25 means 25%',
  'base.csv.skippedRows': 'Records skipped',
  'base.csv.close': 'Close',
  'base.csv.match': 'Matched',
  'base.csv.skip': 'Skipped',
  'base.csv.sample': 'Preview first 20 records',
  'base.csv.cancel': 'Stop import',
  'base.csv.missingAssets': 'Unreadable attachment file names',
  'base.csv.loss': 'Relations export as titles, images as file names and file links as paths.',

  'base.csv.matchLabel': 'Update existing records by',
  'base.csv.matchNone': 'Do not match, add all',
  'base.csv.matchUnique': 'No duplicates',
  'base.csv.matchHintUnique':
    'Records with matching values are updated, new values are added, and other records stay unchanged.',
  'base.csv.matchHintPlain':
    'Records with matching values are updated, new values are added, and other records stay unchanged. This column allows duplicates, so rows matching multiple records are skipped.',
  'base.csv.undoUnavailableHint': 'Imports over {limit} records cannot be undone.',
  'base.csv.countRecordOne': '{count} record',
  'base.csv.countRecords': '{count} records',
  'base.csv.countCreated': 'Add {count}',
  'base.csv.countUpdated': 'Update {count}',
  'base.csv.countSkipped': 'Skip {count}',
  'base.csv.resultCreated': 'Added {count}',
  'base.csv.resultUpdated': 'Updated {count}',
  'base.csv.resultSkipped': 'Skipped {count}',
  'base.csv.skipRowOne': 'Skip the {count} record below and import the rest',
  'base.csv.skipRows': 'Skip the {count} records below and import the rest',
  'base.csv.issuesUnlisted': '{count} more not listed.',
  'base.csv.untitledRecord': 'Untitled record',
  'base.csv.recordTitle': '“{title}”',
  'base.csv.recordTitleSeparator': ', ',

  'base.csv.issueLine': 'Line {row} · {column}: {detail}',
  'base.csv.issueRowOnly': 'Line {row}: {detail}',
  'base.csv.claimantConversation': 'conversation “{conversation}”',
  'base.csv.claimantAgentInConversation': '{agent} in conversation “{conversation}”',
  'base.csv.claimantExternal': 'External Agent',
  'base.csv.claimantGeneric': 'another conversation',

  'base.csv.issue.invalidMatchValue': '{column} is empty and cannot be matched.',
  'base.csv.issue.invalidMatchValueGeneric': 'The match column is empty and cannot be matched.',
  'base.csv.issue.duplicateMatchValueLine':
    '“{value}” duplicates line {line}. Merge the rows before importing.',
  'base.csv.issue.duplicateMatchValue':
    '“{value}” appears multiple times in the file. Merge the rows before importing.',
  'base.csv.issue.duplicateMatchLineOnly':
    'This match value duplicates line {line}. Merge the rows before importing.',
  'base.csv.issue.duplicateMatchGeneric':
    'This match value appears multiple times in the file. Merge the rows before importing.',
  'base.csv.issue.ambiguousMatch':
    '“{value}” matches multiple records: {titles}. Resolve the duplicates before importing.',
  'base.csv.issue.ambiguousMatchNoValue':
    'This value matches multiple records: {titles}. Resolve the duplicates before importing.',
  'base.csv.issue.ambiguousMatchNoTitles':
    '“{value}” matches multiple records. Resolve the duplicates before importing.',
  'base.csv.issue.ambiguousMatchGeneric':
    'This value matches multiple records. Resolve the duplicates before importing.',
  'base.csv.issue.uniqueConflictRecord':
    'Already used by {titles}. This column does not allow duplicates.',
  'base.csv.issue.uniqueConflictLine':
    'Same value as line {line}. This column does not allow duplicates.',
  'base.csv.issue.uniqueConflictGeneric':
    'This value is already in use. This column does not allow duplicates.',
  'base.csv.issue.invalidCellValueType':
    '“{value}” is not a valid {type} value. Correct the value before importing.',
  'base.csv.issue.invalidCellValue':
    '“{value}” is not valid for this column. Correct the value before importing.',
  'base.csv.issue.invalidCellType':
    'The cell value is not valid for a {type} column. Correct the value before importing.',
  'base.csv.issue.invalidCellGeneric':
    'The cell value is invalid. Correct the value before importing.',
  'base.csv.issue.agentEditDisabled':
    'Agents cannot edit this column. Edit it directly in the table.',
  'base.csv.issue.alreadyClaimedRecordAt':
    '{titles} was claimed by {claimant} ({time}). This column cannot be updated while claimed. Wait until the claim ends before importing.',
  'base.csv.issue.alreadyClaimedRecord':
    '{titles} was claimed by {claimant}. This column cannot be updated while claimed. Wait until the claim ends before importing.',
  'base.csv.issue.alreadyClaimedAt':
    'This task was claimed by {claimant} ({time}). This column cannot be updated while claimed. Wait until the claim ends before importing.',
  'base.csv.issue.alreadyClaimed':
    'This task was claimed by {claimant}. This column cannot be updated while claimed. Wait until the claim ends before importing.',
  'base.csv.issue.approvalRequiredRecord':
    'Only a user can mark {titles} as completed because acceptance review is required. Deliver the task and wait for review.',
  'base.csv.issue.approvalRequired':
    'Only a user can mark tasks as completed in this table because acceptance review is required. Deliver the task and wait for review.',
  'base.csv.issue.taskActionRequiredRecord':
    'The task status of {titles} cannot be cleared. Enter a valid status before importing.',
  'base.csv.issue.taskActionRequired':
    'Task status cannot be cleared. Enter a valid status before importing.',
  'base.csv.issue.notClaimantRecord':
    '{titles} is held by another execution line in this conversation. Only the current holder can change its status, or take over the task first.',
  'base.csv.issue.notClaimant':
    'This task is held by another execution line in this conversation. Only the current holder can change its status, or take over the task first.',
  'base.csv.issue.userInterfaceRequiredRecord':
    'Updating the status of {titles} would end its active claim and cannot be applied via import. Confirm the change in the table status cell first, or set this column to Skipped before importing.',
  'base.csv.issue.userInterfaceRequired':
    'Updating this task status would end its active claim and cannot be applied via import. Confirm the change in the table status cell first, or set this column to Skipped before importing.',
  'base.csv.issue.missingStatusOption':
    'The task status column has no To Do option. Add a To Do option in column settings before importing.',
  'base.csv.issue.selfPrerequisite':
    'A task cannot be its own prerequisite. Remove it from this cell.',
  'base.csv.issue.generatedColumnReadonly':
    'Generated columns cannot be imported directly. Set this column to Skipped.',
  'base.csv.issue.unknownCell':
    'This cell cannot be imported. Check the value before importing.',
  'base.csv.issue.unknownRow':
    'This record cannot be imported. Check the row before importing.',
};
