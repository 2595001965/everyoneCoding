import 'package:flutter_test/flutter_test.dart';
import 'package:everyonecode_flutter_seed/main.dart';
void main() {
  testWidgets('engineering seed renders', (tester) async {
    await tester.pumpWidget(const EngineeringSeed());
    expect(find.text('Flutter 工程种子 · 业务界面尚未生成'), findsOneWidget);
  });
}
