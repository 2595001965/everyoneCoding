import { array, boolean, enumeration, fail, integer, literal, object, optional, refine, text, type Infer } from '@everyonecode/contracts';
import { stableIdSchema, timestampSchema } from '@everyonecode/contracts';

export const protocolVersionSchema = object({ major: literal(1), minor: literal(0) });
export type RemoteBuildProtocolVersion = Infer<typeof protocolVersionSchema>;

const relativePath = refine(text(1, 2000), (value, path) => {
  if (value !== '.' && (value.includes('\\') || /[\x00-\x1f<>:"|?*]/.test(value) || /^(?:\/|~)/.test(value) || value.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/.test(part)))) fail('INVALID_VALUE', path, 'Expected canonical runner-relative path inside the configured workspace');
});
const labelText = text(1, 500);
const fileEntry = object({ path: relativePath, encoding: enumeration(['utf8', 'base64']), content: text(0, 12000000) });

export const buildKindSchema = enumeration(['flutter-ios', 'flutter-ios-release', 'xcode-archive']);
export type BuildKind = Infer<typeof buildKindSchema>;

export const snapshotSchema = refine(object({ files: array(fileEntry, 2000), baseRevision: optional(text(1, 200)) }), (value, path) => {
  const seen = new Set(value.files.map(f => f.path.toLowerCase()));
  if (seen.size !== value.files.length) fail('CONFLICT', `${path}.files`, 'Snapshot contains duplicate paths');
  let bytes = 0;
  for (const file of value.files) {
    if (file.path === '.' || file.path.split('/').some(part => /^(?:\.env(?:\..*)?|\.git|\.ssh|\.aws|\.npmrc|\.netrc|key\.properties|local\.properties)$/i.test(part)) || /\.(?:pem|key|p12|pfx|mobileprovision|keystore|jks)$/i.test(file.path)) fail('INVALID_VALUE', `${path}.files`, 'Snapshot contains a credential or reserved path; keep signing credentials on the runner');
    if (file.encoding === 'base64' && !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.content)) fail('INVALID_VALUE', `${path}.files`, 'Expected canonical base64');
    bytes += file.encoding === 'base64' ? file.content.length * 3 / 4 - (file.content.endsWith('==') ? 2 : file.content.endsWith('=') ? 1 : 0) : new TextEncoder().encode(file.content).length;
  }
  if (bytes > 32 * 1024 * 1024) fail('LIMIT_EXCEEDED', path, 'Snapshot exceeds 32 MB upload budget');
});
export type BuildSnapshot = Infer<typeof snapshotSchema>;

export const buildParamsSchema = object({
  schemaVersion: literal(1), clientJobId: stableIdSchema, kind: buildKindSchema,
  projectDir: relativePath, scheme: optional(text(1, 200)), flavor: optional(text(1, 200)),
  configuration: optional(enumeration(['Debug', 'Release'])), exportMethod: optional(enumeration(['development', 'ad-hoc', 'app-store'])),
  extraArgs: optional(array(enumeration(['-quiet']), 1)), timeoutMs: optional(integer(1000)),
});
export type BuildParams = Infer<typeof buildParamsSchema>;

export const buildStateSchema = enumeration(['queued', 'running', 'succeeded', 'failed', 'cancelled', 'unknown']);
export type BuildState = Infer<typeof buildStateSchema>;

export const runnerCapabilitiesSchema = object({
  schemaVersion: literal(1), runnerId: text(1, 200), platform: text(1, 200), arch: text(1, 100),
  xcodeVersion: optional(text(1, 100)), flutterVersion: optional(text(1, 100)),
  kinds: array(buildKindSchema, 10), workspaceRoot: text(1, 2000), receivedAt: timestampSchema,
});
export type RunnerCapabilities = Infer<typeof runnerCapabilitiesSchema>;

export const artifactSchema = object({ name: text(1, 500), sha256: text(64, 64, /^[0-9a-f]{64}$/), bytes: integer(1), downloadPath: text(1, 2000) });
export type BuildArtifact = Infer<typeof artifactSchema>;

export const buildStatusSchema = object({
  schemaVersion: literal(1), clientJobId: stableIdSchema, runnerJobId: text(1, 200),
  state: buildStateSchema, attempt: integer(), createdAt: timestampSchema, updatedAt: timestampSchema,
  exitCode: optional(integer(-2147483648)), error: optional(object({ code: text(1, 80), message: labelText, retryable: boolean })),
  artifacts: array(artifactSchema, 50), logBytes: integer(), logTruncated: boolean,
});
export type BuildStatus = Infer<typeof buildStatusSchema>;

export const logQuerySchema = object({ after: optional(integer()), limit: optional(integer(1)) });
export type LogQuery = Infer<typeof logQuerySchema>;

export const logChunkSchema = object({ schemaVersion: literal(1), clientJobId: stableIdSchema, state: buildStateSchema, nextOffset: integer(), truncated: boolean, text: text(0, 200000) });
export type LogChunk = Infer<typeof logChunkSchema>;

// Desktop IPC view: configuration lives in the trusted main process; renderer only holds a reference.
export const runnerConfigSchema = refine(object({
  schemaVersion: literal(1), runnerUrl: text(1, 2000, /^https?:\/\/[^\/\s]+(\/[^\/\s]*)*$/),
  workspace: text(1, 2000), hasToken: boolean, timeoutMs: optional(integer(1000)),
}), (value, path) => {
  if (value.timeoutMs !== undefined && value.timeoutMs > 7200000) fail('LIMIT_EXCEEDED', `${path}.timeoutMs`, 'Remote build timeout exceeds two hours');
});
export type RunnerConfigView = Infer<typeof runnerConfigSchema>;

export const buildsRequestSchema = object({
  action: enumeration(['read', 'configure', 'probe', 'submit', 'status', 'logs', 'cancel', 'recover', 'download']),
  runnerUrl: optional(text(1, 2000)), workspace: optional(text(1, 2000)), token: optional(text(1, 4000)),
  params: optional(buildParamsSchema), artifactName: optional(text(1, 500)),
  clientJobId: optional(stableIdSchema), after: optional(integer()), limit: optional(integer(1)),
});
export type BuildsRequest = Infer<typeof buildsRequestSchema>;

export const buildsViewSchema = object({
  schemaVersion: literal(1), config: runnerConfigSchema, capabilities: optional(runnerCapabilitiesSchema),
  status: optional(buildStatusSchema), log: optional(text(0, 200000)), nextOffset: optional(integer()),
  history: optional(array(buildStatusSchema, 100)), downloaded: optional(text(1, 2000)),
  message: text(1, 2000),
});
export type BuildsView = Infer<typeof buildsViewSchema>;
