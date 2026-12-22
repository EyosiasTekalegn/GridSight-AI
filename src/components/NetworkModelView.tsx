import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  GitBranch,
  Maximize2,
  Plus,
  Route,
  Search,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  FaultAnalysisResult,
  FeederSummary,
  FeederTopology,
  NetworkEdge,
  NetworkNode,
} from '../types/grid';
import { SelectDropdown } from './SelectDropdown';
import { BUILT_IN_FEEDER_CODES } from '../lib/supabaseData';
import { ParsedNetworkDraft, parseAnyNetworkFile } from '../lib/networkParser';
import { apiConfig, gridApi } from '../lib/api';

interface NetworkModelViewProps {
  feeders: FeederSummary[];
  selectedFeederId: string;
  onSelectFeeder: (id: string) => void;
  topology: FeederTopology;
  latestAnalysis: FaultAnalysisResult | null;
  backendConnected: boolean;
  isDemoPreview?: boolean;
  onTracePath?: (targetNodeId: string) => Promise<string[]>;
  onSaveCustomTopology: (topology: FeederTopology) => Promise<void>;
  onDeleteCustomTopology: (feederId: string) => Promise<void>;
}

export const NetworkModelView: React.FC<NetworkModelViewProps> = ({
  feeders,
  selectedFeederId,
  onSelectFeeder,
  topology,
  latestAnalysis,
  backendConnected,
  isDemoPreview = false,
  onTracePath,
  onSaveCustomTopology,
  onDeleteCustomTopology,
}) => {
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNode, setSelectedNode] = useState<NetworkNode | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<NetworkEdge | null>(null);
  const [highlightedPath, setHighlightedPath] = useState<string[]>([]);

  // Custom Network Model Import State
  const [importOpen, setImportOpen] = useState(false);
  const [parsingFile, setParsingFile] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ParsedNetworkDraft | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftVoltageKv, setDraftVoltageKv] = useState<number>(15);
  const [savingModel, setSavingModel] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const customFeeders = useMemo(
    () => feeders.filter((f) => !BUILT_IN_FEEDER_CODES.has(f.feeder_id)),
    [feeders]
  );
  const isCurrentCustom = !BUILT_IN_FEEDER_CODES.has(topology.feeder_id);

  const faultBranchId =
    latestAnalysis &&
    latestAnalysis.fault_detected &&
    latestAnalysis.feeder_id === topology.feeder_id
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
        return;
      } catch {
        // Fall through to client BFS trace if API trace is unavailable
      }
    }

    const adj = new Map<string, string[]>();
    topology.edges.forEach((e) => {
      if (!adj.has(e.source)) adj.set(e.source, []);
      adj.get(e.source)!.push(e.target);
    });
    const root =
      topology.nodes.find((n) => n.node_type === 'substation')?.id || topology.nodes[0]?.id;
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

  const [isDraggingNetworkFile, setIsDraggingNetworkFile] = useState<boolean>(false);
  const networkDragDepth = useRef<number>(0);

  const handleNetworkFileSelected = async (file: File) => {
    setParseError(null);
    setParsingFile(true);
    try {
      const parsed = await parseAnyNetworkFile(
        file,
        feeders.map((f) => f.feeder_id),
        apiConfig.configured && backendConnected && !isDemoPreview ? gridApi.parseNetworkFile : undefined
      );
      setDraft(parsed);
      setDraftName(parsed.topology.feeder_name);
      setDraftVoltageKv(parsed.baseVoltageKv || 15);
    } catch (err) {
      setDraft(null);
      setParseError(err instanceof Error ? err.message : 'Unable to convert this file into a network topology.');
    } finally {
      setParsingFile(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!draft) return;
    setSavingModel(true);
    setParseError(null);
    try {
      const finalTopology: FeederTopology = {
        ...draft.topology,
        feeder_name: draftName.trim() || draft.topology.feeder_name,
        nodes: draft.topology.nodes.map((n, idx) =>
          idx === 0 || n.node_type === 'substation'
            ? { ...n, voltage_kv: Number(draftVoltageKv) || n.voltage_kv }
            : n
        ),
      };
      await onSaveCustomTopology(finalTopology);
      setDraft(null);
      setImportOpen(false);
      setSelectedNode(null);
      setSelectedEdge(null);
      setHighlightedPath([]);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Failed to save network model.');
    } finally {
      setSavingModel(false);
    }
  };

  const handleConfirmDelete = async (feederId: string) => {
    setDeletingId(feederId);
    setDeleteError(null);
    try {
      await onDeleteCustomTopology(feederId);
      setConfirmDeleteId(null);
      setSelectedNode(null);
      setSelectedEdge(null);
      setHighlightedPath([]);
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'Unable to delete this network model right now.'
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6 animate-enter">
      {/* Toolbar */}
      <div className="relative z-20 bg-white border border-[#E5E5E5] rounded-xl p-5 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4 animate-card-in">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#707070]">
            <span>Single-Line Distribution Schematic</span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-[#111111]">
              {isCurrentCustom ? 'CUSTOM MODEL' : 'STANDARD MODEL'}
            </span>
          </div>
          <h1 className="text-lg font-bold text-[#111111]">{topology.feeder_name}</h1>
          <p className="text-xs text-[#707070]">
            {topology.model_source} — Click any node to trace power path from source or inspect parameters.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="w-full sm:w-64 relative z-30">
            <SelectDropdown
              ariaLabel="Select Feeder Model"
              value={selectedFeederId}
              options={feeders.map((f) => ({
                value: f.feeder_id,
                label: f.feeder_name,
                sublabel: `${f.feeder_id} · ${f.total_length_km} km`,
              }))}
              onChange={(val) => {
                onSelectFeeder(val);
                setSelectedNode(null);
                setSelectedEdge(null);
                setHighlightedPath([]);
              }}
            />
          </div>

          <div className="relative w-full sm:w-44">
            <Search className="h-3.5 w-3.5 text-[#707070] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search bus..."
              className="bg-[#F7F7F7] border border-[#E5E5E5] rounded-lg pl-8 pr-3 py-2 text-xs text-[#111111] focus:outline-none focus:border-[#D92332] w-full"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              setImportOpen((o) => !o);
              setParseError(null);
            }}
            className="bg-[#D92332] hover:bg-[#B91C2B] text-white text-xs font-semibold px-3.5 py-2 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            {importOpen ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            <span>{importOpen ? 'Close Importer' : 'Add Network Model'}</span>
          </button>

          {isCurrentCustom && (
            <button
              type="button"
              onClick={() => setConfirmDeleteId(topology.feeder_id)}
              className="bg-white hover:bg-[#FDF2F2] text-[#D92332] border border-[#F5C2C7] text-xs font-semibold px-3 py-2 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete Model</span>
            </button>
          )}
        </div>
      </div>

      {/* Delete Error Banner */}
      {deleteError && (
        <div className="bg-[#FDF2F2] border border-[#F5C2C7] text-[#B91C2B] rounded-xl p-4 text-xs font-medium animate-card-in">
          {deleteError}
        </div>
      )}

      {/* Delete Confirmation Banner */}
      {confirmDeleteId && (
        <div className="bg-[#FDF2F2] border border-[#F5C2C7] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs animate-card-in">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-[#D92332] shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-[#B91C2B]">
                Delete Custom Network Model ({confirmDeleteId})?
              </div>
              <p className="text-[#111111] mt-0.5">
                Removing this model automatically deletes all fault events, diagnostic reports, and uploaded data sources linked to{' '}
                <span className="font-mono font-semibold">{confirmDeleteId}</span> across the system.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={deletingId === confirmDeleteId}
              onClick={() => handleConfirmDelete(confirmDeleteId)}
              className="bg-[#D92332] hover:bg-[#B91C2B] disabled:opacity-50 text-white font-semibold px-3.5 py-2 rounded-lg"
            >
              {deletingId === confirmDeleteId ? 'Deleting...' : 'Confirm Delete'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteId(null)}
              className="bg-white border border-[#E5E5E5] text-[#111111] font-semibold px-3.5 py-2 rounded-lg"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Universal Network Model Importer */}
      {importOpen && (
        <div className="bg-white border border-[#111111] rounded-xl p-6 space-y-5 animate-card-in">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-[#E5E5E5] pb-4">
            <div>
              <h2 className="text-base font-bold text-[#111111] flex items-center gap-2">
                <FileCode2 className="h-4 w-4 text-[#D92332]" />
                <span>Import Custom Distribution Network Model</span>
              </h2>
              <p className="text-xs text-[#707070] mt-0.5">
                Upload any grid file (.csv, .xlsx, .xls, .json, .geojson, .dss, .xml, .cim, .txt). GridSight automatically converts buses, branches, lengths, and impedance into an active schematic.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-4">
              <label
                onDragEnter={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  networkDragDepth.current += 1;
                  setIsDraggingNetworkFile(true);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.dataTransfer) {
                    e.dataTransfer.dropEffect = parsingFile ? 'none' : 'copy';
                  }
                  if (!isDraggingNetworkFile) setIsDraggingNetworkFile(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  networkDragDepth.current = Math.max(0, networkDragDepth.current - 1);
                  if (networkDragDepth.current === 0) setIsDraggingNetworkFile(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  networkDragDepth.current = 0;
                  setIsDraggingNetworkFile(false);
                  if (parsingFile) return;
                  const f =
                    e.dataTransfer.files?.[0] ||
                    Array.from(e.dataTransfer.items || [])
                      .find((item) => item.kind === 'file')
                      ?.getAsFile();
                  if (f) void handleNetworkFileSelected(f);
                }}
                className={`border-2 border-dashed rounded-xl p-6 text-center flex flex-col items-center justify-center gap-2 cursor-pointer transition-colors ${
                  isDraggingNetworkFile
                    ? 'border-[#D92332] bg-[#FDF2F2]'
                    : 'border-[#E5E5E5] hover:border-[#D92332] bg-[#F7F7F7]'
                }`}
              >
                <Upload className="h-8 w-8 text-[#D92332]" />
                <span className="text-xs font-bold text-[#111111]">
                  {parsingFile
                    ? 'Converting file into network topology...'
                    : isDraggingNetworkFile
                      ? 'Drop network file to import'
                      : 'Drag & drop or choose any network file to upload'}
                </span>
                <span className="text-[11px] text-[#707070]">
                  Supports CSV / Excel branch tables (from, to, length_km), OpenDSS (.dss), JSON / GeoJSON, XML / CIM, or text bus lists
                </span>
                <input
                  type="file"
                  accept="*/*"
                  disabled={parsingFile}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleNetworkFileSelected(f);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>

              {parseError && (
                <div className="bg-[#FDF2F2] border border-[#F5C2C7] text-[#B91C2B] rounded-lg p-3 text-xs font-medium">
                  {parseError}
                </div>
              )}

              {draft && (
                <div className="space-y-3 bg-[#F7F7F7] border border-[#E5E5E5] rounded-xl p-4 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#111111] flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4 text-[#D92332]" />
                      <span>Converted Format: {draft.detectedFormat}</span>
                    </span>
                    <span className="font-mono font-semibold text-[#707070]">
                      {draft.topology.feeder_id}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-[#707070] block mb-1">
                        Feeder Model Name
                      </label>
                      <input
                        type="text"
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        className="w-full bg-white border border-[#E5E5E5] rounded-lg px-2.5 py-1.5 text-xs text-[#111111] focus:outline-none focus:border-[#D92332]"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-[#707070] block mb-1">
                        Base Voltage (kV)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={draftVoltageKv}
                        onChange={(e) => setDraftVoltageKv(Number(e.target.value))}
                        className="w-full bg-white border border-[#E5E5E5] rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums focus:outline-none focus:border-[#D92332]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-1 font-mono tabular-nums">
                    <div className="bg-white border border-[#E5E5E5] rounded-lg p-2.5">
                      <span className="text-[10px] font-sans text-[#707070] block">Buses</span>
                      <strong className="text-[#111111]">{draft.topology.summary.node_count}</strong>
                    </div>
                    <div className="bg-white border border-[#E5E5E5] rounded-lg p-2.5">
                      <span className="text-[10px] font-sans text-[#707070] block">Branches</span>
                      <strong className="text-[#111111]">{draft.topology.summary.edge_count}</strong>
                    </div>
                    <div className="bg-white border border-[#E5E5E5] rounded-lg p-2.5">
                      <span className="text-[10px] font-sans text-[#707070] block">Total km</span>
                      <strong className="text-[#111111]">{draft.topology.summary.total_length_km} km</strong>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={savingModel}
                      onClick={handleSaveDraft}
                      className="bg-[#D92332] hover:bg-[#B91C2B] disabled:opacity-50 text-white font-semibold px-4 py-2 rounded-lg transition-colors"
                    >
                      {savingModel ? 'Saving Network Model...' : 'Save & Activate Model'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDraft(null)}
                      className="bg-white border border-[#E5E5E5] text-[#111111] font-semibold px-3 py-2 rounded-lg"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Live Converted Preview Schematic */}
            <div className="bg-[#111111] border border-[#262626] rounded-xl overflow-hidden flex flex-col min-h-[250px]">
              <div className="px-4 py-2.5 bg-[#191919] border-b border-[#262626] flex items-center justify-between text-[11px] text-[#D4D4D4]">
                <span>Converted Topology Preview</span>
                <span className="font-mono text-white">
                  {draft ? `${draft.topology.nodes.length} nodes · ${draft.topology.edges.length} lines` : 'Awaiting file'}
                </span>
              </div>
              {draft ? (
                <svg className="w-full flex-1 h-[240px]" viewBox="0 0 920 440">
                  {(() => {
                    const previewMap = new Map(draft.topology.nodes.map((n) => [n.id, n]));
                    return (
                      <>
                        {draft.topology.edges.map((e) => {
                          const s = previewMap.get(e.source);
                          const t = previewMap.get(e.target);
                          if (!s || !t) return null;
                          return (
                            <line
                              key={e.id}
                              x1={s.x}
                              y1={s.y}
                              x2={t.x}
                              y2={t.y}
                              stroke="#737373"
                              strokeWidth={2.5}
                            />
                          );
                        })}
                        {draft.topology.nodes.map((n) => (
                          <g key={n.id} transform={`translate(${n.x}, ${n.y})`}>
                            {n.node_type === 'substation' ? (
                              <rect
                                x={-16}
                                y={-16}
                                width={32}
                                height={32}
                                rx={5}
                                fill="#D92332"
                                stroke="#FFFFFF"
                                strokeWidth={2}
                              />
                            ) : (
                              <circle r={12} fill="#191919" stroke="#FFFFFF" strokeWidth={1.8} />
                            )}
                            <text
                              y={24}
                              textAnchor="middle"
                              fill="#E5E5E5"
                              fontSize="10"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              {n.id.slice(0, 10)}
                            </text>
                          </g>
                        ))}
                      </>
                    );
                  })()}
                </svg>
              ) : (
                <div className="flex-1 flex items-center justify-center p-6 text-center text-xs text-[#A3A3A3]">
                  Select a file on the left to inspect its converted single-line schematic before saving.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Custom User Models Strip (When Multiple Custom Models Exist) */}
      {customFeeders.length > 0 && (
        <div className="bg-white border border-[#E5E5E5] rounded-xl p-5 space-y-3 animate-card-in">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#111111]">
              Your Custom Network Models ({customFeeders.length})
            </h2>
            <span className="text-[11px] text-[#707070]">
              Select any model to inspect or run fault analysis; deleting removes its linked events and reports.
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {customFeeders.map((cf) => {
              const active = selectedFeederId === cf.feeder_id;
              return (
                <div
                  key={cf.feeder_id}
                  className={`rounded-xl border p-4 flex items-start justify-between gap-3 transition-colors ${
                    active ? 'border-[#D92332] bg-[#FDF2F2]' : 'border-[#E5E5E5] bg-[#F7F7F7]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectFeeder(cf.feeder_id);
                      setSelectedNode(null);
                      setSelectedEdge(null);
                      setHighlightedPath([]);
                    }}
                    className="text-left min-w-0 flex-1"
                  >
                    <div className="text-xs font-bold text-[#111111] truncate">{cf.feeder_name}</div>
                    <div className="text-[11px] font-mono text-[#D92332] mt-0.5">{cf.feeder_id}</div>
                    <div className="text-[11px] text-[#707070] mt-1 font-mono tabular-nums">
                      {cf.node_count} buses · {cf.branch_count} branches · {cf.total_length_km} km
                    </div>
                  </button>
                  <button
                    type="button"
                    title={`Delete ${cf.feeder_name}`}
                    onClick={() => setConfirmDeleteId(cf.feeder_id)}
                    className="p-1.5 rounded-lg bg-white border border-[#E5E5E5] text-[#707070] hover:text-[#D92332] hover:border-[#D92332] shrink-0 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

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
              <defs>
                <pattern id="grid-pattern" width="40" height="40" patternUnits="userSpaceOnUse">
                  <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#1F1F1F" strokeWidth="1" />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill="url(#grid-pattern)" />

              <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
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
