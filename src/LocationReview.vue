<script setup lang="ts">
import {computed,ref} from 'vue';
import {isPCInstallationKind,type Database,type InventoryPC,type System} from '../shared/types';
import {locationChoices,locationReview,type LocationCandidate} from '../shared/location-context';
import RecordTable from './RecordTable.vue';

const props=defineProps<{
  db:Database;
  revision:string;
  busy:boolean;
  saveRecord:(collection:string,record:InventoryPC|System,expected:string)=>Promise<boolean>;
}>();
const emit=defineEmits<{notify:[message:string]}>();
const rows=computed(()=>locationReview(props.db));
const pending=ref<(LocationCandidate & {revision:string}) | null>(null);
const destination=ref<string|null>(null);
const record=computed(()=>{
  const link=pending.value;
  if(!link || link.revision!==props.revision)return;
  return props.db[link.collection].find(r=>r.id===link.id && !r.installationLocationId);
});
const choices=computed(()=>locationChoices(props.db,node=>
  pending.value?.collection==='systems' || isPCInstallationKind(node.kind)));
const selected=computed(()=>choices.value.find(c=>c.value===destination.value));

function open(link:LocationCandidate){
  destination.value=null;
  pending.value={...link,revision:props.revision};
}
async function confirmLink(){
  const link=pending.value, original=record.value, target=selected.value;
  if(!link || !original || !target || props.busy)return;
  if(await props.saveRecord(link.collection,{...original,installationLocationId:target.value},link.revision)){
    pending.value=null;
    emit('notify',`Linked ${original.name} to ${target.title}. Location note kept.`);
  }
}
</script>

<template>
<details class="panel data-section mt-6">
  <summary>Review location records ({{rows.length}})</summary>
  <p class="my-4">Export a JSON backup first. Check each note against the physical record. Link only verified matches and leave uncertain ones for later.</p>
  <RecordTable label="Location records to review" :headers="[{title:'Record',key:'record'},{title:'Reason',key:'reason'},{title:'Details',key:'detail'},{title:'Action',key:'action',sortable:false}]" :items="rows">
    <template #action="{item}">
      <v-btn v-if="item.link" variant="outlined" :disabled="busy" @click="open(item.link)">Link installation<span class="sr-only"> for {{item.record}}</span></v-btn>
    </template>
  </RecordTable>
</details>
<v-dialog :model-value="!!pending" max-width="580" :persistent="busy" aria-labelledby="link-title" @update:model-value="pending=null">
  <v-card class="pa-4">
    <h2 id="link-title">Link installation</h2>
    <v-card-text v-if="record" class="control-stack px-0">
      <p>{{record.name}} ({{record.id}}) · Location note retained</p>
      <blockquote>{{record.location}}</blockquote>
      <p v-if="pending?.collection==='pcs'">This records a move. Installed parts follow the PC. Its planned configuration stays unchanged.</p>
      <p v-if="!choices.length">Create a suitable location in Installations first.<span v-if="pending?.collection==='pcs'"> PCs require a Station, Bench or System.</span></p>
      <v-autocomplete v-else v-model="destination" label="Verified installation" :items="choices" clearable :disabled="busy" />
      <p v-if="selected" role="status">{{selected.title}} (ID {{selected.value}})</p>
    </v-card-text>
    <v-card-text v-else-if="!busy">The workspace changed. Close and review the current record.</v-card-text>
    <v-card-actions>
      <v-btn :disabled="busy" @click="pending=null">Cancel</v-btn>
      <v-btn color="primary" variant="flat" :disabled="busy||!record||!selected" @click="confirmLink">Confirm link</v-btn>
    </v-card-actions>
  </v-card>
</v-dialog>
</template>
