import { useCallback, useMemo, useState } from 'react';
import {
  Background, BaseEdge, BezierEdge, EdgeLabelRenderer, Handle, MarkerType, Position, ReactFlow,
} from '@xyflow/react';
import type { Edge, EdgeProps, Node, NodeProps } from '@xyflow/react';
import type { RunDetail, SourceEdge, SourceNode } from '@atlas/contracts';
import { edgeLabel, nodeLabels, shortKey } from './labels.js';
import { GraphNavigation } from './GraphNavigation.js';
import { ViewportEdges } from './ViewportEdges.js';
import type { ViewportPath } from './ViewportEdges.js';
import { edgeControls, graphHandleSize, graphNodeHeight, graphNodeWidth } from './graph-layout.js';
import type { GraphLayout } from './graph-layout.js';

interface GraphSelection {
  nodeId?: string;
  edgeId?: string;
}

interface GraphProps {
  layout: GraphLayout;
  run: RunDetail | undefined;
  selection: GraphSelection | undefined;
  selectEdge: (edge: SourceEdge) => void;
  selectNode: (node: SourceNode) => void;
}

type AtlasNode = Node<{ source: SourceNode; active: boolean }, 'atlasNode'>;
type AtlasEdge = Edge<{
  source: SourceEdge;
  title: string;
  count: number;
  failed: boolean;
  active: boolean;
  showLabel: boolean;
  viewportPath?: ViewportPath;
  parallel: number;
  select: (edge: SourceEdge) => void;
}, 'atlasEdge'>;

function CanvasNode({ data }: NodeProps<AtlasNode>) {
  const { source, active } = data;
  return (
    <div className={`canvas-node canvas-node--${source.kind}${active ? ' canvas-node--active' : ''}`} title={source.label}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <span className="canvas-node-type"><i />{nodeLabels[source.kind]}</span>
      <strong>{source.label}</strong>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}

// 超长 SVG 虚线会在视口外生成数万段笔画。拉长线段，保留间隙和连续的点击区域。
const longEdgeSpan = 8192;
const dashSegmentBudget = 1024;
function longEdgeDashStyle({ sourceX, sourceY, targetX, targetY }: EdgeProps, gap: number) {
  const span = Math.max(Math.abs(targetX - sourceX), Math.abs(targetY - sourceY));
  if (span > longEdgeSpan) {
    return { strokeDasharray: `${Math.ceil(span / dashSegmentBudget)} ${gap}` };
  }
}

function OwnerEdge(props: EdgeProps<Edge<{ viewportPath?: ViewportPath }>>) {
  const clipped = props.data?.viewportPath;
  if (clipped) return <BaseEdge id={props.id} path={clipped.d} />;
  return <BezierEdge {...props} style={longEdgeDashStyle(props, 4)} />;
}

function CanvasEdge(props: EdgeProps<AtlasEdge>) {
  const { data, id, sourceX, sourceY, targetX, targetY, markerEnd } = props;
  if (!data) return null;
  const { source, title, count, failed, active, showLabel, parallel, select } = data;
  const { c1x, c1y, c2x, c2y } = edgeControls(sourceX, sourceY, targetX, targetY, parallel);
  const path = `M ${sourceX} ${sourceY} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${targetX} ${targetY}`;
  const labelX = (sourceX + targetX) / 2;
  const labelY = (sourceY + 3 * c1y + 3 * c2y + targetY) / 8;
  const state = failed ? 'failed' : count ? 'observed' : 'idle';
  const stateLabel = failed ? '异常' : count ? '已命中' : '未观测';
  const clipped = data.viewportPath;
  return (
    <>
      <BaseEdge id={id} path={clipped?.d ?? path} markerEnd={!clipped || clipped.endsAtTarget ? markerEnd : undefined}
        style={clipped || state === 'observed' ? undefined : longEdgeDashStyle(props, failed ? 2 : 3)}
        className={`canvas-edge canvas-edge--${state}${active ? ' canvas-edge--active' : ''}`} />
      {showLabel && (
        <EdgeLabelRenderer>
          <button
            type="button"
            className={`edge-label edge-label--${state}${active ? ' edge-label--active' : ''} nodrag`}
            aria-label={`${title} · ${stateLabel} · ${count} 次`}
            aria-pressed={active}
            title={`${title} · ${stateLabel} · ${count} 次`}
            data-testid="graph-edge"
            data-edge-id={source.edgeId}
            data-call-site-id={source.kind === 'call' ? source.callSiteId : undefined}
            data-branch-id={source.kind === 'branch' ? source.branchId : undefined}
            data-outcome={source.kind === 'branch' ? source.outcome : undefined}
            data-hit-count={count}
            data-observation={state}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            onClick={() => select(source)}
          >
            <span>{source.kind === 'call' ? shortKey(title) : title}</span>
            {count > 0 && <b>{count} 次</b>}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const nodeTypes = { atlasNode: CanvasNode };
const edgeTypes = { atlasEdge: CanvasEdge, owner: OwnerEdge };
const minZoom = 0.2;
const fitOptions = { padding: 0.12, minZoom: 0.25, maxZoom: 1 };
const markerColors = { idle: '#7b84a3', observed: '#5ee5cb', failed: '#ff9a90' };
const handleY = (graphNodeHeight - graphHandleSize) / 2;
const viewportRenderThreshold = 1500;
// 节点尺寸固定，直接提供锚点，更新受控节点时边无需等待浏览器重新测量。
const nodeHandles: NonNullable<AtlasNode['handles']> = [
  { id: null, type: 'target', position: Position.Left, x: -graphHandleSize / 2, y: handleY, width: graphHandleSize, height: graphHandleSize },
  { id: null, type: 'source', position: Position.Right, x: graphNodeWidth - graphHandleSize / 2, y: handleY, width: graphHandleSize, height: graphHandleSize },
];

export function SourceGraph({ layout, run, selection, selectEdge, selectNode }: GraphProps) {
  const activeNodeId = selection?.nodeId;
  const nodes = useMemo<AtlasNode[]>(() => layout.nodes.map(({ node, x, y }) => ({
    id: node.nodeId,
    type: 'atlasNode',
    position: { x, y },
    width: graphNodeWidth,
    height: graphNodeHeight,
    handles: nodeHandles,
    data: { source: node, active: node.nodeId === activeNodeId },
    ariaLabel: `${nodeLabels[node.kind]} ${node.label}`,
  })), [activeNodeId, layout]);

  const sourceNodes = useMemo(() => new Map(layout.nodes.map(item => [item.node.nodeId, item.node])), [layout]);
  const activeEdgeId = selection?.edgeId;
  const edges = useMemo(() => {
    const failedEdges = new Set(run?.timeline.flatMap(event => event.kind === 'call' && event.status === 'error' && event.edgeId ? [event.edgeId] : []));
    const groups = new Map<string, SourceEdge[]>();
    for (const edge of layout.edges) {
      const key = `${edge.from} ${edge.to}`;
      const peers = groups.get(key) ?? [];
      peers.push(edge);
      groups.set(key, peers);
    }
    const result: Edge[] = [];
    for (const group of groups.values()) {
      group.forEach((edge, index) => {
        const count = run?.edgeHits[edge.edgeId]?.count ?? 0;
        const failed = failedEdges.has(edge.edgeId);
        const active = activeEdgeId === edge.edgeId;
        result.push({
          id: edge.edgeId, type: 'atlasEdge', source: edge.from, target: edge.to,
          data: {
            source: edge, title: edgeLabel(edge, sourceNodes.get(edge.to)), count, failed,
            active, showLabel: edge.kind !== 'call' || !edge.callSiteId.startsWith('callsite-') || active,
            parallel: index - (group.length - 1) / 2, select: selectEdge,
          },
          markerEnd: { type: MarkerType.ArrowClosed, color: markerColors[failed ? 'failed' : count ? 'observed' : 'idle'] },
        });
      });
    }
    for (const owner of layout.owners) {
      result.push({ id: `owner:${owner.from}:${owner.to}`, type: 'owner', source: owner.from, target: owner.to, selectable: false,
        focusable: false, className: 'owner-edge' });
    }
    return result;
  }, [layout, run, activeEdgeId, selectEdge, sourceNodes]);

  const largeGraph = nodes.length + edges.length > viewportRenderThreshold;
  const [visibleEdges, setVisibleEdges] = useState<Edge[]>([]);
  const selectGraphEdge = useCallback((edge: Edge) => {
    const source = (edge.data as AtlasEdge['data'])?.source;
    if (source) selectEdge(source);
  }, [selectEdge]);

  if (!nodes.length) return <p className="canvas-message">此构建没有可显示的源码节点。</p>;
  return (
    <ReactFlow
      nodes={nodes}
      edges={largeGraph ? visibleEdges : edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      fitView
      fitViewOptions={fitOptions}
      minZoom={minZoom}
      maxZoom={2}
      onlyRenderVisibleElements={largeGraph}
      nodesDraggable={false}
      nodesConnectable={false}
      paneClickDistance={4}
      onPointerDownCapture={event => {
        // React Flow 默认阻止从 SVG 边平移。只读调用图让边与节点共用画布手势。
        if (event.target instanceof Element) {
          event.target.closest('.react-flow__edge.nopan')?.classList.remove('nopan');
        }
      }}
      onNodeClick={(_, node) => { const source = sourceNodes.get(node.id); if (source) selectNode(source); }}
      onEdgeClick={(_, edge) => selectGraphEdge(edge)}
      proOptions={{ hideAttribution: true }}
      ariaLabelConfig={{
        'node.a11yDescription.default': '按回车或空格选中源码节点',
        'edge.a11yDescription.default': '按回车或空格选中调用边',
        'controls.ariaLabel': '图缩放操作',
        'controls.zoomIn.ariaLabel': '放大画布',
        'controls.zoomOut.ariaLabel': '缩小画布',
      }}
    >
      <Background gap={20} size={1} color="#334064" />
      {largeGraph && <ViewportEdges layout={layout} edges={edges} activeEdgeId={activeEdgeId} onChange={setVisibleEdges} onSelect={selectGraphEdge} />}
      <GraphNavigation layout={layout} nodeHeight={graphNodeHeight} minZoom={minZoom} />
    </ReactFlow>
  );
}
