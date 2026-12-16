const {
    ApexLexer, ApexParser, CaseInsensitiveInputStream, CommonTokenStream, ParseTreeWalker
} = require( 'apex-parser' );

// collects the names an Apex class or trigger refers to, by walking the parse tree
// instead of matching text, so comments, string literals and names that merely
// contain another name (Account / AccountHelper) never count as references
class ReferenceCollector {
    constructor() {
        this.references = new Map();
        this.declaredNames = new Set();
        this.staticCandidates = [];
    }
    add( name, label ) {
        const key = name.toLowerCase();
        if( ! this.references.has( key ) ) {
            this.references.set( key, new Set() );
        }
        this.references.get( key ).add( label );
    }
    addQualifiedName( names, label ) {
        // Flow.Interview.X is a reference to the flow X
        if( names.length === 3 && names[ 0 ].toLowerCase() === 'flow'
                && names[ 1 ].toLowerCase() === 'interview' ) {
            this.add( names[ 2 ], 'flow' );
            return;
        }
        names.forEach( aName => this.add( aName, label ) );
    }
    enterTypeRef( ctx ) {
        this.addQualifiedName( ctx.typeName()
            .filter( aTypeName => aTypeName.id() )
            .map( aTypeName => aTypeName.id().text ), 'type' );
    }
    enterCreator( ctx ) {
        const names = ctx.createdName().idCreatedNamePair().map( aPair => aPair.anyId().text );
        if( names.length === 3 && names[ 0 ].toLowerCase() === 'flow'
                && names[ 1 ].toLowerCase() === 'interview' ) {
            this.add( names[ 2 ], 'flow' );
            return;
        }
        // new X(): instantiation of the last name;  new Outer.Inner(): Outer is only a type
        const last = names.length - 1;
        this.addQualifiedName( names.slice( 0, Math.max( last, 0 ) ), 'type' );
        if( last >= 0 ) {
            this.add( names[ last ], 'instantiation' );
        }
    }
    enterDotExpression( ctx ) {
        // X.method() or X.CONSTANT, where X may be a class (it may also be a variable,
        // which is ruled out once the whole file is walked)
        const left = ctx.expression();
        const primary = left.primary && left.primary();
        if( ! primary || ! primary.id ) {
            return;
        }
        const call = ctx.dotMethodCall();
        const label = call ? call.anyId().text : 'reference';
        this.staticCandidates.push( { name: primary.id().text, label } );
    }
    enterVariableDeclarator( ctx ) {
        this.declaredNames.add( ctx.id().text.toLowerCase() );
    }
    enterFormalParameter( ctx ) {
        this.declaredNames.add( ctx.id().text.toLowerCase() );
    }
    finish() {
        this.staticCandidates.forEach( ( { name, label } ) => {
            if( ! this.declaredNames.has( name.toLowerCase() ) ) {
                this.add( name, label );
            }
        } );
        return this.references;
    }
}

function countingErrorListener( state ) {
    return { syntaxError: () => { state.errors++; } };
}

// returns Map<lowercase name, Set<label>> or null when the source can't be parsed
function parseApexReferences( text, isTrigger ) {
    const state = { errors: 0 };
    try {
        const lexer = new ApexLexer( new CaseInsensitiveInputStream( 'apex', text ) );
        lexer.removeErrorListeners();
        lexer.addErrorListener( countingErrorListener( state ) );

        const parser = new ApexParser( new CommonTokenStream( lexer ) );
        parser.removeErrorListeners();
        parser.addErrorListener( countingErrorListener( state ) );

        const tree = isTrigger ? parser.triggerUnit() : parser.compilationUnit();
        if( state.errors > 0 ) {
            return null;
        }

        const collector = new ReferenceCollector();
        ParseTreeWalker.DEFAULT.walk( collector, tree );
        return collector.finish();
    } catch( e ) {
        return null;
    }
}

module.exports = { parseApexReferences };
