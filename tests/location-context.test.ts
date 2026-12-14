import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parse} from 'csv-parse/sync';
import {stringify} from 'csv-stringify/sync';
import {seed} from '../server/seed.ts';
import {Store, encodeCSV} from '../server/store.ts';
import {previewImport} from '../server/csv-preview.ts';
import {createApp} from '../server/app.ts';
import {savePCRecord} from '../server/pc-lifecycle.ts';
import {applyStockOperation} from '../server/inventory.ts';
import {registerUnsurveyedPCs} from '../server/hardware-survey.ts';
import {assignment, locationLabels, locationReview, locationChoices, locationSuggestions, matchedLocation, noLink, occupancy, scopeChoices, scopeId} from '../shared/location-context.ts';
import {installationParts, installationSnapshot} from '../shared/installations.ts';
import {locationMatches} from '../shared/inspection.ts';
import {distributionVacancies} from '../shared/location-operations.ts';
import {filterEquipmentSystems,groupEquipmentSystems} from '../shared/equipment-locations.ts';
import {newTransitionScenario,planTransition,transitionMatches} from '../shared/transitions.ts';
import {commissioningChanges,installedConfiguration,stockCounts} from '../shared/inventory.ts';
import type {InstallationLocation} from '../shared/types.ts';

const node=(id:string,name=id,parentId=''):InstallationLocation=>({
  id,name,kind:'Bench',parentId,notes:'',requirementSetId:'',requirementRevision:0,targetConfigurationId:''
});
function fixture(){
  const db=structuredClone(seed);
  db.installationLocations=[node('a','Imaging lab'),node('b','Bench B'),node('c','Imaging lab')];
  return db;
}
test('notes, paths, current scope and selected planner membership are independent',()=>{
  const db=fixture(),pc=db.pcs[0];
  assert.equal(assignment(pc,locationLabels(db)).label,'Unassigned');
  const scenario={...newTransitionScenario(),locationId:'a',pcIds:[pc.id]};
  assert.equal(transitionMatches(db,scenario).length,0);
  assert.equal(planTransition(db,scenario).pcs[0].location,'Unassigned');
  assert.equal(assignment({...pc,installationLocationId:'lost'},locationLabels(db)).state,'missing');
  assert.deepEqual(locationChoices(db).map(c=>c.title),['Imaging lab · a','Bench B','Imaging lab · c']);
  db.pcs[0]=savePCRecord({...pc,installationLocationId:''},db);
  assert.equal(db.pcs[0].locationHistory,undefined);
  assert.deepEqual(db.pcs[0].timeline,pc.timeline);
  for(const id of ['a','b','a','']) {
    db.pcs[0]=savePCRecord({...db.pcs[0],installationLocationId:id},db);
    assert.equal(db.pcs[0].configurationId,pc.configurationId);
    assert.equal(db.pcs[0].location,pc.location);
  }
  assert.equal(db.pcs[0].locationHistory?.length,4);
  assert(!locationMatches(db.pcs[0],new Set(['a']),'current'));
  assert(locationMatches(db.pcs[0],new Set(['a']),'former'));
  assert.equal(matchedLocation(db.pcs[0],'bench b'),'Matched former assignment');
});

test('real IDs never select or group the unlinked and unassigned buckets',()=>{
  const db=fixture();
  db.installationLocations.push(node('__unlinked'),node('__unassigned'));
  db.systems[0].installationLocationId='__unlinked';
  const choices=scopeChoices(db,'None');
  for(const id of ['__unlinked','__unassigned']) {
    const choice=choices.find(choice=>choice.title===id)!;
    assert.equal(scopeId(choice.value),id);
  }
  assert.deepEqual(filterEquipmentSystems(db,'','__unlinked'),[db.systems[0]]);
  assert.deepEqual(filterEquipmentSystems(db,'',scopeId(noLink)),[db.systems[1]]);
  assert.equal(groupEquipmentSystems(db.systems,db,true).length,2);
});

test('literal paths cannot impersonate filter actions, assignment states or duplicate path labels',()=>{
  const db=fixture();
  db.installationLocations=[node('a','Unassigned'),node('b','Twin'),node('c','Twin'),node('d','Twin · b'),
    node('e','Unassigned PCs'),node('f','All locations'),node('g',' unlinked '),node('h','All installations')];
  const choices=scopeChoices(db,'Unassigned PCs');
  assert.equal(new Set(choices.map(c=>c.title)).size,choices.length);
  const labels=locationLabels(db);
  assert.equal(assignment({...db.pcs[0],installationLocationId:'a'},labels).label,'Unassigned · a');
  assert.equal(assignment(db.pcs[0],labels).label,'Unassigned');
  assert.equal(locationChoices(db,n=>n.id==='b')[0].title,'Twin · b');
  assert.equal(labels.get('d'),'Twin · b · d');
  assert.equal(labels.get('h'),'All installations · h');
  db.pcs[0].installationLocationId='b';
  const moved=savePCRecord({...db.pcs[0],installationLocationId:'c'},db);
  assert.match(moved.timeline!.at(-1)!.summary,/Twin \(b\) → Twin \(c\)/);
  assert.equal(moved.locationHistory!.at(-1)!.fromPath,'Twin');
  assert.notEqual(labels.get('g')?.trim().toLowerCase(),'unlinked');
});

test('suggestions deduplicate by case and whitespace without modifying stored text or using notes as bins',()=>{
  const db=fixture();
  db.systems[0].location=' imaging   LAB ';
  db.inventory=[' Shelf 10 ','Shelf 2','shelf  2',''].map((location,i)=>({
    id:String(i),componentId:'ram',tracking:'bulk',assetTag:'',serial:'',quantity:1,location,
    condition:'Serviceable',notes:'',allocations:[],history:[]
  }));
  assert.deepEqual(locationSuggestions(db,'stock'),['Shelf 2','Shelf 10']);
  assert.equal(locationSuggestions(db,'note').filter(s=>s.startsWith('Imaging')).length,1);
  assert(locationSuggestions(db,'reported').includes('Bench B'));
  assert(!locationSuggestions(db,'note').includes('Shelf 2'));
  assert.equal(db.systems[0].location,' imaging   LAB ');
});

test('location review is read-only and identifies records by ID',()=>{
  const db=fixture();
  db.installationLocations.push(node('__unlinked'));
  const copy=structuredClone(db);
  const rows=locationReview(db);
  assert(rows.some(row=>row.record.includes('pc-01')&&row.reason==='Unassigned with note'));
  assert(rows.some(row=>row.reason==='Duplicate path'&&row.record.includes('a, c')));
  assert(rows.some(row=>row.reason==='Former filter ID'));
  assert.deepEqual(db,copy);
});

test('legacy startup keeps ambiguous notes unassigned until reviewed IDs survive a restart and JSON restore',()=>{
  const dir=mkdtempSync(join(tmpdir(),'location-upgrade-')),db=fixture();
  let store:Store|undefined;
  try {
    db.systems[0].location='Imaging lab';
    for(const collection of ['pcs','systems'] as const){
      const table:string[][]=parse(encodeCSV(collection,db[collection]));
      const idx=table[0].indexOf('installationLocationId');
      writeFileSync(join(dir,collection+'.csv'),stringify(table.map(row=>row.filter((_,i)=>i!==idx))));
    }
    writeFileSync(join(dir,'installationLocations.csv'),encodeCSV('installationLocations',db.installationLocations));
    store=new Store(dir);
    const original=structuredClone(store.db),pc=original.pcs[0],equipment=original.systems[0];
    const candidates=locationReview(original).filter(r=>r.link);
    assert.deepEqual(candidates.map(r=>r.link),[
      {collection:'pcs',id:pc.id}, ...original.systems.map(s=>({collection:'systems',id:s.id}))
    ]);
    assert.equal(pc.installationLocationId,undefined);
    assert.equal(equipment.installationLocationId,undefined);
    store.replace('pcs',[savePCRecord({...pc,installationLocationId:'c'},store.db)]);
    store.replace('systems',[{...equipment,installationLocationId:'a'},...original.systems.slice(1)]);
    store.close();
    store=new Store(dir);
    const reopened=structuredClone(store.db);
    assert.equal(reopened.pcs[0].location,'Imaging lab');
    assert.equal(reopened.pcs[0].installationLocationId,'c');
    assert.equal(reopened.pcs[0].locationHistory?.at(-1)?.toId,'c');
    assert.equal(reopened.pcs[0].configurationId,pc.configurationId);
    assert.deepEqual(reopened.systems[0],{...equipment,installationLocationId:'a'});
    assert.deepEqual(reopened.systems.slice(1),original.systems.slice(1));
    assert.deepEqual(locationReview(reopened).filter(r=>r.link).map(r=>r.link),candidates.slice(2).map(r=>r.link));
    const backup=JSON.parse(JSON.stringify(store.backup()));
    store.restore(original);
    store.restore(backup);
    assert.deepEqual(JSON.parse(JSON.stringify(store.db)),JSON.parse(JSON.stringify(reopened)));
  } finally {store?.close();rmSync(dir,{recursive:true,force:true});}
});

test('an in-scope move retains pins, history, quantities and plan selections through CSV, restart and restore',()=>{
  const dir=mkdtempSync(join(tmpdir(),'location-plan-'));
  let store:Store|undefined;
  try {
    const db=fixture(),pc=db.pcs[0];
    const pin={revision:1,at:'2025-01-01T00:00:00Z',name:'Pinned',description:'',connections:[]};
    db.requirementsSets=[{id:'pin',name:'Pinned',description:'',versions:[pin]}];
    db.installationLocations=[node('parent'),node('a','Left','parent'),
      {...node('b','Right','parent'),requirementSetId:'pin',requirementRevision:1,requirementSnapshot:pin}];
    pc.installationLocationId='a';
    db.inventory=[{id:'lot',tracking:'bulk',componentId:'ram',quantity:3,condition:'Serviceable',location:'Shelf',
      assetTag:'',serial:'',notes:'',history:[],allocations:[]}];
    store=new Store(dir);
    store.restore(db);
    const scenario={...newTransitionScenario(),locationId:'parent',pcIds:[pc.id]};
    store.savePlan({id:'plan',scenario,draft:null,workspaceRevision:store.revision,draftWorkspaceRevision:''},'missing');
    store.replace('pcs',[savePCRecord({...store.db.pcs[0],installationLocationId:'b'},store.db)]);
    const saved=JSON.stringify(store.backup());
    for(const collection of ['pcs','systems','installationLocations','requirementsSets','inventory'] as const){
      const preview=previewImport(store,collection,encodeCSV(collection,store.db[collection]),2);
      assert(preview.valid,preview.error);
      store.replace(collection,preview.candidate);
    }
    store.close();
    store=new Store(dir);
    const reopened=store.backup();
    assert.deepEqual(JSON.parse(JSON.stringify(reopened)),JSON.parse(saved));
    store.restore(JSON.parse(saved));
    assert.deepEqual(store.plans()[0].scenario?.pcIds,[pc.id]);
    assert.notEqual(store.plans()[0].workspaceRevision,store.revision);
    assert.deepEqual(transitionMatches(store.db,scenario).map(p=>p.id),[pc.id]);
    assert.equal(store.db.installationLocations[2].requirementSnapshot?.name,'Pinned');
    assert.equal(store.db.pcs[0].locationHistory?.at(-1)?.fromId,'a');
    assert.equal(store.db.pcs[0].installationLocationId,'b');
    assert.equal(store.db.inventory[0].quantity,3);
  } finally {store?.close();rmSync(dir,{recursive:true,force:true});}
});

test('direct service vacancy and registration differ for donors, descendants and retired links',()=>{
  const db=fixture(),a=db.installationLocations[0];
  db.installationLocations[1].parentId='a';
  db.pcs[0].installationLocationId='b';
  assert(occupancy(a,db).canRegister);
  db.pcs[0].installationLocationId='a';
  db.pcs[0].lifecycle='Parts only';
  assert(occupancy(a,db).needsPC && !occupancy(a,db).canRegister);
  assert.equal(distributionVacancies(db,'a',false).length,1);
  assert.throws(()=>registerUnsurveyedPCs({locationIds:['a'],survey:{status:'uninspected',configurationId:'',evidence:'List'}},db),/already has a PC/);
  db.pcs[0].lifecycle='Retired';
  assert(occupancy(a,db).canRegister);
  assert.equal(occupancy(a,db).direct,1);
});

test('equipment and path edits have distinct commissioning findings without moving PCs',()=>{
  for(const pinned of [true,false]){
    const db=fixture(),pc=db.pcs[0],system=db.systems[0];
    pc.installationLocationId='a';
    if(pinned)pc.buildSettings!.requirementSetId='pin';
    pc.snapshot={at:new Date().toISOString(),configuration:installedConfiguration(pc,db),components:[],
      installation:installationSnapshot(pc,db),system:structuredClone(system)};
    assert.deepEqual(commissioningChanges(pc,db),[]);
    system.installationLocationId='b';
    assert.deepEqual(commissioningChanges(pc,db),pinned?[]:['Equipment changed: installation link.']);
    delete system.installationLocationId;
    system.location='Note';
    assert.deepEqual(commissioningChanges(pc,db),pinned?[]:['Equipment changed: location note.']);
    db.installationLocations[0].parentId='b';
    assert.match(commissioningChanges(pc,db)[0],/path changed/);
    assert.equal(pc.snapshot.installation?.path,'Imaging lab');
    assert.equal(pc.locationHistory,undefined);
  }
});

test('discovery, relocation, deliberate and legacy removal conserve stock and record intent',()=>{
  const dir=mkdtempSync(join(tmpdir(),'location-return-')),store=new Store(dir);
  try {
    const db=fixture();
    db.pcs[0].installationLocationId='a';
    db.pcs[0].lifecycle='Parts only';
    store.restore(db);
    const {next}=store.previewInspection({id:'obs',sessionId:'session',pcId:db.pcs[0].id,observedAt:'2025-01-01T00:00:00Z',
      actor:'Tester',evidence:'Two modules',method:'opened-case',reportedLocation:'Elsewhere',coverage:[],finished:false,
      discoveries:[{componentId:'ram',quantity:2,serial:'',assetTag:'',notes:''}]});
    next.pcs[0]=savePCRecord({...next.pcs[0],installationLocationId:'b'},next);
    const stock=next.inventory[0];
    assert.equal(stock.location,'');
    assert.equal(next.pcs[0].inspections?.[0].locationPath,'Imaging lab');
    assert.equal(installationParts('b',next)[0].allocation.quantity,2);
    const second=structuredClone(next.pcs[0]);
    second.id='other';
    second.inspections![0].locationPath='Bench B';
    const repeated={...next,pcs:[next.pcs[0],second],inventory:[{...stock,location:'Imaging lab'}]};
    for(const pcs of [repeated.pcs,[...repeated.pcs].reverse()]){
      assert(locationReview({...repeated,pcs}).some(row=>row.reason==='Home matches discovery text'));
    }
    const remove={action:'remove',allocationId:stock.allocations[0].id,quantity:1,version:2};
    assert.throws(()=>applyStockOperation(stock,remove,next),/Choose/);
    assert.throws(()=>applyStockOperation(stock,{...remove,returnIntent:'home',destinationLocation:'A'},next),/stock home/);
    const unknown={...remove,returnIntent:'unknown',destinationLocation:''};
    const same=applyStockOperation(stock,unknown,next);
    assert(!same.additionalStock);
    assert.deepEqual(stockCounts(same.stock),{reserved:0,installed:1,unallocated:1,available:0});
    const known={...stock,location:'A'};
    assert(locationReview({...next,inventory:[{...stock,location:'Imaging lab'}]}).some(r=>r.reason==='Home matches discovery text'));
    assert(locationReview({...next,inventory:[same.stock]}).some(r=>r.reason==='Unknown stock home'));
    for(const action of [unknown,{...remove,returnIntent:'other',destinationLocation:'C'}]){
      const split=applyStockOperation(known,action,next);
      assert.equal(split.additionalStock?.location,action.destinationLocation);
      assert.equal(split.stock.quantity+split.additionalStock!.quantity,2);
      assert.equal(stockCounts(split.stock).installed,1);
    }
    const confirmed=applyStockOperation(known,{...remove,returnIntent:'home',destinationLocation:'A'},next);
    assert.match(confirmed.stock.history.at(-1)!.notes,/^Confirmed stock home/);
    assert(!confirmed.additionalStock);
    const result=applyStockOperation(known,{...remove,version:1,notes:'x'.repeat(10000)},next);
    assert.match(result.stock.history.at(-1)!.notes,/^Assumed stock home/);
    assert.equal(result.additionalStock,undefined);
  } finally {store.close();rmSync(dir,{recursive:true,force:true});}
});

test('CSV v2 distinguishes omitted and blank links on both routes and binds the preview version',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'location-csv-')),app=createApp(dir),store:Store=app.locals.store;
  const server=app.listen(0,'127.0.0.1');
  try {
    await new Promise<void>((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
    const address=server.address();
    assert(address && typeof address!=='string');
    function post(path:string,body:object,revision=store.revision){
      return fetch(`http://127.0.0.1:${(address as import('node:net').AddressInfo).port}/api/${path}`,
        {method:'POST',headers:{'Content-Type':'application/json','If-Match':revision},body:JSON.stringify(body)});
    }
    for(const collection of ['pcs','systems'] as const)for(const direct of [true,false]){
      const db=fixture();
      db[collection][0].installationLocationId='a';
      store.restore(db);
      const table:string[][]=parse(encodeCSV(collection,[{...db[collection][0],name:'New label'}]));
      const idx=table[0].indexOf('installationLocationId');
      const csv=stringify(table.map(row=>row.filter((_,i)=>i!==idx)));
      const legacy=await (await post('import/preview',{collection,csv})).json();
      assert.equal(legacy.links.cleared,1);
      assert.match(legacy.warning,/version 2/);
      const v2={collection,csv,version:2};
      const preview=await (await post('import/preview',v2)).json();
      assert.equal(preview.links.kept,1);
      assert.equal((await post('import/apply',{...v2,token:legacy.token})).status,409);
      assert.equal((await post(collection+'/import',{csv,version:3})).status,400);
      async function apply(csv:string,version=2,revision=store.revision){
        const body={...v2,csv,version};
        if(direct)return post(collection+'/import',{csv,version},revision);
        const {token}=await (await post('import/preview',body)).json();
        return post('import/apply',{...body,token},revision);
      }
      for(const version of [1,2]){
        const before=store.revision;
        assert.equal((await apply(csv,version,'stale')).status,409);
        const invalid=encodeCSV(collection,[{...db[collection][0],installationLocationId:'b'},
          {...db[collection][0],id:'bad-row',installationLocationId:'missing'}]);
        assert.equal((await apply(invalid,version)).status,400);
        assert.equal(store.revision,before);
        assert.equal(store.db[collection][0].installationLocationId,'a');
      }
      assert.equal((await apply(csv)).status,200);
      const saved=store.db[collection][0];
      assert.equal(saved.name,'New label');
      assert.equal(saved.installationLocationId,'a');
      if(collection==='pcs')assert.equal(store.db.pcs[0].locationHistory,undefined);
      const current=store.revision;
      assert.equal((await apply(encodeCSV(collection,[{...saved,installationLocationId:'lost'}]))).status,400);
      assert.equal(store.revision,current);
      const result=await apply(encodeCSV(collection,[{...saved,installationLocationId:''}]));
      assert.equal(result.status,200);
      assert.equal((await result.json()).links.cleared,1);
      assert.equal(store.db[collection][0].installationLocationId,undefined);
      if(collection==='pcs')assert.equal(store.db.pcs[0].locationHistory?.length,1);

      // A supplied link assigns both existing and new rows. Missing rows stay untouched.
      const existing=store.db[collection][0];
      const linked=encodeCSV(collection,[{...existing,installationLocationId:'b'},
        {...db[collection][0],id:'new-row',installationLocationId:'b'}]);
      assert.equal((await apply(linked)).status,200);
      assert.equal(store.db[collection].find(r=>r.id==='new-row')?.installationLocationId,'b');
      const withoutColumn=stringify(table.map((row,i)=>row.map((cell,j)=>i&&j===0?'third-row':cell).filter((_,j)=>j!==idx)));
      assert.equal((await apply(withoutColumn)).status,200);
      assert.equal(store.db[collection].find(r=>r.id==='third-row')?.installationLocationId,undefined);

      // A legacy file with an explicit column still sets or clears the verified ID.
      for(const id of ['a','']){
        const row=store.db[collection][0];
        const result=await apply(encodeCSV(collection,[{...row,installationLocationId:id}]),1);
        assert.equal(result.status,200);
        assert.match((await result.json()).warning,/Legacy/);
        assert.equal(store.db[collection][0].installationLocationId,id||undefined);
      }

      // The legacy policy can still clear a link on omission and must report it.
      store.restore(db);
      const before=await (await post('import/preview',{collection,csv})).json();
      const old=direct?await post(collection+'/import',{csv}):await post('import/apply',{collection,csv,token:before.token});
      assert.equal(old.status,200);
      const summary=await old.json();
      assert.equal(summary.links.cleared,1);
      assert.match(summary.warning,/Legacy/);
      assert.equal(store.db[collection][0].installationLocationId,undefined);
    }
  } finally {store.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));rmSync(dir,{recursive:true,force:true});}
});
