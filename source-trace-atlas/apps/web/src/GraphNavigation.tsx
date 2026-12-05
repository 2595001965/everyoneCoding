import { useEffect, useRef, useState } from 'react';
import { ControlButton, Controls, getViewportForBounds, useReactFlow, useStoreApi } from '@xyflow/react';
import type { Rect } from '@xyflow/react';
import { graphNodeWidth } from './graph-layout.js';
import type { GraphLayout } from './graph-layout.js';

const mapPadding = 12;
const fitPadding = 0.12;

interface NavigationProps {
  layout: GraphLayout;
  nodeHeight: number;
  minZoom: number;
}

function graphBounds(layout: GraphLayout, nodeHeight: number): Rect {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { x, y } of layout.nodes) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + graphNodeWidth);
    bottom = Math.max(bottom, y + nodeHeight);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function mapScale(bounds: Rect, width: number, height: number) {
  return { x: Math.max(1, width - mapPadding * 2) / bounds.width, y: Math.max(1, height - mapPadding * 2) / bounds.height };
}

interface OverviewProps extends Pick<NavigationProps, 'layout' | 'nodeHeight'> {
  bounds: Rect;
  close: () => void;
}

function GraphOverview({ layout, nodeHeight, bounds, close }: OverviewProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const store = useStoreApi();
  const flow = useReactFlow();

  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext('2d');
    if (!element || !ctx) return;

    const observer = new ResizeObserver(() => {
      const { width, height } = element.getBoundingClientRect();
      if (!width || !height) return;
      const pixelRatio = window.devicePixelRatio || 1;
      element.width = Math.round(width * pixelRatio);
      element.height = Math.round(height * pixelRatio);
      const context = ctx;
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      const scale = mapScale(bounds, width, height);
      const nodeWidth = graphNodeWidth * scale.x;
      const scaledHeight = nodeHeight * scale.y;
      const positions = new Map<string, { x: number; y: number }>();
      for (const { node, x, y } of layout.nodes) {
        positions.set(node.nodeId, { x: mapPadding + (x - bounds.x) * scale.x, y: mapPadding + (y - bounds.y) * scale.y });
      }

      context.strokeStyle = '#465572';
      context.lineWidth = 1;
      for (const links of [layout.edges, layout.owners]) {
        context.beginPath();
        for (const { from, to } of links) {
          const source = positions.get(from);
          const target = positions.get(to);
          if (!source || !target) continue;
          context.moveTo(source.x + nodeWidth, source.y + scaledHeight / 2);
          context.lineTo(target.x, target.y + scaledHeight / 2);
        }
        context.stroke();
      }
      context.fillStyle = '#a6b8e3';
      for (const { x, y } of positions.values()) {
        context.fillRect(x, y, Math.max(1, nodeWidth), Math.max(1, scaledHeight));
      }

      const { width: paneWidth, height: paneHeight, transform: [tx, ty, zoom] } = store.getState();
      const left = Math.max(0, mapPadding + (-tx / zoom - bounds.x) * scale.x);
      const top = Math.max(0, mapPadding + (-ty / zoom - bounds.y) * scale.y);
      const right = Math.min(width, mapPadding + ((paneWidth - tx) / zoom - bounds.x) * scale.x);
      const bottom = Math.min(height, mapPadding + ((paneHeight - ty) / zoom - bounds.y) * scale.y);
      if (right > left && bottom > top) {
        context.strokeStyle = '#6bf1cf';
        context.lineWidth = 2;
        context.strokeRect(left, top, Math.max(2, right - left), Math.max(2, bottom - top));
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [bounds, layout, nodeHeight, store]);

  return (
    <section className="graph-overview nodrag nopan nowheel" aria-label="调用图导航" onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); close(); }
    }}>
      <div className="graph-overview-heading">
        <div><h3>全图概览</h3><p>点击图中位置，查看该区域的节点。</p></div>
        <button type="button" className="graph-mode" autoFocus onClick={close}>返回画布</button>
      </div>
      <canvas ref={canvas} aria-label="全图概览" onClick={event => {
        const area = event.currentTarget.getBoundingClientRect();
        const scale = mapScale(bounds, area.width, area.height);
        const x = Math.max(0, Math.min(bounds.width, (event.clientX - area.left - mapPadding) / scale.x));
        const y = Math.max(0, Math.min(bounds.height, (event.clientY - area.top - mapPadding) / scale.y));
        void flow.setCenter(bounds.x + x, bounds.y + y, { zoom: Math.max(1, flow.getZoom()) });
        close();
      }} />
    </section>
  );
}

export function GraphNavigation({ layout, nodeHeight, minZoom }: NavigationProps) {
  const flow = useReactFlow();
  const store = useStoreApi();
  const [overview, setOverview] = useState<Rect>();
  const trigger = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!overview && trigger.current) {
      trigger.current.focus({ preventScroll: true });
      trigger.current = null;
    }
  }, [overview]);

  return <>
    <Controls showInteractive={false} showFitView={false} position="bottom-right">
      <ControlButton title="适应画布" aria-label="适应画布" onClick={event => {
        const { width, height } = store.getState();
        if (!width || !height || !layout.nodes.length) return;
        const bounds = graphBounds(layout, nodeHeight);
        const viewport = getViewportForBounds(bounds, width, height, 0, 1, fitPadding);
        if (viewport.zoom < minZoom) {
          trigger.current = event.currentTarget;
          setOverview(bounds);
        } else {
          void flow.setViewport(viewport);
        }
      }}>⌗</ControlButton>
    </Controls>
    {overview && <GraphOverview bounds={overview} layout={layout} nodeHeight={nodeHeight} close={() => setOverview(undefined)} />}
  </>;
}
