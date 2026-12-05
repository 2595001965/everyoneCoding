import { resolve } from 'node:path';
import ts from 'typescript';
import { routeKey } from '@atlas/contracts';
import type { RuntimeManifest, SourceEdge, SourceLocation, SourceNode } from '@atlas/contracts';
import { stableId } from './project.js';
import type { ProjectSource } from './project.js';

type FunctionNode = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration |
  ts.ConstructorDeclaration | ts.AccessorDeclaration;
type FunctionDefinition = FunctionNode | ts.ClassLikeDeclaration;
type CallOwner = FunctionDefinition | ts.SourceFile;
type ProbeKind = 'at' | 'decision';
const httpMethods = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace']);

export class GraphInputError extends Error {}

function isFunction(node: ts.Node): node is FunctionNode {
  return ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) || ts.isAccessor(node);
}

function unwrap(expression: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) ||
    ts.isTypeAssertionExpression(expression) || ts.isSatisfiesExpression(expression) ||
    ts.isNonNullExpression(expression)) {
    expression = expression.expression;
  }
  return expression;
}

function calledSymbol(checker: ts.TypeChecker, node: ts.Expression): ts.Symbol | undefined {
  const expression = unwrap(node);
  const name = ts.isPropertyAccessExpression(expression) ? expression.name :
    ts.isElementAccessExpression(expression) && ts.isStringLiteralLike(expression.argumentExpression) ? expression.argumentExpression : expression;
  const symbol = checker.getSymbolAtLocation(name);
  return symbol && (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
}

function canonicalFile(name: string): string {
  const path = resolve(ts.sys.realpath?.(name) ?? name);
  return ts.sys.useCaseSensitiveFileNames ? path : path.toLowerCase();
}

function classConstructor(node: ts.ClassLikeDeclaration): ts.ConstructorDeclaration | ts.ClassLikeDeclaration {
  return node.members.find((member): member is ts.ConstructorDeclaration => ts.isConstructorDeclaration(member) && !!member.body) ?? node;
}

function functionLabel(node: FunctionDefinition): string {
  if (ts.isConstructorDeclaration(node) || ts.isClassLike(node)) {
    const declaration = ts.isConstructorDeclaration(node) ? node.parent : node;
    const parent = declaration.parent;
    const name = declaration.name?.text ?? (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) ? parent.name.getText() : '匿名类');
    return `${name}.constructor`;
  }
  if (node.name) return node.name.getText();
  const parent = node.parent;
  if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) return parent.name.getText();
  if (ts.isExportAssignment(parent)) return '默认导出函数';
  return '匿名函数';
}

function thunkCall(thunk: ts.Expression): ts.CallExpression | undefined {
  const callback = unwrap(thunk);
  if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) return;
  let body: ts.Expression | undefined;
  if (ts.isBlock(callback.body)) {
    const statement = callback.body.statements[0];
    if (callback.body.statements.length === 1 && statement && ts.isReturnStatement(statement)) {
      body = statement.expression;
    }
  } else {
    body = callback.body;
  }
  if (!body) return;
  const expression = unwrap(body);
  const value = ts.isAwaitExpression(expression) ? unwrap(expression.expression) : expression;
  if (ts.isCallExpression(value)) return value;
}

export class GraphIndexer {
  readonly nodes: SourceNode[] = [];
  readonly edges: SourceEdge[] = [];
  readonly manifest: RuntimeManifest;
  private readonly functions = new Map<FunctionDefinition, string>();
  private readonly sources: Map<ts.SourceFile, ProjectSource>;
  private readonly nodeIds = new Set<string>();
  private readonly probeLocations = new Map<string, ts.Node>();
  private readonly registrationLocations = new Map<string, ts.Node>();
  private readonly probesFile: string;

  constructor(
    buildId: string,
    sources: ProjectSource[],
    private readonly checker: ts.TypeChecker,
    probesFile: string,
    private readonly allowDuplicateRoutes: boolean,
  ) {
    this.sources = new Map(sources.map(source => [source.ast, source]));
    this.probesFile = canonicalFile(probesFile);
    this.manifest = { schemaVersion: 1, buildId, entries: {}, callSiteIds: [], branchIds: [] };
  }

  scan(): void {
    for (const source of this.sources.keys()) this.visit(source, source);
  }

  private location(node: ts.Node): SourceLocation {
    const source = this.sources.get(node.getSourceFile());
    if (!source) throw new Error('源码位置不在选定项目中');
    return { fileId: source.file.fileId, start: node.getStart(), end: node.getEnd() };
  }

  private id(prefix: string, node: ts.Node, ...parts: (string | boolean)[]): string {
    const location = this.location(node);
    return stableId(prefix, location.fileId, location.start, location.end, ...parts);
  }

  private describe(node: ts.Node): string {
    const ast = node.getSourceFile();
    const path = this.sources.get(ast)?.file.path ?? ast.fileName;
    const { line, character } = ast.getLineAndCharacterOfPosition(node.getStart());
    return `${path}:${line + 1}:${character + 1}`;
  }

  private addNode(node: SourceNode, origin: ts.Node): void {
    if (this.nodeIds.has(node.nodeId)) throw new Error(`${this.describe(origin)} 节点标识重复 ${node.nodeId}`);
    this.nodeIds.add(node.nodeId);
    this.nodes.push(node);
  }

  private functionId(node: FunctionDefinition): string {
    const found = this.functions.get(node);
    if (found) return found;
    const nodeId = this.id('function', node);
    const definition = ts.isClassLike(node) ? node.name ?? node : node;
    this.addNode({ nodeId, kind: 'function', label: functionLabel(node), location: this.location(definition) }, node);
    this.functions.set(node, nodeId);
    return nodeId;
  }

  private callerId(owner: CallOwner): string {
    if (!ts.isSourceFile(owner)) return this.functionId(owner);
    const { file } = this.sources.get(owner)!;
    const nodeId = stableId('module', file.fileId);
    if (!this.nodeIds.has(nodeId)) {
      this.addNode({ nodeId, kind: 'module', label: file.path, location: { fileId: file.fileId, start: 0, end: 0 } }, owner);
    }
    return nodeId;
  }

  private functionDefinition(input: ts.Expression, construct = false, visited = new Set<ts.Symbol>()): FunctionDefinition | undefined {
    const expression = unwrap(input);
    if (construct && ts.isClassExpression(expression)) return classConstructor(expression);
    if (isFunction(expression) && (!construct || ts.isFunctionExpression(expression))) return expression;
    const symbol = calledSymbol(this.checker, expression);
    return symbol && this.symbolDefinition(symbol, construct, visited);
  }

  private symbolDefinition(symbol: ts.Symbol, construct: boolean, visited: Set<ts.Symbol>): FunctionDefinition | undefined {
    if (visited.has(symbol)) return;
    visited.add(symbol);

    const declarations = symbol.getDeclarations() ?? [];
    // 联合类型的同名成员可能指向多个不同的实现。
    const implementations = declarations.filter(node =>
      (ts.isMethodDeclaration(node) && node.body) || ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node) || ts.isShorthandPropertyAssignment(node));
    if (implementations.length > 1) return;
    for (const declaration of declarations) {
      if (!this.sources.has(declaration.getSourceFile())) continue;
      if (construct && ts.isClassDeclaration(declaration) && !declaration.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.DeclareKeyword)) {
        return classConstructor(declaration);
      }
      if ((ts.isFunctionDeclaration(declaration) || (!construct && ts.isMethodDeclaration(declaration))) && declaration.body) return declaration;
      if ((ts.isPropertyAssignment(declaration) || ts.isPropertyDeclaration(declaration)) && declaration.initializer) {
        return this.functionDefinition(declaration.initializer, construct, visited);
      }
      if (ts.isShorthandPropertyAssignment(declaration)) {
        const value = this.checker.getShorthandAssignmentValueSymbol(declaration);
        if (value) return this.symbolDefinition(value.flags & ts.SymbolFlags.Alias ? this.checker.getAliasedSymbol(value) : value, construct, visited);
      }
      if (ts.isExportAssignment(declaration)) return this.functionDefinition(declaration.expression, construct, visited);
      if (ts.isVariableDeclaration(declaration) && declaration.initializer &&
        (declaration.parent.flags & ts.NodeFlags.Const) !== 0) {
        return this.functionDefinition(declaration.initializer, construct, visited);
      }
    }
  }

  private probeKind(expression: ts.Expression): ProbeKind | undefined {
    const symbol = calledSymbol(this.checker, expression);
    const name = symbol?.getName();
    if (name !== 'at' && name !== 'decision') return;
    if (symbol?.getDeclarations()?.some(node => canonicalFile(node.getSourceFile().fileName) === this.probesFile)) return name;
  }

  private probeKey(call: ts.CallExpression, kind: ProbeKind): string {
    const key = call.arguments[0];
    if (!key || !ts.isStringLiteralLike(key) || !/^[A-Za-z0-9_][A-Za-z0-9._:-]*(?![\s\S])/.test(key.text)) {
      throw new GraphInputError(`${this.describe(call)} ${kind} 需要有效的字面量标记键`);
    }
    const previous = this.probeLocations.get(key.text);
    if (previous) throw new GraphInputError(`${this.describe(key)} 标记 ${key.text} 重复，首次声明位于 ${this.describe(previous)}`);
    this.probeLocations.set(key.text, key);
    return key.text;
  }

  private addRoute(call: ts.CallExpression): boolean {
    const callee = unwrap(call.expression);
    if (!ts.isPropertyAccessExpression(callee) || !httpMethods.has(callee.name.text)) return false;
    const symbol = calledSymbol(this.checker, callee);
    if (!symbol?.getDeclarations()?.some(declaration =>
      /\/node_modules\/fastify\/types\/instance\.d\.ts$/.test(declaration.getSourceFile().fileName.replaceAll('\\', '/')))) {
      return false;
    }
    const route = call.arguments[0];
    const handler = call.arguments.at(-1);
    if (!route || !ts.isStringLiteralLike(route) || !handler || call.arguments.length < 2) return false;
    const target = this.functionDefinition(handler);
    if (!target) return false;

    const method = callee.name.text.toUpperCase();
    const key = routeKey(method, route.text);
    const previous = this.registrationLocations.get(key);
    if (previous && !this.allowDuplicateRoutes) {
      throw new GraphInputError(`${this.describe(call)} 路由 ${key} 重复，首次注册位于 ${this.describe(previous)}`);
    }

    const nodeId = this.id('route', call);
    const edgeId = this.id('entry', call);
    const location = this.location(call);
    this.addNode({ nodeId, kind: 'route', label: key, location, method, route: route.text }, call);
    this.edges.push({ edgeId, kind: 'entry', from: nodeId, to: this.functionId(target), location });
    if (previous) {
      delete this.manifest.entries[key];
    } else {
      this.registrationLocations.set(key, call);
      this.manifest.entries[key] = edgeId;
    }
    return true;
  }

  private addCall(call: ts.CallExpression | ts.NewExpression, caller: string, mark?: string): void {
    const location = this.location(call);
    const target = this.functionDefinition(call.expression, ts.isNewExpression(call) || call.expression.kind === ts.SyntaxKind.SuperKeyword);
    const to = target ? this.functionId(target) : this.id('unknown', call);
    if (!target) {
      const label = `${ts.isNewExpression(call) ? 'new ' : ''}${call.expression.getText()}`;
      this.addNode({ nodeId: to, kind: 'unknown', label }, call);
    }
    this.edges.push({
      edgeId: this.id('call', call), kind: 'call', from: caller, to, location,
      callSiteId: mark ?? this.id('callsite', call),
    });
    if (mark) this.manifest.callSiteIds.push(mark);
  }

  private visitIf(node: ts.IfStatement, owner?: CallOwner): void {
    const test = unwrap(node.expression);
    const marked = ts.isCallExpression(test) && this.probeKind(test.expression) === 'decision';
    let condition: ts.Expression = test;
    let branchId = this.id('branch', node);
    if (marked) {
      const value = test.arguments[1];
      if (!value) throw new GraphInputError(`${this.describe(test)} decision 需要布尔表达式`);
      condition = value;
      branchId = this.probeKey(test, 'decision');
      this.manifest.branchIds.push(branchId);
    }

    const from = this.id('condition', node);
    this.addNode({
      nodeId: from, kind: 'condition', location: this.location(condition), branchId,
      functionNodeId: owner && !ts.isSourceFile(owner) ? this.functionId(owner) : undefined,
      label: `if (${condition.getText().replace(/\s+/g, ' ')})`,
    }, node);

    const continued = this.location(node.thenStatement);
    const outlets = [
      { outcome: true, label: '真', location: this.location(node.thenStatement) },
      { outcome: false, label: node.elseStatement ? '假' : '假 · 继续执行',
        location: node.elseStatement ? this.location(node.elseStatement) : { ...continued, start: continued.end } },
    ];
    for (const { outcome, label, location } of outlets) {
      const to = this.id('exit', node, outcome);
      this.addNode({ nodeId: to, kind: 'branch_exit', label, location }, node);
      this.edges.push({ edgeId: this.id('branch-edge', node, outcome), kind: 'branch', from, to, location, branchId, outcome });
    }

    this.visit(condition, owner);
    this.visit(node.thenStatement, owner);
    if (node.elseStatement) this.visit(node.elseStatement, owner);
  }

  private visit(node: ts.Node, owner?: CallOwner): void {
    if (ts.isPropertyDeclaration(node) && node.initializer && !node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword)) {
      ts.forEachChild(node, child => this.visit(child, child === node.initializer ? classConstructor(node.parent) : owner));
      return;
    }
    if (isFunction(node) && node.body) {
      this.functionId(node);
      owner = node;
    }
    if (ts.isIfStatement(node)) return this.visitIf(node, owner);
    if (ts.isCallExpression(node)) {
      if (this.probeKind(node.expression) === 'at') {
        const callback = node.arguments[1];
        const call = callback && thunkCall(callback);
        if (!owner || ts.isSourceFile(owner) || !call) throw new GraphInputError(`${this.describe(node)} at 需要函数体内的单个调用表达式`);
        this.addCall(call, this.callerId(owner), this.probeKey(node, 'at'));
        ts.forEachChild(call, child => this.visit(child, owner));
        return;
      }
      if (this.addRoute(node)) {
        node.arguments.forEach(argument => this.visit(argument, owner));
        return;
      }
    }
    if (owner && (ts.isCallExpression(node) || ts.isNewExpression(node))) this.addCall(node, this.callerId(owner));
    ts.forEachChild(node, child => this.visit(child, owner));
  }
}
