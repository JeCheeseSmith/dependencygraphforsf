// writes the dependency graph to a SQLite file (File / Node / Symbol / Edge tables)
const fs = require( 'fs' );
const path = require( 'path' );
const crypto = require( 'crypto' );
const { findSObjectReads, findSObjectWrites } = require( './singleClassDependencyGraph.js' );

const PLUGIN_ID = 'codegraphy.salesforce';

const SCHEMA = `
CREATE TABLE File (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  mtime REAL NOT NULL,
  size INTEGER NOT NULL CHECK(size >= -1),
  contentHash TEXT
) STRICT;
CREATE TABLE Node (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL,
  label TEXT NOT NULL,
  fileId INTEGER REFERENCES File(id) ON DELETE SET NULL,
  parentId INTEGER REFERENCES Node(id) ON DELETE SET NULL,
  pluginId TEXT,
  language TEXT
) STRICT;
CREATE TABLE Symbol (
  nodeId INTEGER PRIMARY KEY REFERENCES Node(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  pluginId TEXT,
  language TEXT
) STRICT;
CREATE TABLE Edge (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  sourceNodeId INTEGER NOT NULL REFERENCES Node(id) ON DELETE CASCADE,
  targetNodeId INTEGER NOT NULL REFERENCES Node(id) ON DELETE CASCADE,
  type TEXT NOT NULL
) STRICT;
CREATE INDEX Node_type_idx ON Node(type);
CREATE INDEX Node_fileId_idx ON Node(fileId);
CREATE INDEX Node_parentId_idx ON Node(parentId);
CREATE INDEX Edge_source_type_idx ON Edge(sourceNodeId, type);
CREATE INDEX Edge_target_type_idx ON Edge(targetNodeId, type);
`;

// graph edge kinds -> edge types of the SQLite format
const EDGE_TYPES = new Map( [
    [ 'calls', 'call' ], [ 'imports', 'import' ], [ 'extends', 'inherit' ]
    , [ 'implements', 'implements' ], [ 'contains', 'contains' ], [ 'nests', 'contains' ]
    , [ 'uses', 'reference' ], [ 'on', 'reference' ]
] );

const SYMBOL_KINDS = new Map( [
    [ 'CLASS', 'class' ], [ 'TRIGGER', 'trigger' ], [ 'LWC', 'component' ]
    , [ 'AURA', 'component' ], [ 'FLOW', 'flow' ], [ 'VISUALFORCE', 'page' ]
] );
const LANGUAGES = new Map( [
    [ 'CLASS', 'apex' ], [ 'TRIGGER', 'apex' ], [ 'LWC', 'javascript' ]
    , [ 'AURA', 'javascript' ], [ 'FLOW', 'xml' ], [ 'VISUALFORCE', 'html' ]
] );

function hashOf( filePath ) {
    try {
        return crypto.createHash( 'sha256' ).update( fs.readFileSync( filePath ) ).digest( 'hex' );
    } catch( e ) {
        return null;
    }
}

// bundle items point at their main markup file, which may not exist (e.g. an LWC
// with only a .js file):  fall back to another file of the bundle
function existingFile( filePath ) {
    if( fs.existsSync( filePath ) ) {
        return filePath;
    }
    const base = filePath.slice( 0, filePath.length - path.extname( filePath ).length );
    const candidate = [ '.js', '.cmp', '.ts' ].map( ext => base + ext ).find( aFile => fs.existsSync( aFile ) );
    return candidate || filePath;
}

// model:  { items: ItemData[], edges: [{ from, to, kind }] } where from/to are
// { t: 'item', item } | { t: 'method', owner, name } | { t: 'ext', name } | { t: 'sobj', name }
async function writeSqlite( model, projectFolder, outputFile ) {
    const initSqlJs = require( 'sql.js' );
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.run( 'PRAGMA foreign_keys = ON;' );
    db.exec( SCHEMA );

    const fileIds = new Map();
    const nodeIds = new Map();

    const relative = filePath => path.relative( projectFolder, filePath ).replace( /\\/g, '/' );

    const addFile = filePath => {
        const key = relative( filePath );
        if( fileIds.has( key ) ) {
            return fileIds.get( key );
        }
        let mtime = 0, size = -1, hash = null;
        try {
            const stat = fs.statSync( filePath );
            mtime = stat.mtimeMs;
            if( stat.isFile() ) {
                size = stat.size;
                hash = hashOf( filePath );
            }
        } catch( e ) { /* file vanished:  keep placeholders */ }
        db.run( 'INSERT INTO File (path, mtime, size, contentHash) VALUES (?, ?, ?, ?)', [ key, mtime, size, hash ] );
        const id = db.exec( 'SELECT last_insert_rowid()' )[0].values[0][0];
        fileIds.set( key, id );
        return id;
    };

    const addNode = ( key, type, label, fileId, parentId, language ) => {
        if( nodeIds.has( key ) ) {
            return nodeIds.get( key );
        }
        db.run( 'INSERT INTO Node (key, type, label, fileId, parentId, pluginId, language) VALUES (?, ?, ?, ?, ?, ?, ?)'
            , [ key, type, label, fileId, parentId, PLUGIN_ID, language ] );
        const id = db.exec( 'SELECT last_insert_rowid()' )[0].values[0][0];
        nodeIds.set( key, id );
        return id;
    };

    const addSymbol = ( key, kind, name, fileId, parentId, language ) => {
        const isNew = ! nodeIds.has( key );
        const id = addNode( key, `symbol:${kind}`, name, fileId, parentId, language );
        if( isNew ) {
            db.run( 'INSERT INTO Symbol (nodeId, name, kind, pluginId, language) VALUES (?, ?, ?, ?, ?)'
                , [ id, name, kind, PLUGIN_ID, language ] );
        }
        return id;
    };

    // returns [key, nodeId] of the node a graph endpoint stands for
    const itemNode = anItem => {
        const filePath = existingFile( anItem.filePath );
        const fileKey = relative( filePath );
        const kind = SYMBOL_KINDS.get( anItem.itemType.type ) || 'item';
        const language = LANGUAGES.get( anItem.itemType.type ) || null;
        const fileId = addFile( filePath );
        const fileNode = addNode( fileKey, 'file', path.basename( filePath ), fileId, null, language );
        const key = `${fileKey}#${anItem.name}:${kind}`;
        const id = addSymbol( key, kind, anItem.name, fileId, null, language );
        return { key, id, fileNode, fileKey };
    };
    const resolve = end => {
        switch( end.t ) {
            case 'item': return itemNode( end.item );
            case 'method': {
                const owner = itemNode( end.owner );
                const key = `${owner.fileKey}#${end.owner.name}.${end.name}:method`;
                const language = LANGUAGES.get( end.owner.itemType.type ) || null;
                const id = addSymbol( key, 'method', end.name, null, owner.id, language );
                return { key, id };
            }
            case 'ext': {
                const key = `external:${end.name}`;
                return { key, id: addSymbol( key, 'class', end.name, null, null, 'apex' ) };
            }
            default: {
                const key = `sobject:${end.name}`;
                return { key, id: addSymbol( key, 'sobject', end.name, null, null, null ) };
            }
        }
    };

    const edgeKeys = new Set();
    const addEdgeRow = ( sourceKey, sourceId, targetKey, targetId, type ) => {
        const key = `${sourceKey}->${targetKey}#${type}`;
        if( edgeKeys.has( key ) ) {
            return;
        }
        edgeKeys.add( key );
        db.run( 'INSERT INTO Edge (key, sourceNodeId, targetNodeId, type) VALUES (?, ?, ?, ?)'
            , [ key, sourceId, targetId, type ] );
    };

    // every item gets a file node and a symbol node, linked by a contains edge
    model.items.forEach( anItem => {
        const node = itemNode( anItem );
        addEdgeRow( node.fileKey, node.fileNode, node.key, node.id, 'contains' );

        if( anItem.itemType.type === 'CLASS' || anItem.itemType.type === 'TRIGGER' ) {
            const source = anItem.getItemTextFromFile();
            findSObjectReads( source ).forEach( sObject => {
                const sObjectNode = resolve( { t: 'sobj', name: sObject } );
                addEdgeRow( sObjectNode.key, sObjectNode.id, node.key, node.id, 'reference' );
            } );
            findSObjectWrites( source, source ).forEach( write => {
                const sObjectNode = resolve( { t: 'sobj', name: write.sObject } );
                addEdgeRow( node.key, node.id, sObjectNode.key, sObjectNode.id, 'reference' );
            } );
        }
    } );
    model.edges.forEach( anEdge => {
        const type = EDGE_TYPES.get( anEdge.kind );
        if( ! type ) {
            return;
        }
        const from = resolve( anEdge.from );
        const to = resolve( anEdge.to );
        addEdgeRow( from.key, from.id, to.key, to.id, type );
    } );
    const counts = {
        nodes: db.exec( 'SELECT COUNT(*) FROM Node' )[0].values[0][0],
        edges: db.exec( 'SELECT COUNT(*) FROM Edge' )[0].values[0][0]
    };
    fs.writeFileSync( outputFile, Buffer.from( db.export() ) );
    db.close();
    return counts;
}

module.exports = { writeSqlite };
