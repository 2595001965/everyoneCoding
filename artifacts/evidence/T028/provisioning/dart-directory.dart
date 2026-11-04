import 'dart:io';
void main(List<String> args) {
  print('cwd=${Directory.current.path}');
  for(final path in args) {
    try { Directory(path).createSync(recursive:true); File('$path/probe.txt').writeAsStringSync('native Dart filesystem probe'); print('created=$path'); }
    catch(error){print('failed=$path: $error'); exitCode=1;}
  }
}
