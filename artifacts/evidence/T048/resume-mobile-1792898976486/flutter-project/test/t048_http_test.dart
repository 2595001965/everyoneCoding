import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:everyonecode_mobile/submit.dart';
Future<void> completed(WidgetTester tester,String expected) async {for(var n=0;n<200;n++){await tester.runAsync(()=>Future<void>.delayed(const Duration(milliseconds:40)));await tester.pump();if((tester.widget<Text>(find.byKey(const Key('result'))).data??'').contains(expected))return;}fail('Real HTTP result missing: $expected');}
void main(){TestWidgetsFlutterBinding.ensureInitialized();for(final platform in [TargetPlatform.android,TargetPlatform.iOS]){testWidgets('real HTTP success and failure retained input ${platform.name}',(tester)async{HttpOverrides.global=null;debugDefaultTargetPlatformOverride=platform;try{await tester.pumpWidget(const SubmissionApp());final title='T048 Widget ${platform.name}';await tester.enterText(find.byKey(const Key('title')),title);await tester.tap(find.byKey(const Key('submit')));await completed(tester,title);await tester.enterText(find.byKey(const Key('title')),'x');await tester.tap(find.byKey(const Key('submit')));await completed(tester,'错误');expect(tester.widget<TextField>(find.byKey(const Key('title'))).controller!.text,'x');expect(tester.takeException(),isNull);}finally{debugDefaultTargetPlatformOverride=null;HttpOverrides.global=null;}});}}
