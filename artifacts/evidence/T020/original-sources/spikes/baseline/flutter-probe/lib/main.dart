import 'package:flutter/material.dart';

void main() => runApp(const BaselineApp());

class BaselineApp extends StatefulWidget {
  const BaselineApp({super.key});
  @override
  State<BaselineApp> createState() => _BaselineAppState();
}

class _BaselineAppState extends State<BaselineApp> {
  int count = 0;
  @override
  Widget build(BuildContext context) => MaterialApp(
    home: Scaffold(
      appBar: AppBar(title: const Text('EveryoneCode T000')),
      body: Center(child: ElevatedButton(
        key: const ValueKey('baseline-counter'),
        onPressed: () => setState(() => count++),
        child: Text('本地计数：$count'),
      )),
    ),
  );
}
