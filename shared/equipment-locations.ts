import type { Database, System } from "./types.ts";
import { assignment, noLink, locationChoices } from "./location-context.ts";
import { installationLocationIds } from "./installations.ts";
export function equipmentLocation(system: System, db: Database): string {
  return assignment(system, db, "Unlinked").label;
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
  const query = search.trim().toLowerCase();
  return db.systems.filter((system) =>
    (locationId === "" ||
      (locationId === null
        ? !system.installationLocationId
        : locations!.has(system.installationLocationId || ""))) &&
    `${system.name} ${
      equipmentLocation(system, db)
    } ${system.location} ${system.description}`.toLowerCase().includes(query)
  );
}
export function groupEquipmentSystems(
  systems: System[],
  db: Database,
  grouped: boolean,
) {
  if (!grouped) return [{ id: "all", label: "All equipment", systems }];
  const labels = new Map(locationChoices(db).map(c => [c.value, c.title]));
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
          ? labels.get(system.installationLocationId) || equipmentLocation(system, db)
          : "Unlinked locations",
        systems: [],
      };
    group.systems.push(system);
    groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
}
