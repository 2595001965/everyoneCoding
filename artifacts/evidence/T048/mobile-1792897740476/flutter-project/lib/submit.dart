import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
class SubmissionApp extends StatefulWidget { const SubmissionApp({super.key}); @override State<SubmissionApp> createState()=>_SubmissionState(); }
class _SubmissionState extends State<SubmissionApp> {
 final title=TextEditingController(); String result=''; bool busy=false;
 @override void dispose(){title.dispose();super.dispose();}
 Future<void> submit() async {setState(()=>busy=true);try{final body=jsonEncode({'title':title.text});final headers={'content-type':'application/json','x-test-user':'acceptance'};final response=const bool.fromEnvironment('NATIVE_ANDROID') ? await http.post(Uri.parse('http://10.0.2.2:43148/api/items'),headers:headers,body:body) : await http.post(Uri.parse('http://127.0.0.1:43148/api/items'),headers:headers,body:body);if(response.statusCode!=201)throw Exception('HTTP '+response.statusCode.toString());final value=jsonDecode(response.body) as Map<String,dynamic>;if(mounted)setState(()=>result=value['title'] as String);}catch(e){if(mounted)setState(()=>result='错误 $e');}finally{if(mounted)setState(()=>busy=false);}}
 @override Widget build(BuildContext context)=>MaterialApp(home:Scaffold(body:Column(children:[TextField(key:const Key('title'),controller:title),ElevatedButton(key:const Key('submit'),onPressed:busy?null:submit,child:Text(busy?'正在提交':'创建事项')),Text(result,key:const Key('result'))])));
}
