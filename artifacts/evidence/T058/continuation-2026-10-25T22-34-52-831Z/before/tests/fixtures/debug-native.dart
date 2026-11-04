import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:everyonecode_mobile/network.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('native Android request configuration reaches the real backend', (tester) async {
    expect(Platform.operatingSystem, 'android');
    debugPrint('T039_NATIVE_OS=${Platform.operatingSystem}');
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: Text('T039 native request verification'))));
    const base = String.fromEnvironment('T039_BASE_URL');
    final client = HttpClient();
    try {
      final request = await client.postUrl(Uri.parse('$base$endpoint'));
      request.headers.contentType = ContentType.json;
      request.add(utf8.encode(jsonEncode({'title': 'T039 安卓真实请求'})));
      final response = await request.close();
      final body = await utf8.decoder.bind(response).join();
      debugPrint('T039_REQUEST endpoint=$endpoint status=${response.statusCode} body=$body');
      expect(response.statusCode, 201);
      expect(jsonDecode(body)['title'], 'T039 安卓真实请求');
      final bad = await client.postUrl(Uri.parse('$base/items'));
      bad.headers.contentType = ContentType.json;
      bad.write(jsonEncode({'title': 'x'}));
      final rejected = await bad.close();
      expect(rejected.statusCode, 400);
      await rejected.drain<void>();
      final health = await (await client.getUrl(Uri.parse('$base/health'))).close();
      expect(health.statusCode, 200);
      await health.drain<void>();
    } finally {
      client.close(force: true);
    }
  });
}
