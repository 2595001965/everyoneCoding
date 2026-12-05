import { useLayoutEffect, useMemo } from 'react';
import { useStore } from '@xyflow/react';
import type { Edge, ReactFlowState } from '@xyflow/react';
import { DenseEdgeLayer } from './DenseEdgeLayer.js';
import type { DenseEdge } from './DenseEdgeLayer.js';
import { edgeControls, graphHandleSize, graphNodeHeight, graphNodeWidth } from './graph-layout.js';
import type { GraphLayout } from './graph-layout.js';

interface Bounds { left: number; right: number; top: number; bottom: number }
type Curve = Omit<DenseEdge, 'edge'>;
interface VisibleCurve extends DenseEdge { endsAtTarget?: boolean }
export interface ViewportPath { d: string; endsAtTarget: boolean }
const svgBudget = 320;

// 短距离往返平移时只移动已有图层，接近缓冲边缘、缩放或调整画布大小后再生成新区域。
function createBoundsSelector() {
  let cached: Bounds | undefined;
  let cachedZoom = 0, cachedWidth = 0, cachedHeight = 0;
  return ({ width, height, transform: [tx, ty, zoom] }: ReactFlowState): Bounds => {
    const left = -tx / zoom, top = -ty / zoom, right = (width - tx) / zoom, bottom = (height - ty) / zoom;
    const margin = 32 / zoom;
    if (cached && cachedZoom === zoom && cachedWidth === width && cachedHeight === height &&
      left >= cached.left + margin && right <= cached.right - margin && top >= cached.top + margin && bottom <= cached.bottom - margin) {
      return cached;
    }
    const padding = 192 / zoom;
    cached = { left: left - padding, top: top - padding, right: right + padding, bottom: bottom + padding };
    cachedZoom = zoom;
    cachedWidth = width;
    cachedHeight = height;
    return cached;
  };
}

// 取曲线的一段，同时保留首尾切线。绘制层无需处理延伸到画布外上百万像素的笔画。
function sliceAxis(a: number, b: number, c: number, d: number, start: number, end: number) {
  const position = (t: number) => ((d - 3 * c + 3 * b - a) * t ** 2 + 3 * (a - 2 * b + c) * t + 3 * (b - a)) * t + a;
  const tangent = (t: number) => (1 - t) ** 2 * (b - a) + 2 * (1 - t) * t * (c - b) + t ** 2 * (d - c);
  const first = position(start), last = position(end), span = end - start;
  return [first, first + span * tangent(start), last - span * tangent(end), last] as const;
}

// 贝塞尔曲线位于其控制点凸包内。逐段排除视口外的凸包，保留可能相交的参数区间。
function clippedCurve(curve: DenseEdge, bounds: Bounds): VisibleCurve | undefined {
  let first = 1, last = 0;
  function visit(x1: number, y1: number, ax: number, ay: number, bx: number, by: number,
    x2: number, y2: number, start: number, end: number, depth: number) {
    const left = Math.min(x1, ax, bx, x2), right = Math.max(x1, ax, bx, x2);
    const top = Math.min(y1, ay, by, y2), bottom = Math.max(y1, ay, by, y2);
    if (right < bounds.left || left > bounds.right || bottom < bounds.top || top > bounds.bottom) return;
    if ((left >= bounds.left && right <= bounds.right && top >= bounds.top && bottom <= bounds.bottom) ||
      (right - left <= 2 && bottom - top <= 2) || depth === 24) {
      first = Math.min(first, start);
      last = Math.max(last, end);
      return;
    }
    const x01 = (x1 + ax) / 2, y01 = (y1 + ay) / 2, x12 = (ax + bx) / 2, y12 = (ay + by) / 2;
    const x23 = (bx + x2) / 2, y23 = (by + y2) / 2;
    const x012 = (x01 + x12) / 2, y012 = (y01 + y12) / 2, x123 = (x12 + x23) / 2, y123 = (y12 + y23) / 2;
    const cx = (x012 + x123) / 2, cy = (y012 + y123) / 2, mid = (start + end) / 2;
    visit(x1, y1, x01, y01, x012, y012, cx, cy, start, mid, depth + 1);
    visit(cx, cy, x123, y123, x23, y23, x2, y2, mid, end, depth + 1);
  }
  const { x1, y1, c1x, c1y, c2x, c2y, x2, y2 } = curve;
  visit(x1, y1, c1x, c1y, c2x, c2y, x2, y2, 0, 1, 0);
  if (last < first) return;
  if (first === 0 && last === 1) return curve;
  const x = sliceAxis(x1, c1x, c2x, x2, first, last), y = sliceAxis(y1, c1y, c2y, y2, first, last);
  return { edge: curve.edge, x1: x[0], y1: y[0], c1x: x[1], c1y: y[1], c2x: x[2], c2y: y[2], x2: x[3], y2: y[3], endsAtTarget: last === 1 };
}

function toSvgEdge(curve: VisibleCurve): Edge {
  if (curve.endsAtTarget === undefined) return curve.edge;
  const viewportPath: ViewportPath = {
    d: `M ${curve.x1} ${curve.y1} C ${curve.c1x} ${curve.c1y}, ${curve.c2x} ${curve.c2y}, ${curve.x2} ${curve.y2}`,
    endsAtTarget: curve.endsAtTarget,
  };
  return { ...curve.edge, data: { ...curve.edge.data, viewportPath } };
}

function nearEndpoint({ x1, y1, x2, y2 }: Curve, b: Bounds) {
  return (x1 >= b.left && x1 - graphNodeWidth <= b.right && y1 + graphNodeHeight / 2 >= b.top && y1 - graphNodeHeight / 2 <= b.bottom) ||
    (x2 + graphNodeWidth >= b.left && x2 <= b.right && y2 + graphNodeHeight / 2 >= b.top && y2 - graphNodeHeight / 2 <= b.bottom);
}

function hasLabelInView(curve: DenseEdge, bounds: Bounds) {
  if (!curve.edge.data?.showLabel) return false;
  const x = (curve.x1 + curve.x2) / 2;
  const y = (curve.y1 + 3 * curve.c1y + 3 * curve.c2y + curve.y2) / 8;
  return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
}

interface ViewportEdgesProps {
  layout: GraphLayout;
  edges: Edge[];
  activeEdgeId?: string;
  onChange: (edges: Edge[]) => void;
  onSelect: (edge: Edge) => void;
}

export function ViewportEdges({ layout, edges, activeEdgeId, onChange, onSelect }: ViewportEdgesProps) {
  const selectBounds = useMemo(createBoundsSelector, []);
  const bounds = useStore(selectBounds);
  const curves = useMemo(() => {
    const positions = new Map(layout.nodes.map(item => [item.node.nodeId, item]));
    const result: (DenseEdge & Bounds)[] = [];
    for (const edge of edges) {
      const from = positions.get(edge.source), to = positions.get(edge.target);
      if (!from || !to) continue;
      const x1 = from.x + graphNodeWidth + graphHandleSize / 2, y1 = from.y + graphNodeHeight / 2;
      const x2 = to.x - graphHandleSize / 2, y2 = to.y + graphNodeHeight / 2;
      const parallel = typeof edge.data?.parallel === 'number' ? edge.data.parallel : 0;
      const controls = edgeControls(x1, y1, x2, y2, parallel, edge.type === 'owner');
      result.push({ edge, x1, y1, x2, y2, ...controls,
        left: Math.min(x1, controls.c1x, controls.c2x, x2), right: Math.max(x1, controls.c1x, controls.c2x, x2),
        top: Math.min(y1, controls.c1y, controls.c2y, y2), bottom: Math.max(y1, controls.c1y, controls.c2y, y2) });
    }
    return result;
  }, [layout, edges]);

  const visible = useMemo(() => {
    const selected: VisibleCurve[] = [], labeled: VisibleCurve[] = [], observed: VisibleCurve[] = [];
    const nearby: VisibleCurve[] = [], crossing: VisibleCurve[] = [];
    for (const curve of curves) {
      if (curve.right < bounds.left || curve.left > bounds.right || curve.bottom < bounds.top || curve.top > bounds.bottom) continue;
      const clipped = clippedCurve(curve, bounds);
      if (!clipped) continue;
      if (curve.edge.id === activeEdgeId) selected.push(clipped);
      else if (hasLabelInView(curve, bounds)) labeled.push(clipped);
      else if (curve.edge.data?.failed || curve.edge.data?.count) observed.push(clipped);
      else if (nearEndpoint(curve, bounds)) nearby.push(clipped);
      else crossing.push(clipped);
    }
    const local = [...selected, ...labeled, ...observed, ...nearby];
    if (local.length + crossing.length <= svgBudget) return { svg: [...local, ...crossing].map(toSvgEdge), dense: [] };
    return { svg: local.slice(0, svgBudget).map(toSvgEdge), dense: [...local.slice(svgBudget), ...crossing] };
  }, [curves, bounds, activeEdgeId]);

  useLayoutEffect(() => { onChange(visible.svg); }, [onChange, visible]);
  return visible.dense.length ? <DenseEdgeLayer edges={visible.dense} bounds={bounds} onSelect={onSelect} /> : null;
}
