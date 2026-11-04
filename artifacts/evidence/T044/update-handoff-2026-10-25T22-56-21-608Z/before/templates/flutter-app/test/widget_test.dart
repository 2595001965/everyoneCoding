import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:everyonecode_mobile/generated/app.dart';

void main() {
  testWidgets('generated app renders first route', (tester) async {
    await tester.pumpWidget(const GeneratedApp());
    await tester.pump();
    expect(find.byType(MaterialApp), findsOneWidget);
    expect(find.text('EveryoneCode Mobile'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
