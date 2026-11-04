import { zstdDecompressSync } from 'node:zlib';
import { fail } from '@everyonecode/contracts';

// Harness writes concatenated independent Zstandard frames, not one frame.
// Wire layout checked against deepseek-ai/deepseek-harness@22ddee3
// packages/session/session-persistence-jsonl/src/zstd.ts and RFC 8878.
export function unpackHarness(bytes: Buffer): Buffer {
  const limit = 2 * 1024 * 1024, chunks: Buffer[] = []; let offset = 0, size = 0;
  const need = (n: number) => { if (offset + n > bytes.length) fail('INVALID_VALUE', '$.zstd', 'Zstandard日志截断；请在原应用停止写入后取得完整副本，不修复原文件'); };
  while (offset < bytes.length) {
    if (chunks.length >= 1001) fail('LIMIT_EXCEEDED', '$.zstd', '压缩帧超过1001；选择较小完整会话');
    const start = offset; need(5);
    if (bytes.readUInt32LE(offset) !== 0xfd2fb528) fail('INVALID_VALUE', '$.zstd', '不是受支持的Zstandard会话帧');
    offset += 4; const descriptor = bytes[offset++]!;
    if (descriptor & 0x18) fail('INVALID_VALUE', '$.zstd', 'Zstandard保留位无效');
    const flag = descriptor >>> 6, single = !!(descriptor & 32), dictionary = descriptor & 3;
    const header = (single ? 0 : 1) + (dictionary === 3 ? 4 : dictionary) + (flag ? 1 << flag : single ? 1 : 0);
    need(header); offset += header;
    let last = false;
    while (!last) {
      need(3); const block = bytes.readUIntLE(offset, 3); offset += 3; last = !!(block & 1);
      const type = (block >>> 1) & 3; if (type === 3) fail('INVALID_VALUE', '$.zstd', 'Zstandard保留块类型无效');
      const length = type === 1 ? 1 : block >>> 3; need(length); offset += length;
    }
    if (descriptor & 4) { need(4); offset += 4; }
    try { const data = zstdDecompressSync(bytes.subarray(start, offset), { maxOutputLength: limit - size }); size += data.length; chunks.push(data); }
    catch { fail('INVALID_VALUE', '$.zstd', 'Zstandard解码/校验失败或展开超过2 MiB；选择完整较小副本'); }
    if (size >= limit && offset < bytes.length) fail('LIMIT_EXCEEDED', '$.zstd', '展开超过2 MiB；不静默截断');
  }
  if (!chunks.length) fail('INVALID_VALUE', '$.zstd', '压缩日志为空');
  return Buffer.concat(chunks);
}
