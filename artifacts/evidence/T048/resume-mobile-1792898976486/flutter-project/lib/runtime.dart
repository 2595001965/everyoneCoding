import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

typedef EcBuilder = Widget Function(EcContext context);
dynamic readPath(dynamic value, List<dynamic> path) {
  for (final key in path) {
    if (value is! Map || !value.containsKey(key)) return null;
    value = value[key];
  }
  return value;
}

class EcRuntime extends ChangeNotifier {
  EcRuntime(this.model, this.platform)
    : state = Map<String, dynamic>.from(
        jsonDecode(jsonEncode(model['initial'])),
      );
  final Map<String, dynamic> model;
  final String platform;
  final Map<String, dynamic> state;
  final navigator = GlobalKey<NavigatorState>();
  final Map<String, Map<String, dynamic>> requests = {};
  final Map<String, HttpClient> clients = {};
  final Map<String, int> tokens = {};
  bool disposed = false;
  Map<String, dynamic> get api =>
      Map<String, dynamic>.from(model['api'][platform]);
  void set(String id, List<dynamic> path, dynamic value) {
    if (path.isEmpty) {
      state[id] = value;
    } else {
      dynamic target = state[id];
      for (final key in path.take(path.length - 1)) {
        target = target[key];
      }
      target[path.last] = value;
    }
    if (!disposed) notifyListeners();
  }

  void act(List<dynamic> events, {Map<String, dynamic>? fields}) {
    for (final event in events) {
      if (event['action'] == 'navigate') {
        final page = (model['pages'] as List).firstWhere(
          (x) => x['id'] == event['targetId'],
        );
        navigator.currentState?.pushNamed(page['route']);
      }
      if (event['action'] == 'set-state') {
        set(event['targetId'], [], event['payload']);
      }
      if (event['action'] == 'submit') {
        request(event['targetId'], fields: fields);
      }
    }
  }

  void cancel(String id) {
    tokens[id] = (tokens[id] ?? 0) + 1;
    clients.remove(id)?.close(force: true);
    requests[id] = {
      ...?requests[id],
      'state': 'cancelled',
      'message': '已取消；写请求的远程结果未知，核对服务端后再重试',
    };
    if (!disposed) notifyListeners();
  }

  Future<void> request(String id, {Map<String, dynamic>? fields}) async {
    if (disposed || requests[id]?['state'] == 'loading') return;
    final endpoint = (api['endpoints'] as List).firstWhere(
      (x) => x['id'] == id,
    );
    final token = (tokens[id] ?? 0) + 1;
    tokens[id] = token;
    final client = HttpClient()
      ..connectionTimeout = const Duration(seconds: 10);
    clients[id] = client;
    requests[id] = {
      'state': 'loading',
      'name': endpoint['name'],
      'message': '请求中',
      'fields': fields,
    };
    notifyListeners();
    try {
      final url = Uri.parse(api['baseUrl']).resolve(endpoint['path']);
      final request = await client
          .openUrl(endpoint['method'], url)
          .timeout(const Duration(seconds: 15));
      if (endpoint['method'] != 'GET') {
        request.headers.contentType = ContentType.json;
        request.write(
          jsonEncode(
            endpoint['bodyStateId'] == null
                ? fields ?? {}
                : state[endpoint['bodyStateId']],
          ),
        );
      }
      final response = await request.close().timeout(
        const Duration(seconds: 15),
      );
      final bytes = await response
          .fold<List<int>>([], (bytes, part) {
            if (bytes.length + part.length > 1048576) {
              throw const FormatException('响应超过 1 MiB');
            }
            return bytes..addAll(part);
          })
          .timeout(const Duration(seconds: 15));
      if (disposed || tokens[id] != token) return;
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw HttpException(
          'HTTP ${response.statusCode}；${response.statusCode == 403 ? '权限不足' : '检查服务端日志'}',
        );
      }
      final data = bytes.isEmpty ? null : jsonDecode(utf8.decode(bytes));
      if (endpoint['resultStateId'] != null) {
        state[endpoint['resultStateId']] = data;
      }
      requests[id] = {
        ...requests[id]!,
        'state': 'completed',
        'message': '请求完成',
      };
    } catch (error) {
      if (disposed || tokens[id] != token) return;
      requests[id] = {
        ...requests[id]!,
        'state': 'failed',
        'message': '$error；写请求先核对远程结果，重试须明确点击',
      };
    } finally {
      client.close(force: true);
      if (identical(clients[id], client)) clients.remove(id);
      if (!disposed && tokens[id] == token) notifyListeners();
    }
  }

  @override
  void dispose() {
    disposed = true;
    for (final client in clients.values) {
      client.close(force: true);
    }
    clients.clear();
    super.dispose();
  }
}

class EcContext {
  EcContext(
    this.runtime, {
    this.item,
    this.instancePath = '',
    this.overrides = const {},
  });
  final EcRuntime runtime;
  final dynamic item;
  final String instancePath;
  final Map<String, dynamic> overrides;
  EcContext child({
    dynamic item,
    String? instancePath,
    Map<String, dynamic>? overrides,
  }) => EcContext(
    runtime,
    item: item ?? this.item,
    instancePath: instancePath ?? this.instancePath,
    overrides: overrides ?? this.overrides,
  );
}

class EcApp extends StatefulWidget {
  const EcApp({
    super.key,
    required this.model,
    required this.builders,
    this.platform,
  });
  final Map<String, dynamic> model;
  final Map<String, EcBuilder> builders;
  final String? platform;
  @override
  State<EcApp> createState() => _EcAppState();
}

class _EcAppState extends State<EcApp> {
  late final runtime = EcRuntime(
    widget.model,
    widget.platform ??
        (defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android'),
  );
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      for (final endpoint in runtime.api['endpoints']) {
        if (endpoint['onLoad'] == true) runtime.request(endpoint['id']);
      }
    });
  }

  @override
  void dispose() {
    runtime.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
    navigatorKey: runtime.navigator,
    initialRoute: widget.model['pages'][0]['route'],
    onGenerateRoute: (settings) => MaterialPageRoute<void>(
      settings: settings,
      builder: (_) => AnimatedBuilder(
        animation: runtime,
        builder: (context, _) => Scaffold(
          appBar: AppBar(title: const Text('EveryoneCode Mobile')),
          body: SingleChildScrollView(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Wrap(
                    children: [
                      for (final page in widget.model['pages'])
                        TextButton(
                          onPressed: () => runtime.navigator.currentState
                              ?.pushNamed(page['route']),
                          child: Text(page['name']),
                        ),
                    ],
                  ),
                  widget.builders[settings.name]?.call(EcContext(runtime)) ??
                      const Text('页面不存在，请通过导航返回'),
                  for (final entry in runtime.requests.entries)
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${entry.value['name']}：${entry.value['message']}',
                          key: ValueKey('request-${entry.key}'),
                        ),
                        if (entry.value['state'] == 'loading')
                          TextButton(
                            onPressed: () => runtime.cancel(entry.key),
                            child: Text('取消 ${entry.value['name']}'),
                          ),
                        if ([
                          'failed',
                          'cancelled',
                        ].contains(entry.value['state']))
                          TextButton(
                            onPressed: () => runtime.request(
                              entry.key,
                              fields: entry.value['fields'],
                            ),
                            child: Text('重试 ${entry.value['name']}'),
                          ),
                      ],
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

class _EcForm extends InheritedWidget {
  const _EcForm({required this.submit, required super.child});
  final VoidCallback submit;
  @override
  bool updateShouldNotify(_EcForm oldWidget) => submit != oldWidget.submit;
}

class EcNode extends StatelessWidget {
  EcNode({
    required this.id,
    required this.context,
    required this.spec,
    required this.children,
  }) : super(key: ValueKey('$id/${context.instancePath}'));
  final String id;
  final EcContext context;
  final Map<String, dynamic> spec;
  final List<EcBuilder> children;
  Map<String, dynamic> get extension => <String, dynamic>{
    ...?spec['extensions'][context.runtime.platform],
    ...?context.overrides[id]?['_extensions'],
  };
  dynamic value(String name, [dynamic fallback]) {
    final override = context.overrides[id];
    if (override is Map && override.containsKey(name)) return override[name];
    for (final binding in spec['bindings']) {
      if (binding['property'] == name) {
        return readPath(
          context.runtime.state[binding['stateId']],
          binding['path'],
        );
      }
    }
    if (name == 'text' && extension['itemPath'] != null) {
      return readPath(context.item, extension['itemPath']);
    }
    return spec['props'][name] ?? fallback;
  }

  List<dynamic> events(String trigger) =>
      (spec['events'] as List).where((x) => x['trigger'] == trigger).toList();
  Widget layout(List<Widget> widgets) {
    final specLayout = spec['layout'];
    final axis = specLayout['axis'];
    final gap = (specLayout['gap'] as num).toDouble();
    if (specLayout['mode'] == 'grid') {
      return GridView.count(
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        crossAxisCount: (specLayout['detail']?['columns'] ?? 2) as int,
        mainAxisSpacing: gap,
        crossAxisSpacing: gap,
        children: widgets,
      );
    }
    final spaced = <Widget>[];
    for (final child in widgets) {
      if (spaced.isNotEmpty) spaced.add(SizedBox(width: gap, height: gap));
      spaced.add(child);
    }
    final align = {
      'start': CrossAxisAlignment.start,
      'center': CrossAxisAlignment.center,
      'end': CrossAxisAlignment.end,
      'stretch': CrossAxisAlignment.stretch,
    }[specLayout['align']]!;
    return axis == 'horizontal'
        ? Row(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: align == CrossAxisAlignment.stretch
                ? CrossAxisAlignment.center
                : align,
            children: spaced,
          )
        : Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: align,
            children: spaced,
          );
  }

  @override
  Widget build(BuildContext buildContext) {
    if (value('visible', true) != true) return const SizedBox.shrink();
    Widget result;
    switch (spec['kind']) {
      case 'text':
        result = Text(
          '${value('text', '')}',
          textScaler: TextScaler.linear(
            (extension['textScale'] ?? 1).toDouble(),
          ),
        );
      case 'button':
        result = ElevatedButton(
          onPressed: value('disabled', false) == true
              ? null
              : () {
                  if (value('submit', false) == true) {
                    buildContext
                        .dependOnInheritedWidgetOfExactType<_EcForm>()
                        ?.submit();
                  } else {
                    context.runtime.act(events('activate'));
                  }
                },
          child: Text('${value('text', spec['name'])}'),
        );
      case 'input':
        result = _EcInput(node: this);
      case 'list':
        final items = value('items', []);
        result = layout([
          for (
            var index = 0;
            index < (items is List ? items.length : 0);
            index++
          )
            layout([
              for (final child in children)
                child(
                  context.child(
                    item: items[index],
                    instancePath: '${context.instancePath}/$id:$index',
                  ),
                ),
            ]),
        ]);
      case 'instance':
        final overrides = Map<String, dynamic>.from(context.overrides);
        for (final override in spec['instance']['overrides']) {
          overrides[override['nodeId']] = <String, dynamic>{
            ...?overrides[override['nodeId']],
            ...override['props'],
            '_extensions': <String, dynamic>{
              ...?overrides[override['nodeId']]?['_extensions'],
              ...?override['platformExtensions'][context.runtime.platform],
            },
          };
        }
        result = layout([
          for (final child in children)
            child(
              context.child(
                instancePath: '${context.instancePath}/$id',
                overrides: overrides,
              ),
            ),
        ]);
      default:
        result = spec['props']['role'] == 'form'
            ? _EcFormNode(node: this)
            : layout([for (final child in children) child(context)]);
    }
    if (extension['padding'] != null) {
      result = Padding(
        padding: EdgeInsets.all((extension['padding'] as num).toDouble()),
        child: result,
      );
    }
    final nodeLayout = spec['layout'];
    if (nodeLayout['width'] != null || nodeLayout['height'] != null) {
      result = SizedBox(
        width: (nodeLayout['width'] as num?)?.toDouble(),
        height: (nodeLayout['height'] as num?)?.toDouble(),
        child: result,
      );
    }
    return Semantics(
      label: spec['name'],
      hint: spec['props']['annotation'] ?? '',
      container: true,
      child: result,
    );
  }
}

class _EcFormNode extends StatefulWidget {
  const _EcFormNode({required this.node});
  final EcNode node;
  @override
  State<_EcFormNode> createState() => _EcFormNodeState();
}

class _EcFormNodeState extends State<_EcFormNode> {
  final key = GlobalKey<FormState>();
  final fields = <String, dynamic>{};
  void submit() {
    if (key.currentState?.validate() != true) return;
    key.currentState!.save();
    widget.node.context.runtime.act(
      widget.node.events('submit'),
      fields: Map.from(fields),
    );
  }

  @override
  Widget build(BuildContext context) => _EcForm(
    submit: submit,
    child: Form(
      key: key,
      child: _EcFields(
        fields: fields,
        child: widget.node.layout([
          for (final child in widget.node.children) child(widget.node.context),
        ]),
      ),
    ),
  );
}

class _EcFields extends InheritedWidget {
  const _EcFields({required this.fields, required super.child});
  final Map<String, dynamic> fields;
  @override
  bool updateShouldNotify(_EcFields oldWidget) => fields != oldWidget.fields;
}

class _EcInput extends StatefulWidget {
  const _EcInput({required this.node});
  final EcNode node;
  @override
  State<_EcInput> createState() => _EcInputState();
}

class _EcInputState extends State<_EcInput> {
  late final controller = TextEditingController(
    text: '${widget.node.value('value', '')}',
  );
  @override
  void didUpdateWidget(_EcInput oldWidget) {
    super.didUpdateWidget(oldWidget);
    final value = '${widget.node.value('value', '')}';
    if (widget.node.spec['bindings'].any((x) => x['property'] == 'value') &&
        controller.text != value) {
      controller.text = value;
    }
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => TextFormField(
    controller: controller,
    enabled: widget.node.value('disabled', false) != true,
    obscureText: widget.node.value('type') == 'password',
    keyboardType: widget.node.value('type') == 'email'
        ? TextInputType.emailAddress
        : widget.node.value('type') == 'number'
        ? TextInputType.number
        : TextInputType.text,
    decoration: InputDecoration(
      labelText: widget.node.spec['name'],
      hintText: '${widget.node.value('placeholder', '')}',
    ),
    validator: (value) {
      if (widget.node.value('required', false) == true &&
          (value ?? '').trim().isEmpty) {
        return '此项必填';
      }
      if ((value ?? '').length < (widget.node.value('minLength', 0) as num)) {
        return '输入长度不足';
      }
      if (widget.node.value('type') == 'email' &&
          (value ?? '').isNotEmpty &&
          !RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(value!)) {
        return '邮箱格式无效';
      }
      if (widget.node.value('type') == 'number' &&
          (value ?? '').isNotEmpty &&
          num.tryParse(value!) == null) {
        return '数字格式无效';
      }
      return null;
    },
    onSaved: (value) =>
        context.dependOnInheritedWidgetOfExactType<_EcFields>()?.fields[widget
                .node
                .value('field', widget.node.id)] =
            value,
    onChanged: (value) {
      for (final binding in widget.node.spec['bindings']) {
        if (binding['property'] == 'value') {
          widget.node.context.runtime.set(
            binding['stateId'],
            binding['path'],
            value,
          );
        }
      }
      widget.node.context.runtime.act(widget.node.events('change'));
    },
  );
}
