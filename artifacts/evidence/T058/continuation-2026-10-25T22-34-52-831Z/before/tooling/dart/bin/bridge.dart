import 'dart:convert';
import 'dart:io';

import 'package:analyzer/dart/analysis/utilities.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:dart_style/dart_style.dart';

// Source is data: parse/format only, never load or evaluate project code.
Map<String, dynamic> locate(String content, String id) {
  final result = parseString(content: content, throwIfDiagnostics: false);
  if (result.errors.isNotEmpty)
    throw FormatException(result.errors.first.toString());
  final symbol = 'node${id.replaceAll('-', '')}';
  final matches = result.unit.declarations
      .whereType<FunctionDeclaration>()
      .where((node) => node.name.lexeme == symbol)
      .toList();
  if (matches.length != 1)
    throw FormatException('Stable symbol $symbol must occur once');
  final declaration = matches.single;
  final body = declaration.functionExpression.body;
  if (body is! ExpressionFunctionBody)
    throw FormatException(
      'Generated symbol has a manual block body; review conflict',
    );
  final expression = body.expression;
  // The mapping is a parsed symbol plus a literal node identity, not a line/comment search.
  if (expression is! MethodInvocation ||
      expression.methodName.name != 'EcNode' ||
      expression.argumentList.arguments
              .whereType<NamedArgument>()
              .where((arg) => arg.name.lexeme == 'id')
              .where(
                (arg) =>
                    arg.argumentExpression is SimpleStringLiteral &&
                    (arg.argumentExpression as SimpleStringLiteral).value == id,
              )
              .length !=
          1) {
    throw FormatException('Generated expression has no unique literal node ID');
  }
  return {
    'start': expression.offset,
    'end': expression.end,
    'line': result.lineInfo.getLocation(expression.offset).lineNumber,
    'expression': content.substring(expression.offset, expression.end),
  };
}

Map<String, dynamic> structure(String content) {
  final result = parseString(content: content, throwIfDiagnostics: false);
  if (result.errors.isNotEmpty) throw FormatException('Invalid Dart source');
  final facts = <Map<String, dynamic>>[];
  void add(AstNode node, String owner, String kind, String label) {
    if (facts.length >= 1000) throw FormatException('Dart structure fact limit');
    facts.add({'owner': owner, 'kind': kind, 'label': label,
      'start': node.offset, 'end': node.end,
      'line': result.lineInfo.getLocation(node.offset).lineNumber});
  }
  void visit(AstNode node, String owner) {
    if (node is ClassDeclaration) {
      owner = node.namePart.typeName.lexeme;
      add(node, owner, 'module', owner);
    }
    if (node is FieldDeclaration) {
      for (final v in node.fields.variables) add(v, owner, 'state', v.name.lexeme);
    }
    if (node is NamedArgument) {
      final name = node.name.lexeme;
      if (['onPressed', 'onTap', 'onChanged', 'onSubmitted', 'onSaved'].contains(name)) {
        add(node, owner, 'event', name);
      }
      if (['validator', 'enabled', 'maxLength', 'obscureText'].contains(name)) {
        add(node, owner, 'constraint', name);
      }
    }
    if (node is MethodInvocation) {
      final name = node.methodName.name;
      if (['push', 'pushNamed', 'pop', 'go'].contains(name)) add(node, owner, 'navigation', 'Navigation call $name; target pending');
      if (['get', 'post', 'put', 'patch', 'delete', 'openUrl'].contains(name)) add(node, owner, 'interface', 'Call $name; HTTP ownership pending');
      if (name == 'builder' || name == 'map') add(node, owner, 'unknown', 'Dynamic builder/list instances pending');
    }
    if (node is ConditionalExpression || node is SpreadElement) add(node, owner, 'unknown', 'Dynamic conditional/spread pending');
    for (final child in node.childEntities) { if (child is AstNode) visit(child, owner); }
  }
  visit(result.unit, 'module');
  return {'facts': facts};
}

Map<String, dynamic> apiCalls(String content) {
  final result = parseString(content: content, throwIfDiagnostics: false);
  if (result.errors.isNotEmpty) throw FormatException('Invalid Dart source');
  final prefixes = <String>{};
  for (final directive in result.unit.directives.whereType<ImportDirective>()) {
    if (directive.uri.stringValue == 'package:http/http.dart' &&
        directive.prefix != null && directive.configurations.isEmpty &&
        directive.combinators.isEmpty) prefixes.add(directive.prefix!.name);
  }
  final calls = <Map<String, dynamic>>[];
  final diagnostics = <String>[];
  // Conservative lexical shadow exclusion. No project code or package resolver is executed.
  final declared = <String>{};
  void declarations(AstNode n) {
    if (n is VariableDeclaration) declared.add(n.name.lexeme);
    if (n is FormalParameter) declared.add(n.name?.lexeme ?? '');
    if (n is FunctionDeclaration) declared.add(n.name.lexeme);
    if (n is ClassDeclaration) declared.add(n.namePart.typeName.lexeme);
    for (final c in n.childEntities) { if (c is AstNode) declarations(c); }
  }
  declarations(result.unit);
  String? uri(Expression n) {
    if (n is MethodInvocation && n.target is SimpleIdentifier &&
        (n.target as SimpleIdentifier).name == 'Uri' &&
        !declared.contains('Uri') && n.methodName.name == 'parse' &&
        n.argumentList.arguments.length == 1 &&
        n.argumentList.arguments.first.argumentExpression is SimpleStringLiteral) {
      return (n.argumentList.arguments.first.argumentExpression as SimpleStringLiteral).value;
    }
    return null;
  }
  void visit(AstNode n, String owner, String event) {
    if (n is ClassDeclaration) owner = n.namePart.typeName.lexeme;
    if (n is FunctionDeclaration) owner = n.name.lexeme;
    if (n is NamedArgument && ['onPressed', 'onTap', 'onSubmitted'].contains(n.name.lexeme)) event = n.name.lexeme;
    if (n is MethodInvocation && ['get','post','put','patch','delete','head','read','openUrl'].contains(n.methodName.name)) {
      final target = n.target;
      final name = target is SimpleIdentifier ? target.name : '';
      if (prefixes.contains(name) && !declared.contains(name) && n.argumentList.arguments.isNotEmpty) {
        final url = uri(n.argumentList.arguments.first.argumentExpression);
        calls.add({'owner': owner, 'event': event, 'method': n.methodName.name == 'read' ? 'GET' : n.methodName.name.toUpperCase(),
          'url': url ?? '', 'kind': url == null ? 'dynamic' : 'static',
          'start': n.offset, 'end': n.end,
          'line': result.lineInfo.getLocation(n.offset).lineNumber});
      } else {
        diagnostics.add('Dart HTTP receiver unresolved at ${result.lineInfo.getLocation(n.offset).lineNumber}; imported http prefix/Uri.parse literal subset only');
      }
    }
    for (final c in n.childEntities) { if (c is AstNode) visit(c, owner, event); }
  }
  visit(result.unit, 'module', '');
  if (calls.length > 2000 || diagnostics.length > 2000) throw FormatException('Dart API limit exceeded');
  return {'calls': calls, 'diagnostics': diagnostics};
}

Future<void> main() async {
  try {
    final input = jsonDecode(
      await stdin.transform(utf8.decoder).join(),
    ) as Map<String, dynamic>;
    if (input['schemaVersion'] != 1)
      throw FormatException('Unsupported bridge version');
    dynamic value;
    if (input['action'] == 'api') {
      value = apiCalls(input['content'] as String);
    } else if (input['action'] == 'structure') {
      value = structure(input['content'] as String);
    } else if (input['action'] == 'format') {
      value = {
        'content': DartFormatter(
          languageVersion: DartFormatter.latestLanguageVersion,
        ).format(input['content'] as String),
      };
    } else if (input['action'] == 'creation') {
      final content = input['content'] as String;
      final parsed = parseString(content: content, throwIfDiagnostics: false);
      if (parsed.errors.isNotEmpty)
        throw FormatException('Invalid Dart source');
      final line = input['line'] as int;
      final column = input['column'] as int;
      final starts = parsed.lineInfo.lineStarts;
      if (line < 1 || line > starts.length || column < 1) {
        throw FormatException('Invalid creation location');
      }
      final offset = starts[line - 1] + column - 1;
      final end = line < starts.length ? starts[line] : content.length;
      if (offset >= end) throw FormatException('Creation column outside line');
      AstNode? found;
      void visit(AstNode node) {
        if (node.offset > offset || node.end <= offset) return;
        if (node is MethodInvocation || node is InstanceCreationExpression) {
          found = node;
        }
        for (final child in node.childEntities) {
          if (child is AstNode) visit(child);
        }
      }

      visit(parsed.unit);
      if (found == null) throw FormatException('No Dart creation expression');
      value = {
        'start': found!.offset,
        'end': found!.end,
        'symbol': found is MethodInvocation
            ? (found as MethodInvocation).methodName.name
            : (found as InstanceCreationExpression).constructorName.toSource(),
      };
    } else if (input['action'] == 'locate') {
      value = locate(input['content'] as String, input['id'] as String);
    } else if (input['action'] == 'merge') {
      final before = locate(input['before'] as String, input['id'] as String);
      final current = locate(input['current'] as String, input['id'] as String);
      final after = locate(input['after'] as String, input['id'] as String);
      if (current['expression'] != before['expression'] &&
          current['expression'] != after['expression']) {
        throw FormatException(
          'SOURCE_CONFLICT: generated Dart expression and design both changed; preserve manual logic',
        );
      }
      // A structure change alters imports too. Refuse instead of rewriting user imports.
      final unitBefore = parseString(content: input['before']).unit;
      final unitAfter = parseString(content: input['after']).unit;
      if (unitBefore.directives.map((x) => x.toSource()).join('\n') !=
          unitAfter.directives.map((x) => x.toSource()).join('\n')) {
        throw FormatException(
          'SOURCE_CONFLICT: child imports changed; review structure explicitly',
        );
      }
      final text = input['current'] as String;
      final content =
          text.substring(0, current['start']) +
          after['expression'] +
          text.substring(current['end']);
      locate(content, input['id']);
      value = {'content': content, 'line': current['line']};
    } else {
      throw FormatException('Unsupported bridge action');
    }
    stdout.writeln(
      jsonEncode({'schemaVersion': 1, 'ok': true, 'value': value}),
    );
  } catch (error) {
    stdout.writeln(
      jsonEncode({'schemaVersion': 1, 'ok': false, 'error': error.toString()}),
    );
    exitCode = 1;
  }
}
