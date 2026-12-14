import type { Database, System } from "./types.ts";
import { assignment, noLink, locationLabels } from "./location-context.ts";
import { installationLocationIds } from "./installations.ts";
export function equipmentLocation(system: System, db: Database, labels = locationLabels(db)): string {
  return assignment(system, labels, "Unlinked").label;
}
export function filterEquipmentSystems(
  db: Database,
  search = "",
  locationId: string | null = "",
  descendants = true,
): System[] {
  const locations = locationId
    ? installationLocationIds(locationId, db, descendants)
    : null;
  const labels = locationLabels(db);
  const query = search.trim().toLowerCase();
  return db.systems.filter((system) =>
    (locationId === "" ||
      (locationId === null
        ? !system.installationLocationId
        : locations!.has(system.installationLocationId || ""))) &&
    `${system.name} ${
      equipmentLocation(system, db, labels)
    } ${system.location} ${system.description}`.toLowerCase().includes(query)
  );
}
export function groupEquipmentSystems(
  systems: System[],
  db: Database,
  grouped: boolean,
) {
  if (!grouped) return [{ id: "all", label: "All equipment", systems }];
  const labels = locationLabels(db);
  const groups = new Map<
    string,
    { id: string; label: string; systems: System[] }
  >();
  for (const system of systems) {
    const id = system.installationLocationId ? "node:" + system.installationLocationId : noLink;
    const group = groups.get(id) ||
      {
        id,
        label: system.installationLocationId
          ? labels.get(system.installationLocationId) || equipmentLocation(system, db, labels)
          : "Unlinked locations",
        systems: [],
      };
    group.systems.push(system);
    groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
}
