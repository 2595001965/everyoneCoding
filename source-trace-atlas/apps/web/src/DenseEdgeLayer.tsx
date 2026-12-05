import { useEffect, useLayoutEffect, useRef } from 'react';
import { ViewportPortal, useStoreApi } from '@xyflow/react';
import type { Edge } from '@xyflow/react';

/** 已按视口边界裁剪，所有点均为图中的世界坐标。 */
export interface DenseEdge {
  edge: Edge;
  x1: number; y1: number;
  c1x: number; c1y: number;
  c2x: number; c2y: number;
  x2: number; y2: number;
}

interface LayerProps {
  edges: readonly DenseEdge[];
  bounds: { left: number; top: number; right: number; bottom: number };
  onSelect: (edge: Edge) => void;
}

interface PaintedEdge {
  path: Path2D;
  edge: Edge;
  left: number; top: number; right: number; bottom: number;
}

const edgeColors = { owner: '#6e6998', idle: '#7b84a3', observed: '#5ee5cb', failed: '#ff9a90' };
type EdgeState = keyof typeof edgeColors;

function visualState(edge: Edge): EdgeState {
  if (edge.type === 'owner') return 'owner';
  if (edge.data?.failed) return 'failed';
  return edge.data?.count ? 'observed' : 'idle';
}

function EdgeBitmap({ edges, bounds, onSelect }: LayerProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const painted = useRef<PaintedEdge[]>([]);
  const store = useStoreApi();

  useLayoutEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const zoom = store.getState().transform[2];
    const { left, top, right, bottom } = bounds;
    const width = right - left, height = bottom - top;
    const scale = Math.min(zoom * (window.devicePixelRatio || 1), 4096 / Math.max(width, height));
    // 给 canvas.width/height 赋相同值也会重置整张位图。平移时复用后备缓冲，只清旧像素。
    const bitmapWidth = Math.ceil(width * scale), bitmapHeight = Math.ceil(height * scale);
    if (element.width === bitmapWidth && element.height === bitmapHeight) {
      context.clearRect(0, 0, bitmapWidth, bitmapHeight);
    } else {
      if (element.width !== bitmapWidth) element.width = bitmapWidth;
      if (element.height !== bitmapHeight) element.height = bitmapHeight;
    }
    Object.assign(element.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    const px = (x: number) => Math.round((x - left) * scale);
    const py = (y: number) => Math.round((y - top) * scale);

    // 合并投影到同一组像素上的曲线，保留一条实际调用供点击定位。
    const groups: Record<EdgeState, Map<string, PaintedEdge>> = {
      owner: new Map(), idle: new Map(), observed: new Map(), failed: new Map(),
    };
    for (const c of edges) {
      const x1 = px(c.x1), y1 = py(c.y1), x2 = px(c.x2), y2 = py(c.y2);
      const c1x = px(c.c1x), c1y = py(c.c1y), c2x = px(c.c2x), c2y = py(c.c2y);
      const group = groups[visualState(c.edge)];
      const key = `${x1},${y1},${c1x},${c1y},${c2x},${c2y},${x2},${y2}`;
      if (group.has(key)) continue;
      const path = new Path2D();
      path.moveTo(x1, y1);
      path.bezierCurveTo(c1x, c1y, c2x, c2y, x2, y2);
      group.set(key, { path, edge: c.edge, left: Math.min(x1, c1x, c2x, x2), top: Math.min(y1, c1y, c2y, y2),
        right: Math.max(x1, c1x, c2x, x2), bottom: Math.max(y1, c1y, c2y, y2) });
    }

    const selectable: PaintedEdge[] = [];
    for (const state of Object.keys(edgeColors) as EdgeState[]) {
      context.strokeStyle = edgeColors[state];
      context.lineWidth = (state === 'owner' ? 1 : state === 'idle' ? 1.7 : 2.5) * scale;
      for (const item of groups[state].values()) {
        context.stroke(item.path);
        if (item.edge.selectable !== false) selectable.push(item);
      }
    }
    painted.current = selectable;
  }, [edges, bounds, store]);

  useEffect(() => {
    const element = canvas.current;
    const pane = element?.closest('.react-flow__pane');
    if (!element || !pane) return;
    const select = (event: Event) => {
      if (!(event instanceof MouseEvent) || event.target !== pane) return;
      const area = element.getBoundingClientRect();
      const context = element.getContext('2d');
      if (!context || !area.width || !area.height) return;
      const x = (event.clientX - area.left) * element.width / area.width;
      const y = (event.clientY - area.top) * element.height / area.height;
      const tolerance = 7 * element.width / area.width;
      context.lineWidth = tolerance * 2;
      const hit = painted.current.findLast(item => x >= item.left - tolerance && x <= item.right + tolerance &&
        y >= item.top - tolerance && y <= item.bottom + tolerance && context.isPointInStroke(item.path, x, y));
      if (hit) onSelect(hit.edge);
    };
    pane.addEventListener('click', select);
    return () => pane.removeEventListener('click', select);
  }, [onSelect]);

  return <canvas ref={canvas} aria-hidden="true" data-testid="dense-edges"
    style={{ position: 'absolute', pointerEvents: 'none', zIndex: -1 }} />;
}

export function DenseEdgeLayer(props: LayerProps) {
  return props.edges.length ? <ViewportPortal><EdgeBitmap {...props} /></ViewportPortal> : null;
}
