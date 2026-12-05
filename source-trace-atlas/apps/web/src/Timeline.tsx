import type { RunDetail, TimelineEntry } from '@atlas/contracts';
import { elapsed, eventName, eventResult } from './labels.js';

interface TimelineProps {
  run: RunDetail | undefined;
  demoProject: boolean;
  selectedEventId: string | undefined;
  selectedEdgeId: string | undefined;
  selectEvent: (event: TimelineEntry) => void;
}

function eventTime(event: TimelineEntry) {
  return event.kind === 'branch' ? event.atMs : event.startMs;
}

export function Timeline({ run, demoProject, selectedEventId, selectedEdgeId, selectEvent }: TimelineProps) {
  const events = run?.timeline ?? [];
  const start = Math.min(...events.map(eventTime));
  const end = Math.max(...events.map(event => event.kind === 'branch' ? event.atMs : event.endMs));
  const span = Math.max(end - start, 1);
  const parentBySpan = new Map(events.flatMap(event => event.kind === 'call' ? [[event.spanId, event.parentSpanId]] : []));
  const namesBySpan = new Map(events.flatMap(event => event.kind !== 'branch' ? [[event.spanId, eventName(event)]] : []));
  function depthFrom(parent: string | undefined) {
    const visited = new Set<string>();
    while (parent && !visited.has(parent)) {
      visited.add(parent);
      parent = parentBySpan.get(parent);
    }
    return Math.min(visited.size, 4);
  }

  return (
    <section className="timeline-panel" aria-labelledby="timeline-title">
      <div className="panel-heading timeline-heading">
        <div><h2 id="timeline-title">执行时间轴</h2>{run && <p>{events.length} 条事件</p>}</div>
        {run && events.length > 0 && <span className="timeline-duration">{elapsed(end - start)}</span>}
      </div>
      {!run ? <p className="empty-message">选择一条请求查看执行实例。</p> : (
        <div className="timeline-scroll">
          <div className="event-head" aria-hidden="true"><span>事件 / 父级</span><span>相对时间</span><span>耗时 / 结果</span></div>
          {events.map(event => {
            const parent = event.kind !== 'request' ? event.parentSpanId : undefined;
            const depth = depthFrom(parent);
            const eventStart = eventTime(event);
            const duration = event.kind === 'branch' ? 0 : event.endMs - eventStart;
            const failed = event.kind === 'call' && event.status === 'error';
            const name = eventName(event);
            const active = event.eventId === selectedEventId || Boolean(selectedEdgeId && event.edgeId === selectedEdgeId);
            return (
              <button
                key={event.eventId}
                type="button"
                className={`event-row${active ? ' event-row--active' : ''}`}
                aria-pressed={event.eventId === selectedEventId}
                data-testid="timeline-event"
                data-event-id={event.eventId}
                data-edge-id={event.edgeId}
                data-timeline-call-site-id={event.kind === 'call' ? event.callSiteId : undefined}
                data-span-id={event.kind !== 'branch' ? event.spanId : undefined}
                data-parent-span-id={parent}
                data-mapped={Boolean(event.edgeId)}
                onClick={() => selectEvent(event)}
              >
                <span className="event-name" style={{ paddingInlineStart: depth * 10 }}>
                  <strong title={name}><i className={`event-icon event-icon--${event.kind}`} />{name}</strong>
                  {parent && <small title={parent}>父级 {namesBySpan.get(parent) ?? parent}</small>}
                </span>
                <span className="event-track" title={`起点 ${elapsed(eventStart - start)}`}>
                  <span className={`event-bar${failed ? ' event-bar--failed' : ''}${event.kind === 'branch' ? ' event-bar--point' : ''}`}
                    style={{ left: `${((eventStart - start) / span) * 100}%`, width: `${(duration / span) * 100}%` }} />
                </span>
                <span className={`event-result${failed ? ' event-result--failed' : ''}`}>
                  <strong>{event.kind === 'branch' ? '判断' : elapsed(duration)}</strong>
                  <small>{eventResult(event, demoProject)}{!event.edgeId && ' · 未映射'}</small>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
