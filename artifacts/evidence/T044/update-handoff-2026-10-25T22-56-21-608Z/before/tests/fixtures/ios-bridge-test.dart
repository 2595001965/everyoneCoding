import 'dart:async';
import 'dart:convert';
import 'dart:developer' as developer;
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import '../../templates/flutter-app/dev-bridge/ios.dart';

void main() {
  testWidgets('actual Flutter bridge input/tap/HTTP, NOT native iOS', (tester) async {
    installEveryoneCodeIosBridge();
    HttpOverrides.global = null;
    final controller = TextEditingController();
    var result = 'Waiting for actual backend';
    await tester.pumpWidget(MaterialApp(home: StatefulBuilder(builder: (context, setState) => Scaffold(body: Column(children: [
      TextField(controller: controller, decoration: const InputDecoration(labelText: 'Item title')),
      ElevatedButton(onPressed: () async {
        final client = HttpClient();
        try {
          final request = await client.postUrl(Uri.parse('${const String.fromEnvironment('EVERYONECODE_BUSINESS_URL')}/items?secret=must-not-persist'));
          request.headers.contentType = ContentType.json;
          request.write(jsonEncode({'title': controller.text}));
          final response = await request.close();
          await response.drain<void>();
          setState(() { result = 'HTTP ${response.statusCode}'; });
        } catch (_) { setState(() { result = 'Transport error'; }); }
        finally { client.close(force: true); }
      }, child: const Text('Create real item')),
      Text(result), const Text('Repeated'), const Text('Repeated'),
    ])))));
    await tester.pump();
    final directory = const String.fromEnvironment('EVERYONECODE_PROBE_DIR');
    await tester.runAsync(() async { final info = await developer.Service.getInfo(); await File('$directory/vm-uri.txt').writeAsString(info.serverUri.toString()); });
    final deadline = DateTime.now().add(const Duration(seconds: 150));
    while (!File('$directory/complete').existsSync()) {
      if (DateTime.now().isAfter(deadline)) throw TimeoutException('Host bridge probe did not complete');
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 40)));
      await tester.pump();
    }
    expect(tester.takeException(), isNull);
    controller.dispose();
  });
}
