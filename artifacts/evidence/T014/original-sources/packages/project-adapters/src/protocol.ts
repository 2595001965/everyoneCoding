import { array, boolean, capabilitySchema, enumeration, integer, literal, object, refine, fail, sourceLocationSchema, stableIdSchema, text, timestampSchema, type Infer } from '@everyonecode/contracts';
import { nodeSchema } from '@everyonecode/design-schema';
export const sourcePath = refine(text(1, 2000), (v, p) => { if (v !== '.' && (v.includes('\\') || /[:\x00-\x1f]/.test(v) || v.startsWith('/') || v.split('/').some(s => !s || s === '.' || s === '..' || /[. ]$/.test(s) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)))) fail('INVALID_VALUE', p, '源码路径必须为规范化的项目相对路径'); });
export const hashSchema = text(64, 64, /^[a-f0-9]+$/);
export const correctionSchema = object({ appPath: sourcePath, entry: sourcePath, startScript: text(1, 200), reason: text(1, 1000) });
export const reportSchema = object({ schemaVersion: literal(1), adapter: literal('react-source'), adapterVersion: literal('1'), revision: hashSchema, analyzedAt: timestampSchema,
  files: array(object({ path: sourcePath, hash: hashSchema, bytes: integer() }), 5000),
  apps: array(object({ path: sourcePath, name: text(1, 200), framework: enumeration(['react-vite', 'react', 'fastify', 'express', 'unknown']), role: enumeration(['frontend', 'backend', 'unknown']), languages: array(enumeration(['typescript', 'javascript', 'html', 'css', 'json']), 5),
    dependencies: array(object({ name: text(1, 200), version: text(1, 200), installed: boolean }), 500), scripts: array(object({ name: text(1, 200), command: text(0, 4000) }), 100),
    entries: array(sourcePath, 100), routes: array(object({ route: text(1, 500), path: sourcePath, line: integer(1), evidence: text(1, 1000) }), 200),
    environment: array(object({ name: text(1, 200), source: sourcePath, provided: boolean }), 200), capabilities: array(capabilitySchema, 7), evidence: array(text(1, 1000), 100) }), 100),
  subset: array(object({ key: text(1, 1000), node: nodeSchema, location: sourceLocationSchema, editable: array(text(1, 200), 50), reason: text(1, 500) }), 2000),
  interfaces: array(object({ id: stableIdSchema, key: text(1, 1000), method: enumeration(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']), route: text(1, 1000), source: sourceLocationSchema, discoveredAt: timestampSchema, timeSource: literal('first_discovery'), evidence: text(1, 1000) }), 1000),
  diagnostics: array(object({ code: text(1, 100), path: sourcePath, message: text(1, 1000) }), 1000), corrections: array(correctionSchema, 100)
});
export type SourceReport = Infer<typeof reportSchema>;
export type SourceCorrection = Infer<typeof correctionSchema>;
