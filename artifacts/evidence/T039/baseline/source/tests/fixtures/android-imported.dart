import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';

void main() => runApp(const MaterialApp(home: ImportedItems()));

class ImportedItems extends StatefulWidget {
  const ImportedItems({super.key});
  @override
  State<ImportedItems> createState() => _ImportedItemsState();
}

class _ImportedItemsState extends State<ImportedItems> {
  final title = TextEditingController();
  final client = HttpClient();
  final items = <String>[];
  String message = 'Enter a title and submit to the persistent local service';
  bool busy = false;

  Future<void> submit() async {
    if (title.text.trim().length < 2) {
      setState(() => message = 'Title requires at least two characters');
      return;
    }
    setState(() { busy = true; message = 'Submitting'; });
    try {
      final request = await client.postUrl(Uri.parse('http://10.0.2.2:43128/items'));
      request.headers.contentType = ContentType.json;
      request.write(jsonEncode({'title': title.text.trim()}));
      final response = await request.close();
      final body = await utf8.decoder.bind(response).join();
      if (response.statusCode != 201) throw HttpException('HTTP ${response.statusCode}');
      final created = jsonDecode(body) as Map<String, dynamic>;
      if (!mounted) return;
      setState(() { items.add(created['title'] as String); message = 'Created #${created['id']}'; });
    } catch (error) {
      if (mounted) setState(() => message = 'Submission failed: $error. Correct the connection and retry.');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  void dispose() { title.dispose(); client.close(force: true); super.dispose(); }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Imported Android source')),
    body: Padding(padding: const EdgeInsets.all(24), child: Column(children: [
      TextField(controller: title, decoration: const InputDecoration(labelText: 'Imported item title')),
      ElevatedButton(onPressed: busy ? null : submit, child: const Text('Create imported item')),
      Text(message),
      Expanded(child: ListView(children: items.map((item) => ListTile(title: Text(item))).toList())),
    ])),
  );
}
