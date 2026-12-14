import { createHash } from "node:crypto";
import { locationPaths } from "../shared/installations.ts";
import type { Collection } from "./schema.ts";
import { decodeCSV, type Store } from "./store.ts";
import { prepareImportedRecord } from "./import-record.ts";

export type ImportVersion = 1 | 2;
type LinkedRecord = { id: string; name?: string; installationLocationId?: string };
export const importToken = (
  collection: Collection,
  csv: string,
  revision: string,
  version: ImportVersion = 1,
) =>
  createHash("sha256").update(JSON.stringify({ collection, csv, revision, version }))
    .digest("hex");
export function previewImport(
  store: Store,
  collection: Collection,
  csv: string,
  version: ImportVersion = 1,
) {
  const revision = store.revision,
    token = importToken(collection, csv, revision, version);
  const linked = collection === "pcs" || collection === "systems";
  const links = linked ? { kept: 0, changed: 0, cleared: 0 } : undefined;
  const warning = linked && version === 1
    ? "Legacy CSV import can clear assignments when the installationLocationId column is absent. Use version 2 to preserve omitted links."
    : undefined;
  const paths = linked ? locationPaths(store.db) : undefined;
  const linkLabel = (id: string) => id
    ? `${paths?.get(id) || "Missing installation"} (${id})`
    : (collection === "pcs" ? "Unassigned" : "Unlinked");
  const rows: {
    id: string;
    name: string;
    status: string;
    fields: string;
    assignment?: string;
    before: unknown;
    after: unknown;
    error: string;
  }[] = [];
  const merged = new Map(
    (store.db[collection] as LinkedRecord[]).map((r) => [r.id, r]),
  );
  try {
    const preserve = linked && version === 2
      ? new Map([...merged].map(([id, row]) => [id, row.installationLocationId || ""]))
      : undefined;
    const inputs = decodeCSV(collection, csv, store.db.components, store.db.pcs, preserve) as LinkedRecord[];
    for (const input of inputs) {
      const before = merged.get(input.id),
        fields = [
          ...new Set([...Object.keys(before ?? {}), ...Object.keys(input)]),
        ].filter((key) =>
          key === "installationLocationId"
            ? (before?.installationLocationId || "") !== (input.installationLocationId || "")
            : JSON.stringify((input as Record<string, unknown>)[key]) !==
            JSON.stringify(
              (before as Record<string, unknown> | undefined)?.[key],
            )
        );
      const unchanged = !!before && !fields.length;
      const from = before?.installationLocationId || "";
      const to = input.installationLocationId || "";
      let assignment: string | undefined;
      if (links) {
        if (from || to) links[from === to ? "kept" : to ? "changed" : "cleared"]++;
        assignment = from === to ? linkLabel(to) : `${linkLabel(from)} → ${linkLabel(to)}`;
      }
      const row = {
        assignment,
        id: input.id,
        name: input.name || input.id,
        status: before ? (unchanged ? "Unchanged" : "Update") : "Add",
        fields: fields.join(", "),
        before: before ?? null,
        after: input as unknown,
        error: "",
      };
      try {
        const after = unchanged
          ? before
          : prepareImportedRecord(collection, input, store.db) as {
            id: string;
          };
        merged.set(input.id, after!);
        row.after = after;
      } catch (e) {
        row.status = "Conflict";
        row.error = e instanceof Error ? e.message : String(e);
      }
      rows.push(row);
    }
    if (rows.some((row) => row.status === "Conflict")) {
      throw Error("Resolve the conflicting rows before importing.");
    }
    try {
      store.validateReplacement(collection, [...merged.values()]);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      for (const row of rows) {
        if (
          row.status !== "Unchanged" &&
          (message.startsWith(`${row.name}:`) ||
            message.includes(`Stock ${row.id}:`))
        ) {
          row.status = "Conflict";
          row.error = message;
        }
      }
      throw error;
    }
    return {
      valid: true,
      revision,
      token, version, links, warning,
      rows,
      error: "",
      candidate: [...merged.values()],
    };
  } catch (e) {
    return {
      valid: false,
      revision,
      token, version, links, warning,
      rows,
      error: e instanceof Error ? e.message : String(e),
      candidate: [],
    };
  }
}
