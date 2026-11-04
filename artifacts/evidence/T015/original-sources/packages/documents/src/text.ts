// Read-only text projection shared by Node and renderer. Never interpret HTML or execute links/scripts.
export function paragraphs(body: string): string[] {
  const lines = body.replaceAll('\r\n', '\n').split('\n'); const blocks: string[] = []; let block: string[] = []; let fence = '';
  for (const line of lines) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) { if (!fence) fence = marker[1]![0]!; else if (marker[1]![0] === fence) fence = ''; }
    if (!line.trim() && !fence) { if (block.length) blocks.push(block.join('\n')); block = []; } else block.push(line);
  }
  if (block.length) blocks.push(block.join('\n')); return blocks;
}
// Bounded line LCS, with an explicit coarse comparison for long texts.
export function compareText(before: string, after: string) {
  const a = before.split('\n'), b = after.split('\n');
  if (a.length * b.length > 100000) return { coarse: true, lines: [{ kind: 'removed' as const, text: before }, { kind: 'added' as const, text: after }] };
  const rows = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) rows[i]![j] = a[i] === b[j] ? rows[i + 1]![j + 1]! + 1 : Math.max(rows[i + 1]![j]!, rows[i]![j + 1]!);
  const lines: { kind: 'same' | 'removed' | 'added'; text: string }[] = []; let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { lines.push({ kind: 'same', text: a[i++]! }); j++; }
    else if (i < a.length && (j === b.length || rows[i + 1]![j]! >= rows[i]![j + 1]!)) lines.push({ kind: 'removed', text: a[i++]! });
    else lines.push({ kind: 'added', text: b[j++]! });
  }
  return { coarse: false, lines };
}
