import 'package:flutter_test/flutter_test.dart';
import 'package:everyonecode_t000_flutter_probe/main.dart';

void main() {
  testWidgets('native widget interaction', (tester) async {
    await tester.pumpWidget(const BaselineApp());
    expect(find.text('本地计数：0'), findsOneWidget);
    await tester.tap(find.text('本地计数：0'));
    await tester.pump();
    expect(find.text('本地计数：1'), findsOneWidget);
  });
}
