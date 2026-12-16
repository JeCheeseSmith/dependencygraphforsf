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
        this.declared = [];
        this.calls = [];
        this.varTypes = new Map();
        this.names = new Map();
    }
    store( target, name, kind ) {
        const key = name.toLowerCase();
        if( ! this.names.has( key ) ) {
            this.names.set( key, name );
        }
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
        this.declared.push( this.currentMethod );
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
        this.declared.push( this.currentMethod );
    }
    exitConstructorDeclaration() {
        this.currentMethod = null;
    }
    // a call to a class (target) or, with a method name, to one of its methods;
    // a null target is a call to a method of the same class
    addCall( target, method, caller = this.currentMethod ) {
        if( target ) {
            this.add( target, CALLS, caller );
        }
        this.calls.push( { caller, target: target ? target.toLowerCase() : null, method } );
    }
    enterCreator( ctx ) {
        const names = ctx.createdName().idCreatedNamePair().map( aPair => aPair.anyId().text );
        const newExpression = ctx.parent;
        const outer = newExpression && newExpression.parent;
        // new X().method() is recorded as a call to the method instead
        const isReceiver = outer && outer.dotMethodCall && outer.dotMethodCall()
            && outer.expression() === newExpression;
        if( isFlowInterview( names ) ) {
            this.addCall( names[ 2 ], null );
        } else if( names.length === 1 && ! isReceiver ) {
            this.addCall( names[ 0 ], null );
        } else if( names.length === 1 ) {
            this.add( names[ 0 ], CALLS );
        } else {
            this.addQualifiedName( names, CALLS );
        }
    }
    enterMethodCallExpression( ctx ) {
        const call = ctx.methodCall();
        if( call.id() && ! call.THIS() && ! call.SUPER() ) {
            this.calls.push( { caller: this.currentMethod, target: null, method: call.id().text } );
        }
    }
    rememberVariableType( typeRef, name ) {
        const names = typeRef.typeName().filter( aTypeName => aTypeName.id() );
        if( names.length > 0 ) {
            this.varTypes.set( name.toLowerCase(), names[ 0 ].id().text );
        }
    }
    enterLocalVariableDeclaration( ctx ) {
        ctx.variableDeclarators().variableDeclarator()
            .forEach( aDeclarator => this.rememberVariableType( ctx.typeRef(), aDeclarator.id().text ) );
    }
    enterFieldDeclaration( ctx ) {
        ctx.variableDeclarators().variableDeclarator()
            .forEach( aDeclarator => this.rememberVariableType( ctx.typeRef(), aDeclarator.id().text ) );
    }
    enterDotExpression( ctx ) {
        // X.method() or X.CONSTANT, where X may be a class (it may also be a variable,
        // which is ruled out once the whole file is walked)
        const left = ctx.expression();
        const dotCall = ctx.dotMethodCall();
        if( dotCall && left.creator ) {
            const pairs = left.creator().createdName().idCreatedNamePair();
            if( pairs.length === 1 ) {
                this.addCall( pairs[ 0 ].anyId().text, dotCall.anyId().text );
            }
            return;
        }
        const primary = left.primary && left.primary();
        if( ! primary || ! primary.id ) {
            return;
        }
        this.staticCandidates.push( {
            name: primary.id().text
            , kind: dotCall ? CALLS : USES
            , method: dotCall ? dotCall.anyId().text : null
            , methodName: this.currentMethod
        } );
    }
    enterVariableDeclarator( ctx ) {
        this.declaredNames.add( ctx.id().text.toLowerCase() );
    }
    enterFormalParameter( ctx ) {
        this.declaredNames.add( ctx.id().text.toLowerCase() );
        this.rememberVariableType( ctx.typeRef(), ctx.id().text );
    }
    finish() {
        this.staticCandidates.forEach( ( { name, kind, method, methodName } ) => {
            const key = name.toLowerCase();
            if( this.varTypes.has( key ) ) {
                // instance call:  the receiver's declared type is the target
                if( method ) {
                    this.addCall( this.varTypes.get( key ), method, methodName );
                }
            } else if( ! this.declaredNames.has( key ) ) {
                if( kind === CALLS ) {
                    this.addCall( name, method, methodName );
                } else {
                    this.add( name, kind, methodName );
                }
            }
        } );
        return {
            all: this.all, direct: this.direct, methods: this.methods
            , declared: this.declared, calls: this.calls, names: this.names
        };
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
