<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import {
  catalogChoiceKeys, catalogChoiceLists, parseCatalogChoiceLines,
  type CatalogChoiceKey, type CatalogChoices, type CatalogChoicesSnapshot, type CatalogOption,
} from '../shared/catalog-choices';
import type { WorkspaceState } from '../shared/types';
import { useErrorFeedback } from './form-feedback';

const props = defineProps<{ choices?: CatalogChoices; revision: string }>();
const emit = defineEmits<{ workspace: [state: WorkspaceState] }>();
const list = ref<CatalogChoiceKey>('socket');
const baseline = shallowRef<CatalogChoicesSnapshot>(workspaceSnapshot());
const latest = shallowRef<CatalogChoicesSnapshot | null>(null);
const lists = catalogChoiceKeys.map(value => ({ value, title: catalogChoiceLists[value].title }));
const entries = ref<HTMLElement | null>(null);
const currentEntries = ref<HTMLElement | null>(null);
const saved = computed(() => baseline.value.choices[list.value]);
const builtIns = computed(() => catalogChoiceLists[list.value].defaults);
const savedText = computed(() => (saved.value ?? builtIns.value).join('\n'));
const draft = ref(savedText.value);
const restoring = ref(false);
const busy = ref(false);
const conflicted = ref(false);
const fieldError = ref('');
const error = ref('');
const notice = ref('');
const conflictMessage = 'The workspace changed after you opened this list. Your edits are still here.';
const dirty = computed(() => restoring.value || draft.value !== savedText.value);
const latestValues = computed(() => latest.value?.choices[list.value] ?? builtIns.value);

function workspaceSnapshot(state: Pick<WorkspaceState, 'catalogChoices' | 'revision'> = { catalogChoices: props.choices, revision: props.revision }): CatalogChoicesSnapshot {
  return { choices: state.catalogChoices ?? {}, revision: state.revision };
}

function discard() {
  draft.value = savedText.value;
  restoring.value = false;
  fieldError.value = '';
  error.value = '';
  notice.value = '';
}

watch(() => props.revision, () => {
  // The revision shown when editing started remains the basis for saving the draft.
  if (props.revision === baseline.value.revision || busy.value || dirty.value || conflicted.value) return;
  baseline.value = workspaceSnapshot();
  discard();
});

function selectList(value: CatalogChoiceKey | null) {
  if (!value || busy.value || value === list.value) return;
  if (dirty.value && !window.confirm('Discard unsaved hardware choice changes?')) return;
  list.value = value;
  baseline.value = workspaceSnapshot();
  latest.value = null;
  conflicted.value = false;
  discard();
}

function edit(value: string) {
  draft.value = value;
  restoring.value = false;
  fieldError.value = '';
  notice.value = '';
}

function restoreBuiltIns() {
  edit(builtIns.value.join('\n'));
  restoring.value = saved.value !== undefined;
}

async function save() {
  if (busy.value || !dirty.value || conflicted.value) return;
  let values: CatalogOption[] | null;
  try {
    values = restoring.value ? null : parseCatalogChoiceLines(list.value, draft.value);
  } catch (cause) {
    fieldError.value = String((cause as Error).message);
    await nextTick();
    entries.value?.querySelector('textarea')?.focus();
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    const response = await fetch(`/api/catalog/choices/${list.value}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': baseline.value.revision },
      body: JSON.stringify({ values }), signal: AbortSignal.timeout(10000),
    });
    const result = await response.json();
    if (response.status === 409) {
      conflicted.value = true;
      return;
    }
    if (!response.ok) throw Error(result.error || 'Hardware choices could not be saved.');
    baseline.value = workspaceSnapshot(result);
    discard();
    emit('workspace', result);
    notice.value = `${catalogChoiceLists[list.value].title} saved.`;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

async function reviewCurrent() {
  busy.value = true;
  error.value = '';
  try {
    const response = await fetch('/api/state', { signal: AbortSignal.timeout(10000), cache: 'no-store' });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || 'Hardware choices could not be loaded.');
    latest.value = workspaceSnapshot(result);
    emit('workspace', result);
    await nextTick();
    currentEntries.value?.querySelector('textarea')?.focus();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

async function resolveConflict(keepDraft: boolean) {
  if (!latest.value) return;
  baseline.value = latest.value;
  if (!keepDraft || restoring.value && saved.value === undefined) discard();
  latest.value = null;
  conflicted.value = false;
  notice.value = dirty.value ? 'Current choices reviewed. Save to apply your edits.' : 'Current choices loaded.';
  await nextTick();
  entries.value?.querySelector('textarea')?.focus();
}

function isBusy() { return busy.value; }
function hasUnsavedChanges() { return dirty.value; }
defineExpose({ isBusy, hasUnsavedChanges });
useErrorFeedback(computed(() => error.value || (conflicted.value ? conflictMessage : '')));
</script>

<template>
  <section class="panel settings-section" aria-labelledby="hardware-choices-title" :aria-busy="busy">
    <h2 id="hardware-choices-title">Hardware choice lists</h2>
    <p>Manage suggestions for this workspace. Values already recorded on components remain available, and you can type other values in the component editor.</p>
    <form @submit.prevent="save">
      <v-select :model-value="list" :items="lists" label="Choice list" :disabled="busy" @update:model-value="selectList" />
      <p class="mb-3">{{ saved === undefined ? 'Using built-in choices.' : 'Using custom workspace choices.' }}</p>
      <div ref="entries">
        <v-textarea :model-value="draft" label="Suggested values" rows="6" :disabled="busy" :error-messages="fieldError"
          :hint="list === 'm2Lengths' ? 'Enter one whole millimetre value per line. An empty list suggests recorded values only.' : 'Enter one value per line. An empty list suggests recorded values only.'"
          persistent-hint @update:model-value="edit" />
      </div>
      <p v-if="restoring" class="mt-3" role="status">Save to restore the built-in choices for this list.</p>
      <v-alert v-if="error" type="error" role="alert" class="mt-4">{{ error }}</v-alert>
      <v-alert v-if="conflicted" type="warning" role="alert" class="mt-4">
        {{ conflictMessage }}
        <v-btn v-if="!latest" variant="text" :disabled="busy" @click="reviewCurrent">Review current choices</v-btn>
      </v-alert>
      <template v-if="latest">
        <div ref="currentEntries" class="mt-4">
          <v-textarea label="Current saved values" :model-value="latestValues.join('\n')" rows="4" readonly hide-details />
        </div>
        <div class="settings-actions">
          <v-btn variant="outlined" :disabled="busy" @click="resolveConflict(true)">Keep my edits</v-btn>
          <v-btn variant="text" :disabled="busy" @click="resolveConflict(false)">Use current choices</v-btn>
        </div>
      </template>
      <div class="settings-actions">
        <v-btn color="primary" type="submit" :loading="busy" :disabled="busy || !dirty || conflicted">Save choices</v-btn>
        <v-btn variant="text" :disabled="busy || !dirty || conflicted" @click="discard">Discard changes</v-btn>
        <v-btn variant="outlined" :disabled="busy || conflicted || restoring || saved === undefined && !dirty" @click="restoreBuiltIns">Restore built-in choices</v-btn>
      </div>
      <p v-if="notice" class="mt-4" role="status">{{ notice }}</p>
    </form>
  </section>
</template>
