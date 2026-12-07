<script setup lang="ts">
import { BaseButton, Modal, CustomCheckbox } from '@linnya/renderer-ui';
import { useLocalization } from '@app/localization';
import { gridMessage } from '../localization/messages';
import { useCsvTransfer } from './useCsvTransfer';
const props = defineProps<{ containerId: string; viewId?: string }>();
const { t } = useLocalization();
const label = (key: string) => t(gridMessage(`base.csv.${key}`));
const { mode, preview, create, busy, error, summary, committed, start, choose, run, cancel } =
  useCsvTransfer(props, label);
</script>
<template>
  <div class="base-document__actions">
    <BaseButton size="sm" variant="ghost" @click="start('import')">{{ label('import') }}</BaseButton
    ><BaseButton size="sm" variant="ghost" @click="start('export')">{{
      label('export')
    }}</BaseButton
    ><span v-if="summary" role="status">{{ summary }}</span>
  </div>
  <Modal v-if="mode" :is-visible="true" :title="label(mode)" width="640px" @close="cancel"
    ><div class="base-document__fields">
      <template v-if="mode === 'import'"
        ><input type="file" accept=".csv,text/csv" :disabled="busy" @change="choose" /><template
          v-if="preview"
          ><p>
            {{ preview.count }} {{ label('rows') }} · {{ label('invalid') }}
            {{ preview.invalidCells }}
          </p>
          <div v-for="c in preview.columns" :key="c.name">
            <CustomCheckbox
              v-if="c.action === 'createOrSkip'"
              :model-value="create.includes(c.name)"
              :disabled="busy"
              @update:model-value="
                on => (create = on ? [...create, c.name] : create.filter(n => n !== c.name))
              "
              >{{ label('create') }} {{ c.name }}</CustomCheckbox
            ><span v-else>{{ c.name }} · {{ c.type }} · {{ label(c.action) }}</span>
          </div>
          <details>
            <summary>{{ label('sample') }}</summary>
            <table>
              <tbody>
                <tr v-for="(row, i) in preview.sample" :key="i">
                  <td v-for="(value, j) in row" :key="j">{{ value }}</td>
                </tr>
              </tbody>
            </table>
          </details>
          <p v-for="issue in preview.issues" :key="issue.row + issue.column">
            {{ issue.row }} · {{ issue.column }} · {{ issue.reason }}
          </p>
          <p v-if="busy" role="status">{{ committed }} / {{ preview.count }}</p></template
        ></template
      >
      <p v-else>{{ label('loss') }}</p>
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
    <template #footer
      ><BaseButton
        :disabled="busy || (mode === 'import' && (!preview || preview.invalidCells > 0))"
        @click="run"
        >{{ label(mode) }}</BaseButton
      ><BaseButton v-if="busy" @click="cancel">{{ label('cancel') }}</BaseButton></template
    ></Modal
  >
</template>
