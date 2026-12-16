import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  GitBranch,
  Maximize2,
  Route,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { FaultAnalysisResult, FeederSummary, FeederTopology, NetworkEdge, NetworkNode } from '../types/grid';

interface NetworkModelViewProps {
  feeders: FeederSummary[];
  selectedFeederId: string;
  onSelectFeeder: (id: string) => void;
  topology: FeederTopology;
  latestAnalysis: FaultAnalysisResult | null;
  onTracePath?: (targetNodeId: string) => Promise<string[]>;
}

export const NetworkModelView: React.FC<NetworkModelViewProps> = ({
  feeders,
  selectedFeederId,
  onSelectFeeder,
  topology,
  latestAnalysis,
  onTracePath,
}) => {
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNode, setSelectedNode] = useState<NetworkNode | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<NetworkEdge | null>(null);
  const [highlightedPath, setHighlightedPath] = useState<string[]>([]);

  const faultBranchId =
    latestAnalysis && latestAnalysis.feeder_id === topology.feeder_id
      ? latestAnalysis.suspected_branch
      : null;

  const nodesMap = useMemo(() => {
    const map = new Map<string, NetworkNode>();
    topology.nodes.forEach((n) => map.set(n.id, n));
    return map;
  }, [topology.nodes]);

  const matchingNodeIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return new Set<string>();
    return new Set(
      topology.nodes
        .filter((n) => n.id.toLowerCase().includes(q) || n.label.toLowerCase().includes(q))
        .map((n) => n.id)
    );
  }, [searchQuery, topology.nodes]);

  const handleNodeClick = async (node: NetworkNode) => {
    setSelectedNode(node);
    setSelectedEdge(null);
    if (onTracePath) {
      try {
        const path = await onTracePath(node.id);
        setHighlightedPath(path);
      } catch {
        setHighlightedPath([node.id]);
      }
    } else {
      // Client-side BFS trace if backend offline
      const adj = new Map<string, string[]>();
      topology.edges.forEach((e) => {
        if (!adj.has(e.source)) adj.set(e.source, []);
        adj.get(e.source)!.push(e.target);
      });
      const root = topology.nodes[0]?.id;
      if (!root) return;
      const queue: string[][] = [[root]];
      const visited = new Set<string>([root]);
      while (queue.length > 0) {
        const path = queue.shift()!;
        const curr = path[path.length - 1];
        if (curr === node.id) {
          setHighlightedPath(path);
          return;
        }
        for (const nxt of adj.get(curr) || []) {
          if (!visited.has(nxt)) {
            visited.add(nxt);
            queue.push([...path, nxt]);
          }
        }
      }
      setHighlightedPath([node.id]);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as HTMLElement).dataset?.interactive === 'true') return;
    setDragging(true);
    dragOrigin.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragging) return;
    setPan({ x: e.clientX - dragOrigin.current.x, y: e.clientY - dragOrigin.current.y });
  };

  const handlePointerUp = () => setDragging(false);

  const resetViewport = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  return (
    <div className="space-y-6 animate-enter">
      {/* Toolbar */}
      <div className="bg-white border border-[#E5E5E5] rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 animate-card-in">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#707070]">
            <span>NetworkX Single-Line Schematic</span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-[#111111]">
              {topology.is_demonstration_fixture ? 'DEMONSTRATION / REFERENCE MODEL' : 'VERIFIED MODEL'}
            </span>
          </div>
          <h1 className="text-lg font-bold text-[#111111]">{topology.feeder_name}</h1>
          <p className="text-xs text-[#707070]">
            Schematic node positions represent electrical connectivity only (not real geographic coordinates).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Select Feeder Model"
            value={selectedFeederId}
            onChange={(e) => {
              onSelectFeeder(e.target.value);
              setSelectedNode(null);
              setSelectedEdge(null);
              setHighlightedPath([]);
            }}
            className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg px-3 py-2 text-xs font-semibold text-[#111111] focus:outline-none focus:border-[#D92332]"
          >
            {feeders.map((f) => (
              <option key={f.feeder_id} value={f.feeder_id}>
                {f.feeder_name}
              </option>
            ))}
          </select>

          <div className="relative w-full sm:w-auto">
            <Search className="h-3.5 w-3.5 text-[#707070] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search bus or node..."
              className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg pl-8 pr-3 py-2 text-xs text-[#111111] focus:outline-none focus:border-[#D92332] w-full sm:w-44"
            />
          </div>
        </div>
      </div>

      {/* Main Schematic + Details Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-[#E5E5E5] rounded-xl overflow-hidden flex flex-col">
          {/* Canvas Controls */}
          <div className="px-4 py-3 border-b border-[#E5E5E5] bg-[#F7F7F7] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-3 text-[#707070]">
              <span>
                Buses: <strong className="text-[#111111] tabular-nums">{topology.summary.node_count}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Branches: <strong className="text-[#111111] tabular-nums">{topology.summary.edge_count}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Total Length: <strong className="text-[#111111] tabular-nums">{topology.summary.total_length_km} km</strong>
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.2).toFixed(2))))}
                className="p-1.5 bg-white border border-[#E5E5E5] rounded hover:border-[#111111] text-[#111111]"
                title="Zoom In"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
                className="p-1.5 bg-white border border-[#E5E5E5] rounded hover:border-[#111111] text-[#111111]"
                title="Zoom Out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={resetViewport}
                className="px-2.5 py-1.5 bg-white border border-[#E5E5E5] rounded hover:border-[#111111] text-[#111111] font-medium flex items-center gap-1"
                title="Reset View"
              >
                <Maximize2 className="h-3 w-3" />
                <span className="tabular-nums">{Math.round(zoom * 100)}%</span>
              </button>
            </div>
          </div>

          {/* Interactive SVG Diagram */}
          <div className="relative bg-[#111111] h-[300px] sm:h-[440px] touch-none select-none overflow-hidden">
            <svg
              className="w-full h-full cursor-grab active:cursor-grabbing"
              viewBox="0 0 920 440"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={handlePointerUp}
            >
              {/* Subtle Engineering Grid */}
              <defs>
                <pattern id="grid-pattern" width="40" height="40" patternUnits="userSpaceOnUse">
                  <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#1F1F1F" strokeWidth="1" />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill="url(#grid-pattern)" />

              <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                {/* Distribution Branches */}
                {topology.edges.map((edge) => {
                  const src = nodesMap.get(edge.source);
                  const tgt = nodesMap.get(edge.target);
                  if (!src || !tgt) return null;

                  const isFaulted = faultBranchId === edge.id;
                  const isPathActive =
                    highlightedPath.includes(edge.source) && highlightedPath.includes(edge.target);
                  const isSelected = selectedEdge?.id === edge.id;

                  const stroke = isFaulted
                    ? '#D92332'
                    : isSelected
                    ? '#FFFFFF'
                    : isPathActive
                    ? '#D92332'
                    : '#525252';
                  const strokeWidth = isFaulted || isSelected ? 4 : isPathActive ? 3 : 2;

                  const midX = (src.x + tgt.x) / 2;
                  const midY = (src.y + tgt.y) / 2;

                  return (
                    <g
                      key={edge.id}
                      data-interactive="true"
                      className="cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedEdge(edge);
                        setSelectedNode(null);
                      }}
                    >
                      <line
                        x1={src.x}
                        y1={src.y}
                        x2={tgt.x}
                        y2={tgt.y}
                        stroke="transparent"
                        strokeWidth={14}
                        data-interactive="true"
                      />
                      <line
                        x1={src.x}
                        y1={src.y}
                        x2={tgt.x}
                        y2={tgt.y}
                        stroke={stroke}
                        strokeWidth={strokeWidth}
                        strokeDasharray={isFaulted ? '6 4' : undefined}
                        className={isPathActive && !isFaulted ? 'animate-signal-flow' : undefined}
                        data-interactive="true"
                      />
                      <text
                        x={midX}
                        y={midY - 8}
                        textAnchor="middle"
                        fill={isFaulted ? '#D92332' : '#A3A3A3'}
                        fontSize="10"
                        fontFamily="JetBrains Mono, monospace"
                        data-interactive="true"
                      >
                        {edge.id} ({edge.length_km}km)
                      </text>
                    </g>
                  );
                })}

                {/* Buses & Nodes */}
                {topology.nodes.map((node) => {
                  const isSelected = selectedNode?.id === node.id;
                  const isMatch = matchingNodeIds.has(node.id);
                  const isSub = node.node_type === 'substation';
                  const isInPath = highlightedPath.includes(node.id);

                  const fill = isSub
                    ? '#D92332'
                    : isSelected || isMatch
                    ? '#FFFFFF'
                    : isInPath
                    ? '#D92332'
                    : '#191919';
                  const stroke = isSelected || isMatch ? '#D92332' : '#FFFFFF';
                  const textColor = isSelected || isMatch ? '#111111' : '#FFFFFF';

                  return (
                    <g
                      key={node.id}
                      transform={`translate(${node.x}, ${node.y})`}
                      className="cursor-pointer"
                      data-interactive="true"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleNodeClick(node);
                      }}
                    >
                      {isSub ? (
                        <rect
                          x={-18}
                          y={-18}
                          width={36}
                          height={36}
                          rx={6}
                          fill={fill}
                          stroke={stroke}
                          strokeWidth={2}
                          data-interactive="true"
                        />
                      ) : (
                        <circle
                          r={14}
                          fill={fill}
                          stroke={stroke}
                          strokeWidth={isSelected ? 3 : 1.8}
                          data-interactive="true"
                        />
                      )}
                      <text
                        y={4}
                        textAnchor="middle"
                        fill={textColor}
                        fontSize="9.5"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                        data-interactive="true"
                      >
                        {node.id.slice(0, 6)}
                      </text>
                      <text
                        y={28}
                        textAnchor="middle"
                        fill="#E5E5E5"
                        fontSize="10"
                        fontWeight="500"
                        data-interactive="true"
                      >
                        {node.label}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>

            {/* Legend */}
            <div className="absolute bottom-3 left-3 bg-[#191919]/90 border border-[#333333] rounded-lg px-3 py-2 text-[11px] text-white flex flex-wrap items-center gap-4">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#D92332] inline-block" /> Substation / Faulted Path
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full border border-white bg-[#191919] inline-block" /> Bus / Load
              </span>
              <span>Drag to pan · Click node to trace feeder path</span>
            </div>
          </div>
        </div>

        {/* Component Details Inspector */}
        <div className="bg-white border border-[#E5E5E5] rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-[#E5E5E5] pb-3">
            <h2 className="text-base font-bold text-[#111111]">Component Inspector</h2>
            <GitBranch className="h-4 w-4 text-[#D92332]" />
          </div>

          {faultBranchId && (
            <div className="bg-[#FDF2F2] border border-[#F5C2C7] rounded-lg p-3.5 text-xs space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-[#D92332]">
                <AlertTriangle className="h-4 w-4" />
                <span>Suspected Fault Branch Highlighted</span>
              </div>
              <p className="text-[#111111]">
                Branch <span className="font-mono font-bold">{faultBranchId}</span> ranked #1 by latest analysis (
                {latestAnalysis?.fault_type}).
              </p>
            </div>
          )}

          {selectedNode ? (
            <div className="space-y-4 text-xs">
              <div>
                <span className="text-[#707070] block">Selected Bus / Node</span>
                <span className="text-base font-bold text-[#111111]">{selectedNode.label}</span>
                <span className="block font-mono text-[#D92332] mt-0.5">{selectedNode.id}</span>
              </div>

              <div className="grid grid-cols-2 gap-3 bg-[#F7F7F7] p-3.5 rounded-lg border border-[#E5E5E5]">
                <div>
                  <span className="text-[#707070] block">Node Type</span>
                  <span className="font-semibold text-[#111111] capitalize">{selectedNode.node_type}</span>
                </div>
                <div>
                  <span className="text-[#707070] block">Base Voltage</span>
                  <span className="font-mono font-semibold text-[#111111] tabular-nums">
                    {selectedNode.voltage_kv} kV
                  </span>
                </div>
                <div>
                  <span className="text-[#707070] block">Dist from Source</span>
                  <span className="font-mono font-semibold text-[#111111] tabular-nums">
                    {selectedNode.cumulative_distance_km} km
                  </span>
                </div>
                <div>
                  <span className="text-[#707070] block">Cumulative X1</span>
                  <span className="font-mono font-semibold text-[#111111] tabular-nums">
                    {selectedNode.cumulative_x1_ohm} Ω
                  </span>
                </div>
              </div>

              {highlightedPath.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-semibold text-[#111111] flex items-center gap-1.5">
                    <Route className="h-3.5 w-3.5 text-[#D92332]" />
                    <span>Traced Feeder Path ({highlightedPath.length} hops)</span>
                  </div>
                  <div className="font-mono text-[11px] bg-[#111111] text-white p-3 rounded-lg leading-relaxed break-words">
                    {highlightedPath.join(' → ')}
                  </div>
                </div>
              )}
            </div>
          ) : selectedEdge ? (
            <div className="space-y-4 text-xs">
              <div>
                <span className="text-[#707070] block">Selected Distribution Branch</span>
                <span className="text-base font-bold font-mono text-[#D92332]">{selectedEdge.id}</span>
                <span className="block text-[#111111] mt-0.5">
                  {selectedEdge.source} → {selectedEdge.target}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 bg-[#F7F7F7] p-3.5 rounded-lg border border-[#E5E5E5]">
                <div>
                  <span className="text-[#707070] block">Section Length</span>
                  <span className="font-mono font-semibold text-[#111111] tabular-nums">
                    {selectedEdge.length_km} km
                  </span>
                </div>
                <div>
                  <span className="text-[#707070] block">Line Code</span>
                  <span className="font-mono font-semibold text-[#111111]">{selectedEdge.line_code}</span>
                </div>
                <div>
                  <span className="text-[#707070] block">Resistance (R1)</span>
                  <span className="font-mono font-semibold text-[#111111] tabular-nums">
                    {selectedEdge.r1_ohm} Ω
                  </span>
                </div>
                <div>
                  <span className="text-[#707070] block">Reactance (X1)</span>
                  <span className="font-mono font-semibold text-[#111111] tabular-nums">
                    {selectedEdge.x1_ohm} Ω
                  </span>
                </div>
                <div>
                  <span className="text-[#707070] block">Phases</span>
                  <span className="font-mono font-semibold text-[#111111]">{selectedEdge.phases}-Phase</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="text-xs text-[#707070] py-10 text-center space-y-2">
              <p className="font-medium text-[#111111]">Select a Bus or Branch</p>
              <p>
                Click any node on the single-line schematic to trace its path from the substation and inspect electrical parameters.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
