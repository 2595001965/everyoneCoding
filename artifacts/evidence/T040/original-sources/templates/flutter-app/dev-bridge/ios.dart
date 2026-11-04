// Installed only in a Runner-owned debug entry. Never included by release generation.
import 'dart:convert';
import 'dart:developer' as developer;
import 'dart:io';
import 'package:flutter/gestures.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

void installEveryoneCodeIosBridge() {
  assert(() {
    HttpClient.enableTimelineLogging = true;
    developer.registerExtension('ext.everyonecode.version', (method, params) async {
      return developer.ServiceExtensionResponse.result(jsonEncode({
        'schemaVersion': 1, 'target': Platform.operatingSystem, 'debugOnly': true,
      }));
    });
    developer.registerExtension('ext.everyonecode.interact', (method, params) async {
      try {
        final value = WidgetInspectorService.instance.toObject(params['id']);
        if (value is! Element || !value.mounted) throw StateError('Stale element');
        if (params['kind'] == 'tap') {
          final render = value.findRenderObject();
          if (render is! RenderBox || !render.attached || !render.hasSize) {
            throw StateError('Element has no tappable render box');
          }
          final position = render.localToGlobal(render.size.center(Offset.zero));
          GestureBinding.instance.handlePointerEvent(PointerDownEvent(pointer: 7391, position: position));
          GestureBinding.instance.handlePointerEvent(PointerUpEvent(pointer: 7391, position: position));
        } else if (params['kind'] == 'text') {
          final fields = <EditableTextState>[];
          void visit(Element element) {
            if (element is StatefulElement && element.state is EditableTextState) {
              fields.add(element.state as EditableTextState);
            }
            element.visitChildren(visit);
          }
          visit(value);
          if (fields.length != 1 || fields.single.widget.readOnly || fields.single.widget.obscureText) {
            throw StateError('Select exactly one editable non-secret field');
          }
          final text = params['value'] ?? '';
          if (text.length > 4000) throw StateError('Text too long');
          fields.single.widget.focusNode.requestFocus();
          fields.single.updateEditingValue(TextEditingValue(text: text, selection: TextSelection.collapsed(offset: text.length)));
        } else {
          throw StateError('Unknown interaction');
        }
        return developer.ServiceExtensionResponse.result('{"accepted":true}');
      } catch (_) {
        return developer.ServiceExtensionResponse.error(developer.ServiceExtensionResponse.extensionError, 'Element interaction failed; refresh the tree');
      }
    });
    return true;
  }());
}
