import 'dart:io';
import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:everyonecode_mobile/generated/app.dart';
import 'package:everyonecode_mobile/generated/model.dart';
import 'package:everyonecode_mobile/runtime.dart';

Future<void> waitFor(WidgetTester tester, Finder finder) async {
  for (var i = 0; i < 100; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 40)),
    );
    await tester.pump();
    if (finder.evaluate().isNotEmpty) {
      return;
    }
  }
  expect(
    finder,
    findsWidgets,
    reason: 'Actual HTTP or widget state did not arrive',
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test(
    'real HTTP failure/cancel/retry keeps unknown writes explicit',
    () async {
      HttpOverrides.global = null;
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      var mode = 'normal';
      var hits = 0;
      var entered = Completer<void>();
      server.listen((request) async {
        hits++;
        if (!entered.isCompleted) {
          entered.complete();
        }
        if (mode == 'hang') {
          return;
        }
        request.response.headers.contentType = ContentType.json;
        request.response.statusCode = mode == 'denied'
            ? 403
            : mode == 'failure'
            ? 500
            : 200;
        request.response.write(jsonEncode([]));
        await request.response.close();
      });
      final value = jsonDecode(jsonEncode(model)) as Map<String, dynamic>;
      value['api']['android']['baseUrl'] = 'http://127.0.0.1:${server.port}/';
      final runtime = EcRuntime(value, 'android');
      final id = value['api']['android']['endpoints'][0]['id'] as String;
      try {
        mode = 'denied';
        await runtime.request(id);
        expect(runtime.requests[id]!['state'], 'failed');
        expect(runtime.requests[id]!['message'], contains('403'));
        mode = 'failure';
        await runtime.request(id);
        expect(runtime.requests[id]!['message'], contains('500'));
        mode = 'hang';
        entered = Completer<void>();
        final pending = runtime.request(id);
        await entered.future;
        expect(runtime.requests[id]!['state'], 'loading');
        runtime.cancel(id);
        await pending;
        expect(runtime.requests[id]!['state'], 'cancelled');
        expect(runtime.requests[id]!['message'], contains('远程结果未知'));
        mode = 'normal';
        await runtime.request(id);
        expect(runtime.requests[id]!['state'], 'completed');
        expect(hits, 4);
      } finally {
        runtime.dispose();
        await server.close(force: true);
      }
    },
  );
  for (final platform in [TargetPlatform.android, TargetPlatform.iOS]) {
    testWidgets('actual form/list/navigation/HTTP on $platform', (
      tester,
    ) async {
      // Flutter normally substitutes HTTP in widget tests. Remove that override;
      // the fixture is an actual listening backend, and its request journal is checked by Node.
      HttpOverrides.global = null;
      debugDefaultTargetPlatformOverride = platform;
      await tester.binding.setSurfaceSize(const Size(1000, 1400));
      try {
        await tester.pumpWidget(const GeneratedApp());
        await waitFor(tester, find.text('读取事项：请求完成'));
        expect(find.text('列表共享标题'), findsOneWidget);
        await tester.tap(find.widgetWithText(ElevatedButton, '创建事项'));
        await tester.pump();
        expect(find.text('此项必填'), findsOneWidget);
        await tester.enterText(
          find.byType(TextFormField),
          '真实移动事项 ${platform.name}',
        );
        await tester.tap(find.widgetWithText(ElevatedButton, '创建事项'));
        await waitFor(tester, find.text('创建事项：请求完成'));
        expect(find.text('真实移动事项 ${platform.name}'), findsWidgets);
        await tester.tap(find.widgetWithText(ElevatedButton, '刷新列表'));
        await waitFor(tester, find.text('读取事项：请求完成'));
        await tester.tap(find.widgetWithText(ElevatedButton, '打开详情'));
        await tester.pumpAndSettle();
        expect(find.text('详情页面正常运行'), findsOneWidget);
        expect(find.text('详情共享标题'), findsOneWidget);
        // Let Flutter's iOS Form accessibility announcement timer finish;
        // retain the framework's no-pending-timers teardown assertion.
        await tester.pump(const Duration(seconds: 2));
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
      } finally {
        debugDefaultTargetPlatformOverride = null;
        await tester.binding.setSurfaceSize(null);
      }
    });
  }
}
