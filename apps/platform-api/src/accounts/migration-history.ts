import { accountMigrationHash } from './migration.js';
import { emailMigrationHash } from '../auth/migration.js';
import { oauthMigrationHash } from '../modules/auth/providers/migration.js';
import { wechatMigrationHash, wechatRepairMigrationHash } from '../modules/auth/providers/wechat/migration.js';

// Resolve hashes at call time: each migration computes its own immutable SQL
// checksum. All consumers accept only a complete, known prefix of this history.
export function supportedPlatformHistory(rows: ReadonlyArray<{ version: number; checksum: string }>, minimumVersion: number): boolean {
  const expected = [accountMigrationHash, emailMigrationHash, oauthMigrationHash, wechatMigrationHash, wechatRepairMigrationHash];
  return rows.length >= minimumVersion && rows.length <= expected.length
    && rows.every((row, index) => row.version === index + 1 && row.checksum === expected[index]);
}
