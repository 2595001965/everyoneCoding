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

Future<void> main() async {
  try {
    final input = jsonDecode(
      await stdin.transform(utf8.decoder).join(),
    ) as Map<String, dynamic>;
    if (input['schemaVersion'] != 1)
      throw FormatException('Unsupported bridge version');
    dynamic value;
    if (input['action'] == 'format') {
      value = {
        'content': DartFormatter(
          languageVersion: DartFormatter.latestLanguageVersion,
        ).format(input['content'] as String),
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
