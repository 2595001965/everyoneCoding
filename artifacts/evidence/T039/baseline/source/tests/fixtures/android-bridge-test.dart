import 'dart:async';
import 'dart:convert';
import 'dart:developer' as developer;
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../templates/flutter-app/dev-bridge/bridge.dart';

void main() {
  testWidgets(
    'real Flutter inspector and Dart IO bridge (not Android device)',
    (tester) async {
      installEveryoneCodeDebugBridge();
      HttpOverrides.global = null;
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(
            body: Column(
              children: [
                Text('Ordinary imported Flutter'),
                Text('Repeated instance'),
                Text('Repeated instance'),
              ],
            ),
          ),
        ),
      );
      await tester.pump();
      final directory = const String.fromEnvironment('EVERYONECODE_PROBE_DIR');
      expect(directory, isNotEmpty);
      await tester.runAsync(() async {
        final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
        var submitted = 0;
        server.listen((request) async {
          expect(request.method, 'POST');
          expect(
            await utf8.decoder.bind(request).join(),
            '{"title":"device trace"}',
          );
          submitted++;
          request.response.statusCode = 201;
          request.response.write('{"created":true}');
          await request.response.close();
        });
        final client = HttpClient();
        final request = await client.postUrl(
          Uri.parse(
            'http://127.0.0.1:${server.port}/items?secret=must-not-persist',
          ),
        );
        request.write('{"title":"device trace"}');
        final response = await request.close();
        expect(response.statusCode, 201);
        await response.drain<void>();
        expect(submitted, 1);
        client.close(force: true);
        await server.close(force: true);
        final info = await developer.Service.getInfo();
        expect(info.serverUri, isNotNull);
        await File('$directory/vm-uri.txt')
            .writeAsString(info.serverUri.toString());
      });
      final end = DateTime.now().add(const Duration(seconds: 90));
      while (!File('$directory/complete').existsSync()) {
        if (DateTime.now().isAfter(end))
          throw TimeoutException('Host inspector probe did not complete');
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 50)),
        );
        await tester.pump();
      }
      expect(tester.takeException(), isNull);
    },
  );
}
