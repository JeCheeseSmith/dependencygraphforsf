// draws the complete parse tree (AST) that apex-parser builds for an Apex class or trigger
const vscode = require( 'vscode' );
const fs = require( 'fs' );
const path = require( 'path' );
const { ApexLexer, ApexParser, CaseInsensitiveInputStream, CommonTokenStream } = require( 'apex-parser' );
const DisplayGraph = require( './displayGraph.js' );

const DEFAULT_MAX_NODES = 5000;

function escapeLabel( text ) {
    return text
        .replace( /&/g, '#amp;' )
        .replace( /"/g, '#quot;' )
        .replace( /</g, '#lt;' )
        .replace( />/g, '#gt;' )
        .replace( /\r?\n/g, ' ' );
}

function parseTree( text, isTrigger ) {
    const errors = [];
    const errorListener = { syntaxError: ( recognizer, symbol, line, column, message ) => {
        errors.push( `${line}:${column} ${message}` );
    } };

    const lexer = new ApexLexer( new CaseInsensitiveInputStream( 'apex', text ) );
    lexer.removeErrorListeners();
    lexer.addErrorListener( errorListener );

    const parser = new ApexParser( new CommonTokenStream( lexer ) );
    parser.removeErrorListeners();
    parser.addErrorListener( errorListener );

    const tree = isTrigger ? parser.triggerUnit() : parser.compilationUnit();
    return { tree, ruleNames: parser.ruleNames, errors };
}

// returns the Mermaid definition of the parse tree.  Rules are rounded boxes
// (colored by their depth in the tree), tokens are the leaves.
function buildAstGraph( text, isTrigger, maxNodes = DEFAULT_MAX_NODES ) {
    const { tree, ruleNames, errors } = parseTree( text, isTrigger );

    let definition = '';
    let nodeCount = 0;
    let edgeCount = 0;
    let truncated = false;
    const ruleNodes = [];
    const tokenNodes = [];
    const errorNodes = [];

    // iterative so that deeply nested code can't overflow the call stack
    const stack = [ { node: tree, parentId: null } ];
    while( stack.length > 0 ) {
        const { node, parentId } = stack.pop();
        if( nodeCount >= maxNodes ) {
            truncated = true;
            break;
        }

        const id = `n${nodeCount++}`;
        const children = node.children || [];
        if( node.symbol ) {
            // a token;  the end-of-file marker carries no information
            if( node.symbol.text === '<EOF>' ) {
                nodeCount--;
                continue;
            }
            const isError = node.constructor && node.constructor.name === 'ErrorNode';
            definition += `${id}["${escapeLabel( node.symbol.text )}"]\n`;
            ( isError ? errorNodes : tokenNodes ).push( id );
        } else {
            definition += `${id}("${escapeLabel( ruleNames[ node.ruleIndex ] )}")\n`;
            ruleNodes.push( id );
            // reversed so that children are drawn in source order
            for( let i = children.length - 1; i >= 0; i-- ) {
                stack.push( { node: children[ i ], parentId: id } );
            }
        }
        if( parentId ) {
            definition += `${parentId} --> ${id}\n`;
            edgeCount++;
        }
    }

    definition += 'classDef ruleNode fill:lightblue,stroke:#6a5acd,stroke-width:1px;\n'
                + 'classDef tokenNode fill:#fff3cd,stroke:#b8860b,stroke-width:1px;\n'
                + 'classDef errorNode fill:#ffcdd2,stroke:#d32f2f,stroke-width:2px;\n';
    if( ruleNodes.length > 0 ) {
        definition += `class ${ruleNodes.join( ',' )} ruleNode\n`;
    }
    if( tokenNodes.length > 0 ) {
        definition += `class ${tokenNodes.join( ',' )} tokenNode\n`;
    }
    if( errorNodes.length > 0 ) {
        definition += `class ${errorNodes.join( ',' )} errorNode\n`;
    }

    return {
        graphDefinition: definition
        , nodeCount, edgeCount, truncated, errors
        , ruleCount: ruleNodes.length, tokenCount: tokenNodes.length
    };
}

// reads an Apex class or trigger file and opens its parse tree
function createApexAstGraph( filePath, projectFolder ) {
    const fileName = path.basename( filePath );
    const isTrigger = /\.trigger$/i.test( fileName );
    if( ! isTrigger && ! /\.cls$/i.test( fileName ) ) {
        vscode.window.showInformationMessage( 'Dependency Graph: the AST view needs an Apex class (.cls) or trigger (.trigger).' );
        return;
    }

    const maxNodes = vscode.workspace.getConfiguration( 'dependencygraphforsf' )
        .get( 'astMaxNodes', DEFAULT_MAX_NODES );
    const { graphDefinition, nodeCount, truncated, errors, ruleCount, tokenCount } =
        buildAstGraph( fs.readFileSync( filePath, 'utf8' ), isTrigger, maxNodes );

    let theHeader = `${fileName} syntax tree (apex-parser)`
        + `<br><br>${ruleCount} rules (blue) and ${tokenCount} tokens (yellow). Click and drag to pan; Ctrl+scroll zooms.`;
    if( truncated ) {
        theHeader += `<br>Only the first ${nodeCount} nodes are shown; raise dependencygraphforsf.astMaxNodes to see more.`;
    }
    if( errors.length > 0 ) {
        theHeader += `<br>${errors.length} syntax error(s), first: ${escapeLabel( errors[ 0 ] )}`;
    }

    const graphHTML = DisplayGraph.buildGraphHTML( theHeader, graphDefinition
        , '', Math.max( 190000, nodeCount * 120 ), Math.max( 1000, nodeCount * 2 ) );
    DisplayGraph.presentGraph( projectFolder, graphHTML, 'apexAst.html', `${fileName} AST` );
}

module.exports = {
    createApexAstGraph
    , buildAstGraph
};
