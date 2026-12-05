import { useLayoutEffect, useRef } from 'react';
import { lineAndColumn } from '@atlas/contracts';
import type { SourceFile, SourceLocation, TimelineEntry } from '@atlas/contracts';
import { elapsed, eventName, eventResult } from './labels.js';

export interface SourceSelection {
  title: string;
  subtitle: string;
  location?: SourceLocation;
  fileId?: string;
  nodeId?: string;
  edgeId?: string;
  eventId?: string;
}

interface SourceProps {
  file: SourceFile | undefined;
  files: Pick<SourceFile, 'fileId' | 'path'>[] | undefined;
  buildId: string;
  demoProject: boolean;
  status: 'empty' | 'loading' | 'ready' | 'error';
  selection: SourceSelection | undefined;
  selectFile: (fileId: string) => void;
  instances: TimelineEntry[];
  selectEvent: (event: TimelineEntry) => void;
}

const tokenPattern = /\/\/.*|['"`][^'"`]*['"`]|\b(?:async|await|break|catch|const|continue|else|export|false|for|from|function|if|import|instanceof|interface|new|null|return|throw|true|try|type|undefined)\b|\b\d+(?:\.\d+)?\b/g;

function highlight(text: string) {
  const parts = [];
  let cursor = 0;
  for (const token of text.matchAll(tokenPattern)) {
    if (token.index > cursor) parts.push(text.slice(cursor, token.index));
    const value = token[0];
    const kind = value.startsWith('//') ? 'comment' : /^['"`]/.test(value) ? 'string' : /^\d/.test(value) ? 'number' : 'keyword';
    parts.push(<span key={token.index} className={`syntax-${kind}`}>{value}</span>);
    cursor = token.index + value.length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

export function SourcePanel({ file, files, buildId, demoProject, status, selection, selectFile, instances, selectEvent }: SourceProps) {
  const sourceView = useRef<HTMLDivElement>(null);
  const selectedRow = useRef<HTMLDivElement>(null);
  const location = selection?.location;
  const selectedFileId = location?.fileId ?? selection?.fileId;
  const focus = file && location ? lineAndColumn(file.text, location.start) : undefined;
  useLayoutEffect(() => {
    const view = sourceView.current;
    const row = selectedRow.current;
    if (!view || !row) return;
    const viewport = view.getBoundingClientRect();
    const line = row.getBoundingClientRect();
    view.scrollTop += line.top - viewport.top - (view.clientHeight - line.height) / 2;

    const expression = row.querySelector('mark')?.getBoundingClientRect();
    const gutter = row.querySelector('.line-number')?.getBoundingClientRect().width ?? 0;
    if (!expression) {
      view.scrollLeft = 0;
    } else if (expression.left < viewport.left + gutter || expression.right > viewport.left + view.clientWidth) {
      view.scrollLeft += expression.left - viewport.left - gutter - 16;
    }
  }, [file, focus?.line, location?.start, location?.end]);

  let offset = 0;
  return (
    <aside className="source-panel" aria-labelledby="source-title" data-testid="source-panel" data-build-id={buildId}>
      <div className="panel-heading source-heading"><div><h2 id="source-title">源码定位</h2>{selection && <p>{selection.subtitle}</p>}</div><span className="panel-icon" aria-hidden="true">&lt;/&gt;</span></div>
      {files && files.length > 0 && <label className="source-file-picker">源码文件
        <select aria-label="源码文件" value={selectedFileId ?? ''} onChange={event => selectFile(event.target.value)}>
          <option value="">选择文件</option>
          {files.map(entry => <option value={entry.fileId} key={entry.fileId}>{entry.path}</option>)}
        </select>
      </label>}
      {selection ? (
        <div className="source-selection" data-testid="source-selection" data-edge-id={selection.edgeId}>
          <strong title={selection.title}>{selection.title}</strong>
          {file && focus && <div className="source-path" title={file.path}><span>{file.path}</span><b>第 {focus.line} 行</b></div>}
        </div>
      ) : <p className="empty-message">选择源码文件、图中的节点或执行实例。</p>}
      {status === 'loading' && <p className="empty-message" role="status">正在读取源码快照…</p>}
      {status === 'error' && <p className="empty-message error-message">无法读取此构建的源码。</p>}
      {selection && !selectedFileId && <p className="empty-message">没有可定位的源码位置。</p>}
      {file && selectedFileId && (
        <div key={`${buildId}/${file.fileId}`} ref={sourceView} className="code-view" tabIndex={0} aria-label="源码文本">
          {file.text.split(/(\r\n|[\r\n\u2028\u2029])/).map((text, index) => {
            const lineStart = offset;
            offset += text.length;
            if (index % 2) return null;
            const line = index / 2 + 1;
            const selected = line === focus?.line;
            const from = location ? Math.min(text.length, Math.max(0, location.start - lineStart)) : 0;
            const to = location ? Math.max(0, Math.min(text.length, location.end - lineStart)) : 0;
            // 多行函数只标出起始行，保留定义下方其余代码的阅读对比度。
            const content = selected && to > from ? (
              <>{highlight(text.slice(0, from))}<mark>{text.slice(from, to)}</mark>{highlight(text.slice(to))}</>
            ) : highlight(text);
            return (
              <div ref={selected ? selectedRow : null} key={line} className={`code-line${selected ? ' code-line--selected' : ''}`}
                data-source-line={line} data-selected={selected ? 'true' : undefined}>
                <span className="line-number" aria-hidden="true">{line}</span><code>{content}</code>
              </div>
            );
          })}
        </div>
      )}
      {selection && !selection.fileId && (
        <section className="instances" aria-label="匹配的执行实例" data-testid="source-instances">
          <h3>执行实例 <span>{instances.length}</span></h3>
          {instances.length ? instances.map(event => (
            <button key={event.eventId} type="button" onClick={() => selectEvent(event)} title={event.eventId} data-instance-id={event.eventId}
              aria-pressed={event.eventId === selection.eventId}>
              <span>{eventName(event)}<small>{eventResult(event, demoProject)}</small></span>
              {event.kind !== 'branch' && <b>{elapsed(event.endMs - event.startMs)}</b>}
            </button>
          )) : <p>当前请求没有匹配的执行实例。</p>}
        </section>
      )}
    </aside>
  );
}
