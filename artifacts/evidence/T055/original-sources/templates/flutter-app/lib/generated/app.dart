import 'package:flutter/material.dart';

import '../runtime.dart';
import 'model.dart';

class GeneratedApp extends StatelessWidget {
  const GeneratedApp({super.key});
  @override
  Widget build(BuildContext context) =>
      EcApp(model: model, builders: {'/': (_) => const Text('保存移动设计后生成界面')});
}
