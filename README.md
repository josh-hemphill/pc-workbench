# Bench — PC configuration workbench

Bench uses **Node.js 26 + pnpm**, preserving the Vue/Vuetify application, Express API, built-in SQLite, existing workspaces, and user settings. Native desktop hosts remain experimental. Development, tests and packaging use Node.js and pnpm.

## Run with Node.js

Install Node.js **26.12 or a later Node 26 release** and pnpm **12.14.0**, then run:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open **http://127.0.0.1:5173**. Vue supports HMR; Node watches API source changes. Vite reads the same API-port configuration as the server. Ctrl+C stops both services. Existing hash URLs such as `/#/catalog/components` can be loaded or reloaded directly. Startup keeps loading feedback visible while the application connects. Temporary module-load failures retry up to three times with a fresh module graph, preserving the current hash; development also warms the client graph and prebundles known dependencies. Slow loading stays a status message. Persistent failures and application errors offer **Reload workbench** with diagnostics. Include the displayed error when reporting a startup failure.

Development updates and reconnect reloads pause while there are unsaved edits or operations in progress. A notice explains the pause; save or discard edits to let the update continue. Manual reloads, closing the window and leaving with unsaved data retain their normal warnings.

```sh
pnpm test
pnpm build
pnpm start
```

Node runs the TypeScript tools and tests directly using built-in type stripping; tsx is not required. Relative imports use explicit `.ts` extensions, and `pnpm check` enforces erasable syntax and explicit type-only imports. The exact development/CI runtime is pinned in `.node-version`.

The production server embeds the frontend and opens its API on the configured port (default **http://127.0.0.1:3001**). `pnpm check` checks Vue templates, shared/backend code and tests. No SQLite native npm addon is required.

```sh
pnpm package:sea  # Build one executable for the current OS/architecture
pnpm test:sea     # Test it with empty PATH/cwd, persistence and shutdown
```

The executable requires no external Node installation, node_modules, frontend files or extraction directory. **It embeds Node and does not yet create a native window.** It is a server/desktop-sidecar packaging prototype, not a replacement desktop GUI. Read the [migration and desktop-shell assessment](docs/NODE_DESKTOP_MIGRATION.md) for measurements, native-window alternatives and the proposed Tauri integration.

Separate native-window experiments are now available: `pnpm build:desktop`, `pnpm package:desktop`, and `pnpm test:desktop-package`. WebviewJS is the default; a Neutralino host adapter and Tauri sidecar staging are also included. See [desktop prototype commands and validation limits](docs/DESKTOP_PROTOTYPES.md). Linux native rendering, navigation and close checks now pass under Xvfb; Windows/macOS parity remains unverified. See [Linux prerequisites and native checks](docs/WEBVIEWJS_LINUX_SETUP.md).

The Node CI workflow tests and packages SEA prototypes on Linux, Windows and macOS and checks Linux native-window behavior. See [desktop validation and remaining limitations](docs/DESKTOP-LIMITATIONS.md) before native desktop adoption.

The API binds to loopback and rejects nonlocal Host/Origin requests. This is a single-user local tool. It has no authentication. A data-directory lock prevents two running servers from sharing the same workspace, and revision checks reject stale browser edits. Keep it bound to loopback. `PORT` changes the API port; development reads the same configuration for its Vite proxy. `BENCH_DATA_DIR=/absolute/path` changes the storage directory.

## Configuration transition prototype

**Configuration transitions** plans general hardware changes across multiple configurations or installation scopes. Map each hardware group to a saved destination configuration, including bays, cages, adapters, controllers and other components, or use the SSD replacement assistant. It checks measured capacity targets and full-build compatibility, pools installed/reserved/free stock into a complete parts estimate, and stages pilot/rollout waves. Plans export as portable JSON with draft target configurations; order estimates export as CSV. Live PCs and inventory stay unchanged. See [workflow and limits](docs/CONFIGURATION-TRANSITIONS.md).

## User settings and portable workspace data

Configure a private per-user `config.json` with `dataDir` and an optional `port`. On Windows it lives at `%APPDATA%\pc-workbench\config.json`, and the desktop default database is under `%LOCALAPPDATA%\pc-workbench\data`. The Node prototype closes SQLite and releases the workspace lock on shutdown; CSV import/export remains available. See [settings, packaging and data migration instructions](docs/STANDALONE.md).

Open **Settings** beside **Data & imports** for user appearance and local app storage/runtime settings. **User settings → Appearance** previews Bench green, Slate blue and Graphite with System/Light/Dark modes, custom color editing, reset and JSON export. **Apply appearance** saves the palette and both modes’ color edits for the OS user; **Cancel preview** restores the saved appearance. The header retains a quick mode selector, disabled while previewing. Navigation and reload guard unsaved settings. Review custom colors for contrast before adoption.

User preferences are saved in **`user-settings.json`** in the user profile, separately from **`config.json`** (workspace directory and API port) and **`workbench.sqlite`** (portable records/history). Neither settings file nor browser cache belongs inside the workspace. Opening another workspace does not change appearance. A legacy workspace theme is offered for explicit import only when user preferences do not yet exist.

**App settings → Storage & runtime** shows saved/effective locations and environment overrides. Enter an absolute workspace directory and API port, **Validate & preview**, then **Save for next launch**. These changes require restarting; they never move, merge or delete the active workspace. Use Data & imports backup/restore or a whole-directory copy with the app stopped to transfer records. CSV and workspace JSON backups exclude personal settings. See [storage and settings details](docs/STANDALONE.md).

## Features

- Author, duplicate and save configurations with a bill of materials, workflow status, notes, linked equipment and live compatibility reports.
- Catalog chassis, motherboards, CPUs, memory, GPUs, specialized scientific PCI/PCIe cards, network cards, storage adapters, drives, PSUs, coolers, fans, cables and consumables.
- Record physical dimensions, CPU sockets, memory support, individual slots with physical connector width / electrical lanes / generation / rear position, port counts, bays and power capacity. Blank specifications are unknown; zero is a known absence.
- Check physical fit, card allocation (including adjacent bracket blockage and pinned assignments), USB-A / USB-C / Ethernet counts, structured Serial / Parallel / named Custom interfaces, and storage resources.
- Plan independent data drives, two-drive mirrors, RAID 5, RAID 6 and RAID 10, plus separate mirrored boot pairs. Named data arrays calculate independently; ungrouped data drives use the default redundancy setting. Usable capacity uses the smallest drive, in decimal GB/TB, before filesystem/RAID metadata overhead.
- Model separate internal bays, front SATA hot-swap bays, onboard M.2 NVMe slots and rear M.2 NVMe PCIe sleds. Sled slots and lanes count against the same motherboard resources as scientific cards. Passive sleds can require bifurcation.
- Track serialized component units with serial/asset numbers and bulk lots with counted quantities, home locations, serviceable/quarantined/repair/retired condition and movement history.
- Reserve stock for builds, install reservations or available stock, partially release/remove bulk units, adjust counts with reasons, and edit recorded slot/mount/drive role. Prevent double allocation and negative availability.
- Manage actual PCs with independently recorded installed hardware and captured equipment/storage settings. Compare plans against installations and check build shortages and installed compatibility.
- Export/import each collection as CSV, download and validate/restore a whole-workspace JSON backup, and import saved product pages as unverified catalog entries.

## Data & CSV

For migrating bespoke Excel workbooks, see the detailed [Excel and data migration specification](docs/MIGRATION.md). It includes field dictionaries, identity and unit rules, import order, API examples, reconciliation checks, and a complete [JSON/CSV example bundle](examples/migration/).

The authoritative database is **`workbench.sqlite`** in the selected data directory (the source checkout defaults to `data/`). SQLite uses WAL mode, full synchronization and database foreign-key checks. A save, stock movement, decommission or whole-workspace restore commits all record changes and references in one transaction; failed writes roll back without replacing live state. Unexpected rollback failure blocks edits until the server restarts. Up to ten automatic JSON recovery snapshots are retained in `data/backups/`.

On the first start, the app validates and migrates existing collection CSV files together into SQLite. Legacy CSV files are preserved, and missing installation-requirement and location collections start empty. A pending legacy restore journal is recovered as the migration source. After initialization, the app reads SQLite and **does not reload legacy CSV files**; use the CSV import interface for later changes. New workspaces contain illustrative sample catalogs/configurations/PCs, with no physical stock or installation locations. All example specifications require verification.

The old CSV record limits still apply to imported/exportable records: 10,000 records per collection and 64 MiB per CSV record. Normal saving checks these limits before committing. CSV imports merge by `id`, reject the whole import on invalid rows or references, and preserve absent records. Published requirements revisions are immutable and new revisions append to their history. Deletion is blocked for referenced records. Component deletion lists blocking configurations, inventory records (including installed/reserved PC allocations), and published requirements revisions, with links to inspect them. Changing a planned configuration does not reassign physical stock; self-contained historical snapshots do not block deletion. The application is single-user; the workspace lock prevents two servers from sharing its data directory, and revision preconditions protect stale browser edits.

CSV headers:

| File | Columns |
| --- | --- |
| requirementsSets.csv | id, name, description, versions |
| installationLocations.csv | id, name, kind, parentId, requirementSetId, requirementRevision, targetConfigurationId, notes, requirementSnapshot |
| components.csv | id, name, category, manufacturer, model, family, identityKind, specs, source, verified |
| systems.csv | id, name, location, description, connections, installationLocationId |
| configurations.csv | id, name, description, systemId, status, updatedAt, placements, storage, notes, software, portMappings, revision, approvalSnapshot, approvalHistory, requirementSetId, requirementRevision, requirementSnapshot |
| pcs.csv | id, name, serial, location, configurationId, notes, buildSettings, lifecycle, software, commissioning, timeline, snapshot, snapshots, installationLocationId, hardwareSurvey, inspections, locationHistory |
| inventory.csv | id, componentId, tracking, serial, assetTag, quantity, location, condition, notes, allocations, history, supplier, purchaseOrder, reorderLevel, repairReference, supplierReturnReference |

Nested structures, including specifications, connections, placements, storage, build settings, allocations, history and snapshots, contain JSON, with standard CSV quoting. `verified` is `true` or `false`. IDs are stable, unique within a collection, and contain letters, numbers, hyphens or underscores (up to 80 characters). Export a collection to obtain a working template. For a new workspace, import components and unlinked systems, then requirements sets, configurations and installation locations. Reimport systems with their links, followed by PCs and inventory. For coordinated changes use a whole-workspace backup. Refer to `shared/types.ts` and `server/schema.ts` for the full typed format and validation constraints. **movements.csv** is an additional flat, export-only inventory ledger for spreadsheets.

The backup contains all seven collections, saved transition plans and deleted inventory records when present. Legacy backups with the original five collections are supported and get empty requirements/location collections. In **Data & imports**, choose a JSON backup, validate the replacement counts, then restore it. Every collection and reference is checked together, a safety backup is saved first, and a single SQLite transaction protects the entire restore. If SQLite rollback cannot be confirmed, the server blocks edits with a recovery-required message until restart. Keep independent backup copies outside the application folder. Spreadsheet-safe exports prefix formula-like text with an apostrophe; disable that option for exact CSV round trips.

The catalog's **Missing data** badge counts components with missing core fields or pending verification across all catalog filters. **Enrichment queue** counts its retained entries, including failed/completed/cancelled history; the queue header separately reports entries needing attention. Both counts remain visible on the Components view. Imported catchalls such as “Unknown RAM” need identity-first handling; see the [proposed placeholder workflow](docs/COMPONENT-PLACEHOLDERS.md).

## Synthetic workflow testing

Eight reusable [synthetic import scenarios](examples/synthetic-workflows/README.md) cover empty locations, legacy plans, assumptions, partial surveys, stock shortages, unknown capacities, incomplete data and a 125-device fleet. Each includes a complete workspace, staged CSVs, a planning file and expected results. Run `pnpm fixtures:workflows --check` to verify fixtures, `pnpm test` for import/recovery regressions, or the documented optional Chromium replay. See the [workflow review findings](docs/SYNTHETIC-WORKFLOW-REVIEW.md).

## Incomplete hardware surveys

For imported locations where a PC is known to exist but cannot yet be inspected, open **Installations → Installation locations** and choose **Register known PC awaiting inspection**. Bulk actions can register one PC at each explicitly selected empty Station, Bench or System location. Grouping and occupied locations are excluded; existing PCs can be updated in their editor or through bulk PC edits. Record how device presence is known, the date, and an optional assumed current configuration. A location’s desired target is never silently used as current hardware.

PC hardware surveys distinguish **Not inspected**, **Partially recorded**, and **Fully recorded**. Filter these states under **Location operations** to manage the inspection queue. Incomplete surveys use a documented current-configuration assumption in transition planning; actual recorded parts must agree with its model quantities. Duplicate a configuration to model a different assumption. Planning shows possible reuse and a conditional order alongside the conservative confirmed-stock order. Assumptions create no stock, allocations or commissioning evidence. Enumerate actual parts, reconcile the assumption and mark the survey fully recorded before commissioning. The planner offers direct individual/bulk survey editing, explicit reuse of matching group inputs, and visible confirmed-stock versus conditional order totals. Survey data travels with workspace backups and PC CSV exports; older CSVs without the survey column preserve existing survey data.

## Installation requirements and physical locations

**Installations → Requirements sets** publishes stable revisions containing equipment connections, minimum physical CPU cores and logical CPU threads, RAM/data/boot capacity, scientific card counts or specific component types, software/image requirements and redundancy expectations. Published revisions cannot be edited; publish the next revision for a changed requirement. Configurations choose a set and pin a revision. Record physical cores and logical threads separately in each CPU’s catalog entry; neither is inferred from the other. Compatibility reports check each configured CPU minimum independently, including actual installed CPUs. Missing counts require review. Existing CPU records remain valid with unknown counts. Mutable equipment-system records remain available for existing workflows, but a pinned requirements revision supplies the stable equipment connection requirements when selected.

**Installations → Installation locations** creates Site → Area → Line → Station/System hierarchies (with optional levels). Sites, areas and lines roll up the PCs and parts in descendants. Assign built PCs to Station, Bench or System locations; choose the location’s requirements revision and optional target configuration. The target configuration remains a live planning comparison, while the requirements revision is an immutable engineering baseline. Parent requirements are not silently inherited by child locations.

For example, publish “Microscopy controller” revision 1, link the Imaging configuration to it, create “North lab / Imaging room / Bench 02”, and assign PC-01 to that bench. Its actual installed serialized units and bulk allocations appear in the bench and parent-location part lists. Moving the PC moves those installed-part whereabouts without receiving, reallocating or copying stock. Reservations still belong to stock until installed. Assignment changes are recorded in the PC timeline; commissioning snapshots preserve the assigned location path, requirements revision and actual stock identities. Later publication of revision 2 does not change the pinned installations; explicitly selecting a new revision causes a fresh compatibility check and commissioning drift review.

The location detail shows assigned-PC compatibility findings against its pinned requirements. PC editors can independently capture requirements/storage/port mappings rather than following a mutable template. A PC without an installation ID appears as **Unassigned**, even if its location note matches an existing bench. Equipment has its own link and displays **Unlinked** without one. Assigning a PC leaves its plan alone. In the PC editor, choose **Use installation target as plan** to copy the target into the plan explicitly.

### Location suggestions and review

Start typing to reuse a location or enter your own wording. PC and equipment notes suggest installation paths and existing notes. Inspection provenance also suggests earlier reports. Installation names suggest names of the same kind. Stock homes and return destinations suggest existing stock locations. Choosing a text suggestion never moves a PC or links equipment. Use the installation picker for that.

**Data & imports → Review location records** lists notes without links, duplicate paths, unknown stock homes, possible legacy discovery defaults and empty moves. Back up the workspace, then choose **Link installation** for an unassigned PC or unlinked equipment record. Confirm the destination by ID. The original note stays intact. Leave uncertain matches for later. See [conversion and CSV instructions](docs/MIGRATION.md#location-links-and-return-intent).

When importing PCs or equipment through **Data & imports**, omit the assignment column to keep existing links. A blank cell under `installationLocationId` clears the link. Review the link counts and paths before applying. [Import clients must request version 2](docs/MIGRATION.md#location-links-and-return-intent) to get this behavior.

A newly discovered part has no stock home until one is recorded. On removal, choose the recorded home, enter a destination or explicitly mark it unknown. Review the quantity and any lot split before saving. A reservation stays at the stock home. A donor marked **Parts only** can need an active replacement while still holding installed parts and blocking automatic registration.

## Accessibility audit

The UI was audited against WCAG 2.2 AA checks using axe-core in Chromium, plus manual keyboard, focus, layout and text checks. The audit covered the main configuration/catalog/inventory/equipment/storage/data/installation screens, representative engineering/stock/batch/requirements/location dialogs, and 390 px and 320 px layouts. Fixes include readable typography, stronger text and control contrast, visible focus, larger control targets, labelled dialogs and icon buttons, a skip link/current-page navigation, guarded Escape and focus return, live status/error messages, scrollable table regions, accessible snapshot panels, and reduced-motion/forced-colors support. The unused sidebar workspace box/gear and promotional block were removed.

The October 2026 audit found zero automated violations across all eight main screens at both mobile widths. Nine additional desktop/mobile dialog cases passed WCAG A/AA and best-practice checks, keyboard focus containment, Escape handling and focus return. Main screens did not overflow the viewport at 320 px or 390 px. A separate browser workflow verified requirements publication, stable revision pinning, hierarchy creation, PC assignment and installed parts following a PC move.

Automated checks cannot establish complete WCAG conformance. A screen-reader and browser/OS matrix has not been exhaustively tested. Keep manufacturer verification and the compatibility warnings visible; status meaning is provided in text as well as color.

## Scientific and legacy equipment connections

Equipment Systems and published requirements revisions support **Serial**, **Parallel**, and named **Custom** interfaces alongside USB and Ethernet. Examples include RS-232/RS-485, IEEE 1284 parallel, GPIB, CAN and vendor trigger I/O.

1. In the provider component's **Physical ports**, add each actual endpoint and select its interface type. Record the PC-side connector, protocol and pinout, plus known speed/power/isolation capabilities. Custom interfaces require a name.
2. In an Equipment System or requirements revision, add a device and use **Structured instrument requirements** to specify its interfaces and quantities. Use the required PC-side connector and wiring standard; leave USB/Ethernet counts at zero if unused.
3. In the PC configuration's **Instrument-to-port mapping**, select the device requirement and the exact component instance/port. Pinned requirements revisions appear here as well as legacy Equipment Systems.
4. Review capacity, interface/connector/protocol/pinout mismatches, double bookings, and unknown capabilities. Installed-PC checks use the actually installed provider parts; plans alone do not add ports to a built machine.

A DB9 RS-232 port does not satisfy RS-485 merely because the connector looks the same. Different named custom interfaces remain distinct. Required capabilities missing from the catalog produce review findings. Cable conversion, serial framing and shared-bus topology remain manual checks; document them in equipment notes. See the [migration specification](docs/MIGRATION.md#serial-parallel-and-custom-migration-example) for JSON/CSV examples. Existing CSV columns are unchanged; the new fields live inside the existing JSON port/requirements cells.

## Catalog correction and inventory cleanup

Use **Component catalog → Merge component types** to resolve duplicate imports. Select the records to consolidate (including the one to keep), choose either selected record or another matching type as canonical, then preview the affected configurations, stock, PCs and specification differences. Applying the preview keeps canonical specifications, reclassifies stock without combining physical records, preserves serials/allocations/history, and removes duplicate catalog types in one transaction. Affected configurations return to Draft; commissioning and approval snapshots retain their original data. Source types and the canonical type must have the same category. Serial collisions, conflicting recorded software versions, missing referenced connector IDs, active enrichment jobs and immutable requirements references block merging with an explanation. Saved transition policies are updated, but cohorts need review after a catalog correction. A backup is saved before applying.

Empty lots remain listed in inventory until explicitly deleted; **Delete empty record** in the inventory table or **Delete empty inventory record** in the catalog deletion dialog archives them directly. Deleting a catalog type automatically archives its zero-count lots in the same transaction when no other live references remain. If filters hide existing records, **Reset inventory filters** restores the full list. In a stock record, **Delete inventory record** becomes available after allocations are cleared and the lot is empty or the record is Retired. Removing a part from a PC returns it to stock; it does not automatically dispose of it. Deletion moves the record, its history and component snapshot into **Deleted records**, where it is read-only and no longer blocks catalog-type deletion. Deleted records remain in JSON backups and the movement CSV. Existing history cannot be removed by ordinary CSV/record replacement. Whole-workspace restore includes the archive; restoring a legacy backup replaces it with the archive from that backup (empty if absent), after a safety backup.

## Physical inventory and built PCs

1. Add a component **type** to the catalog with its engineering specifications.
2. In **Component inventory**, receive each serialized unit (quantity 1) or a bulk lot. Serial numbers are unique per component type, case-insensitively. Nonempty asset/lot tags are unique across stock records. Use separate lots for different locations or conditions.
3. Register a PC and choose its planned configuration. New PCs capture the template’s equipment and storage settings when first saved. Existing PCs change those settings only when explicitly edited or copied in their editor.
4. Open the PC’s **Build readiness** tab to see required, installed, reserved and free stock quantities, plus procurement shortages. Reservations for other PCs are unavailable. Quarantined/retired units never satisfy serviceable stock requirements.
5. Allocate physical stock to the PC, optionally choosing its planned BOM placement. **Reserve** holds units; **Install** records actual hardware. Slot, mount and drive role are copied at allocation time and can be edited independently afterward.
6. Review **Installed compatibility** and **Planned versus installed**. These inspect actual installations and recorded PC settings. Editing a template changes the comparison target but does not change installed hardware or captured settings. Reservations are never treated as installations.
7. Release unused reservations, or remove installed parts with their destination and disposition: serviceable, quarantine, repair or retired. A partial bulk removal creates a separate returned lot atomically when the condition or destination differs, leaving other allocations unchanged. Bulk allocations support partial install/release/removal. Use **Split / move lot** to transfer unallocated units to a new location or condition (for example, a repair/quarantine lot) without affecting other units. Both records save atomically and get linked movement history. A **Count adjustment** changes total lot quantity with a recorded reason; it cannot reduce stock below allocated quantities. Mark faulty units/lots quarantined; release/remove allocations before retiring stock.

Every receipt, stock metadata edit, count adjustment, reservation, installation, release, removal and placement change appends an event. Allocation balances and history are saved together in one SQLite transaction. A stock record with history cannot be hard-deleted; retiring it preserves traceability. A PC with active allocations cannot be deleted. Historical events retain the PC name even if the PC is later deleted. Catalog types referenced by physical inventory are retained.

Inventory actions validate against the latest server state, so stale allocation attempts cannot double-book units. Ordinary CSV imports preserve an existing stock record’s component identity and tracking mode. They remain trusted transfer operations that can replace imported allocations and history; use whole-workspace restoration when recovering identities. The ledger is not tamper-proof against manual CSV edits. Partial reservation installations record their source allocation ID. Supplier, purchase order and reorder-level fields support procurement planning; this is not an accounting or purchasing integration.

Inventory history is nested in the stock record so multi-lot transfers and balances commit together. Each exportable CSV record is limited to 64 MiB; writes reject oversize records before committing. Web API request bodies are limited to 10 MB. Split oversized transfer files into smaller validated CSV imports; do not edit the live SQLite file or expect preserved legacy CSV files to be reread. This storage design is intended for local workbench-scale inventory.

## Commissioning and operations

PCs progress through Planning, Building, Commissioned, In service, Maintenance, Parts only and Retired. **Commission PC** records the operator, validation checklist, date and notes, then captures the installed BOM, catalog specifications, equipment requirements and physical stock identities. Recommissioning keeps previous snapshots. Record the OS image, BIOS, component drivers/firmware, equipment application and configuration revisions. Software and firmware editors show recorded details automatically; choose **Add software or firmware detail** to add only the fields needed for a configuration, PC or requirements revision. Component requirements use **Add software or firmware requirement** in Review. Removing a detail clears that declaration without changing other values. Lifecycle edits are recorded in the PC timeline. Use **Parts only** for a unit removed from service but still awaiting component removal and salvage. It retains assigned parts, reservations, installation location and historical acceptance snapshots; those parts remain unavailable until removed or released. Parts-only PCs are excluded from fleet build picklists and cannot receive new parts or be commissioned. Use each part's **Remove** action to record its destination and condition, and **Release** for unused reservations. Mark the PC **Retired** after all allocations are cleared. To rebuild a parts-only unit, return it to **Building** and commission it again before putting it in service. **Decommission** remains the explicit bulk action that releases reservations and removes all installed units to the chosen destination/disposition in one SQLite transaction.

Approved configurations retain numbered BOM/specification/equipment snapshots; later catalog edits do not rewrite those records. Split multi-quantity card or drive lines into individual lines to record distinct slots or drive targets. Bind drives to a provider, target and controller, and assign data drives to named arrays. Structured equipment requirements map to specific ports on specific component instances. Port mappings and drive bindings are carried from planned placements to actual installations.

Reservations can record an owner, work order, needed-by date and expiry. Expiry is highlighted; releasing expired holds is an explicit audited action. Fleet planning shares the available stock pool across outstanding PC demand rather than giving every PC the same stock. Picklists can be exported, stock located using serial/asset/lot scans, and multiple serialized receipts received together. Bulk-to-serialized conversion preserves quantities and linked events. Repair/RMA references and separate return lots preserve the condition of healthy stock.

## API editing and recovery

`GET /api/state` includes a workspace `revision`, also returned in `X-Workspace-Revision`. Send it in `If-Match` for edits, deletes, CSV imports, restoration and commissioning/decommissioning. Missing preconditions return 428; stale preconditions return 409. Inventory movement commands validate against the current balances. Clients should reload after a successful change and review again after a conflict.

`POST /api/restore/preview` accepts `{ "backup": <database> }` and returns validated collection counts and the current revision. `POST /api/restore` accepts the same body with `If-Match`. Restoration replaces every collection, including histories; ordinary CSV imports merge instead. The server acquires `.server-lock.json` and releases it on normal shutdown; stale process locks are recovered at startup. If the lock cannot be verified, stop other servers before attempting manual recovery. Use JSON export for live backups. Do not copy an open SQLite database without its WAL files; stop the server before copying the database itself. Preserved legacy CSV files are migration inputs only; later edits require explicit import.

## Bulk record actions and data tables

Installation locations, Location operations, PC inventory and catalog missing-data lists use Vuetify native data tables for sorting, pagination and row selection. Page checkboxes preserve selections across filters; **Add all matching** includes the entire filtered set, with hidden-selection counts and an explicit Clear action. Locations and PCs support previewed atomic edits and deletion, guarded by workspace revision and a request token. Location edits cover type, parent, pinned requirements, target configuration and notes; PC edits cover physical assignment, supported lifecycle changes and notes. Dependencies and existing lifecycle rules block unsafe actions. See [bulk workflow/API details](docs/BULK-RECORDS.md).

## PCPartPicker import

```sh
pnpm import:pcpartpicker ./product.html --category CPU --output ./parts.csv --source https://pcpartpicker.com/product/example
```

The offline importer reads standard Product JSON-LD (including arrays and `@graph`) for stable product identities. For single-product pages it also extracts supported engineering candidates from structured properties, specification tables and PCPartPicker groups. All results remain unverified. Output files are created exclusively; import the resulting CSV through **Data & imports**.

Use **Catalog data** to see category-specific gaps, bulk-fill only missing values, and queue exact PCPartPicker product URLs for live fetching or saved HTML upload. Review the source identity and proposed fields before applying. Populated values are preserved; applied details retain source evidence in specification notes and need manufacturer verification. Access blocks and unsupported formats produce actionable per-item failures.

Use **Installations → Location operations** to filter actual PCs by location and status, inspect installed Repair/Quarantined parts and repair references, find unassigned units and vacant installations, and record physical moves. See [operations and enrichment workflow/API details](docs/CATALOG-ENRICHMENT.md).

## Compatibility boundaries

Reports are planning aids based on the entered specifications. Workflow approval is separate from compatibility health. The UI and API block approval when errors are present, but review warnings must be assessed by a person.

The engine checks entered PCI voltage/keying and width, slot-specific bifurcation, shared lane budgets/exclusion rules, disabled SATA/M.2 counts, OS/driver/firmware requirements, physical port protocols/speeds/power/isolation, individual drive targets, and controller hot-plug/boot capability. Omitted capabilities produce review warnings. It does not discover motherboard topology or vendor support automatically. CPU support/BIOS, power connectors, PSU fit, thermal capacity and RAID implementation still require manufacturer verification. Conventional PCI is never treated as directly compatible with PCIe.

Front hot-swap bays are separate from internal bays. The current storage model supports SATA 2.5/3.5-inch disks, SATA optical drives, and M.2 NVMe/SATA modules (motherboard SATA M.2 support requires review); U.2/U.3, SAS, external enclosures, risers/bridges, USB hubs, shared networks, detailed external transport and vendor-specific RAID implementations require further modeling. Redundancy does not replace a backup.

## Structure

`src/` contains the Vue/Vuetify UI, including `InventoryWorkspace.vue` for physical stock and built PCs. `server/` handles the API, validation, inventory movements, native SQLite persistence, migration and sample data. `shared/` contains types, engineering compatibility and stock/readiness/installed-system calculations used by both UI and server. `tools/` contains the offline importer. `tests/` exercises engineering rules, stock accounting, CSV round trips and upgrades from legacy workspaces.

The UI uses Vuetify's application layout, validated forms, scrollable dialogs, searchable record pickers, data tables, system themes, and notification queue. See the [Vuetify audit and implementation notes](docs/VUETIFY-AUDIT.md) for framework boundaries and accessibility requirements. Register new components explicitly in `src/main.ts`; use `v-table-scroll` with a table label or caption for keyboard-accessible wide tables.

Browser WebMCP is optional: where supported, the page registers read-only `list_configurations` and `check_configuration` tools. Ordinary browsers do not require this API.

## Bay adapters and accessories

Storage adapters have explicit roles: active controller, PCIe NVMe sled, passive drive cage/backplane, or mounting adapter. Component editors show fields for the selected category and role; changing either preserves existing specifications for review in advanced JSON.

Chassis and mounting adapters provide named physical bays with size, bank, position and depth clearance. Cages, accessories and direct drives consume those spaces. Select every occupied bay under **Occupied mounting bays**; the checker detects overlap, incorrect size, excessive depth and nonadjacent multi-bay assignments. Logical drive targets can alias a physical bay using `bayId`, avoiding duplicate space accounting. Undocumented fit and adjacency produce warnings. Vendor specifications determine actual bay consumption; the example presets are unverified starting points.

Track motherboard/controller SATA data ports separately from PSU SATA power end plugs. Counts support early planning; named source catalogs describe the complete inventory and take precedence. Assign individual data ports and power plugs under **SATA data & power wiring**. The checker detects double booking, missing or disabled endpoints, capacity shortages and passive cages selected as controllers. Lane rules can disable specific named motherboard ports.

Bay accessories can record named **SATA data inputs consumed** under the component editor’s **Storage → Storage catalog**, alongside SATA power inputs and SFF inputs. Each declared accessory data input consumes a host SATA channel; map it to a motherboard/controller port in the configuration’s connections. For a backplane with individual drive trays, use **Storage adapter → Bay-mounted drive cage / backplane** and map tray data/power inputs in the physical drive-position catalog so downstream drives share the backplane route correctly.

A dual SATA cage routes two tray channels to two motherboard/controller ports while its trays can share one cage power input connected to one PSU plug. An explicitly connected empty cage input still reserves its data port. Drives using valid cage routing do not double-count the upstream channel or shared power plug. SATA M.2 consumes a host data channel and uses slot power. Optical drives consume mounting space and SATA connections but do not participate in boot/data arrays or usable capacity calculations.

Reservations, installed stock, planned-versus-installed comparisons and commissioning snapshots preserve the same physical bay and SATA wiring assignments, resolving planned provider IDs to installed allocations. See [the migration specification](docs/MIGRATION.md) for CSV/JSON field definitions and a complete cage example.

The **Ports** editor offers speed/standard shortcuts for new port batches and existing ports. Ethernet rates use Mbit/s or Gbit/s; USB versions include USB 2.0, USB 3.1 Gen 1/Gen 2 (with their common aliases), and USB-C-only USB 3.2 Gen 2×2/USB4 choices. Values are stored as rated Mbps, with USB protocol names recorded separately. Custom speeds remain editable. Presets do not imply charging power, alternate modes, connector shape, or application throughput.

Component list specifications use multi-select comboboxes with catalog suggestions, including shared socket and board-form vocabularies. Suggestions reuse existing spellings after trimming and case-insensitive matching; you can still enter a new value. These helpers do not infer that different manufacturer identifiers are equivalent. Numeric M.2 lengths remain numeric arrays in CSV/JSON.

Open **Settings → Hardware choice lists** to edit suggestions for CPU sockets, motherboard form factors, memory types, supported operating systems, M.2 lengths, and PCIe bifurcation modes. Enter one value per line and save, or restore the built-in choices for that list. An empty custom list shows values already recorded on components. The lists travel with workspace backups, and editing them leaves recorded specifications intact.

CSV imports in Data & imports now preview additions, updates, unchanged records and conflicts before applying the reviewed file. Applying requires both the exact reviewed file and its workspace revision. Related-record links between PCs, stock, configurations and installations include a return control that restores the source filters and detail tab. Mobile navigation opens from the Toggle navigation button. Configuration transition plans and valid draft edits are stored in portable workspace SQLite data and included in JSON backups; user settings remain separate.

The Component catalog contains Components, Missing data and Enrichment queue views. Pages, record details, editor dialogs and view tabs have hash URLs, with guarded browser Back/Forward and clickable parent breadcrumbs. Examples: `#/catalog/gaps`, `#/configurations/imaging/storage`, `#/pcs/pc-01/history`, `#/installations/locations/site`, and `#/transitions/plan-id`. Search filters use Vuetify’s native clear controls; filters are restored when returning through history. Location CSV imports accept exported CSVs and common spreadsheet header/delimiter formatting, ignore wholly blank spreadsheet rows, and report the specific ID and rows for actual duplicates.

Equipment systems can link to the installation location hierarchy. Search includes location paths, location filters can include descendants, and systems can be grouped by their linked location. Location detail pages list their linked equipment.

The catalog includes Cable and Consumable categories for SATA/SAS/SFF assemblies, thermal pads and other bulk supplies. Record the unit of stock, connectors/channel count, breakout direction or pad thickness, then receive bulk lots in Component inventory. Reserve/install reusable cables with the build; use **Record usage** for material consumed, with an optional PC/work order and a retained movement ledger. Stock counts and reorder suggestions update together. Configuration wiring and installed-PC reports show SATA data, controller, backplane and power counts. Each data route can reference one channel of a cable assembly, so fan-outs consume one physical assembly while keeping each channel distinct.

Component editing uses category-specific Basics, Ports, Expansion, Storage, Physical and Review sections with one selected port/slot/bay/connector record at a time. Sections follow the URL and browser history; Save validates the complete draft, including hidden records. New IDs identify their interface type, and referenced existing IDs stay stable. Motherboard bifurcation set to Not supported hides slot mode controls and takes precedence in compatibility checks. Bifurcation selectors offer common lane splits and allow documented custom modes: type a slot mode and press Enter, or enter the required mode on a sled. Saving the component makes its modes reusable suggestions throughout the workspace. Lane order matters: x8/x4/x4 and x4/x4/x8 remain distinct. See the [component editor UX proposal](docs/COMPONENT_EDITOR_UX.md) for the design and interaction details.

Fans have a dedicated catalog category and bulk inventory tracking. Fans and CPU coolers share motor power, DC/PWM control and RPM specifications; motherboard/controller headers record current limits and shared budgets. Assign cooling headers under Configuration → Connections or in stock allocation editing. See [fans, pumps and cooling checks](docs/COOLING.md).

Component bulk editing uses the normal editor’s sections and controls in both catalog views. Select rows and choose **Edit selected**. Mixed values are left blank, and only fields in **Pending changes** apply. Missing Data defaults scalar edits to **Fill missing only**; the main catalog defaults to **Replace value**. Each field can instead be replaced, filled or cleared. Named lists merge by stable ID by default; replacing a complete list is explicit and cannot remove referenced records. The same workflow covers SATA/SFF connectors, ports, slots, bays, cooling, software and all other specification fields. See [bulk component editing](docs/BULK_COMPONENTS.md) for the editing and safety rules.

**Missing data → Research handoff** exports selected or filtered components as an agent-ready JSON pack that starts with a schema guide, component index and shared definitions before the current values and editable proposals. A standalone Draft 2020-12 schema is available through **Download JSON Schema** for local authoring validation. Import the agent’s returned proposals to review source evidence, preserve known values and conflicts, and apply selected gap fills or safe merges of named ports, PCIe slots, lane rules, fan/pump records, cooling headers and shared current budgets. Existing record IDs and known properties are preserved. Applied research stays unverified and retains provenance in component notes. See [catalog research handoff](docs/CATALOG_RESEARCH.md).

Motherboard expansion slots show physical connector width separately from wired lanes, PCIe generation and documented CPU/chipset source. Entry presets cover x16/x16, x16/x4, x4/x4 and x1/x1; source stays unknown until selected. Lane-rule choices and configuration/inventory slot assignments use the same detailed labels. Slot source is descriptive; shared budgets and disabled endpoints remain explicit lane rules. Existing slot records need no migration.


### Component models and families

Each catalog record describes an exact manufacturer model/variant. Use **Model / part number** for the manufacturer's exact identifier and optional **Family / series** to group related variants; keep the display name readable. Different drive or memory capacities remain separate records, with separate specifications, inventory and purchasing needs. A supplier SKU is not a manufacturer part number. Family membership does not inherit or synchronize specifications.

The catalog searches model/family metadata, filters a manufacturer family and optionally groups by family. **Possible duplicate models only** finds matching manufacturer/model/category/capacity records, ignoring case, spaces, hyphens and underscores in model formatting. Editor hints identify matching candidates. These are review hints, with no automatic record or stock merging. Unknown models and different capacities are kept out of duplicate groups.

Merge previews show model/family/capacity labels and require an explicit acknowledgement when manufacturer, model or known capacity differs, or a known source model would be lost. Keep genuine variants separate. The canonical identity and specifications are retained when correcting an actual import error; existing revision and wiring safeguards still apply.

Model and family work in individual/bulk editing, CSV, JSON backups, SQLite and research handoff. Both fields are optional for existing records and do not add mandatory Missing Data gaps. Research exports offer optional, evidenced identity fills; known models are protected and a changed exported model invalidates stale identity proposals. CSV exports include `model` and `family`; older CSV files without these columns preserve stored metadata during import, while explicit blank columns clear it. Accepted header aliases include MPN, part number, model number and series. Structured product imports use manufacturer MPN/model values and do not treat supplier SKUs as models. Existing display names are retained; no names are parsed or records split automatically.
