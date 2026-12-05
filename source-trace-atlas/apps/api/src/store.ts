import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { StatementSync } from 'node:sqlite';
import { snapshotRoutes } from '@atlas/contracts';
import type {
  BuildGraph, BuildSnapshot, BuildSummary, EventBatch, RuntimeEvent, RuntimeManifest, RunResult, RunSummary, SourceFile,
} from '@atlas/contracts';
import type { ProjectMetadata } from './projects.js';

export class ConflictError extends Error {
  constructor(readonly code: 'build_conflict' | 'event_conflict' | 'request_conflict', message: string) {
    super(message);
  }
}

export interface RunFilters {
  buildId?: string;
  projectId?: string;
  route?: string;
  result?: RunResult;
}

function runScope({ buildId, projectId, route, result }: RunFilters) {
  const conditions: string[] = [];
  const values: string[] = [];
  if (buildId !== undefined) {
    conditions.push('build_id = ?');
    values.push(buildId);
  }
  if (projectId === 'demo') {
    conditions.push('build_id NOT IN (SELECT build_id FROM project_builds)');
  } else if (projectId !== undefined) {
    conditions.push('build_id IN (SELECT build_id FROM project_builds WHERE project_id = ?)');
    values.push(projectId);
  }
  if (route !== undefined) {
    conditions.push('route = ?');
    values.push(route);
  }
  if (result !== undefined) {
    conditions.push('result = ?');
    values.push(result);
  }
  return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', values };
}

export class AtlasStore {
  private readonly database: DatabaseSync;
  private readonly findBuild: StatementSync;
  private readonly insertBuild: StatementSync;
  private readonly insertFile: StatementSync;
  private readonly assignProject: StatementSync;
  private readonly findEvent: StatementSync;
  private readonly insertEvent: StatementSync;
  private readonly insertSummary: StatementSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') mkdirSync(dirname(resolve(dbPath)), { recursive: true });
    const database = new DatabaseSync(dbPath);
    try {
      database.exec(`
        PRAGMA busy_timeout = 3000;
        PRAGMA journal_mode = WAL;

        CREATE TABLE IF NOT EXISTS builds (
          build_id TEXT PRIMARY KEY,
          content_hash TEXT NOT NULL,
          graph_json TEXT NOT NULL,
          routes_json TEXT NOT NULL,
          registered_at INTEGER NOT NULL
        ) STRICT;

        CREATE TABLE IF NOT EXISTS build_files (
          build_id TEXT NOT NULL REFERENCES builds(build_id),
          file_id TEXT NOT NULL,
          path TEXT NOT NULL,
          source_text TEXT NOT NULL,
          PRIMARY KEY (build_id, file_id)
        ) STRICT;

        CREATE TABLE IF NOT EXISTS project_builds (
          build_id TEXT PRIMARY KEY REFERENCES builds(build_id),
          project_id TEXT NOT NULL,
          project_name TEXT NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS project_builds_project ON project_builds (project_id);

        CREATE TABLE IF NOT EXISTS build_manifests (
          build_id TEXT PRIMARY KEY REFERENCES builds(build_id),
          manifest_json TEXT NOT NULL
        ) STRICT;

        CREATE TABLE IF NOT EXISTS runtime_events (
          build_id TEXT NOT NULL,
          trace_id TEXT NOT NULL,
          event_id TEXT NOT NULL,
          event_time REAL NOT NULL,
          event_json TEXT NOT NULL,
          PRIMARY KEY (build_id, trace_id, event_id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS runtime_events_timeline
          ON runtime_events (build_id, trace_id, event_time, event_id);

        CREATE TABLE IF NOT EXISTS request_summaries (
          build_id TEXT NOT NULL,
          trace_id TEXT NOT NULL,
          event_id TEXT NOT NULL,
          route TEXT NOT NULL,
          method TEXT NOT NULL,
          result TEXT NOT NULL,
          http_status INTEGER NOT NULL,
          start_ms REAL NOT NULL,
          end_ms REAL NOT NULL,
          PRIMARY KEY (build_id, trace_id),
          FOREIGN KEY (build_id, trace_id, event_id) REFERENCES runtime_events (build_id, trace_id, event_id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS request_summaries_start ON request_summaries (start_ms DESC);
        CREATE INDEX IF NOT EXISTS request_summaries_build ON request_summaries (build_id, start_ms DESC);
        CREATE INDEX IF NOT EXISTS request_summaries_route ON request_summaries (route, start_ms DESC);
        CREATE INDEX IF NOT EXISTS request_summaries_result ON request_summaries (result, start_ms DESC);
      `);
      this.findBuild = database.prepare('SELECT content_hash, graph_json FROM builds WHERE build_id = ?');
      this.insertBuild = database.prepare('INSERT INTO builds VALUES (?, ?, ?, ?, ?)');
      this.insertFile = database.prepare('INSERT INTO build_files VALUES (?, ?, ?, ?)');
      this.assignProject = database.prepare('INSERT INTO project_builds VALUES (?, ?, ?) ON CONFLICT(build_id) DO NOTHING');
      this.findEvent = database.prepare('SELECT event_json FROM runtime_events WHERE build_id = ? AND trace_id = ? AND event_id = ?');
      this.insertEvent = database.prepare('INSERT INTO runtime_events VALUES (?, ?, ?, ?, ?)');
      this.insertSummary = database.prepare('INSERT INTO request_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(build_id, trace_id) DO NOTHING');
    } catch (error) {
      database.close();
      throw error;
    }
    this.database = database;
  }

  registerBuild(snapshot: BuildSnapshot, project?: ProjectMetadata, manifest?: RuntimeManifest): boolean {
    const { schemaVersion, buildId, files, nodes, edges } = snapshot;
    const contentHash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
    return this.transaction(() => {
      const existing = this.findBuild.get(buildId);
      if (existing) {
        if (existing.content_hash !== contentHash) throw new ConflictError('build_conflict', '构建标识已对应另一份快照');
      } else {
        const routes = snapshotRoutes(snapshot);
        const graph: BuildGraph = { schemaVersion, buildId, files: files.map(({ fileId, path }) => ({ fileId, path })), nodes, edges, routes };
        this.insertBuild.run(buildId, contentHash, JSON.stringify(graph), JSON.stringify(routes), Date.now());
        for (const file of files) this.insertFile.run(buildId, file.fileId, file.path, file.text);
      }
      if (project) this.assignProject.run(buildId, project.projectId, project.projectName);
      if (manifest) {
        this.database.prepare('INSERT INTO build_manifests VALUES (?, ?) ON CONFLICT(build_id) DO NOTHING')
          .run(buildId, JSON.stringify(manifest));
      }
      return !existing;
    });
  }

  listBuilds(): BuildSummary[] {
    const records = this.database.prepare(`
      SELECT builds.build_id, routes_json, project_id, project_name
      FROM builds LEFT JOIN project_builds USING (build_id)
      ORDER BY registered_at DESC, builds.rowid DESC
    `).all();
    return records.map(record => {
      const summary: BuildSummary = { buildId: record.build_id as string, routes: JSON.parse(record.routes_json as string) as BuildSummary['routes'] };
      if (typeof record.project_id === 'string' && typeof record.project_name === 'string') {
        summary.projectId = record.project_id;
        summary.projectName = record.project_name;
      }
      return summary;
    });
  }

  getBuildJson(buildId: string): string | undefined {
    return this.findBuild.get(buildId)?.graph_json as string | undefined;
  }

  getManifest(buildId: string): RuntimeManifest | undefined {
    const stored = this.database.prepare('SELECT manifest_json FROM build_manifests WHERE build_id = ?').get(buildId);
    return stored ? JSON.parse(stored.manifest_json as string) as RuntimeManifest : undefined;
  }

  getBuild(buildId: string): BuildGraph | undefined {
    const graph = this.getBuildJson(buildId);
    return graph === undefined ? undefined : JSON.parse(graph) as BuildGraph;
  }

  getFile(buildId: string, fileId: string): SourceFile | undefined {
    const record = this.database.prepare(`
      SELECT file_id AS fileId, path, source_text AS text FROM build_files WHERE build_id = ? AND file_id = ?
    `).get(buildId, fileId);
    return record as SourceFile | undefined;
  }

  ingest(batch: EventBatch): { inserted: number; duplicates: number } {
    const { buildId, traceId, events } = batch;
    return this.transaction(() => {
      let inserted = 0;
      let duplicates = 0;
      for (const event of events) {
        const serialized = JSON.stringify(event);
        const existing = this.findEvent.get(buildId, traceId, event.eventId);
        if (existing) {
          if (existing.event_json !== serialized) throw new ConflictError('event_conflict', '同一事件标识已对应另一条记录');
          duplicates += 1;
          continue;
        }
        const time = event.kind === 'branch' ? event.atMs : event.startMs;
        this.insertEvent.run(buildId, traceId, event.eventId, time, serialized);
        if (event.kind === 'request') {
          const result = this.insertSummary.run(buildId, traceId, event.eventId, event.route, event.method,
            event.result, event.httpStatus, event.startMs, event.endMs);
          if (!result.changes) throw new ConflictError('request_conflict', '该轨迹已有另一个请求入口事件');
        }
        inserted += 1;
      }
      return { inserted, duplicates };
    });
  }

  listRunResults({ buildId, projectId, route }: RunFilters): RunResult[] {
    const { where, values } = runScope({ buildId, projectId, route });
    return this.database.prepare(`SELECT DISTINCT result FROM request_summaries ${where} ORDER BY result`)
      .all(...values).map(row => row.result as RunResult);
  }

  listRuns(filters: RunFilters): RunSummary[] {
    const { where, values } = runScope(filters);
    const rows = this.database.prepare(`
      SELECT build_id AS buildId, trace_id AS traceId, route, method, result,
        http_status AS httpStatus, start_ms AS startMs, end_ms AS endMs
      FROM request_summaries
      ${where}
      ORDER BY start_ms DESC, build_id, trace_id
    `).all(...values);
    return rows.map(row => ({
      buildId: row.buildId as string,
      traceId: row.traceId as string,
      route: row.route as string,
      method: row.method as string,
      result: row.result as RunResult,
      httpStatus: row.httpStatus as number,
      startMs: row.startMs as number,
      endMs: row.endMs as number,
    }));
  }

  getEvents(buildId: string, traceId: string): RuntimeEvent[] {
    const rows = this.database.prepare(`
      SELECT event_json FROM runtime_events WHERE build_id = ? AND trace_id = ? ORDER BY event_time, event_id
    `).all(buildId, traceId);
    return rows.map(row => JSON.parse(row.event_json as string) as RuntimeEvent);
  }

  close(): void {
    this.database.close();
  }

  private transaction<T>(apply: () => T): T {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const result = apply();
      this.database.exec('COMMIT');
      return result;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }
}
