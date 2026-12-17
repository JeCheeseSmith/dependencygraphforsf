process.env.DEPENDENCYGRAPH_TEST = '1';

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const vscode = require('vscode');

const DependencyGraph = require('../../src/dependencyGraph.js');

const SUITE_FOLDER = path.resolve(__dirname);

function readAndDeleteGraph() {
    const graphPath = path.join(SUITE_FOLDER, 'dependencyGraph.html');
    const html = fs.readFileSync(graphPath, 'utf8');
    fs.unlinkSync(graphPath);
    return html;
}

// ---------------------------------------------------------------------------
// Flow → invocable Apex detection
// ---------------------------------------------------------------------------
suite('Flow invocable Apex detection', () => {
    const flowType = new DependencyGraph.FlowItemType(
        DependencyGraph.FLOWType, 'flows', '.flow-meta.xml', 'pink'
    );

    test('detects an invocable action call', () => {
        const refs = flowType.findReference(
            '<actionCalls><actionName>MyClass</actionName><actionType>apex</actionType></actionCalls>',
            'MyClass'
        );
        assert.deepStrictEqual(refs, ['invocable action']);
    });

    test('detects an Apex-defined type', () => {
        const refs = flowType.findReference('<apexClass>MyClass</apexClass>', 'MyClass');
        assert.deepStrictEqual(refs, ['apex defined type']);
    });

    test('returns empty when the class is not referenced by action or type', () => {
        const refs = flowType.findReference('<flowName>MyClass</flowName>', 'MyClass');
        assert.deepStrictEqual(refs, []);
    });

    test('flow graph shows the invocable edge with its label', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--flow']);
        const graph = readAndDeleteGraph();
        assert.ok(
            graph.includes('InvocableFlow-FLOW(InvocableFlow FLOW) -->|calls| TopLevelClass-CLASS'),
            'expected InvocableFlow → TopLevelClass edge'
        );
    });
});

// ---------------------------------------------------------------------------
// Trigger → sObject mapping
// ---------------------------------------------------------------------------
suite('Trigger sObject mapping', () => {
    test('trigger graph shows an edge to the sObject it fires on', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--trigger']);
        const graph = readAndDeleteGraph();
        assert.ok(
            graph.includes('AccountUpdater-TRIGGER(AccountUpdater TRIGGER) -->|on| sobj_Account[(Account)]'),
            'expected AccountUpdater → Account cylinder edge'
        );
        assert.ok(graph.includes('classDef sObjectNode'), 'expected sObject node styling');
    });

    test('trigger graph still shows the trigger\'s class dependencies', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--trigger']);
        const graph = readAndDeleteGraph();
        assert.ok(
            graph.includes('AccountUpdater-TRIGGER(AccountUpdater TRIGGER) -->|calls| TopLevelClass-CLASS'),
            'expected AccountUpdater → TopLevelClass edge'
        );
    });

    test('trigger with an sObject edge is not listed as independent', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--trigger']);
        const graph = readAndDeleteGraph();
        const boxMatch = graph.match(/<div id="independentItems">[^]*?<\/div>/);
        assert.ok(
            !boxMatch || !boxMatch[0].includes('AccountUpdater'),
            'AccountUpdater must not appear in the independent items list'
        );
    });
});

// ---------------------------------------------------------------------------
// Circular dependency detection
// ---------------------------------------------------------------------------
suite('Circular dependency detection', () => {
    test('classes referencing each other get the cycle highlight', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes']);
        const graph = readAndDeleteGraph();
        assert.ok(graph.includes('classDef cycleNode'), 'expected the cycle classDef');
        const cycleLine = graph.split('\n').find(l => l.includes('cycleNode') && l.startsWith('class '));
        assert.ok(cycleLine, 'expected a class assignment line for cycleNode');
        assert.ok(cycleLine.includes('CycleAClass-CLASS'), 'CycleAClass should be marked');
        assert.ok(cycleLine.includes('CycleBClass-CLASS'), 'CycleBClass should be marked');
        assert.ok(!cycleLine.includes('TopLevelClass-CLASS'), 'acyclic classes must not be marked');
    });

    test('the header warns about circular dependencies', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes']);
        const graph = readAndDeleteGraph();
        assert.ok(
            graph.includes('2 items form circular dependencies'),
            'expected cycle warning in the header'
        );
    });

    test('cycle edges appear in both directions', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes']);
        const graph = readAndDeleteGraph();
        assert.ok(graph.includes('CycleAClass-CLASS(CycleAClass CLASS) -->|calls| CycleBClass-CLASS'));
        assert.ok(graph.includes('CycleBClass-CLASS(CycleBClass CLASS) -->|calls| CycleAClass-CLASS'));
    });
});

// ---------------------------------------------------------------------------
// Graph page toolbar: search/filter and export
// ---------------------------------------------------------------------------
suite('Graph page toolbar', () => {
    test('generated HTML includes the search box and export buttons', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes']);
        const graph = readAndDeleteGraph();
        assert.ok(graph.includes('id="searchBox"'), 'expected the filter input');
        assert.ok(graph.includes('function filterNodes'), 'expected the filter script');
        assert.ok(graph.includes('function exportSVG'), 'expected the SVG export script');
        assert.ok(graph.includes('function exportPNG'), 'expected the PNG export script');
    });

    test('generated HTML includes day/night toggle and zoom controls', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes']);
        const graph = readAndDeleteGraph();
        assert.ok(graph.includes('function toggleDarkMode'), 'expected the dark mode toggle script');
        assert.ok(graph.includes('body.dark #theGraph .edgePath path'), 'expected dark-mode edge styling');
        assert.ok(
            graph.includes('body.dark #theGraph, body.dark #theGraph svg { background-color: #1e1e1e !important; }'),
            'expected dark background override on the diagram container and SVG'
        );
        assert.ok(
            graph.includes('body { background-color: white !important'),
            'expected explicit light background so the webview theme cannot leak through'
        );
        assert.ok(
            graph.includes('#theGraph, #theGraph svg { background-color: white; }'),
            'expected explicit light background on the diagram itself'
        );
        assert.ok(graph.includes('prefers-color-scheme: dark'), 'expected OS preference detection');
        assert.ok(graph.includes('function zoomBy'), 'expected the zoom script');
        assert.ok(graph.includes('zoomBy(1.25)') && graph.includes('zoomBy(0.8)'), 'expected zoom in/out buttons');
        // zoom must resize the SVG itself from its viewBox — zooming the
        // container only re-fits the width-constrained SVG to the same page
        assert.ok(graph.includes('svg.viewBox && svg.viewBox.baseVal'), 'expected viewBox-based zoom');
        assert.ok(graph.includes("svg.style.maxWidth = 'none'"), 'expected max-width release when zoomed in');
        assert.ok(graph.includes('zoomReset()'), 'expected the zoom reset button');
        assert.ok(graph.includes("addEventListener('wheel'"), 'expected Ctrl+wheel zoom');
    });

    test('generated HTML carries the webview bridge for clicks and saves', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes']);
        const graph = readAndDeleteGraph();
        assert.ok(graph.includes('acquireVsCodeApi'), 'expected webview API detection');
        assert.ok(graph.includes("command: 'openFile'"), 'expected openFile message');
        assert.ok(graph.includes("command: 'saveFile'"), 'expected saveFile message');
    });

    test('webview links are stripped of hrefs to prevent duplicate opens', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes']);
        const graph = readAndDeleteGraph();
        assert.ok(graph.includes('function rewireVscodeLinks'), 'expected the link rewiring function');
        assert.ok(graph.includes("removeAttribute('href')"), 'expected href removal in webview mode');
        assert.ok(graph.includes('e.stopPropagation()'), 'expected propagation stop on rewired clicks');
        assert.ok(
            !graph.includes("document.addEventListener('click'"),
            'the old document-level click listener must be gone'
        );
    });
});

// ---------------------------------------------------------------------------
// Mermaid maxTextSize scales with the dependency limit
// ---------------------------------------------------------------------------
suite('maxTextSize scaling', () => {
    test('maxTextSize follows dependencyLimit so raising the limit actually renders', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes']);
        const graph = readAndDeleteGraph();
        // default dependencyLimit is 900 → max(190000, 900*300) = 270000
        assert.ok(
            graph.includes('maxTextSize:270000'),
            'expected maxTextSize scaled from the dependency limit'
        );
    });

    test('flowchart maxEdges scales with the limit (Mermaid default is only 500)', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes']);
        const graph = readAndDeleteGraph();
        // default dependencyLimit is 900 → max(1000, 900*2) = 1800
        assert.ok(
            graph.includes('flowchart:{maxEdges:1800}'),
            'expected maxEdges scaled from the dependency limit'
        );
        // Mermaid 11.16 ignores the documented flowchart.maxEdges and only
        // honors the top-level key, so both must be present
        assert.ok(
            graph.includes('maxTextSize:270000,maxEdges:1800,'),
            'expected top-level maxEdges (the one Mermaid 11 actually reads)'
        );
    });

    test('Mermaid CDN version is pinned to a major version', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes']);
        const graph = readAndDeleteGraph();
        assert.ok(
            graph.includes('mermaid@11/dist/mermaid.min.js'),
            'expected a pinned Mermaid major version so new limits/renderer changes cannot break graphs silently'
        );
    });
});

// ---------------------------------------------------------------------------
// Multi-selection graph
// ---------------------------------------------------------------------------
suite('Multi-selection graph', () => {
    const multiItems = [
        { fileName: 'TopLevelClass', graphType: '--classes' },
        { fileName: 'RightClass', graphType: '--classes' }
    ];

    test('graphs the selected items with their dependencies of any type', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes'], multiItems);
        const graph = readAndDeleteGraph();
        assert.ok(
            graph.includes('TopLevelClass-CLASS(TopLevelClass CLASS) -->|calls| RightClass-CLASS'),
            'expected the edge between the two selected items'
        );
        // exhaustive: dependencies of the selected items come along...
        assert.ok(graph.includes('LeftClass-CLASS'), 'dependency of a selected item must be included');
        // ...including cross-type dependents
        assert.ok(
            graph.includes('myComponent-LWC(myComponent LWC) -->|imports| TopLevelClass-CLASS'),
            'cross-type dependent of a selected item must be included'
        );
        // but unrelated items stay out
        assert.ok(!graph.includes('HubClass-CLASS'), 'unrelated items must be excluded');
        assert.ok(!graph.includes('StandaloneClass-CLASS('), 'unrelated items must be excluded');
    });

    test('all selected items get the red highlight', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes'], multiItems);
        const graph = readAndDeleteGraph();
        assert.ok(graph.includes('classDef TopLevelClassItem stroke:red'), 'first selected item highlighted');
        assert.ok(graph.includes('classDef RightClassItem stroke:red'), 'second selected item highlighted');
    });

    test('mixed-type selections are allowed', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes'], [
            { fileName: 'TopLevelClass', graphType: '--classes' },
            { fileName: 'myComponent', graphType: '--lwc' }
        ]);
        const graph = readAndDeleteGraph();
        assert.ok(
            graph.includes('myComponent-LWC(myComponent LWC) -->|imports| TopLevelClass-CLASS'),
            'expected the cross-type edge between selected items'
        );
    });

    test('mixed-type selection works when a non-class item seeds the graph type', () => {
        // graphItemHandler passes items[0].graphType as the flag — when the
        // user selected the LWC first, class members of the selection must
        // still resolve and render, since each item carries its own type
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--lwc'], [
            { fileName: 'myComponent', graphType: '--lwc' },
            { fileName: 'RightClass', graphType: '--classes' }
        ]);
        const graph = readAndDeleteGraph();
        assert.ok(
            graph.includes('myComponent-LWC(myComponent LWC) -->|imports| TopLevelClass-CLASS'),
            'LWC seed renders with its cross-type dependency'
        );
        assert.ok(
            graph.includes('TopLevelClass-CLASS(TopLevelClass CLASS) -->|calls| RightClass-CLASS'),
            'class seed renders via its inbound edge despite the --lwc flag'
        );
        assert.ok(
            graph.includes('classDef myComponentItem stroke:red')
                && graph.includes('classDef RightClassItem stroke:red'),
            'both seeds highlighted regardless of selection order'
        );
    });

    test('the header names the selection', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes'], multiItems);
        const graph = readAndDeleteGraph();
        assert.ok(graph.includes('Selected Items (2)'), 'expected the selection header');
    });
});

// ---------------------------------------------------------------------------
// Independent items box layout
// ---------------------------------------------------------------------------
suite('Independent items box', () => {
    test('items render as a full-width HTML section below the diagram', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--classes']);
        const graph = readAndDeleteGraph();
        const boxMatch = graph.match(/<div id="independentItems">[^]*?<\/div>/);
        assert.ok(boxMatch, 'expected the independent items section');
        assert.ok(boxMatch[0].includes('ITEMS WITH NO DEPENDENCIES ('), 'expected the heading with a count');
        assert.ok(boxMatch[0].includes(' &bull; '), 'items should be joined horizontally with bullets');
        assert.ok(graph.includes('#independentItems { font-size: 11px'), 'expected the smaller font style');
        // the section must live outside the Mermaid graph definition
        const mermaidBlock = graph.match(/class="mermaid">[^]*?<\/div>/);
        assert.ok(!mermaidBlock[0].includes('ITEMS WITH NO DEPENDENCIES'),
            'independent items must not be a Mermaid node anymore');
    });
});

// ---------------------------------------------------------------------------
// Orphans report
// ---------------------------------------------------------------------------
suite('Orphans report', () => {
    function readAndDeleteReport() {
        const reportPath = path.join(SUITE_FOLDER, 'orphansReport.html');
        const html = fs.readFileSync(reportPath, 'utf8');
        fs.unlinkSync(reportPath);
        return html;
    }

    test('disconnected items are listed with clickable links', () => {
        DependencyGraph.createOrphansReport(SUITE_FOLDER);
        const report = readAndDeleteReport();
        assert.ok(report.includes('Disconnected items'), 'expected the disconnected section');
        assert.ok(report.includes('StandaloneClass CLASS'), 'StandaloneClass is fully disconnected');
        assert.ok(report.includes('ProcessorClass CLASS'), 'ProcessorClass references no other items');
        assert.ok(
            /<a href="vscode:\/\/file[^"]+StandaloneClass\.cls">/.test(report),
            'expected a clickable link for StandaloneClass'
        );
    });

    test('unreferenced items with outbound references are listed separately', () => {
        DependencyGraph.createOrphansReport(SUITE_FOLDER);
        const report = readAndDeleteReport();
        assert.ok(report.includes('Unreferenced items'), 'expected the unreferenced section');
        assert.ok(report.includes('HubClass CLASS'), 'HubClass references leaves but nothing references it');
        assert.ok(report.includes('myComponent LWC'), 'top-level LWC is unreferenced');
    });

    test('referenced items and triggers are not listed', () => {
        DependencyGraph.createOrphansReport(SUITE_FOLDER);
        const report = readAndDeleteReport();
        assert.ok(!report.includes('TopLevelClass CLASS'), 'TopLevelClass is referenced by several items');
        assert.ok(!report.includes('AccountUpdater'), 'triggers are platform-invoked, never orphans');
        assert.ok(!report.includes('SubFlow FLOW'), 'SubFlow is referenced by MainFlow');
        assert.ok(!report.includes('CycleAClass'), 'cycle members reference each other');
    });
});

// ---------------------------------------------------------------------------
// Depth control for the selected-item graph
// ---------------------------------------------------------------------------
suite('Selected item depth control', () => {
    const config = () => vscode.workspace.getConfiguration('dependencygraphforsf');

    teardown(async () => {
        await config().update('selectedItemDepth', undefined, vscode.ConfigurationTarget.Global);
    });

    test('default depth (unlimited) includes siblings through the shared parent', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, 'RightClass', ['--classes']);
        const graph = readAndDeleteGraph();
        assert.ok(graph.includes('TopLevelClass-CLASS'), 'parent should be included at depth 2');
        assert.ok(graph.includes('LeftClass-CLASS'), 'sibling should be included at depth 2');
    });

    test('depth 1 keeps direct connections only', async () => {
        await config().update('selectedItemDepth', 1, vscode.ConfigurationTarget.Global);

        DependencyGraph.createGraph(SUITE_FOLDER, 'RightClass', ['--classes']);
        const graph = readAndDeleteGraph();
        assert.ok(graph.includes('TopLevelClass-CLASS'), 'direct parent should remain at depth 1');
        assert.ok(!graph.includes('LeftClass-CLASS'), 'sibling (2 hops) must be excluded at depth 1');
    });
});

// ---------------------------------------------------------------------------
// Recursive folder scanning
// ---------------------------------------------------------------------------
suite('Recursive folder scanning', () => {
    const os = require('os');
    let root;

    const write = (relPath, content = '') => {
        const fullPath = path.join(root, relPath);
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, content);
    };
    const names = (items) => items.filter(Boolean).map(i => i.name).sort();

    setup(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'depgraph-'));
    });
    teardown(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    test('classes, triggers and flows are found in nested subfolders', () => {
        write('classes/Top.cls');
        write('classes/a/b/c/Deep.cls');
        write('classes/.hidden/Hidden.cls');
        const classType = new DependencyGraph.ItemType(DependencyGraph.CLASSType, 'classes', '.cls', 'lightblue');
        assert.deepStrictEqual(names(classType.getItemList(root)), ['Deep', 'Top']);

        write('flows/sub/NestedFlow.flow-meta.xml');
        const flowType = new DependencyGraph.FlowItemType(DependencyGraph.FLOWType, 'flows', '.flow-meta.xml', 'pink');
        assert.deepStrictEqual(names(flowType.getItemList(root)), ['NestedFlow']);
    });

    test('LWC bundles are found inside grouping folders, skipping __tests__ and files', () => {
        write('lwc/jsconfig.json');
        write('lwc/topComp/topComp.js');
        write('lwc/topComp/__tests__/topComp.test.js');
        write('lwc/group/subgroup/deepComp/deepComp.html');
        write('lwc/group/subgroup/deepComp/deepComp.js');
        const lwcType = new DependencyGraph.JSItemType(DependencyGraph.LWCType, 'lwc', '.html', 'lightgreen');
        const items = lwcType.getItemList(root);
        assert.deepStrictEqual(names(items), ['deepComp', 'topComp']);
        const deep = items.find(i => i.name === 'deepComp');
        assert.strictEqual(deep.filePath, path.join(root, 'lwc', 'group', 'subgroup', 'deepComp', 'deepComp.html'));
    });

    test('Visualforce pages and components are found in nested subfolders', () => {
        write('pages/Top.page');
        write('pages/sub/DeepPage.page');
        write('components/sub/DeepComponent.component');
        const vfType = new DependencyGraph.VFItemType(DependencyGraph.PAGEType, 'pages', '.page', 'plum');
        assert.deepStrictEqual(names(vfType.getItemList(root)), ['DeepComponent', 'DeepPage', 'Top']);
    });
});

// ---------------------------------------------------------------------------
// Combined graph of all item types
// ---------------------------------------------------------------------------
suite('Combined all-types graph', () => {
    test('--all includes classes, LWCs, flows and triggers in one graph', () => {
        DependencyGraph.createGraph(SUITE_FOLDER, null, ['--all']);
        const graph = readAndDeleteGraph();
        assert.ok(graph.includes('TopLevelClass-CLASS'), 'classes are included');
        assert.ok(graph.includes('myComponent-LWC'), 'LWCs are included');
        assert.ok(graph.includes('AccountUpdater-TRIGGER'), 'triggers are included');
        assert.ok(graph.includes('MainFlow-FLOW'), 'flows are included');
        assert.ok(graph.includes('All Item Types'), 'header names the combined graph');
    });
});

// ---------------------------------------------------------------------------
// Apex parser based references
// ---------------------------------------------------------------------------
suite('Apex parser references', () => {
    const { parseApexReferences } = require('../../src/apexReferences.js');

    test('comments, strings and look-alike names are not references', () => {
        const { all } = parseApexReferences(
            "public class A { // Hidden.call()\n String s = 'Ghost.call()';\n"
            + ' void run() { AccountHelper.go(); } }', false);
        assert.ok(all.has('accounthelper'));
        assert.ok(!all.has('account'), 'prefix of another name');
        assert.ok(!all.has('hidden'), 'comment');
        assert.ok(!all.has('ghost'), 'string literal');
    });

    test('classifies references by kind', () => {
        const { all, direct, methods } = parseApexReferences(
            'public class A extends Base implements Iface { Held h; Outer.Inner o;'
            + ' void run(Svc v) { Util.doIt(); Consts.MAX; v.go();'
            + ' List<Gen> l = new List<Gen>(); Thing t = new Thing();'
            + ' Flow.Interview.MyFlow f = new Flow.Interview.MyFlow(null); } }', false);
        assert.ok(all.get('util').has('calls'));
        assert.ok(all.get('consts').has('uses'));
        assert.ok(all.get('thing').has('calls'));
        assert.ok(all.get('gen').has('uses'));
        assert.ok(all.get('base').has('extends'));
        assert.ok(all.get('iface').has('implements'));
        assert.ok(all.get('held').has('contains'));
        assert.ok(all.get('outer').has('nests'));
        assert.ok(all.get('myflow').has('calls'));
        assert.ok(!all.has('v'), 'variables are not class references');
        assert.ok(direct.get('base').has('extends'));
        assert.ok(!direct.has('util'), 'method body references are not direct');
        assert.ok(methods.get('run').get('util').has('calls'));
    });

    test('triggers are parsed and unparsable source returns null', () => {
        const { all } = parseApexReferences('trigger T on Account (before insert) { Svc.go(); }', true);
        assert.ok(all.get('svc').has('calls'));
        assert.strictEqual(parseApexReferences('garbage {{{', false), null);
    });

    test('graph labels edges by kind and can show methods as nodes', async () => {
        const os = require('os');
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'depgraph-'));
        try {
            const classes = path.join(root, 'force-app', 'main', 'default', 'classes');
            fs.mkdirSync(classes, { recursive: true });
            fs.writeFileSync(path.join(classes, 'Child.cls'),
                'public class Child extends Parent { void run() { Util.go(); } }');
            fs.writeFileSync(path.join(classes, 'Parent.cls'), 'public virtual class Parent { }');
            fs.writeFileSync(path.join(classes, 'Util.cls'), 'public class Util { public static void go() {} }');
            const read = () => {
                const graphPath = path.join(root, 'dependencyGraph.html');
                const g = fs.readFileSync(graphPath, 'utf8');
                fs.unlinkSync(graphPath);
                return g;
            };
            DependencyGraph.createGraph(root, null, ['--classes']);
            let graph = read();
            assert.ok(graph.includes('-->|extends| Parent-CLASS'));
            assert.ok(graph.includes('-->|calls| Util-CLASS'));
            assert.ok(graph.includes('linkStyle'));
            const vscode = require('vscode');
            const config = vscode.workspace.getConfiguration('dependencygraphforsf');
            await config.update('showMethods', true, vscode.ConfigurationTarget.Global);
            try {
                DependencyGraph.createGraph(root, null, ['--classes']);
                graph = read();
                assert.ok(graph.includes('Child.run()'), 'method node');
                assert.ok(/(m_\w*Child\w*_run) -->\|calls\| m_\w*Util\w*_go\n/.test(graph),
                    'method calls the method of the other class');
                assert.ok(/Util-CLASS\(Util CLASS\) -->\|contains\| m_\w*Util\w*_go/.test(graph),
                    'class contains its methods');
            } finally {
                await config.update('showMethods', false, vscode.ConfigurationTarget.Global);
            }
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    test('classes outside the project are drawn as external nodes', async () => {
        const os = require('os');
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'depgraph-'));
        const vscode = require('vscode');
        const config = vscode.workspace.getConfiguration('dependencygraphforsf');
        try {
            const classes = path.join(root, 'force-app', 'main', 'default', 'classes');
            fs.mkdirSync(classes, { recursive: true });
            fs.writeFileSync(path.join(classes, 'SendEmailCalloutMock.cls'),
                'public class SendEmailCalloutMock implements HttpCalloutMock {\n'
                + ' public HttpResponse respond(HttpRequest req) {\n'
                + "  if (req.getEndpoint().startsWith('callout:X')) {\n"
                + '   return new MockProcessor().createResponse(); }\n'
                + '  return createSuccess(); }\n'
                + ' private HttpResponse createSuccess() { HttpResponse r = new HttpResponse();'
                + " r.setStatusCode(200); String s = 'x'; return r; } }");
            fs.writeFileSync(path.join(classes, 'MockProcessor.cls'),
                'public class MockProcessor { public HttpResponse createResponse() { return null; } }');
            const graphPath = path.join(root, 'dependencyGraph.html');

            await config.update('showExternalClasses', true, vscode.ConfigurationTarget.Global);
            DependencyGraph.createGraph(root, null, ['--classes']);
            let graph = fs.readFileSync(graphPath, 'utf8');
            assert.ok(graph.includes('SendEmailCalloutMock-CLASS(SendEmailCalloutMock CLASS) -->|implements| ext_HttpCalloutMock(HttpCalloutMock)'));
            assert.ok(graph.includes('-->|calls| ext_HttpResponse(HttpResponse)'));
            assert.ok(graph.includes('-->|calls| ext_HttpRequest(HttpRequest)'));
            assert.ok(graph.includes('externalNode'));
            assert.ok(!graph.includes('ext_String'), 'primitives are not nodes');
            assert.ok(!graph.includes('ext_req'), 'variables are not nodes');

            await config.update('showMethods', true, vscode.ConfigurationTarget.Global);
            DependencyGraph.createGraph(root, null, ['--classes']);
            graph = fs.readFileSync(graphPath, 'utf8');
            assert.ok(/m_\w*SendEmailCalloutMock\w*_createSuccess -->\|calls\| ext_HttpResponse/.test(graph));
            assert.ok(/m_\w*SendEmailCalloutMock\w*_respond -->\|uses\| ext_HttpRequest/.test(graph));
            assert.ok(/m_\w*SendEmailCalloutMock\w*_respond -->\|calls\| m_\w*SendEmailCalloutMock\w*_createSuccess\n/.test(graph));
            assert.ok(/m_\w*SendEmailCalloutMock\w*_respond -->\|calls\| m_\w*MockProcessor\w*_createResponse\n/.test(graph));

            await config.update('showMethods', false, vscode.ConfigurationTarget.Global);
            await config.update('showExternalClasses', false, vscode.ConfigurationTarget.Global);
            DependencyGraph.createGraph(root, null, ['--classes']);
            graph = fs.readFileSync(graphPath, 'utf8');
            assert.ok(!graph.includes('ext_'), 'external nodes can be turned off');
        } finally {
            await config.update('showMethods', false, vscode.ConfigurationTarget.Global);
            await config.update('showExternalClasses', false, vscode.ConfigurationTarget.Global);
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    test('graph is written to a SQLite file', async () => {
        const os = require('os');
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'depgraph-'));
        const vscode = require('vscode');
        const config = vscode.workspace.getConfiguration('dependencygraphforsf');
        try {
            const classes = path.join(root, 'force-app', 'main', 'default', 'classes');
            fs.mkdirSync(classes, { recursive: true });
            fs.writeFileSync(path.join(classes, 'A.cls'),
                'public class A extends B { public void run() { new B().go(); HttpRequest r; List<Account> rows = [SELECT Id FROM Account]; update rows; } }');
            fs.writeFileSync(path.join(classes, 'B.cls'), 'public virtual class B { public void go() {} }');

            await config.update('exportSqlite', true, vscode.ConfigurationTarget.Global);
            await config.update('showMethods', true, vscode.ConfigurationTarget.Global);
            await config.update('showExternalClasses', true, vscode.ConfigurationTarget.Global);
            DependencyGraph.createGraph(root, null, ['--classes']);
            const dbFile = path.join(root, 'graph.sqlite');
            for (let i = 0; i < 100 && !fs.existsSync(dbFile); i++) {
                await new Promise(resolve => setTimeout(resolve, 50));
            }

            const SQL = await require('sql.js')();
            const db = new SQL.Database(fs.readFileSync(dbFile));
            const rows = sql => (db.exec(sql)[0] || { values: [] }).values.map(r => r.join('|'));
            assert.deepStrictEqual(rows('SELECT path FROM File ORDER BY path'),
                ['force-app/main/default/classes/A.cls', 'force-app/main/default/classes/B.cls']);
            const edges = rows('SELECT key FROM Edge');
            assert.ok(edges.includes('force-app/main/default/classes/A.cls->force-app/main/default/classes/A.cls#A:class#contains'));
            assert.ok(edges.includes('force-app/main/default/classes/A.cls#A:class->force-app/main/default/classes/B.cls#B:class#inherit'));
            assert.ok(edges.includes('force-app/main/default/classes/A.cls#A.run:method->force-app/main/default/classes/B.cls#B.go:method#call'));
            assert.ok(edges.includes('force-app/main/default/classes/A.cls#A:class->force-app/main/default/classes/A.cls#A.run:method#contains'));
            assert.ok(edges.some(key => key.includes('->external:HttpRequest#')));
            assert.ok(edges.includes('sobject:Account->force-app/main/default/classes/A.cls#A:class#reference'));
            assert.ok(edges.includes('force-app/main/default/classes/A.cls#A:class->sobject:Account#reference'));
            assert.deepStrictEqual(rows('SELECT COUNT(*) FROM Edge e LEFT JOIN Node n ON n.id = e.targetNodeId WHERE n.id IS NULL'), ['0']);
            assert.deepStrictEqual(rows("SELECT label FROM Node WHERE type = 'symbol:method' AND parentId IS NULL"), []);
            db.close();
        } finally {
            await config.update('exportSqlite', false, vscode.ConfigurationTarget.Global);
            await config.update('showMethods', false, vscode.ConfigurationTarget.Global);
            await config.update('showExternalClasses', false, vscode.ConfigurationTarget.Global);
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    test('--sqlite-only writes the SQLite file without rendering the diagram', async () => {
        const os = require('os');
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'depgraph-'));
        try {
            const classes = path.join(root, 'force-app', 'main', 'default', 'classes');
            fs.mkdirSync(classes, { recursive: true });
            fs.writeFileSync(path.join(classes, 'A.cls'), 'public class A { B b; }');
            fs.writeFileSync(path.join(classes, 'B.cls'), 'public class B {}');
            await DependencyGraph.createGraph(root, null, ['--all', '--sqlite-only']);
            assert.ok(fs.existsSync(path.join(root, 'graph.sqlite')));
            assert.ok(!fs.existsSync(path.join(root, 'dependencyGraph.html')));
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    test('SQLite export includes items without dependencies as nodes', async () => {
        const os = require('os');
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'depgraph-'));
        try {
            const base = path.join(root, 'force-app', 'main', 'default');
            fs.mkdirSync(path.join(base, 'classes'), { recursive: true });
            fs.mkdirSync(path.join(base, 'lwc', 'formatHelper'), { recursive: true });
            fs.writeFileSync(path.join(base, 'classes', 'A.cls'), 'public class A { B b; }');
            fs.writeFileSync(path.join(base, 'classes', 'B.cls'), 'public class B {}');
            fs.writeFileSync(path.join(base, 'classes', 'Lonely.cls'), 'public class Lonely {}');
            fs.writeFileSync(path.join(base, 'lwc', 'formatHelper', 'formatHelper.js'), 'export function fmt() {}');
            fs.writeFileSync(path.join(base, 'classes', 'Empty.cls'), '');
            await DependencyGraph.createGraph(root, null, ['--all', '--sqlite-only']);

            const SQL = await require('sql.js')();
            const db = new SQL.Database(fs.readFileSync(path.join(root, 'graph.sqlite')));
            const rows = sql => (db.exec(sql)[0] || { values: [] }).values.map(r => r.join('|'));
            assert.deepStrictEqual(rows("SELECT label FROM Node WHERE label = 'Empty' AND type = 'symbol:class'"), ['Empty']);
            assert.deepStrictEqual(rows("SELECT label FROM Node WHERE type = 'symbol:component'"), ['formatHelper']);
            assert.deepStrictEqual(rows("SELECT path, size FROM File WHERE path LIKE '%formatHelper%'"),
                ['force-app/main/default/lwc/formatHelper/formatHelper.js|' + 'export function fmt() {}'.length]);
            assert.deepStrictEqual(rows("SELECT label FROM Node WHERE type = 'symbol:class' AND label = 'Lonely'"), ['Lonely']);
            assert.deepStrictEqual(rows(
                "SELECT COUNT(*) FROM Edge e JOIN Node n ON n.id = e.sourceNodeId WHERE n.label = 'formatHelper' AND e.type <> 'contains'"), ['0']);
            db.close();
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    test('AST view draws every rule and token of the parse tree', () => {
        const { buildAstGraph } = require('../../src/apexAstGraph.js');
        const ast = buildAstGraph("public class A extends B { Integer x; void run() { Util.go('q'); } }", false);
        assert.strictEqual(ast.errors.length, 0);
        assert.ok(ast.ruleCount > 10, 'grammar rules are nodes');
        assert.ok(ast.graphDefinition.includes('("compilationUnit")'), 'root rule');
        assert.ok(ast.graphDefinition.includes('["Util"]') && ast.graphDefinition.includes('["go"]'), 'tokens are leaves');
        assert.ok(ast.graphDefinition.includes('["\'q\'"]'), 'string literal token');
        assert.ok(!ast.graphDefinition.includes('<EOF>'));
        assert.strictEqual(ast.edgeCount, ast.nodeCount - 1, 'a tree has one edge less than nodes');

        const trigger = buildAstGraph('trigger T on Account (before insert) { Svc.go(); }', true);
        assert.ok(trigger.graphDefinition.includes('("triggerUnit")'));

        const cut = buildAstGraph('public class A { void run() { Util.go(); } }', false, 10);
        assert.ok(cut.truncated && cut.nodeCount === 10, 'node limit applies');
        assert.ok(buildAstGraph('garbage {{{', false).errors.length > 0, 'syntax errors are reported');
    });
    test('graph ignores a class name that only appears in a comment', () => {
        const os = require('os');
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'depgraph-'));
        try {
            const classes = path.join(root, 'force-app', 'main', 'default', 'classes');
            fs.mkdirSync(classes, { recursive: true });
            fs.writeFileSync(path.join(classes, 'Caller.cls'),
                'public class Caller { // Callee.run()\n void x() { Real.go(); } }');
            fs.writeFileSync(path.join(classes, 'Callee.cls'), 'public class Callee { }');
            fs.writeFileSync(path.join(classes, 'Real.cls'), 'public class Real { public static void go() {} }');
            DependencyGraph.createGraph(root, null, ['--classes']);
            const graphPath = path.join(root, 'dependencyGraph.html');
            const graph = fs.readFileSync(graphPath, 'utf8');
            assert.ok(graph.includes('Caller-CLASS(Caller CLASS) -->|calls| Real-CLASS'));
            assert.ok(!graph.includes('--> Callee-CLASS'), 'comment mention must not create an edge');
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
