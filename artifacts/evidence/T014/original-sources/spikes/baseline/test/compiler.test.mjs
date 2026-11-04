import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { resolve } from 'node:path';

test('compiler API locates JSX and language service renames symbols without matching literals', () => {
  const file = resolve('probe.tsx').replaceAll('\\', '/');
  const source = `const label = 'label'; export const View = () => <button>{label}</button>;`;
  const options = { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 };
  const tree = ts.createSourceFile(file, source, options.target, true, ts.ScriptKind.TSX);
  const buttons = [];
  function visit(node) {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(tree) === 'button') buttons.push(node.getStart(tree));
    ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.deepEqual(buttons, [source.indexOf('<button>')]);
  const service = ts.createLanguageService({
    getCompilationSettings: () => options,
    getScriptFileNames: () => [file],
    getScriptVersion: () => '1',
    getScriptSnapshot: name => {
      const text = name === file ? source : ts.sys.readFile(name);
      return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
    },
    getCurrentDirectory: () => process.cwd(),
    getDefaultLibFileName: compilerOptions => ts.getDefaultLibFilePath(compilerOptions),
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile
  });
  try {
    const locations = service.findRenameLocations(file, source.indexOf('label'), false, false);
    assert.deepEqual(locations.map(location => location.textSpan.start).sort((a, b) => a - b), [source.indexOf('label'), source.indexOf('{label}') + 1]);
    console.log(JSON.stringify({ typescript: ts.version, jsxButtonStart: buttons[0], renameLocations: locations.map(location => location.textSpan), stringLiteralExcluded: true }));
  } finally { service.dispose(); }
});
