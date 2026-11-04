// Copied only into an isolated debug entrypoint. Original lib/main.dart is unchanged.
import 'dart:convert';
import 'dart:developer' as developer;
import 'dart:io';

void installEveryoneCodeDebugBridge() {
  assert(() {
    HttpClient.enableTimelineLogging = true;
    developer.registerExtension('ext.everyonecode.version', (
      method,
      params,
    ) async {
      return developer.ServiceExtensionResponse.result(
        jsonEncode({
          'schemaVersion': 1,
          'target': 'android',
          'debugOnly': true,
        }),
      );
    });
    return true;
  }());
}
