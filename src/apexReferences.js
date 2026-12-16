const {
    ApexLexer, ApexParser, CaseInsensitiveInputStream, CommonTokenStream, ParseTreeWalker
} = require( 'apex-parser' );

// kinds of reference between items
const CALLS = 'calls', USES = 'uses', EXTENDS = 'extends', IMPLEMENTS = 'implements'
    , CONTAINS = 'contains', NESTS = 'nests';

const TYPE_WRAPPER_RULES = new Set( [
    ApexParser.RULE_typeRef, ApexParser.RULE_typeName
    , ApexParser.RULE_typeList, ApexParser.RULE_typeArguments ] );
const MEMBER_RULES = new Set( [ ApexParser.RULE_fieldDeclaration, ApexParser.RULE_propertyDeclaration ] );

function isFlowInterview( names ) {
    return names.length === 3 && names[ 0 ].toLowerCase() === 'flow'
        && names[ 1 ].toLowerCase() === 'interview';
}

// collects the names an Apex class or trigger refers to, by walking the parse tree
// instead of matching text, so comments, string literals and names that merely
// contain another name (Account / AccountHelper) never count as references.
// Each reference is stored with its kind and the method it appears in (if any)
class ReferenceCollector {
    constructor() {
        this.all = new Map();
        this.direct = new Map();
        this.methods = new Map();
        this.currentMethod = null;
        this.declaredNames = new Set();
        this.staticCandidates = [];
        this.forcedTypeRefKinds = new Map();
    }
    store( target, name, kind ) {
        const key = name.toLowerCase();
        if( ! target.has( key ) ) {
            target.set( key, new Set() );
        }
        target.get( key ).add( kind );
    }
    add( name, kind, methodName = this.currentMethod ) {
        this.store( this.all, name, kind );
        if( methodName ) {
            if( ! this.methods.has( methodName ) ) {
                this.methods.set( methodName, new Map() );
            }
            this.store( this.methods.get( methodName ), name, kind );
        } else {
            this.store( this.direct, name, kind );
        }
    }
    addQualifiedName( names, kind ) {
        if( isFlowInterview( names ) ) {
            this.add( names[ 2 ], CALLS );
        } else if( names.length === 1 ) {
            this.add( names[ 0 ], kind );
        } else if( names.length > 1 ) {
            // Outer.Inner:  the first name is the class that contains the nested type
            this.add( names[ 0 ], kind === EXTENDS || kind === IMPLEMENTS ? kind : NESTS );
        }
    }
    typeRefKind( ctx ) {
        const forced = this.forcedTypeRefKinds.get( ctx );
        if( forced ) {
            return forced;
        }
        // a field or property type (also inside generics) is a part the class contains
        let ancestor = ctx.parent;
        while( ancestor && TYPE_WRAPPER_RULES.has( ancestor.ruleIndex ) ) {
            ancestor = ancestor.parent;
        }
        return ancestor && MEMBER_RULES.has( ancestor.ruleIndex ) ? CONTAINS : USES;
    }
    enterClassDeclaration( ctx ) {
        if( ctx.typeRef() ) {
            this.forcedTypeRefKinds.set( ctx.typeRef(), EXTENDS );
        }
        if( ctx.typeList() ) {
            ctx.typeList().typeRef().forEach( aRef => this.forcedTypeRefKinds.set( aRef, IMPLEMENTS ) );
        }
    }
    enterInterfaceDeclaration( ctx ) {
        if( ctx.typeList() ) {
            ctx.typeList().typeRef().forEach( aRef => this.forcedTypeRefKinds.set( aRef, EXTENDS ) );
        }
    }
    enterTypeRef( ctx ) {
        this.addQualifiedName( ctx.typeName()
            .filter( aTypeName => aTypeName.id() )
            .map( aTypeName => aTypeName.id().text ), this.typeRefKind( ctx ) );
    }
    enterMethodDeclaration( ctx ) {
        this.currentMethod = ctx.id().text;
    }
    exitMethodDeclaration() {
        this.currentMethod = null;
    }
    enterInterfaceMethodDeclaration( ctx ) {
        this.currentMethod = ctx.id().text;
    }
    exitInterfaceMethodDeclaration() {
        this.currentMethod = null;
    }
    enterConstructorDeclaration( ctx ) {
        this.currentMethod = ctx.qualifiedName().text;
    }
    exitConstructorDeclaration() {
        this.currentMethod = null;
    }
    enterCreator( ctx ) {
        const names = ctx.createdName().idCreatedNamePair().map( aPair => aPair.anyId().text );
        this.addQualifiedName( names, CALLS );
    }
    enterDotExpression( ctx ) {
        // X.method() or X.CONSTANT, where X may be a class (it may also be a variable,
        // which is ruled out once the whole file is walked)
        const left = ctx.expression();
        const primary = left.primary && left.primary();
        if( ! primary || ! primary.id ) {
            return;
        }
        this.staticCandidates.push( {
            name: primary.id().text
            , kind: ctx.dotMethodCall() ? CALLS : USES
            , methodName: this.currentMethod
        } );
    }
    enterVariableDeclarator( ctx ) {
        this.declaredNames.add( ctx.id().text.toLowerCase() );
    }
    enterFormalParameter( ctx ) {
        this.declaredNames.add( ctx.id().text.toLowerCase() );
    }
    finish() {
        this.staticCandidates.forEach( ( { name, kind, methodName } ) => {
            if( ! this.declaredNames.has( name.toLowerCase() ) ) {
                this.add( name, kind, methodName );
            }
        } );
        return { all: this.all, direct: this.direct, methods: this.methods };
    }
}

function countingErrorListener( state ) {
    return { syntaxError: () => { state.errors++; } };
}

// returns { all, direct, methods } of Map<lowercase name, Set<kind>>
// (methods:  Map<method name, Map<lowercase name, Set<kind>>>), or null when
// the source can't be parsed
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

module.exports = {
    parseApexReferences
    , CALLS, USES, EXTENDS, IMPLEMENTS, CONTAINS, NESTS
};
