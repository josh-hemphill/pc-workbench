import {buildInspection,inspectionInputSchema} from './inspection.ts';
import {buildIdentification,identificationSchema} from './component-identification.ts';
import {buildComponentMerge,componentMergeSchema} from './component-merge.ts';
import {parseInventoryArchive} from './inventory-archive.ts';
import {inventoryDeletionReason,type ArchivedInventory} from '../shared/inventory-archive.ts';
import {componentUsage,componentDeletionBlockers} from '../shared/component-usage.ts';
import {planInputSchema,parsePlans,type PlanSnapshot,type StoredPlan} from '../shared/transition-plans.ts';
import {parseCatalogChoices,type CatalogChoiceKey} from '../shared/catalog-choices.ts';
import {isPCInstallationKind} from '../shared/types.ts';
import fs from 'node:fs';
import type {EnrichmentJob} from '../shared/catalog-quality.ts';
import { isThemePreference, type ThemePreference } from '../shared/appearance.ts';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {durableWrite} from './persistence.ts';
import path from 'node:path';
import {parse} from 'csv-parse/sync';
import {stringify} from 'csv-stringify/sync';
import {schemas, type Collection} from './schema.ts';
import {seed} from './seed.ts';
import type {Database} from '../shared/types.ts';
import {checkConfiguration} from '../shared/compatibility.ts';
export const collections:Collection[]=['components','systems','configurations','pcs','inventory','requirementsSets','installationLocations'];
const fields:Record<Collection,string[]>={requirementsSets:['id','name','description','versions'],installationLocations:['id','name','kind','parentId','requirementSetId','requirementRevision','targetConfigurationId','notes','requirementSnapshot'],components:['id','name','category','manufacturer','model','family','identityKind','specs','source','verified'],systems:['id','name','location','description','connections','installationLocationId'],configurations:['id','name','description','systemId','status','updatedAt','placements','storage','notes','software','portMappings','revision','approvalSnapshot','approvalHistory','requirementSetId','requirementRevision','requirementSnapshot'],pcs:['id','name','serial','location','configurationId','notes','buildSettings','lifecycle','software','commissioning','timeline','snapshot','snapshots','installationLocationId','hardwareSurvey','inspections','locationHistory'],inventory:['id','componentId','tracking','serial','assetTag','quantity','location','condition','notes','allocations','history','supplier','purchaseOrder','reorderLevel','repairReference','supplierReturnReference']};
const nested=new Set(['inspections','locationHistory','hardwareSurvey','specs','connections','placements','storage','buildSettings','allocations','history','software','portMappings','approvalSnapshot','approvalHistory','commissioning','timeline','snapshot','snapshots','versions','requirementSnapshot']);
const maxCSVRecordSize=64*1024*1024;
function spreadsheetCell(value:unknown) {return typeof value==='string'&&/^[\s]*[=+@-]/.test(value)?`'${value}`:value;}
export function encodeCSV(collection:Collection,rows:unknown[],spreadsheet=false):string {return stringify(rows.map(row=>Object.fromEntries(Object.entries(row as object).map(([k,v])=>[k,spreadsheet?spreadsheetCell(nested.has(k)?JSON.stringify(v):typeof v==='boolean'?String(v):v):nested.has(k)?JSON.stringify(v):typeof v==='boolean'?String(v):v]))),{header:true,columns:fields[collection]});}
export function decodeCSV(collection:Collection,text:string,currentComponents:Database['components']=[],currentPCs:Database['pcs']=[],preserveAssignments?: ReadonlyMap<string, string>):unknown[] {
 const currentById=new Map(currentComponents.map(c=>[c.id,c]));
 const normalize=(value:string)=>value.trim().replace(/[ _-]/g,'').toLowerCase();
 const headers=new Map(fields[collection].map(field=>[normalize(field),field]));
 if(collection==='installationLocations')headers.set('locationid','id');
 if(collection==='components'){for(const alias of ['mpn','partnumber','modelnumber','manufacturerpartnumber'])headers.set(alias,'model');for(const alias of ['series','familyseries','family/series'])headers.set(alias,'family');}
 const firstLine=text.replace(/^\uFEFF/,'').split(/\r?\n/).find(line=>line.trim())??'';
 // Spreadsheet regional settings often use semicolons or tabs. Match known
 // header names rather than guessing from punctuation in the data rows.
 let delimiter=',',best=-1;
 for(const candidate of [',',';','\t'])try{const cells=parse(firstLine,{delimiter:candidate})[0] as string[]|undefined;const score=cells?.filter(cell=>headers.has(normalize(cell))).length??0;if(score>best){best=score;delimiter=candidate;}}catch{ /* Let the full parser report malformed CSV. */ }
 let headerSeen=false;
 const records=parse(text,{delimiter,bom:true,skip_empty_lines:true,max_record_size:maxCSVRecordSize,info:true,columns:(columns:string[])=>{
  headerSeen=true;const canonical=columns.map(column=>headers.get(normalize(column))??column.trim());
  if(!canonical.includes('id'))throw Error('CSV is missing the ID column. Use id (or Location ID for installation locations).');
  const seen=new Set<string>();for(const column of canonical){if(seen.has(column))throw Error(`CSV has duplicate column ${JSON.stringify(column)}. Keep one column for each field.`);seen.add(column);}
  const unknown=canonical.filter(column=>!fields[collection].includes(column));if(unknown.length)throw Error(`Unknown CSV columns: ${unknown.join(', ')}. Use the exported ${collection} CSV as a template.`);
  return canonical;
 }}) as {record:Record<string,string>;info:{lines:number}}[];
 if(!headerSeen)throw Error('CSV must include a header row with an ID column.');
 const entries=records.filter(({record})=>Object.values(record).some(value=>value.trim()));
 if(entries.length>10000)throw Error('CSV limit is 10,000 records.');
 const seenIds=new Map<string,number>();
 for(const {record,info} of entries){if(!record.id?.trim())throw Error(`CSV row ${info.lines}: missing record ID.`);const previous=seenIds.get(record.id);if(previous!==undefined)throw Error(`CSV contains duplicate record ID ${JSON.stringify(record.id)} on rows ${previous} and ${info.lines}.`);seenIds.set(record.id,info.lines);}
 const rows=entries.map(entry=>entry.record);
 return rows.map((row:Record<string,string>,i:number)=>{try{const item:Record<string,unknown>={...row};
  // Detect omission before the optional-cell decoder removes an explicit blank.
  if(preserveAssignments && !Object.hasOwn(row,'installationLocationId')) {
    const link = preserveAssignments.get(row.id);
    if(link) item.installationLocationId = link;
  }
  if(collection==='components')for(const key of ['model','family','identityKind'] as const){if(!Object.hasOwn(row,key)){const current=currentById.get(row.id);if(current?.[key]!==undefined)item[key]=current[key];}else if(!row[key].trim())delete item[key];}for(const k of Object.keys(item)){if(nested.has(k)){if(!row[k]&&k!=='buildSettings'){delete item[k];continue;}item[k]=k==='buildSettings'&&!row[k]?null:JSON.parse(row[k]);}if(k==='requirementSetId'&&!row[k]&&collection!=='installationLocations'){delete item[k];continue;}if(['revision','lifecycle','reorderLevel','requirementRevision','installationLocationId'].includes(k)&&!item[k]){delete item[k];continue;}if(['revision','reorderLevel','requirementRevision'].includes(k)){if(!/^\d+$/.test(row[k]))throw Error(`${k} must be a nonnegative whole number`);item[k]=Number(row[k]);}if(k==='quantity'){if(!/^\d+$/.test(row[k]))throw Error('quantity must be a nonnegative whole number');item[k]=Number(row[k]);}if(k==='verified'){if(!['true','false','1','0'].includes(row[k]))throw Error('verified must be true or false');item[k]=['true','1'].includes(row[k]);}}if(collection==='pcs')for(const key of ['hardwareSurvey','inspections','locationHistory'] as const)if(!Object.hasOwn(row,key)){const current=currentPCs.find(pc=>pc.id===row.id);if(current?.[key])item[key]=current[key];}return schemas[collection].parse(item);}catch(e){throw Error(`CSV row ${entries[i].info.lines}: ${e instanceof Error?e.message:e}`);}});
}
export class PlanConflict extends Error {}
export class WorkspaceRecoveryError extends Error {constructor(reason:string){super(`${reason} Stop and restart the server to recover the workspace before making more changes.`);}}
interface CommitOptions {
 initial?:boolean;
 plans?:StoredPlan[];
 archives?:ArchivedInventory[];
 expectedBackupRevision?:string;
 preserveRecords?:boolean;
}
export class Store {
 db:Database;
 private snapshotTime=0;
 private recoveryReason='';
 get recoveryRequired(){return !!this.recoveryReason;}
 assertWritable(){if(this.closed)throw new WorkspaceRecoveryError('The SQLite workspace is closed.');if(this.recoveryReason)throw new WorkspaceRecoveryError(this.recoveryReason);}
 private requireRecovery(reason:string){this.recoveryReason=reason;return new WorkspaceRecoveryError(reason);}
 private sqlite:DatabaseSync;
 private storedRevision='';
 private closed=false;
 public dir:string;
 constructor(dir:string){
  this.dir=dir;
  if(typeof DatabaseSync!=='function'||typeof DatabaseSync.prototype.prepare!=='function')throw Error('Native SQLite is unavailable. Use Node.js 26.12 or a later Node 26 release.');
  fs.mkdirSync(dir,{recursive:true});this.db=structuredClone(seed);
  this.sqlite=new DatabaseSync(path.join(dir,'workbench.sqlite'));
  try {
   this.sqlite.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS inventory_archive(id TEXT PRIMARY KEY,payload TEXT NOT NULL CHECK(json_valid(payload)));
    CREATE TABLE IF NOT EXISTS transition_plans(id TEXT PRIMARY KEY,payload TEXT NOT NULL CHECK(json_valid(payload)));
    CREATE TABLE IF NOT EXISTS workspace_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS records(collection TEXT NOT NULL,id TEXT NOT NULL,ordinal INTEGER NOT NULL,payload TEXT NOT NULL CHECK(json_valid(payload)),PRIMARY KEY(collection,id));
    CREATE TABLE IF NOT EXISTS record_references(source_collection TEXT NOT NULL,source_id TEXT NOT NULL,field TEXT NOT NULL,target_collection TEXT NOT NULL,target_id TEXT NOT NULL,
     FOREIGN KEY(source_collection,source_id) REFERENCES records(collection,id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
     FOREIGN KEY(target_collection,target_id) REFERENCES records(collection,id) DEFERRABLE INITIALLY DEFERRED);`);
   const initialized=this.sqlite.prepare("SELECT value FROM workspace_meta WHERE key='initialized'").get();
   if(!initialized){
    let initial:unknown=structuredClone(seed);const journal=path.join(dir,'.restore-journal.json');
    if(fs.existsSync(journal))initial=JSON.parse(fs.readFileSync(journal,'utf8'));
    else for(const collection of collections){const filename=path.join(dir,`${collection}.csv`);if(fs.existsSync(filename))(initial as Record<string,unknown>)[collection]=decodeCSV(collection,fs.readFileSync(filename,'utf8'));}
    const validated=this.validateBackup(initial);this.commit(validated,{initial:true,plans:parsePlans((initial as {transitionPlans?:unknown}).transitionPlans??[]),archives:parseInventoryArchive((initial as {archivedInventory?:unknown}).archivedInventory??[])});this.db=validated;
   }else{
    const loaded={} as Database;for(const collection of collections)(loaded[collection] as unknown[])=this.sqlite.prepare('SELECT payload FROM records WHERE collection=? ORDER BY ordinal').all(collection).map(row=>schemas[collection].parse(JSON.parse(row.payload as string)));
    const choices=this.sqlite.prepare("SELECT value FROM workspace_meta WHERE key='catalog-choices'").get();
    if(choices)loaded.catalogChoices=parseCatalogChoices(JSON.parse(String(choices.value)));
    this.validateReferences(loaded);this.db=loaded;this.storedRevision=(this.sqlite.prepare("SELECT value FROM workspace_meta WHERE key='revision'").get()?.value as string)||this.revision;
   }
  }catch(error){this.sqlite.close();throw error;}
 }
 close(){if(this.closed)return;this.sqlite.close();this.closed=true;}
 getEnrichmentJobs():EnrichmentJob[]{const row=this.sqlite.prepare("SELECT value FROM workspace_meta WHERE key='enrichment-queue'").get();return row?JSON.parse(String(row.value)):[];}
 setEnrichmentJobs(jobs:EnrichmentJob[]){this.assertWritable();this.sqlite.prepare('INSERT OR REPLACE INTO workspace_meta(key,value) VALUES(?,?)').run('enrichment-queue',JSON.stringify(jobs));}
 getLegacyThemePreference():ThemePreference|null {
  const value=this.sqlite.prepare("SELECT value FROM workspace_meta WHERE key='theme'").get()?.value;
  return isThemePreference(value)?value:null;
 }
 /** Called only inside a transaction; tests can inject failures between collection writes. */
 persist(collection:Collection,rows:unknown[]){
  for(const row of rows)if(Buffer.byteLength(encodeCSV(collection,[row]))>maxCSVRecordSize)throw Error('A CSV record exceeds the 64 MiB limit; archive or split history before continuing.');
  if(!this.sqlite.isTransaction)throw Error('Collection writes require a SQLite transaction.');
  this.sqlite.prepare('DELETE FROM records WHERE collection=?').run(collection);
  const insert=this.sqlite.prepare('INSERT INTO records(collection,id,ordinal,payload) VALUES(?,?,?,?)');
  rows.forEach((row,index)=>insert.run(collection,(row as {id:string}).id,index,JSON.stringify(row)));
 }
 private commit(next:Database,{initial=false,plans,archives,expectedBackupRevision,preserveRecords=false}:CommitOptions={}){
  this.assertWritable();
  this.sqlite.exec('BEGIN IMMEDIATE');
  try{
   const revision=this.sqlite.prepare("SELECT value FROM workspace_meta WHERE key='revision'").get()?.value;
   if(!initial&&revision!==this.storedRevision)throw Error('Workspace changed in another connection. Reload before saving.');
   if(expectedBackupRevision!==undefined&&this.backupRevision!==expectedBackupRevision)throw new PlanConflict('Saved plans or archived inventory changed. Preview the merge again.');
   if(!preserveRecords){
    this.sqlite.exec('DELETE FROM record_references');
    for(const collection of collections)this.persist(collection,next[collection]);
    this.writeReferences(next);
   }
   if(plans!==undefined){this.sqlite.exec('DELETE FROM transition_plans');for(const plan of plans)this.sqlite.prepare('INSERT INTO transition_plans(id,payload) VALUES(?,?)').run(plan.id,JSON.stringify(plan));}
   if(archives!==undefined){this.sqlite.exec('DELETE FROM inventory_archive');for(const archive of archives)this.sqlite.prepare('INSERT INTO inventory_archive(id,payload) VALUES(?,?)').run(archive.id,JSON.stringify(archive));}
   const choices=JSON.stringify(next.catalogChoices);
   if(choices!==JSON.stringify(this.db.catalogChoices)){
    if(preserveRecords)this.snapshot();
    if(choices===undefined)this.sqlite.prepare("DELETE FROM workspace_meta WHERE key='catalog-choices'").run();
    else this.sqlite.prepare("INSERT OR REPLACE INTO workspace_meta(key,value) VALUES('catalog-choices',?)").run(choices);
   }
   const nextRevision=createHash('sha256').update(JSON.stringify(next)).digest('hex');
   this.sqlite.prepare('INSERT OR REPLACE INTO workspace_meta(key,value) VALUES(?,?)').run('revision',nextRevision);
   this.sqlite.prepare('INSERT OR REPLACE INTO workspace_meta(key,value) VALUES(?,?)').run('initialized','1');
   this.sqlite.exec('COMMIT');this.storedRevision=nextRevision;
  }catch(error){try{this.sqlite.exec('ROLLBACK');}catch{throw this.requireRecovery('SQLite rollback could not be confirmed.');}throw error;}
 }
 private writeReferences(db:Database){
  const insert=this.sqlite.prepare('INSERT INTO record_references(source_collection,source_id,field,target_collection,target_id) VALUES(?,?,?,?,?)');
  const link=(collection:Collection,id:string,field:string,target:Collection,targetId?:string)=>{if(targetId)insert.run(collection,id,field,target,targetId);};
  for(const set of db.requirementsSets)for(const version of set.versions)for(const required of version.constraints?.requiredComponents||[])link('requirementsSets',set.id,`required:${version.revision}:${required.componentId}`,'components',required.componentId);
  for(const location of db.installationLocations){link('installationLocations',location.id,'parentId','installationLocations',location.parentId);link('installationLocations',location.id,'requirementSetId','requirementsSets',location.requirementSetId);link('installationLocations',location.id,'targetConfigurationId','configurations',location.targetConfigurationId);}
  for(const config of db.configurations){link('configurations',config.id,'requirementSetId','requirementsSets',config.requirementSetId);link('configurations',config.id,'systemId','systems',config.systemId);for(const placement of config.placements)link('configurations',config.id,`placement:${placement.id}`,'components',placement.componentId);}
  for(const system of db.systems)link('systems',system.id,'installationLocationId','installationLocations',system.installationLocationId);
  for(const pc of db.pcs){link('pcs',pc.id,'installationLocationId','installationLocations',pc.installationLocationId);link('pcs',pc.id,'buildSettings.requirementSetId','requirementsSets',pc.buildSettings?.requirementSetId);link('pcs',pc.id,'hardwareSurvey.configurationId','configurations',pc.hardwareSurvey?.configurationId);link('pcs',pc.id,'configurationId','configurations',pc.configurationId);link('pcs',pc.id,'buildSettings.systemId','systems',pc.buildSettings?.systemId);}
  for(const stock of db.inventory){link('inventory',stock.id,'componentId','components',stock.componentId);for(const allocation of stock.allocations)link('inventory',stock.id,`allocation:${allocation.id}`,'pcs',allocation.pcId);}
 }
 validateReferences(db:Database){
  for(const set of db.requirementsSets)if(set.versions.some((version,index)=>index>0&&version.revision<=set.versions[index-1].revision))throw Error(`${set.name}: requirements revisions must increase`);
  const binding=(record:{requirementSetId?:string;requirementRevision?:number;requirementSnapshot?:Database['requirementsSets'][number]['versions'][number]},name:string)=>{if(!record.requirementSetId){if(record.requirementRevision)throw Error(`${name}: select a requirements set for the revision`);return;}const set=db.requirementsSets.find(set=>set.id===record.requirementSetId);const version=set?.versions.find(v=>v.revision===record.requirementRevision);if(!version)throw Error(`${name}: requirements set or revision not found`);if(record.requirementSnapshot&&JSON.stringify(record.requirementSnapshot)!==JSON.stringify(version))throw Error(`${name}: requirements snapshot does not match the published revision`);};
  for(const set of db.requirementsSets)for(const version of set.versions)for(const required of version.constraints?.requiredComponents||[])if(!db.components.some(c=>c.id===required.componentId))throw Error(`${set.name}: required component not found`);
  for(const location of db.installationLocations){binding(location,location.name);if(location.targetConfigurationId&&!db.configurations.some(c=>c.id===location.targetConfigurationId))throw Error(`${location.name}: target configuration not found`);const visited=new Set<string>([location.id]);let parent=location.parentId;while(parent){if(visited.has(parent))throw Error(`${location.name}: installation location hierarchy contains a cycle`);visited.add(parent);const found=db.installationLocations.find(l=>l.id===parent);if(!found)throw Error(`${location.name}: parent installation location not found`);parent=found.parentId;}}
  for(const system of db.systems)if(system.installationLocationId&&!db.installationLocations.some(location=>location.id===system.installationLocationId))throw Error(`${system.name}: installation location not found`);
  for(const config of db.configurations)binding(config,config.name);
  for(const pc of db.pcs){if(pc.buildSettings)binding(pc.buildSettings,pc.name);if(pc.installationLocationId){const location=db.installationLocations.find(l=>l.id===pc.installationLocationId);if(!location)throw Error(`${pc.name}: installation location not found`);if(!isPCInstallationKind(location.kind))throw Error(`${pc.name}: PCs can only be installed at a Station, Bench or System location`);}}
 for(const cfg of db.configurations){if(cfg.systemId&&!db.systems.some(s=>s.id===cfg.systemId))throw Error(`${cfg.name}: equipment system not found`);for(const p of cfg.placements)if(!db.components.some(c=>c.id===p.componentId))throw Error(`${cfg.name}: component ${p.componentId} not found`);}for(const pc of db.pcs){if(pc.hardwareSurvey?.configurationId&&!db.configurations.some(c=>c.id===pc.hardwareSurvey!.configurationId))throw Error(`${pc.name}: assumed configuration not found`);if(pc.configurationId&&!db.configurations.some(c=>c.id===pc.configurationId))throw Error(`${pc.name}: configuration not found`);if(pc.buildSettings?.systemId&&!db.systems.some(s=>s.id===pc.buildSettings!.systemId))throw Error(`${pc.name}: recorded equipment system not found`);}
  const serials=new Set<string>(),tags=new Set<string>(),allocations=new Set<string>(),movements=new Set<string>();
  for(const stock of db.inventory){if(!db.components.some(c=>c.id===stock.componentId))throw Error(`Stock ${stock.id}: component not found`);if(stock.tracking==='serialized'){const key=`${stock.componentId}:${stock.serial.trim().toLowerCase()}`;if(serials.has(key))throw Error('Duplicate serial number for this component type');serials.add(key);}if(stock.assetTag.trim()){const key=stock.assetTag.trim().toLowerCase();if(tags.has(key))throw Error('Duplicate inventory asset / lot tag');tags.add(key);}for(const a of stock.allocations){const pc=db.pcs.find(p=>p.id===a.pcId);if(!pc)throw Error(`Stock ${stock.id}: allocated PC not found; remove or release its components first`);if(pc.lifecycle==='Retired')throw Error(`Stock ${stock.id}: retired PC ${pc.name} cannot have current reservations or installations`);if(allocations.has(a.id))throw Error('Duplicate allocation ID across inventory records');allocations.add(a.id);}for(const e of stock.history){if(movements.has(e.id))throw Error('Duplicate movement ID across inventory records');movements.add(e.id);}}
 }
 validateReplacement(collection:Collection,rows:unknown[]){if(rows.length>10000)throw Error('CSV limit is 10,000 records.');const parsed=rows.map(row=>schemas[collection].parse(row));if(new Set(parsed.map(r=>r.id)).size!==parsed.length)throw Error('Duplicate record IDs');if(collection==='inventory')for(const stock of this.db.inventory){const replacement=parsed.find(r=>r.id===stock.id) as Database['inventory'][number]|undefined;if(!replacement&&(stock.history.length||stock.allocations.length))throw Error('Inventory with history cannot be deleted by replacement; use Delete inventory record to retain its history in the archive');if(replacement&&(replacement.componentId!==stock.componentId||replacement.tracking!==stock.tracking))throw Error('Existing stock component identity and tracking mode cannot change; use whole-workspace restore for recovery.');}const next={...this.db,[collection]:parsed};if(collection==='components')for(const component of this.db.components)if(!next.components.some(c=>c.id===component.id)){const uses=componentUsage(component.id,next);if(uses.length)throw Error(`Cannot delete component “${component.name}” (${component.id}): still referenced by ${uses.map(use=>`${use.kind} “${use.name}” (${use.id}): ${use.detail}`).join('; ')}`);}this.validateReferences(next);if(collection==='configurations')for(const config of next.configurations)if(config.status==='Approved'&&checkConfiguration(config,next).status==='Conflicts')throw Error(`${config.name}: resolve compatibility conflicts before approval`);if(collection==='requirementsSets')for(const existing of this.db.requirementsSets){const updated=next.requirementsSets.find(set=>set.id===existing.id);if(!updated&&existing.versions.length)throw Error('Published requirement revisions cannot be deleted.');if(updated&&JSON.stringify(updated.versions.slice(0,existing.versions.length))!==JSON.stringify(existing.versions))throw Error('Published requirement revisions are immutable; append a new revision.');}return next;}
 replace(collection:Collection,rows:unknown[]){this.assertWritable();const next=this.validateReplacement(collection,rows);this.snapshot();this.commit(next);this.db=next;}
 saveCatalogChoice(key:CatalogChoiceKey,values:unknown){
  this.assertWritable();
  if(values===undefined)throw Error('Send a list of values or null to restore built-in choices.');
  const overrides:Record<string,unknown>={...this.db.catalogChoices};
  if(values===null)delete overrides[key];
  else overrides[key]=values;
  const choices=parseCatalogChoices(overrides),next={...this.db};
  if(Object.keys(choices).length)next.catalogChoices=choices;
  else delete next.catalogChoices;
  this.commit(next,{preserveRecords:true});
  this.db=next;
 }
 snapshot(){this.snapshotTime=Math.max(Date.now(),this.snapshotTime+1);const dir=path.join(this.dir,'backups');fs.mkdirSync(dir,{recursive:true});durableWrite(path.join(dir,`rolling-${this.snapshotTime}-${randomUUID()}.json`),JSON.stringify(this.backup()));const files=fs.readdirSync(dir).filter(name=>name.startsWith('rolling-')).sort();for(const name of files.slice(0,Math.max(0,files.length-10)))fs.unlinkSync(path.join(dir,name));}
 previewInspection(input:unknown){const parsed=inspectionInputSchema.parse(input),baseline=this.backupRevision,result=buildInspection(this.db,parsed);return {...result,next:this.validateBackup(result.next),baseline,token:createHash('sha256').update(JSON.stringify({input:parsed,revision:baseline})).digest('hex')};}
 saveInspection(input:unknown,token:string){this.assertWritable();const parsed=inspectionInputSchema.parse(input),result=this.previewInspection(parsed);if(result.duplicate)return result.preview;if(result.token!==token)throw new PlanConflict('Workspace or observations changed. Review the inspection again.');this.snapshot();this.commit(result.next,{expectedBackupRevision:result.baseline});this.db=result.next;return result.preview;}
 previewIdentification(input:unknown){const parsed=identificationSchema.parse(input),baseline=this.backupRevision,result=buildIdentification(this.db,parsed);return {...result,next:this.validateBackup(result.next),baseline,token:createHash('sha256').update(JSON.stringify({input:parsed,revision:baseline})).digest('hex')};}
 identifyComponents(input:unknown,token:string){this.assertWritable();const result=this.previewIdentification(input);if(result.token!==token)throw new PlanConflict('Workspace or identification selection changed. Preview again.');this.snapshot();this.commit(result.next,{expectedBackupRevision:result.baseline});this.db=result.next;return result.preview;}
 previewComponentMerge(input:unknown){const parsed=componentMergeSchema.parse(input);const active=this.getEnrichmentJobs().filter(j=>parsed.sourceIds.includes(j.componentId)&&['queued','fetching','review'].includes(j.state));if(active.length)throw Error('Cancel active enrichment jobs for the duplicate types before merging.');const baseline=this.backupRevision;const result=buildComponentMerge(this.db,parsed,this.plans().map(({revision:_,...plan})=>plan));const next=this.validateBackup(result.next);return {...result,next,baseline,token:createHash('sha256').update(JSON.stringify({input:parsed,revision:baseline})).digest('hex')};}
 mergeComponents(input:unknown,token:string,identityReviewed=false){this.assertWritable();const result=this.previewComponentMerge(input);if(result.token!==token)throw new PlanConflict('The workspace or merge selection changed. Preview the merge again.');if(result.preview.identityConflicts.length&&!identityReviewed)throw Error('Review and acknowledge model or variant differences before merging.');this.snapshot();this.commit(result.next,{plans:result.plans,expectedBackupRevision:result.baseline});this.db=result.next;return result.preview;}
 archivedInventory():ArchivedInventory[]{return parseInventoryArchive(this.sqlite.prepare('SELECT payload FROM inventory_archive ORDER BY id').all().map(row=>JSON.parse(String(row.payload))));}
 deleteComponent(id:string){this.deleteComponents([id]);}
 deleteComponents(ids:string[]){
  this.assertWritable();const selected=new Set(ids);if(!ids.length||selected.size!==ids.length)throw Error('Select unique component types to delete.');
  const components=ids.map(id=>{const component=this.db.components.find(c=>c.id===id);if(!component)throw Error('Component not found.');return component;});
  for(const component of components){const blockers=componentDeletionBlockers(component.id,this.db);if(blockers.length)throw Error(`Cannot delete component “${component.name}” (${component.id}): still referenced by ${blockers.map(use=>`${use.kind} “${use.name}” (${use.id}): ${use.detail}`).join('; ')}`);}
  const empty=this.db.inventory.filter(s=>selected.has(s.componentId)&&s.quantity===0&&!s.allocations.length),emptyIds=new Set(empty.map(s=>s.id));
  const archives=empty.length?parseInventoryArchive([...this.archivedInventory(),...empty.map(stock=>({id:randomUUID(),at:new Date().toISOString(),stock:structuredClone(stock),component:structuredClone(components.find(c=>c.id===stock.componentId)!)}))]):undefined;
  const next={...this.db,inventory:this.db.inventory.filter(s=>!emptyIds.has(s.id)),components:this.db.components.filter(c=>!selected.has(c.id))};
  this.validateReferences(next);this.snapshot();this.commit(next,{archives});this.db=next;
 }
 archiveInventory(id:string){
  this.assertWritable();const stock=this.db.inventory.find(s=>s.id===id);if(!stock)throw Error('Inventory record not found.');const reason=inventoryDeletionReason(stock);if(reason)throw Error(reason);
  const component=this.db.components.find(c=>c.id===stock.componentId)!;
  const entry:ArchivedInventory={id:randomUUID(),at:new Date().toISOString(),stock:structuredClone(stock),component:structuredClone(component)};
  const archives=parseInventoryArchive([...this.archivedInventory(),entry]),next={...this.db,inventory:this.db.inventory.filter(s=>s.id!==id)};
  this.validateReferences(next);this.snapshot();this.commit(next,{archives});this.db=next;return entry;
 }
 backup(){const plans=this.plans().map(({revision:_,...plan})=>plan),archives=this.archivedInventory();return {...this.db,...(plans.length?{transitionPlans:plans}:{}),...(archives.length?{archivedInventory:archives}:{})};}
 plans():PlanSnapshot[]{return this.sqlite.prepare('SELECT payload FROM transition_plans ORDER BY id').all().map(row=>{const payload=String(row.payload);const plan=parsePlans([JSON.parse(payload)])[0];return {...plan,revision:createHash('sha256').update(payload).digest('hex')};});}
 savePlan(input:unknown,expected:string):PlanSnapshot {
  this.assertWritable();const parsed=planInputSchema.parse(input);
  if(Buffer.byteLength(JSON.stringify(parsed))>2*1024*1024)throw Error('A plan must be under 2 MiB.');
  this.sqlite.exec('BEGIN IMMEDIATE');
  try{
   const row=this.sqlite.prepare('SELECT payload FROM transition_plans WHERE id=?').get(parsed.id);
   const revision=row?createHash('sha256').update(String(row.payload)).digest('hex'):'missing';
   if(expected!==revision)throw new PlanConflict('This plan changed in another window. Reopen it or export your draft before continuing.');
   if(!row&&Number(this.sqlite.prepare('SELECT COUNT(*) AS count FROM transition_plans').get()!.count)>=500)throw Error('Workspace limit is 500 plans.');
   const plan={...parsed,updatedAt:new Date().toISOString()},payload=JSON.stringify(plan);
   this.sqlite.prepare('INSERT OR REPLACE INTO transition_plans(id,payload) VALUES(?,?)').run(plan.id,payload);
   this.sqlite.exec('COMMIT');return {...plan,revision:createHash('sha256').update(payload).digest('hex')};
  }catch(error){try{this.sqlite.exec('ROLLBACK');}catch{throw this.requireRecovery('SQLite rollback could not be confirmed.');}throw error;}
 }
 deletePlan(id:string,expected:string){this.assertWritable();this.sqlite.exec('BEGIN IMMEDIATE');try{const row=this.sqlite.prepare('SELECT payload FROM transition_plans WHERE id=?').get(id);if(!row||createHash('sha256').update(String(row.payload)).digest('hex')!==expected)throw new PlanConflict('This plan changed. Reopen the saved plans before deleting it.');this.sqlite.prepare('DELETE FROM transition_plans WHERE id=?').run(id);this.sqlite.exec('COMMIT');}catch(error){try{this.sqlite.exec('ROLLBACK');}catch{throw this.requireRecovery('SQLite rollback could not be confirmed.');}throw error;}}
 get backupRevision(){return createHash('sha256').update(JSON.stringify(this.backup())).digest('hex');}
 get revision(){return createHash('sha256').update(JSON.stringify(this.db)).digest('hex');}
 validateBackup(input:unknown):Database {
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Backup must contain a whole workspace object.');
  const object={...(input as Record<string,unknown>)};
  if(object.transitionPlans!==undefined)parsePlans(object.transitionPlans);
  delete object.transitionPlans;
  if(object.archivedInventory!==undefined)parseInventoryArchive(object.archivedInventory);
  delete object.archivedInventory;
  const choices=object.catalogChoices===undefined?{}:parseCatalogChoices(object.catalogChoices);
  delete object.catalogChoices;
  if(Object.keys(object).some(k=>!collections.includes(k as Collection)))throw Error('Backup contains unexpected collections.');
  const parsed={} as Database;
  for(const collection of collections){if(['requirementsSets','installationLocations'].includes(collection)&&object[collection]===undefined)object[collection]=[];if(!Array.isArray(object[collection]))throw Error(`Backup is missing ${collection}.`);const rows=object[collection] as unknown[];if(rows.length>10000)throw Error('CSV limit is 10,000 records.');(parsed[collection] as unknown[])=rows.map(row=>schemas[collection].parse(row));if(new Set(parsed[collection].map(row=>row.id)).size!==rows.length)throw Error(`Duplicate record IDs in ${collection}`);for(const row of parsed[collection])if(Buffer.byteLength(encodeCSV(collection,[row]))>maxCSVRecordSize)throw Error('Backup CSV record exceeds 64 MiB.');}
  this.validateReferences(parsed);
  if(Object.keys(choices).length)parsed.catalogChoices=choices;
  return parsed;
 }
 restore(input:unknown,preservePlans=false){
  this.assertWritable();
  const next=this.validateBackup(input);
  const plans=preservePlans?undefined:parsePlans((input as {transitionPlans?:unknown}).transitionPlans??[]);
  const backupDir=path.join(this.dir,'backups');fs.mkdirSync(backupDir,{recursive:true});
  const backupFile=path.join(backupDir,`before-restore-${Date.now()}-${randomUUID()}.json`);
  durableWrite(backupFile,JSON.stringify(this.backup(),null,2));
  const archives=preservePlans?undefined:parseInventoryArchive((input as {archivedInventory?:unknown}).archivedInventory??[]);
  this.commit(next,{plans,archives});this.db=next;
  return backupFile;
 }

}
export function encodeMovements(db:Database,spreadsheet=false,archives:ArchivedInventory[]=[]){return stringify([...db.inventory.map(stock=>({stock,componentName:db.components.find(c=>c.id===stock.componentId)?.name||''})),...archives.map(entry=>({stock:entry.stock,componentName:entry.component.name}))].flatMap(({stock,componentName})=>stock.history.map(event=>({stockId:stock.id,componentId:stock.componentId,componentName,serial:stock.serial,assetTag:stock.assetTag,...event}))).map(row=>spreadsheet?Object.fromEntries(Object.entries(row).map(([k,v])=>[k,spreadsheetCell(v)])):row),{header:true,columns:['id','at','action','stockId','componentId','componentName','serial','assetTag','quantity','pcId','pcName','allocationId','sourceAllocationId','targetStockId','sourceStockId','actor','notes']});}
