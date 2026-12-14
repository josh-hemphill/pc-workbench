import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import type {AddressInfo} from 'node:net';
import type {InstallationLocation,Database,StockRecord} from '../shared/types.ts';
import {locationKinds} from '../shared/types.ts';
import {createApp} from '../server/app.ts';
import {Store,encodeCSV,decodeCSV} from '../server/store.ts';
import {seed} from '../server/seed.ts';
import {schemas} from '../server/schema.ts';
import {checkInstalledPC} from '../shared/inventory.ts';
import {distributionVacancies} from '../shared/location-operations.ts';
const location=(id:string,kind:InstallationLocation['kind'],parentId=''):InstallationLocation=>({id,name:id,kind,parentId,requirementSetId:'',requirementRevision:0,targetConfigurationId:'',notes:'Original notes'});
function fixture(){const db=structuredClone(seed);db.inventory=[];db.installationLocations=[location('site','Site'),location('area-a','Room','site'),location('area-b','Room','site'),location('line-a','Line','area-a'),location('station-a','Station','line-a'),location('station-b','Station','line-a')];db.pcs[0].installationLocationId='station-a';db.pcs[0].lifecycle='Planning';return db;}
async function workspace(run:(context:{db:Database;store:Store;call:(route:string,body:unknown,method?:string,revision?:string)=>Promise<Response>})=>Promise<void>){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bench-bulk-'));const app=createApp(dir),store=app.locals.store as Store,db=fixture();store.restore(db);const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const origin=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;try{await run({db,store,call:(route,body,method='POST',revision=store.revision)=>fetch(origin+route,{method,headers:{'Content-Type':'application/json','If-Match':revision},body:JSON.stringify(body)})});}finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));fs.rmSync(dir,{recursive:true,force:true});}}
const patchRequest={collection:'installationLocations',action:'edit',ids:['area-a','area-b'],patch:{kind:'Area',notes:{mode:'append',value:'Production areas'}}};
test('production location types and legacy Room round-trip CSV without requiring room levels',()=>{const records=locationKinds.map(kind=>location(kind.toLowerCase(),kind));for(const row of records)assert(schemas.installationLocations.safeParse(row).success);assert.deepEqual(decodeCSV('installationLocations',encodeCSV('installationLocations',records)),records);const db=fixture();assert(!checkInstalledPC(db.pcs[0],db).findings.some(f=>f.title==='PC location must be assignable'));assert(distributionVacancies(db).some(l=>l.id==='station-b'));});
test('bulk preview is read-only and room-to-area edits preserve assignments and descendants atomically',async()=>workspace(async({store,call})=>{const before=store.revision,preview=await (await call('/api/bulk/preview',patchRequest)).json();assert.equal(preview.valid,true);assert.equal(preview.rows.length,2);assert.equal(preview.affectedPCs,1);assert.equal(store.revision,before);assert.equal((await call('/api/bulk/apply',{request:patchRequest,token:preview.token},'PUT',preview.revision)).status,200);assert.equal(store.db.installationLocations.find(l=>l.id==='area-a')!.kind,'Area');assert.equal(store.db.installationLocations.find(l=>l.id==='area-b')!.notes,'Original notes\nProduction areas');assert.equal(store.db.installationLocations.find(l=>l.id==='line-a')!.parentId,'area-a');assert.equal(store.db.pcs[0].installationLocationId,'station-a');}));
test('bulk preview and apply protect stale revisions and altered reviewed requests',async()=>workspace(async({store,call})=>{const preview=await (await call('/api/bulk/preview',patchRequest)).json();const altered={...patchRequest,ids:['area-a']};assert.equal((await call('/api/bulk/apply',{request:altered,token:preview.token},'PUT')).status,409);store.replace('installationLocations',store.db.installationLocations.map(l=>l.id==='area-b'?{...l,notes:'Other editor'}:l));assert.equal((await call('/api/bulk/apply',{request:patchRequest,token:preview.token},'PUT',preview.revision)).status,409);assert.equal(store.db.installationLocations.find(l=>l.id==='area-a')!.kind,'Room');}));
test('bulk deletion blocks unselected children and assigned PCs and permits an explicitly selected empty subtree',async()=>workspace(async({store,call})=>{let request={collection:'installationLocations',action:'delete',ids:['area-a']};let preview=await (await call('/api/bulk/preview',request)).json();assert.equal(preview.valid,false);assert.match(preview.error,/unselected child/);request={...request,ids:['station-a']};preview=await (await call('/api/bulk/preview',request)).json();assert.equal(preview.valid,false);assert.match(preview.error,/assigned PCs/);store.replace('installationLocations',[...store.db.installationLocations,location('empty-line','Line','area-b'),location('empty-station','Station','empty-line')]);request={...request,ids:['empty-line','empty-station']};preview=await (await call('/api/bulk/preview',request)).json();assert.equal(preview.valid,true);assert.equal((await call('/api/bulk/apply',{request,token:preview.token},'PUT')).status,200);assert(!store.db.installationLocations.some(l=>l.id==='empty-line'||l.id==='empty-station'));}));
test('bulk hierarchy cycles and changes making assigned PC locations nonassignable leave all records intact',async()=>workspace(async({store,call})=>{const before=store.revision;for(const request of [{collection:'installationLocations',action:'edit',ids:['area-a','area-b'],patch:{parentId:'line-a'}},{collection:'installationLocations',action:'edit',ids:['station-a','station-b'],patch:{kind:'Area'}}]){const preview=await (await call('/api/bulk/preview',request)).json();assert.equal(preview.valid,false);assert.equal(store.revision,before);}assert.equal(store.db.installationLocations.find(l=>l.id==='station-b')!.kind,'Station');}));
test('bulk requirements use canonical published snapshots rather than inherited or caller supplied data',async()=>workspace(async({store,call})=>{const version={revision:1,at:'2026-10-09T00:00:00Z',name:'Production station',description:'',connections:[]};store.replace('requirementsSets',[{id:'production',name:'Production needs',description:'',versions:[version]}]);const request={collection:'installationLocations',action:'edit',ids:['station-a','station-b'],patch:{requirements:{setId:'production',revision:1}}},preview=await (await call('/api/bulk/preview',request)).json();assert.equal(preview.valid,true);assert.equal((await call('/api/bulk/apply',{request,token:preview.token},'PUT')).status,200);for(const l of store.db.installationLocations.filter(l=>l.id.startsWith('station')))assert.deepEqual(l.requirementSnapshot,version);}));
test('bulk PC relocation creates per-PC timelines and preserves allocation whereabouts and build plans',async()=>workspace(async({store,call})=>{const pc=store.db.pcs[0],beforeConfiguration=pc.configurationId;const stock:StockRecord={id:'installed-part',componentId:store.db.components[0].id,tracking:'bulk',quantity:1,serial:'',assetTag:'',condition:'Serviceable',location:'Stock home',notes:'',history:[],allocations:[{id:'actual-part',pcId:pc.id,quantity:1,state:'installed',plannedPlacementId:'',slotId:'',role:'general',mount:'auto',notes:'',createdAt:'2026-10-09T00:00:00Z',updatedAt:'2026-10-09T00:00:00Z'}]};store.replace('inventory',[stock]);const request={collection:'pcs',action:'edit',ids:[pc.id],patch:{installationLocationId:'station-b',lifecycle:'Maintenance',notes:{mode:'append',value:'Inspect before restart'}}},preview=await (await call('/api/bulk/preview',request)).json();assert.equal(preview.valid,true);assert.equal((await call('/api/bulk/apply',{request,token:preview.token},'PUT')).status,200);const next=store.db.pcs[0];assert.equal(next.installationLocationId,'station-b');assert.equal(next.configurationId,beforeConfiguration);assert(next.timeline!.at(-1)!.summary.includes('station-b'));assert.equal(store.db.inventory[0].allocations[0].pcId,pc.id);assert.equal(store.db.inventory[0].location,'Stock home');}));
test('bulk PC deletion and retirement block both installed allocations and reservations with no partial changes',async()=>workspace(async({store,call})=>{const pc=store.db.pcs[0];const stock:StockRecord={id:'reserved-part',componentId:store.db.components[0].id,tracking:'bulk',quantity:1,serial:'',assetTag:'',condition:'Serviceable',location:'Stock home',notes:'',history:[],allocations:[{id:'reserved-allocation',pcId:pc.id,quantity:1,state:'reserved',plannedPlacementId:'',slotId:'',role:'general',mount:'auto',notes:'',createdAt:'2026-10-09T00:00:00Z',updatedAt:'2026-10-09T00:00:00Z'}]};store.replace('inventory',[stock]);const before=store.revision;for(const request of [{collection:'pcs',action:'delete',ids:store.db.pcs.map(p=>p.id)},{collection:'pcs',action:'edit',ids:store.db.pcs.map(p=>p.id),patch:{lifecycle:'Retired'}}]){const preview=await (await call('/api/bulk/preview',request)).json();assert.equal(preview.valid,false);assert.equal(store.revision,before);}const response=await call('/api/bulk/preview',{collection:'pcs',action:'edit',ids:[pc.id],patch:{lifecycle:'In service'}});assert.equal(response.status,400);}));
test('bulk changes reject duplicate unknown IDs and unsupported fields without writes',async()=>workspace(async({store,call})=>{const before=store.revision;for(const request of [{...patchRequest,ids:['area-a','area-a']},{...patchRequest,patch:{name:'Duplicate names'}},{collection:'pcs',action:'edit',ids:[store.db.pcs[0].id],patch:{configurationId:store.db.configurations[0].id}}])assert.equal((await call('/api/bulk/preview',request)).status,400);const preview=await (await call('/api/bulk/preview',{...patchRequest,ids:['area-a','missing']})).json();assert.equal(preview.valid,false);assert.equal(store.revision,before);}));

test('catalog bulk metadata preserves specifications and referenced deletion is atomic',async()=>workspace(async({store,call})=>{
 const records=store.db.components.slice(0,2),specs=records.map(c=>structuredClone(c.specs));
 const request={collection:'components',action:'edit',ids:records.map(c=>c.id),patch:{manufacturer:'Reviewed vendor',verified:true}};
 const before=store.revision,preview=await (await call('/api/bulk/preview',request)).json();assert.equal(preview.valid,true);assert.equal(store.revision,before);
 assert.equal((await call('/api/bulk/apply',{request,token:preview.token},'PUT')).status,200);
 records.forEach((c,i)=>{const next=store.db.components.find(r=>r.id===c.id)!;assert.deepEqual(next.specs,specs[i]);assert.equal(next.manufacturer,'Reviewed vendor');assert.equal(next.verified,true);});
 const spare={...store.db.components[0],id:'unused-spare'};store.replace('components',[...store.db.components,spare]);
 const used=store.db.configurations[0].placements[0].componentId,revision=store.revision;
 const blocked=await (await call('/api/bulk/preview',{collection:'components',action:'delete',ids:[spare.id,used]})).json();assert.equal(blocked.valid,false);assert.equal(store.revision,revision);assert(store.db.components.some(c=>c.id===spare.id));
 const deletion={collection:'components',action:'delete',ids:[spare.id]},review=await (await call('/api/bulk/preview',deletion)).json();assert.equal(review.valid,true);assert.equal((await call('/api/bulk/apply',{request:deletion,token:review.token},'PUT')).status,200);
}));
test('stock bulk edits preserve identities counts allocations and history while appending audit events',async()=>workspace(async({store,call})=>{
 const stocks:StockRecord[]=['stock-one','stock-two'].map(id=>({id,componentId:store.db.components[0].id,tracking:'bulk',serial:'',assetTag:id,quantity:3,location:'Old shelf',condition:'Serviceable',notes:'Original',allocations:[],history:[]}));
 store.replace('inventory',stocks);
 const request={collection:'inventory',action:'edit',ids:stocks.map(s=>s.id),patch:{location:'New shelf',supplier:'Vendor',reorderLevel:5,notes:{mode:'append',value:'Inspected'}}};
 const preview=await (await call('/api/bulk/preview',request)).json();assert.equal(preview.valid,true);assert(store.db.inventory.every(s=>s.history.length===0));
 assert.equal((await call('/api/bulk/apply',{request,token:preview.token},'PUT')).status,200);
 for(const s of store.db.inventory){assert.equal(s.quantity,3);assert.equal(s.assetTag,s.id);assert.deepEqual(s.allocations,[]);assert.equal(s.location,'New shelf');assert.equal(s.notes,'Original\nInspected');assert.equal(s.history.length,1);assert.equal(s.history[0].action,'edit');assert.match(s.history[0].notes,/Old shelf → New shelf/);}
 const before=store.revision;assert.equal((await call('/api/bulk/preview',{...request,patch:{quantity:0}})).status,400);assert.equal((await call('/api/bulk/preview',{collection:'inventory',action:'delete',ids:request.ids})).status,400);assert.equal(store.revision,before);
}));
test('requirements bulk metadata preserves published revisions and rejects their deletion at preview',async()=>workspace(async({store,call})=>{
 const version={revision:1,at:'2026-10-10T00:00:00Z',name:'Pinned',description:'Original requirements',connections:[]};
 store.replace('requirementsSets',[{id:'published-set',name:'Published',description:'Old label',versions:[version]},{id:'empty-set',name:'Unpublished',description:'',versions:[]}]);
 const request={collection:'requirementsSets',action:'edit',ids:['published-set','empty-set'],patch:{description:'New metadata'}},preview=await (await call('/api/bulk/preview',request)).json();assert.equal(preview.valid,true);assert.equal((await call('/api/bulk/apply',{request,token:preview.token},'PUT')).status,200);assert.deepEqual(store.db.requirementsSets[0].versions,[version]);
 const blocked=await (await call('/api/bulk/preview',{collection:'requirementsSets',action:'delete',ids:request.ids})).json();assert.equal(blocked.valid,false);assert.match(blocked.error,/Published requirement/);
 const deletion={collection:'requirementsSets',action:'delete',ids:['empty-set']},review=await (await call('/api/bulk/preview',deletion)).json();assert.equal(review.valid,true);assert.equal((await call('/api/bulk/apply',{request:deletion,token:review.token},'PUT')).status,200);
}));
test('configuration bulk notes increment revisions preserve plans and block referenced deletion',async()=>workspace(async({store,call})=>{
 const configs=structuredClone(store.db.configurations),request={collection:'configurations',action:'edit',ids:configs.map(c=>c.id),patch:{notes:{mode:'append',value:'Review storage'},description:'Review batch'}},preview=await (await call('/api/bulk/preview',request)).json();assert.equal(preview.valid,true);assert.equal((await call('/api/bulk/apply',{request,token:preview.token},'PUT')).status,200);
 configs.forEach(c=>{const next=store.db.configurations.find(r=>r.id===c.id)!;assert.equal(next.revision,(c.revision||0)+1);assert.deepEqual(next.placements,c.placements);assert.deepEqual(next.storage,c.storage);assert(next.notes.endsWith('Review storage'));});
 const used=store.db.pcs.find(p=>p.configurationId)!.configurationId;
 assert.equal((await (await call('/api/bulk/preview',{collection:'configurations',action:'delete',ids:[used]})).json()).valid,false);
 const stale=await (await call('/api/bulk/preview',request)).json();store.replace('components',store.db.components.map((c,i)=>i===0?{...c,source:'Another writer'}:c));assert.equal((await call('/api/bulk/apply',{request,token:stale.token},'PUT',stale.revision)).status,409);
}));

test('shared configuration save retains earlier approvals when bulk metadata creates a new approved revision',async()=>{
 const {saveConfigurationRecord}=await import('../server/configuration-record.ts');
 const db=fixture(),input={...structuredClone(db.configurations[0]),status:'Approved' as const};
 const approved=saveConfigurationRecord(input,db);db.configurations[0]=approved;
 const prior=structuredClone(approved.approvalHistory),edited=saveConfigurationRecord({...approved,description:'Updated label'},db);
 assert.equal(edited.revision,approved.revision!+1);assert.deepEqual(edited.approvalHistory!.slice(0,-1),prior);assert.equal(edited.approvalHistory!.at(-1)!.configuration.description,'Updated label');assert.deepEqual(edited.placements,approved.placements);assert.deepEqual(approved.approvalHistory,prior);
});

test('bulk catalog deletion previews and atomically archives zero-count inventory references',async()=>workspace(async({store,call})=>{
 const component={...store.db.components[0],id:'empty-import-type'};store.replace('components',[...store.db.components,component]);
 store.replace('inventory',[{id:'empty-import-stock',componentId:component.id,tracking:'bulk',serial:'',assetTag:'EMPTY-IMPORT',quantity:0,location:'Shelf',condition:'Serviceable',notes:'',allocations:[],history:[]}]);
 const request={collection:'components',action:'delete',ids:[component.id]},before=store.revision,preview=await(await call('/api/bulk/preview',request)).json();assert.equal(preview.valid,true);assert.equal(store.revision,before);assert.equal(store.archivedInventory().length,0);
 assert.equal((await call('/api/bulk/apply',{request,token:preview.token},'PUT')).status,200);assert.ok(!store.db.components.some(c=>c.id===component.id));assert.equal(store.db.inventory.length,0);assert.equal(store.archivedInventory()[0].stock.id,'empty-import-stock');
}));

test('bulk SATA connectors preview IDs and preserve existing definitions through atomic apply',async()=>workspace(async({store,call})=>{
 const original=store.db.components.find(c=>c.category==='Motherboard')!,board={...original,id:'bulk-board',verified:true,specs:{sataPorts:2,sataDataPorts:[{id:'KEEP',disabled:true},{id:'SATA_DATA_1'}]}};
 const other={...board,id:'bulk-board-two',specs:{sataPorts:6}};
 store.replace('components',[...store.db.components,board,other]);const before=store.revision;
 const request={collection:'components',action:'edit',ids:[board.id,other.id],patch:{connectors:{kind:'sataDataPorts',minimum:4}}};
 const preview=await(await call('/api/bulk/preview',request)).json();assert.equal(preview.valid,true);assert.equal(store.revision,before);
 assert(preview.rows[0].after.includes('KEEP, SATA_DATA_1, SATA_DATA_2, SATA_DATA_3'));assert(preview.rows[1].after.includes('6 named'));
 assert.equal((await call('/api/bulk/apply',{request,token:preview.token},'PUT')).status,200);
 const updated=store.db.components.find(c=>c.id===board.id)!;assert.deepEqual(updated.specs.sataDataPorts!.slice(0,2),board.specs.sataDataPorts);assert.equal(updated.verified,false);assert(!('connectors' in updated));
 const revision=store.revision,invalid={...request,ids:[board.id,store.db.components.find(c=>c.category==='CPU')!.id]};
 const blocked=await(await call('/api/bulk/preview',invalid)).json();assert.equal(blocked.valid,false);assert.match(blocked.error,/not applicable/);assert.equal(store.revision,revision);
 assert.equal((await call('/api/bulk/preview',{...request,patch:{connectors:{kind:'sataDataPorts',minimum:1.5}}})).status,400);
}));

test('shared component field previews apply only explicit edits and reject unsafe or stale batches',async()=>workspace(async({store,call})=>{
 const cpu=store.db.components.find(c=>c.category==='CPU')!,a={...cpu,id:'group-cpu-a',name:'Group CPU A',specs:{coreCount:4,threadCount:8,powerW:0}},b={...cpu,id:'group-cpu-b',name:'Group CPU B',specs:{coreCount:6}};
 store.replace('components',[...store.db.components,a,b]);
 const request={collection:'components',action:'edit',ids:[a.id,b.id],patch:{fields:[{path:'specs.threadCount',mode:'fill',value:16},{path:'manufacturer',mode:'set',value:'Group vendor'}]}},revision=store.revision;
 const preview=await(await call('/api/bulk/preview',request)).json();assert.equal(preview.valid,true);assert.equal(store.revision,revision);assert.match(preview.rows[0].after,/Logical CPU threads: 8/);assert.match(preview.rows[1].after,/Logical CPU threads: 16/);
 const altered={...request,patch:{fields:[{path:'specs.threadCount',mode:'set',value:32}]}};assert.equal((await call('/api/bulk/apply',{request:altered,token:preview.token},'PUT')).status,409);
 assert.equal((await call('/api/bulk/apply',{request,token:preview.token},'PUT')).status,200);
 const aa=store.db.components.find(c=>c.id===a.id)!,bb=store.db.components.find(c=>c.id===b.id)!;assert.equal(aa.specs.threadCount,8);assert.equal(bb.specs.threadCount,16);assert.equal(aa.specs.coreCount,4);assert.equal(bb.specs.coreCount,6);assert.equal(aa.name,a.name);assert.equal(aa.specs.powerW,0);assert.equal(aa.manufacturer,'Group vendor');
 const before=store.revision;
 for(const fields of [[{path:'name',mode:'set',value:'Unsafe identity'}],[{path:'specs.coreCount',mode:'set',value:2},{path:'specs.coreCount',mode:'clear'}]])assert.equal((await call('/api/bulk/preview',{...request,patch:{fields}})).status,400);
 const board=store.db.components.find(c=>c.category==='Motherboard')!;
 const mixed=await(await call('/api/bulk/preview',{...request,ids:[a.id,board.id],patch:{fields:[{path:'specs.coreCount',mode:'set',value:2}]}})).json();assert.equal(mixed.valid,false);assert.match(mixed.error,/shared/);
 const invalid=await(await call('/api/bulk/preview',{...request,patch:{fields:[{path:'specs.coreCount',mode:'set',value:1.5}]}})).json();assert.equal(invalid.valid,false);assert.equal(store.revision,before);
}));

test('bulk verification applies to mixed statuses and can accompany specification edits',async()=>workspace(async({store,call})=>{
 const cpu=store.db.components.find(c=>c.category==='CPU')!,a={...cpu,id:'verify-cpu-a',verified:true,specs:{coreCount:4}},b={...cpu,id:'verify-cpu-b',verified:false,specs:{coreCount:4}};
 store.replace('components',[...store.db.components,a,b]);
 for(const verified of [false,true]){
  const request={collection:'components',action:'edit',ids:[a.id,b.id],patch:{fields:[{path:'verified',mode:'set',value:verified},{path:'specs.coreCount',mode:'set',value:verified?8:6}]}},preview=await(await call('/api/bulk/preview',request)).json();
  assert.equal(preview.valid,true);for(const row of preview.rows)assert.equal(row.changes.find((field:{path:string})=>field.path==='verified').after,verified);
  assert.equal((await call('/api/bulk/apply',{request,token:preview.token},'PUT')).status,200);for(const c of store.db.components.filter(c=>[a.id,b.id].includes(c.id)))assert.equal(c.verified,verified);
 }
}));
