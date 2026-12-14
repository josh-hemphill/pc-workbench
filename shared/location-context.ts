import {isPCInstallationKind} from './types.ts';
import type {Database, InstallationLocation, InventoryPC, System} from './types.ts';
import {locationPaths} from './installations.ts';

type Located = Pick<InventoryPC | System, 'installationLocationId' | 'location'>;

// Disambiguate across the whole tree so filtered pickers and display rows agree.
// Literal paths ending in an ID suffix also need one, e.g. a node named “Twin · b”.
const controlLabels = new Set([
  'Unassigned', 'Unassigned PCs', 'Unassigned (clear location)', 'Unlinked', 'Unlinked equipment',
  'Unlinked locations', 'All locations', 'All installations', 'Top-level location', 'Top level (clear parent)',
].map(s=>s.toLowerCase()));

export function locationLabels(db:Database) {
  const paths = locationPaths(db);
  const normalized = new Map([...paths].map(([id,path])=>[id,path.trim().replace(/\s+/g,' ').toLowerCase()]));
  const counts = new Map<string,number>();
  for (const key of normalized.values()) counts.set(key,(counts.get(key)||0)+1);
  for (const [id,key] of normalized) {
    if (counts.get(key)! > 1 || controlLabels.has(key) || / · [a-z0-9_-]+$/.test(key)) {
      paths.set(id,paths.get(id)+' · '+id);
    }
  }
  return paths;
}

/** Free text is supplemental, never evidence of assignment. */
export function assignment(record: Located, labels: Map<string,string>, empty = 'Unassigned') {
  const id = record.installationLocationId || '';
  const path = id && labels.get(id);
  return {
    id,
    state: !id ? 'unassigned' : path ? 'assigned' : 'missing',
    label: !id ? empty : path || `Missing installation · ${id}`,
    note: record.location.trim(),
  };
}

export function locationChoices(db: Database, include: (l: InstallationLocation) => boolean = () => true) {
  const labels = locationLabels(db);
  return db.installationLocations.filter(include).map(l=>({title:labels.get(l.id)!,value:l.id}));
}

// Colons cannot occur in persisted IDs. Keep filter controls out of the ID namespace.
export const noLink = 'filter:none';
export function scopeChoices(db: Database, empty: string) {
  return [{title: 'All locations', value: ''}, {title: empty, value: noLink},
    ...locationChoices(db).map(c => ({...c, value: 'node:' + c.value}))];
}
export function scopeId(value: string | null): string | null {
  if (!value) return '';
  if (value === noLink) return null;
  return value.startsWith('node:') ? value.slice(5) : '';
}
export function restoreScope(value: string, db: Database, notify: (message: string) => void) {
  if (!value || value === noLink) return value;
  if (db.installationLocations.some(l => l.id === scopeId(value))) return value;
  notify('The saved location filter is no longer available. Showing all locations.');
  return '';
}

export function occupancy(node: InstallationLocation, db: Database) {
  const direct = db.pcs.filter(pc => pc.installationLocationId === node.id);
  const current = direct.filter(pc => pc.lifecycle !== 'Retired');
  const active = current.filter(pc => pc.lifecycle !== 'Parts only');
  const assignable = isPCInstallationKind(node.kind);
  return {direct: direct.length, active: active.length, salvage: current.length - active.length,
    needsPC: assignable && !active.length, canRegister: assignable && !current.length};
}

export function matchedLocation(pc: InventoryPC, search: string) {
  const q = search.trim().toLowerCase();
  if (!q) return '';
  const hit = (s: string) => s.toLowerCase().includes(q);
  if (hit(pc.location)) return 'Matched location note';
  if (pc.locationHistory?.some(h => hit(h.fromPath))) return 'Matched former assignment';
  if (pc.locationHistory?.some(h => hit(h.toPath))) return 'Matched move history';
  if (pc.inspections?.some(i => hit(i.reportedLocation) || hit(i.locationPath) || hit(i.evidence))) return 'Matched inspection evidence';
  if (pc.timeline?.some(e => hit(e.summary))) return 'Matched timeline';
  return '';
}

export type LocationField = 'stock' | 'note' | 'reported' | 'name';
export function locationSuggestions(db: Database, field: LocationField, kind?: InstallationLocation['kind']) {
  const entries = new Map<string,string>();
  function add(raw: string) {
    const text = raw.trim();
    const key = text.replace(/\s+/g, ' ').toLowerCase();
    if (text && !entries.has(key) && text.length <= (field === 'reported' ? 1000 : 10000)) entries.set(key, text);
  }
  if (field === 'stock') {
    for (const stock of db.inventory) add(stock.location);
  } else if (field === 'name') {
    for (const node of db.installationLocations) if (node.kind === kind) add(node.name);
  } else {
    for (const path of locationPaths(db).values()) add(path);
    for (const pc of db.pcs) {
      add(pc.location);
      if (field === 'reported') for (const entry of pc.inspections || []) add(entry.reportedLocation);
    }
    for (const system of db.systems) add(system.location);
  }
  return [...entries.values()].sort((a,b) => a.localeCompare(b, undefined, {numeric:true}));
}

export type LocationCandidate = {collection:'pcs'|'systems'; id:string};

/** Review candidates only. A matching path or historical reference cannot establish intent. */
export function locationReview(db: Database) {
  const rows: {id:string; record:string; reason:string; detail:string; link?:LocationCandidate}[] = [];
  function add(record:string, reason:string, detail:string, link?:LocationCandidate) {
    rows.push({id:link ? link.collection+':'+link.id : String(rows.length),record,reason,detail,link});
  }
  const paths = new Map<string, string[]>();
  for (const [id,path] of locationPaths(db)) {
    const ids = paths.get(path) || [];
    ids.push(id);
    paths.set(path, ids);
    if (['__unassigned','__unlinked'].includes(id)) add(`Installation · ${id}`, 'Former filter ID', path);
  }
  for (const [path,ids] of paths) {
    if (ids.length > 1) add('Installations · ' + ids.join(', '), 'Duplicate path', path);
  }
  const discoveries = new Map<string,Set<string>>();
  for (const pc of db.pcs) {
    const record = `PC · ${pc.name} (${pc.id})`;
    if (!pc.installationLocationId && pc.location.trim()) add(record, 'Unassigned with note', pc.location, {collection:'pcs',id:pc.id});
    const empty = pc.locationHistory?.filter(h=>!h.fromId && !h.toId).length;
    if (empty) add(record, 'Empty moves', `${empty} recorded without either assignment ID`);
    for (const entry of pc.inspections || []) {
      for (const part of entry.discoveries) {
        const candidates = discoveries.get(part.stockId) || new Set<string>();
        candidates.add(entry.locationPath || `Inside ${pc.name}`);
        discoveries.set(part.stockId,candidates);
      }
    }
  }
  for (const system of db.systems) {
    if (!system.installationLocationId && system.location.trim()) {
      add(`Equipment · ${system.name} (${system.id})`, 'Unlinked with note', system.location, {collection:'systems',id:system.id});
    }
  }
  for (const stock of db.inventory) {
    const record = `Stock · ${stock.assetTag || stock.serial || stock.componentId} (${stock.id})`;
    const atHome = stock.quantity - stock.allocations.reduce((n,a)=>n+(a.state==='installed'?a.quantity:0),0);
    if (atHome && !stock.location.trim()) add(record, 'Unknown stock home', `${atHome} units outside PCs, including reservations`);
    const candidates = discoveries.get(stock.id);
    // The receipt preserves the original PC name even after a rename.
    if (candidates && stock.location && (candidates.has(stock.location) || stock.history.some(h=>
      h.action==='receive' && h.pcName && stock.location===`Inside ${h.pcName}`))) {
      add(record, 'Home matches discovery text', stock.location);
    }
  }
  return rows;
}
