# Dependency Graph for Salesforce

This extension scans Salesforce metadata and code to extract class/method names and find dependencies between them, then opens a dependency graph in an HTML page using Mermaid JS.

Source folders are discovered automatically: the extension reads `sfdx-project.json` and scans every package directory listed in it (mono-repos with multiple packages are supported), falling back to `/force-app/main/default`. You can also set the folders explicitly in the settings.

## Features

This extension will open a dependency graph for the selected type of element: Apex Classes, Apex Triggers, Flows, Lightning Web Components, Aura Components and Visualforce Pages/Components.

Activate with Ctrl + Shift + P or right click a folder or file then select one of the "Dependency graph..." options.

- **Graph opens inside VS Code** — the graph renders in an editor tab (webview). Set `renderIn` to `browser` for the previous behavior of opening an HTML file in your browser.
- **Clickable nodes** — clicking a node opens the corresponding source file (beside the graph when in the webview).
- **Search/filter box** — type in the toolbar to fade out non-matching nodes.
- **Day/night mode** — toolbar toggle switches to a dark background with light edges and labels; follows your OS preference by default and remembers your choice.
- **Zoom controls** — +, − and 100% buttons in the toolbar.
- **Export SVG/PNG** — toolbar buttons save the graph as an image for docs and wikis.
- **Edge kinds** — every edge is labelled: `imports` (LWC `@salesforce/apex` import, Aura `controller`), `calls` (instantiation or static method call, flow actions), `extends` / `implements` (inheritance), `contains` (field/property types, child components), `nests` (`Outer.Inner` usage, subflows) and `uses` (parameter, local, return types and constants). Each kind has its own colour/line style.
- **External classes** � Apex system classes and other classes not in the project (e.g. `HttpRequest`, `HttpResponse`, `HttpCalloutMock`) are drawn as grey dashed nodes; turn off with `dependencygraphforsf.showExternalClasses`.
- **Apex syntax tree (AST)** � right-click an `.cls` or `.trigger` file and choose "Show the Apex syntax tree (AST) of this file" to see the complete parse tree built by `apex-parser`: grammar rules in blue, tokens in yellow. Large files are capped at `dependencygraphforsf.astMaxNodes` nodes (default 5000).
- **Method nodes** — with `dependencygraphforsf.showMethods` (default on) each Apex class contains its methods, and a call such as `new B().run()`, `B.run()` or `b.run()` is drawn as method → method (A → A.m() → B.run()). Set it to `false` for direct class edges.
- **Depth control** — the selected-item graph includes items up to `selectedItemDepth` hops away (default 0 = unlimited, fully recursive); set it to 1 for direct dependencies only.
- **Multi-selection** — select several files in the Explorer (Cmd/Ctrl-click), right-click and choose "Dependency graph for the selected item(s)". The graph includes every selected item plus its dependencies and dependents of any type (classes, LWCs, flows...), up to `selectedItemDepth` hops away; all selected items are highlighted in red.
- **Flows calling Apex** — invocable action calls and Apex-defined types in flows are detected and labeled on the edge.
- **Triggers show their sObject** — trigger graphs include an `on` edge to the sObject the trigger fires on (light green cylinder).
- **sObject usage graph** — the "Dependency graph for sObjects" command shows which classes, triggers, flows and workflows touch each sObject. Writers (DML, record updates, field updates) point into the sObject on the left; readers (SOQL, record lookups) and record-triggered flows branch out on the right. Right-click the `objects` folder for all sObjects, or a specific object subfolder (e.g. `objects/Account`) to scope the graph to that sObject; from the command palette you'll be prompted for a name.
- **Circular dependency highlighting** — items that form reference cycles get a red dashed border, and the header reports the count.
- **Combined graph** — right-click a folder in the Explorer and choose "Dependency graph for all item types (combined)" to see classes, triggers, LWCs, Aura components, flows and Visualforce pages in a single graph.
- **Orphans report** — lists disconnected items (no references in or out — dead-code candidates) and unreferenced items, with clickable links.
- **Packaged flows are excluded** — flows from managed packages (names with a `namespace__` prefix) are filtered out so they don't clutter the big picture.
- **Multi-package projects** — all `packageDirectories` from `sfdx-project.json` are scanned and merged into a single graph, so cross-package dependencies show up.

Dependency graph for Aura components
![Dependency Graph for Aura components](images/AuraDependencyGraph.png)

Dependency graph for Apex Classes
![Dependency Graph for Apex classes](images/ClassDependencyGraph.png)

Dependency graph for Lightning Web Components
![Dependency Graph for Lightning Web Components](images/LWCDependencyGraph.png)

Dependency graph from the right click context menu
![Dependency graph from the right click context menu](images/contextMenu.png)

### Internal dependency graph for a single class

Right click a `.cls` file and select **"Internal dependency graph for this class"** to see the dependencies *inside* the class:

- Method → method call edges show which methods call which.
- Cylinder nodes represent sObjects: `read` arrows come from SOQL queries, `write: insert/update/delete/upsert` arrows come from DML statements (including `Database.insert()` style calls).
- Clicking a method node opens the class file at that method's line in VS Code.

### SQLite export

SQLite export is enabled by default. When a graph is generated, the extension writes
the combined all-item-types graph data to the file configured by `dependencygraphforsf.sqliteFile`
(`graph.sqlite` by default). The file is replaced on each export. To create the
SQLite file without opening a diagram, right-click a source folder and select
**"Export dependency graph to SQLite only (no diagram)"**. This command exports all
item types and does not apply `dependencyLimit`.

The database contains these tables:

| Table | Purpose |
|---|---|
| `File` | Source files referenced by graph items. `path` is relative to the project folder and uses `/` separators. `contentHash` is a SHA-256 hash when the file can be read. |
| `Node` | Files, symbols, methods, external classes, and sObjects. `fileId` links a node to its source file and `parentId` links methods to their owning symbol. |
| `Symbol` | Symbol metadata for symbol nodes, including `name`, `kind`, `pluginId`, and `language`. |
| `Edge` | Directed relationships between nodes. `sourceNodeId` and `targetNodeId` reference `Node`. |

`Node.type` is `file` for file nodes and `symbol:<kind>` for symbols. Supported
symbol kinds include `class`, `trigger`, `component`, `flow`, `page`, `method`,
and `sobject`. The Salesforce plugin identifier is `codegraphy.salesforce`.

The graph edge kinds are stored as the following SQLite edge types:

| Graph kind | SQLite `Edge.type` |
|---|---|
| `calls` | `call` |
| `imports` | `import` |
| `extends` | `inherit` |
| `implements` | `implements` |
| `contains`, `nests` | `contains` |
| `uses` | `uses` |
| `on` | `on` |

Every item has a file node and a symbol node connected by a `contains` edge, including items with no dependencies and empty files.
Methods are also connected to their owning symbol with `contains`. External
classes and sObjects are included when they are endpoints in the graph; they
have no source file. Each exported node and edge has a deterministic key, so
the `Node.key` and `Edge.key` columns can be used to identify records across
exports. Files are identified by their relative `File.path`.

For Apex classes and triggers, SOQL reads are exported as `sObject -> item`
`reference` edges and DML writes as `item -> sObject` `reference` edges.

## Requirements

The metadata must have been downloaded and available locally, e.g. using "SFDX: Retrieve Source from Org". By default the extension looks at the package directories listed in `sfdx-project.json`, or `/force-app/main/default` when that file is absent.

## Extension Settings

Open Settings → Extensions → DependencyGraphForSF (or search for `dependencygraphforsf` in the settings):

| Setting | Default | Description |
|---|---|---|
| `dependencygraphforsf.layoutEngine` | `dagre` | Layout engine for the graphs. `elk` (Eclipse Layout Kernel) produces more compact layouts with fewer edge crossings — recommended for graphs with hundreds of edges; it loads an extra module from the CDN. |
| `dependencygraphforsf.renderIn` | `webview` | Where to display the graph: `webview` opens an editor tab inside VS Code; `browser` writes `dependencyGraph.html` to the project root and opens the default browser. |
| `dependencygraphforsf.showExternalClasses` | `true` | Draw classes outside the project (e.g. `HttpRequest`, `HttpResponse`, managed package classes) referenced by Apex as grey dashed nodes. Primitives (`String`, `Integer`, ...) and collections (`List`, `Set`, `Map`) are left out. |
| `dependencygraphforsf.exportSqlite` | `true` | Also write each generated graph to a SQLite file (tables `File`, `Node`, `Symbol`, `Edge`). Edge types: `call`, `import`, `inherit`, `implements`, `contains`, `uses`, `on`, `reference`. |
| `dependencygraphforsf.sqliteFile` | `graph.sqlite` | Output path of the SQLite file, relative to the project folder. The command "Export dependency graph to SQLite only (no diagram)" (folder context menu) writes it for all item types without rendering the diagram and ignores `dependencyLimit`. |
| `dependencygraphforsf.astMaxNodes` | `5000` | Maximum number of nodes drawn in the Apex syntax tree (AST) view. |
| `dependencygraphforsf.showMethods` | `true` | Draw methods as nodes (Class → method → method/Class); `false` gives plain class-to-class edges. |
| `dependencygraphforsf.selectedItemDepth` | `0` | How many hops away from the selected item to include. `0` is unlimited (recursive); `1` shows only direct dependencies/dependents. |
| `dependencygraphforsf.dependencyLimit` | `900` | Maximum number of dependency edges to render. Increase for larger orgs (may slow browser rendering). |
| `dependencygraphforsf.minConnections` | `0` | Minimum total connections (inbound + outbound) required for an item to appear in the graph. Set to `2` to hide leaf nodes and reduce clutter in large orgs. `0` shows everything. |
| `dependencygraphforsf.sourceFolders` | `[]` | Explicit list of source folders to scan, relative to the project root (e.g. `["my-package/main/default"]`). Overrides the automatic `sfdx-project.json` detection. Leave empty for auto-detect. |

When a graph hits the dependency limit, the page header suggests ways to reduce clutter: scope the graph to a single item via right-click, or raise `minConnections`.

## Known Issues

None currently. (The earlier issue where the same graph rendered differently on consecutive runs was fixed by deterministic sorting and per-run cache clearing.)

## Release Notes

### 1.1.2

- New `layoutEngine` setting: choose ELK (Eclipse Layout Kernel) for more compact layouts with fewer edge crossings on large graphs

### 1.1.1

- Graph opens in a VS Code webview panel (configurable via `renderIn`)
- Search/filter box, day/night toggle, zoom controls (buttons or Ctrl/Cmd + mouse wheel) and SVG/PNG export in the graph toolbar
- Depth control for the selected-item graph (`selectedItemDepth`)
- Flows calling invocable Apex are detected and labeled
- Triggers show an edge to the sObject they fire on
- New command: sObject usage graph (which classes/triggers read or write each sObject)
- Circular dependencies highlighted with a red dashed border
- New command: orphans report (disconnected and unreferenced items)

### 1.1.0

- New: internal dependency graph for a single Apex class (method → method calls, sObject reads via SOQL, writes via DML)
- New: clickable nodes open the source file in VS Code
- New: multi-package folder discovery via sfdx-project.json, with `sourceFolders` setting override
- New: `dependencyLimit` and `minConnections` settings to manage large graphs
- Packaged (managed) flows are excluded from graphs
- Fixed: LWC graph from js-meta.xml context menu did not generate
- Fixed: graphs rendered differently on consecutive runs (deterministic sort + cache clearing)
- Fixed: large graphs could appear clipped (render-complete detection instead of fixed delay)
- Automated test suite (58 tests)

### 1.0.10

Fixed handling of folder names in Windows appearing as ///c%3a

### 1.0.9

Fixed handling of folder names with spaces

### 1.0.8

Better detection of non-method references, refactoring and new tests

### 1.0.7

Enhanced the seeking of dependencies when an item is right-clicked

### 1.0.6

Bug fix for Windows version

### 1.0.5

Enhanced code that parses method calls to work better with Mermaid JS

### 1.0.4

New icon, dependency graph for single item now includes "grandparents" and "grandchildren" dependencies, adjusted compatibility with VSCode 1.60 and later versions

### 1.0.3

Increased maximum number of dependencies and added context menu items and ability to display the graph for only one item with all its dependencies

### 1.0.2

Replaced the Node "open" package - it sometimes does not get installed properly for some reason

### 1.0.1

Added issue reporting GitHub template

### 0.0.1

Initial release of Dependency Graph for Salesforce
