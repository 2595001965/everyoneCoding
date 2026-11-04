import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:everyonecode_mobile/submit.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('actual Android generated form submits to persisted backend', (tester) async {
    expect(Platform.operatingSystem, 'android');
    debugPrint('T038_NATIVE_OS=${Platform.operatingSystem}');
    final invalidTitle = List.filled(41, '规').join();
    debugPrint('T038_NATIVE_RULE_MAX=40');
    final title = 'T038 Native Android 中文 ${DateTime.now().microsecondsSinceEpoch}';
    await tester.pumpWidget(const SubmissionApp(baseUrl: 'http://10.0.2.2:43138'));
    await tester.enterText(find.byKey(const Key('title')), title);
    await tester.tap(find.byKey(const Key('submit')));
    for (var n = 0; n < 150; n++) {
      await tester.pump(const Duration(milliseconds: 100));
      if ((tester.widget<Text>(find.byKey(const Key('result'))).data ?? '').contains(title)) break;
    }
    expect(tester.widget<Text>(find.byKey(const Key('result'))).data, contains(title));
    await tester.pumpAndSettle();
    // The field was disabled during the request. Reconnect the real text input
    // before sending the next edit through the live integration binding.
    await tester.tap(find.byKey(const Key('title')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('title')), invalidTitle);
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(find.byKey(const Key('title'))).controller!.text, invalidTitle);
    await tester.tap(find.byKey(const Key('submit')));
    for (var n = 0; n < 150; n++) {
      await tester.pump(const Duration(milliseconds: 100));
      if ((tester.widget<Text>(find.byKey(const Key('result'))).data ?? '').contains('错误')) break;
    }
    expect(tester.widget<Text>(find.byKey(const Key('result'))).data, contains('错误'));
    expect(tester.widget<Text>(find.byKey(const Key('result'))).data, contains('at most 40'));
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(find.byKey(const Key('title'))).controller!.text, invalidTitle);
    expect(tester.takeException(), isNull);
  });
}
