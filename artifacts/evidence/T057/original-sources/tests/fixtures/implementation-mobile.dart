import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:everyonecode_mobile/submit.dart';

Future<void> completed(WidgetTester tester, String text) async {
  for (var n = 0; n < 150; n++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 40)));
    await tester.pump();
    final result = tester.widget<Text>(find.byKey(const Key('result'))).data ?? '';
    if (result.contains(text)) return;
  }
  fail('Actual HTTP response was not displayed: $text');
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  for (final platform in [TargetPlatform.android, TargetPlatform.iOS]) {
    testWidgets('actual generated submission, failure and retained input: ${platform.name}', (tester) async {
      // Remove Flutter Test's default HTTP substitution; use the real TCP backend.
      HttpOverrides.global = null;
      debugDefaultTargetPlatformOverride = platform;
      final title = 'T038 Flutter ${platform.name} ${DateTime.now().microsecondsSinceEpoch}';
      try {
        await tester.pumpWidget(const SubmissionApp(baseUrl: 'http://127.0.0.1:43138'));
        await tester.enterText(find.byKey(const Key('title')), title);
        await tester.tap(find.byKey(const Key('submit')));
        await completed(tester, title);
        await tester.enterText(find.byKey(const Key('title')), 'x');
        await tester.tap(find.byKey(const Key('submit')));
        await completed(tester, '错误');
        expect(tester.widget<TextField>(find.byKey(const Key('title'))).controller!.text, 'x');
        expect(tester.takeException(), isNull);
      } finally {
        await tester.pumpWidget(const SizedBox.shrink());
        debugDefaultTargetPlatformOverride = null;
      }
    });
  }
}
