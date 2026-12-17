import { FeederTopology, NetworkEdge, NetworkNode } from '../types/grid';

interface RawNodeInput {
  id: string;
  label?: string;
  node_type?: string;
  voltage_kv?: number;
  x?: number;
  y?: number;
  lat?: number;
  lon?: number;
}

interface RawEdgeInput {
  id: string;
  source: string;
  target: string;
  length_km?: number;
  r1_ohm?: number;
  x1_ohm?: number;
  phases?: number;
  line_code?: string;
}

export interface ParsedNetworkDraft {
  topology: FeederTopology;
  detectedFormat: string;
  substationName: string;
  baseVoltageKv: number;
}

const VALID_NODE_TYPES = new Set([
  'substation',
  'regulator',
  'bus',
  'line',
  'load',
  'junction',
  'transformer',
]);

function normalizeNodeType(raw: unknown, isRoot = false): string {
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  if (s === 'source' || s === 'sub' || s.includes('substation')) return 'substation';
  if (s.includes('reg')) return 'regulator';
  if (s.includes('xfmr') || s.includes('trans')) return 'transformer';
  if (s.includes('junc') || s.includes('hub') || s.includes('tap')) return 'junction';
  if (s.includes('load') || s.includes('end') || s.includes('cust') || s.includes('term')) return 'load';
  if (VALID_NODE_TYPES.has(s) && s !== 'line') return s;
  return isRoot ? 'substation' : 'bus';
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/[^\d.+-eE]/g, '');
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function slugifyFeederCode(rawName: string, existingIds: string[]): string {
  const base = rawName
    .replace(/\.[^.]+$/, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18);
  let candidate = base && !['IEEE-13', 'EEU-AA-F01'].includes(base) ? base : 'FEEDER-CUSTOM';
  if (!existingIds.includes(candidate) && !['IEEE-13', 'EEU-AA-F01'].includes(candidate)) {
    return candidate;
  }
  let idx = 2;
  while (existingIds.includes(`${candidate}-${idx}`) || ['IEEE-13', 'EEU-AA-F01'].includes(`${candidate}-${idx}`)) {
    idx += 1;
  }
  return `${candidate}-${idx}`;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function buildTopologyFromGraph(params: {
  feederId: string;
  feederName: string;
  modelSource: string;
  detectedFormat: string;
  rawNodes: RawNodeInput[];
  rawEdges: RawEdgeInput[];
  defaultVoltageKv: number;
}): ParsedNetworkDraft {
  const nodeMap = new Map<string, RawNodeInput>();
  params.rawNodes.forEach((n) => {
    const id = String(n.id).trim();
    if (!id) return;
    const prev = nodeMap.get(id);
    nodeMap.set(id, {
      id,
      label: n.label?.trim() || prev?.label || id,
      node_type: n.node_type || prev?.node_type,
      voltage_kv: n.voltage_kv ?? prev?.voltage_kv,
      x: n.x ?? prev?.x,
      y: n.y ?? prev?.y,
      lat: n.lat ?? prev?.lat,
      lon: n.lon ?? prev?.lon,
    });
  });

  const cleanEdges: RawEdgeInput[] = [];
  const seenEdgeIds = new Set<string>();
  params.rawEdges.forEach((e, idx) => {
    const src = String(e.source || '').trim();
    const tgt = String(e.target || '').trim();
    if (!src || !tgt || src === tgt) return;
    if (!nodeMap.has(src)) nodeMap.set(src, { id: src, label: src });
    if (!nodeMap.has(tgt)) nodeMap.set(tgt, { id: tgt, label: tgt });

    let eid = String(e.id || '').trim() || `BR-${idx + 1}`;
    while (seenEdgeIds.has(eid)) {
      eid = `${eid}-${idx + 1}`;
    }
    seenEdgeIds.add(eid);

    const len = e.length_km && e.length_km > 0 ? Number(e.length_km) : 0.45;
    const r1 = e.r1_ohm !== undefined && e.r1_ohm >= 0 ? Number(e.r1_ohm) : Number((len * 0.22).toFixed(4));
    const x1 = e.x1_ohm !== undefined && e.x1_ohm >= 0 ? Number(e.x1_ohm) : Number((len * 0.42).toFixed(4));

    cleanEdges.push({
      id: eid,
      source: src,
      target: tgt,
      length_km: Number(len.toFixed(3)),
      r1_ohm: Number(r1.toFixed(5)),
      x1_ohm: Number(x1.toFixed(5)),
      phases: e.phases && e.phases >= 1 && e.phases <= 3 ? Math.round(e.phases) : 3,
      line_code: e.line_code?.trim() || 'CUSTOM',
    });
  });

  if (nodeMap.size < 2 || cleanEdges.length === 0) {
    throw new Error(
      'Could not extract connected buses and branches from this file. Ensure your file lists at least two connected nodes or a from/to branch table.'
    );
  }

  // Compute in/out degrees and detect root substation
  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  nodeMap.forEach((_, id) => {
    inDeg.set(id, 0);
    outDeg.set(id, 0);
    adj.set(id, []);
  });
  cleanEdges.forEach((e) => {
    inDeg.set(e.target, (inDeg.get(e.target) || 0) + 1);
    outDeg.set(e.source, (outDeg.get(e.source) || 0) + 1);
    adj.get(e.source)!.push(e.target);
  });

  const allNodeIds = Array.from(nodeMap.keys());
  const rootId =
    allNodeIds.find((id) => nodeMap.get(id)?.node_type === 'substation') ||
    allNodeIds.find((id) => /sub|source|grid|infeed/i.test(`${id} ${nodeMap.get(id)?.label || ''}`)) ||
    allNodeIds.find((id) => (inDeg.get(id) || 0) === 0) ||
    allNodeIds[0];

  // BFS hierarchy for layout + cumulative distance/reactance
  const levels = new Map<string, number>();
  const cumDist = new Map<string, number>();
  const cumX1 = new Map<string, number>();
  const queue: string[] = [rootId];
  levels.set(rootId, 0);
  cumDist.set(rootId, 0);
  cumX1.set(rootId, 0);

  const edgeLookup = new Map<string, RawEdgeInput>();
  cleanEdges.forEach((e) => edgeLookup.set(`${e.source}::${e.target}`, e));

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const currLvl = levels.get(curr) || 0;
    for (const nxt of adj.get(curr) || []) {
      if (!levels.has(nxt)) {
        levels.set(nxt, currLvl + 1);
        const edge = edgeLookup.get(`${curr}::${nxt}`);
        cumDist.set(nxt, Number(((cumDist.get(curr) || 0) + (edge?.length_km || 0)).toFixed(3)));
        cumX1.set(nxt, Number(((cumX1.get(curr) || 0) + (edge?.x1_ohm || 0)).toFixed(4)));
        queue.push(nxt);
      }
    }
  }

  // Assign any disconnected components a fallback level
  let fallbackLevel = Math.max(0, ...Array.from(levels.values())) + 1;
  allNodeIds.forEach((id) => {
    if (!levels.has(id)) {
      levels.set(id, fallbackLevel);
      cumDist.set(id, 0);
      cumX1.set(id, 0);
      fallbackLevel += 1;
    }
  });

  // Check if file already provides valid coordinates or geographic lat/lon
  const rawNodesList = Array.from(nodeMap.values());
  const hasGeoCoords = rawNodesList.every(
    (n) => typeof n.lat === 'number' && typeof n.lon === 'number'
  );
  const hasCanvasCoords =
    rawNodesList.every((n) => typeof n.x === 'number' && typeof n.y === 'number') &&
    new Set(rawNodesList.map((n) => `${n.x},${n.y}`)).size > 1;

  const coordMap = new Map<string, { x: number; y: number }>();

  if (hasGeoCoords) {
    const lats = rawNodesList.map((n) => n.lat as number);
    const lons = rawNodesList.map((n) => n.lon as number);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const spanLon = Math.max(maxLon - minLon, 0.0001);
    const spanLat = Math.max(maxLat - minLat, 0.0001);
    rawNodesList.forEach((n) => {
      const x = 80 + (((n.lon as number) - minLon) / spanLon) * 760;
      const y = 360 - (((n.lat as number) - minLat) / spanLat) * 270;
      coordMap.set(n.id, { x: Math.round(x), y: Math.round(y) });
    });
  } else if (hasCanvasCoords) {
    const xs = rawNodesList.map((n) => n.x as number);
    const ys = rawNodesList.map((n) => n.y as number);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const needsScale = maxX > 880 || minX < 30 || maxY > 400 || minY < 40;
    const spanX = Math.max(maxX - minX, 1);
    const spanY = Math.max(maxY - minY, 1);
    rawNodesList.forEach((n) => {
      const x = needsScale ? 75 + (((n.x as number) - minX) / spanX) * 770 : (n.x as number);
      const y = needsScale ? 85 + (((n.y as number) - minY) / spanY) * 270 : (n.y as number);
      coordMap.set(n.id, { x: Math.round(x), y: Math.round(y) });
    });
  } else {
    const byLevel = new Map<number, string[]>();
    allNodeIds.forEach((id) => {
      const lvl = levels.get(id) || 0;
      if (!byLevel.has(lvl)) byLevel.set(lvl, []);
      byLevel.get(lvl)!.push(id);
    });
    const maxLvl = Math.max(1, ...Array.from(byLevel.keys()));
    byLevel.forEach((ids, lvl) => {
      const x = Math.round(70 + (lvl / maxLvl) * 760);
      ids.forEach((id, rowIdx) => {
        const count = ids.length;
        const y = count === 1 ? 220 : Math.round(80 + ((rowIdx + 0.5) / count) * 280);
        coordMap.set(id, { x, y });
      });
    });
  }

  const nodes: NetworkNode[] = rawNodesList.map((n) => {
    const pos = coordMap.get(n.id) || { x: 460, y: 220 };
    const isRoot = n.id === rootId;
    const outCount = outDeg.get(n.id) || 0;
    const autoType = isRoot
      ? 'substation'
      : n.node_type
      ? normalizeNodeType(n.node_type, false)
      : outCount > 1
      ? 'junction'
      : outCount === 0
      ? 'load'
      : 'bus';

    return {
      id: n.id,
      label: n.label || n.id,
      node_type: autoType,
      feeder_id: params.feederId,
      voltage_kv: Number((n.voltage_kv || params.defaultVoltageKv || 15.0).toFixed(3)),
      x: pos.x,
      y: pos.y,
      cumulative_distance_km: cumDist.get(n.id) || 0,
      cumulative_x1_ohm: cumX1.get(n.id) || 0,
      metadata: {
        in_degree: inDeg.get(n.id) || 0,
        out_degree: outCount,
      },
    };
  });

  const edges: NetworkEdge[] = cleanEdges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    feeder_id: params.feederId,
    length_km: e.length_km || 0.45,
    r1_ohm: e.r1_ohm || 0.1,
    x1_ohm: e.x1_ohm || 0.2,
    phases: e.phases || 3,
    line_code: e.line_code || 'CUSTOM',
  }));

  const totalLengthKm = Number(edges.reduce((sum, e) => sum + e.length_km, 0).toFixed(2));
  const subNode = nodes.find((n) => n.id === rootId) || nodes[0];

  return {
    topology: {
      feeder_id: params.feederId,
      feeder_name: params.feederName,
      model_source: params.modelSource,
      is_demonstration_fixture: false,
      nodes,
      edges,
      summary: {
        node_count: nodes.length,
        edge_count: edges.length,
        total_length_km: totalLengthKm,
        is_tree: edges.length === nodes.length - 1,
      },
    },
    detectedFormat: params.detectedFormat,
    substationName: subNode.label || subNode.id,
    baseVoltageKv: subNode.voltage_kv || params.defaultVoltageKv,
  };
}

function getColumnValue(row: Record<string, unknown>, aliases: string[]): unknown {
  const entries = Object.entries(row);
  for (const alias of aliases) {
    const exact = entries.find(([k]) => k.trim().toLowerCase() === alias);
    if (exact && exact[1] !== '' && exact[1] !== undefined && exact[1] !== null) return exact[1];
  }
  for (const alias of aliases) {
    const partial = entries.find(([k]) => k.trim().toLowerCase().includes(alias));
    if (partial && partial[1] !== '' && partial[1] !== undefined && partial[1] !== null) return partial[1];
  }
  return undefined;
}

function convertRowsToGraph(
  rows: Record<string, unknown>[],
  defaultVoltageKv = 15.0
): { nodes: RawNodeInput[]; edges: RawEdgeInput[]; baseKv: number } {
  const nodes: RawNodeInput[] = [];
  const edges: RawEdgeInput[] = [];
  let detectedKv = defaultVoltageKv;

  const hasEdgeCols = rows.some((r) => {
    const src = getColumnValue(r, ['source', 'from_bus', 'from_node', 'from', 'bus1', 'start', 'node_a', 'parent', 'u']);
    const tgt = getColumnValue(r, ['target', 'to_bus', 'to_node', 'to', 'bus2', 'end', 'node_b', 'child', 'v']);
    return src !== undefined && tgt !== undefined;
  });

  if (hasEdgeCols) {
    rows.forEach((r, idx) => {
      const src = getColumnValue(r, ['source', 'from_bus', 'from_node', 'from', 'bus1', 'start', 'node_a', 'parent', 'u']);
      const tgt = getColumnValue(r, ['target', 'to_bus', 'to_node', 'to', 'bus2', 'end', 'node_b', 'child', 'v']);
      if (!src || !tgt) return;
      const eid = getColumnValue(r, ['branch_id', 'branch', 'line_id', 'line', 'edge_id', 'id', 'name', 'segment']);
      const lenKm = toFiniteNumber(getColumnValue(r, ['length_km', 'dist_km', 'distance_km', 'length', 'km', 'len']));
      const lenM = toFiniteNumber(getColumnValue(r, ['length_m', 'meters', 'dist_m']));
      const resolvedLen = lenKm !== null ? lenKm : lenM !== null ? lenM / 1000 : 0.45;
      const r1 = toFiniteNumber(getColumnValue(r, ['r1_ohm', 'r1', 'r_ohm', 'resistance', 'r']));
      const x1 = toFiniteNumber(getColumnValue(r, ['x1_ohm', 'x1', 'x_ohm', 'reactance', 'x']));
      const kv = toFiniteNumber(getColumnValue(r, ['voltage_kv', 'base_kv', 'nominal_kv', 'kv', 'voltage']));
      if (kv && kv > 0) detectedKv = kv;
      const phases = toFiniteNumber(getColumnValue(r, ['phases', 'phase']));
      const lc = getColumnValue(r, ['line_code', 'linecode', 'conductor', 'cable', 'type']);

      edges.push({
        id: eid ? String(eid).trim() : `BR-${idx + 1}`,
        source: String(src).trim(),
        target: String(tgt).trim(),
        length_km: resolvedLen,
        r1_ohm: r1 ?? undefined,
        x1_ohm: x1 ?? undefined,
        phases: phases ?? 3,
        line_code: lc ? String(lc).trim() : 'CUSTOM',
      });
    });
  } else {
    // Bus/Node list -> chain nodes sequentially if no explicit edges exist
    const orderedIds: string[] = [];
    rows.forEach((r, idx) => {
      const nid = getColumnValue(r, ['bus_id', 'bus', 'node_id', 'node', 'id', 'name', 'component']);
      if (!nid) return;
      const idStr = String(nid).trim();
      const label = getColumnValue(r, ['label', 'description', 'title', 'name']);
      const ntype = getColumnValue(r, ['node_type', 'type', 'kind', 'component_type']);
      const kv = toFiniteNumber(getColumnValue(r, ['voltage_kv', 'base_kv', 'kv', 'voltage']));
      if (kv && kv > 0) detectedKv = kv;
      const x = toFiniteNumber(getColumnValue(r, ['pos_x', 'x']));
      const y = toFiniteNumber(getColumnValue(r, ['pos_y', 'y']));
      const lat = toFiniteNumber(getColumnValue(r, ['lat', 'latitude']));
      const lon = toFiniteNumber(getColumnValue(r, ['lon', 'lng', 'longitude']));
      nodes.push({
        id: idStr,
        label: label ? String(label).trim() : idStr,
        node_type: ntype ? String(ntype) : undefined,
        voltage_kv: kv ?? undefined,
        x: x ?? undefined,
        y: y ?? undefined,
        lat: lat ?? undefined,
        lon: lon ?? undefined,
      });
      if (orderedIds.length > 0) {
        const prev = orderedIds[orderedIds.length - 1];
        const lenKm = toFiniteNumber(getColumnValue(r, ['length_km', 'length', 'km', 'distance'])) ?? 0.5;
        const r1 = toFiniteNumber(getColumnValue(r, ['r1_ohm', 'r1', 'r']));
        const x1 = toFiniteNumber(getColumnValue(r, ['x1_ohm', 'x1', 'x']));
        edges.push({
          id: `BR-${idx}`,
          source: prev,
          target: idStr,
          length_km: lenKm,
          r1_ohm: r1 ?? undefined,
          x1_ohm: x1 ?? undefined,
        });
      }
      orderedIds.push(idStr);
    });
  }

  return { nodes, edges, baseKv: detectedKv };
}

function parseDelimitedText(text: string): Record<string, unknown>[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('//'));
  if (lines.length < 2) return [];

  const first = lines[0];
  const delimiters = [',', ';', '\t', '|'];
  const delimiter = delimiters.reduce(
    (best, d) => (first.split(d).length > first.split(best).length ? d : best),
    ','
  );
  if (first.split(delimiter).length < 2) return [];

  const headers = first.split(delimiter).map((h) => h.trim().replace(/^"|"$/g, ''));
  return lines.slice(1).map((line) => {
    const vals = line.split(delimiter).map((v) => v.trim().replace(/^"|"$/g, ''));
    const obj: Record<string, unknown> = {};
    headers.forEach((h, i) => {
      if (h) obj[h] = vals[i] ?? '';
    });
    return obj;
  });
}

function parseOpenDssText(text: string): {
  feederName?: string;
  nodes: RawNodeInput[];
  edges: RawEdgeInput[];
  baseKv: number;
} {
  // Collapse ~ continuation lines
  const rawLines = text.split(/\r?\n/);
  const commands: string[] = [];
  for (const raw of rawLines) {
    const clean = raw.replace(/!.*$/, '').replace(/\/\/.*$/, '').trim();
    if (!clean) continue;
    if (clean.startsWith('~') && commands.length > 0) {
      commands[commands.length - 1] += ' ' + clean.slice(1).trim();
    } else {
      commands.push(clean);
    }
  }

  const lineCodes = new Map<string, { r1: number; x1: number }>();
  const edges: RawEdgeInput[] = [];
  const nodesMap = new Map<string, RawNodeInput>();
  let feederName: string | undefined;
  let baseKv = 11.0;

  const extractAttr = (cmd: string, attr: string): string | null => {
    const re = new RegExp(`(?:^|\\s)${attr}\\s*=\\s*([^\\s]+)`, 'i');
    const m = cmd.match(re);
    return m ? m[1].replace(/^["']|["']$/g, '') : null;
  };

  const cleanBus = (rawBus: string) => rawBus.split('.')[0].trim();

  for (const cmd of commands) {
    const lower = cmd.toLowerCase();
    if (lower.includes('new circuit.')) {
      const m = cmd.match(/new\s+circuit\.([^\s]+)/i);
      if (m) feederName = m[1];
      const kv = toFiniteNumber(extractAttr(cmd, 'basekv'));
      if (kv) baseKv = kv;
      const bus1 = cleanBus(extractAttr(cmd, 'bus1') || 'SourceBus');
      nodesMap.set(bus1, { id: bus1, label: `${bus1} (${baseKv} kV)`, node_type: 'substation', voltage_kv: baseKv });
    } else if (lower.includes('new linecode.')) {
      const m = cmd.match(/new\s+linecode\.([^\s]+)/i);
      if (m) {
        const r1 = toFiniteNumber(extractAttr(cmd, 'r1')) ?? 0.2;
        const x1 = toFiniteNumber(extractAttr(cmd, 'x1')) ?? 0.4;
        lineCodes.set(m[1].toLowerCase(), { r1, x1 });
      }
    } else if (lower.includes('new line.') || lower.includes('new transformer.')) {
      const isXfmr = lower.includes('new transformer.');
      const m = cmd.match(/new\s+(?:line|transformer)\.([^\s]+)/i);
      const name = m ? m[1] : `BR-${edges.length + 1}`;

      let b1 = extractAttr(cmd, 'bus1');
      let b2 = extractAttr(cmd, 'bus2');
      if ((!b1 || !b2) && isXfmr) {
        const busesMatch = cmd.match(/buses\s*=\s*\(([^)]+)\)|buses\s*=\s*\[([^\]]+)\]/i);
        const listStr = busesMatch?.[1] || busesMatch?.[2];
        if (listStr) {
          const parts = listStr.split(/[,\s]+/).filter(Boolean);
          b1 = parts[0];
          b2 = parts[1];
        }
      }
      if (!b1 || !b2) continue;

      const src = cleanBus(b1);
      const tgt = cleanBus(b2);
      const rawLen = toFiniteNumber(extractAttr(cmd, 'length')) ?? (isXfmr ? 0.05 : 0.5);
      const units = (extractAttr(cmd, 'units') || 'km').toLowerCase();
      let lengthKm = rawLen;
      if (units === 'm') lengthKm = rawLen / 1000;
      else if (units === 'ft') lengthKm = rawLen * 0.0003048;
      else if (units === 'kft') lengthKm = rawLen * 0.3048;
      else if (units === 'mi') lengthKm = rawLen * 1.60934;

      const lcName = (extractAttr(cmd, 'linecode') || (isXfmr ? 'XFMR' : 'DSS')).toLowerCase();
      const lc = lineCodes.get(lcName);
      const r1PerKm = toFiniteNumber(extractAttr(cmd, 'r1')) ?? lc?.r1 ?? 0.22;
      const x1PerKm = toFiniteNumber(extractAttr(cmd, 'x1')) ?? lc?.x1 ?? 0.42;
      const phases = toFiniteNumber(extractAttr(cmd, 'phases')) ?? 3;

      if (!nodesMap.has(src)) nodesMap.set(src, { id: src, label: src });
      if (!nodesMap.has(tgt)) {
        nodesMap.set(tgt, { id: tgt, label: tgt, node_type: isXfmr ? 'transformer' : undefined });
      }

      edges.push({
        id: name,
        source: src,
        target: tgt,
        length_km: Math.max(0.01, lengthKm),
        r1_ohm: Number((r1PerKm * Math.max(lengthKm, 0.02)).toFixed(4)),
        x1_ohm: Number((x1PerKm * Math.max(lengthKm, 0.02)).toFixed(4)),
        phases,
        line_code: lcName.toUpperCase(),
      });
    }
  }

  return {
    feederName,
    nodes: Array.from(nodesMap.values()),
    edges,
    baseKv,
  };
}

function parseJsonOrGeoJson(raw: unknown): {
  feederName?: string;
  nodes: RawNodeInput[];
  edges: RawEdgeInput[];
  baseKv: number;
} {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid JSON structure.');
  }

  if (Array.isArray(raw)) {
    return convertRowsToGraph(raw.filter((item) => item && typeof item === 'object') as Record<string, unknown>[]);
  }

  const obj = raw as Record<string, unknown>;
  const feederName = typeof obj.feeder_name === 'string'
    ? obj.feeder_name
    : typeof obj.name === 'string'
    ? obj.name
    : undefined;
  let baseKv = toFiniteNumber(obj.voltage_kv ?? obj.nominal_kv ?? obj.base_kv) ?? 15.0;

  // GeoJSON FeatureCollection
  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    const nodes: RawNodeInput[] = [];
    const edges: RawEdgeInput[] = [];
    const coordId = (lon: number, lat: number) => `${lon.toFixed(5)},${lat.toFixed(5)}`;
    const coordToNodeId = new Map<string, string>();
    let busCounter = 1;

    const ensureCoordNode = (lon: number, lat: number, props?: Record<string, unknown>) => {
      const key = coordId(lon, lat);
      const existing = coordToNodeId.get(key);
      if (existing) return existing;
      const nid = String(props?.id || props?.bus_id || props?.name || `BUS-${busCounter++}`);
      coordToNodeId.set(key, nid);
      nodes.push({
        id: nid,
        label: String(props?.label || props?.name || nid),
        node_type: props?.node_type ? String(props.node_type) : undefined,
        voltage_kv: toFiniteNumber(props?.voltage_kv ?? props?.kv) ?? undefined,
        lat,
        lon,
      });
      return nid;
    };

    (obj.features as Record<string, unknown>[]).forEach((feat, fIdx) => {
      const geom = feat.geometry as { type?: string; coordinates?: unknown } | undefined;
      const props = (feat.properties || {}) as Record<string, unknown>;
      if (!geom?.type || !geom.coordinates) return;

      if (geom.type === 'Point' && Array.isArray(geom.coordinates)) {
        const [lon, lat] = geom.coordinates as number[];
        ensureCoordNode(lon, lat, props);
      } else if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) {
        const coords = geom.coordinates as number[][];
        if (coords.length >= 2) {
          const [lon1, lat1] = coords[0];
          const [lon2, lat2] = coords[coords.length - 1];
          const src = String(props.from || props.source || ensureCoordNode(lon1, lat1));
          const tgt = String(props.to || props.target || ensureCoordNode(lon2, lat2));
          let km = 0;
          for (let i = 1; i < coords.length; i++) {
            km += haversineKm(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
          }
          edges.push({
            id: String(props.id || props.branch_id || props.name || `BR-${fIdx + 1}`),
            source: src,
            target: tgt,
            length_km: toFiniteNumber(props.length_km) ?? Math.max(0.05, Number(km.toFixed(3))),
            r1_ohm: toFiniteNumber(props.r1_ohm ?? props.r1) ?? undefined,
            x1_ohm: toFiniteNumber(props.x1_ohm ?? props.x1) ?? undefined,
            phases: toFiniteNumber(props.phases) ?? 3,
            line_code: props.line_code ? String(props.line_code) : 'GEO',
          });
        }
      }
    });

    return { feederName, nodes, edges, baseKv };
  }

  // Standard { nodes / buses, edges / branches / lines }
  const rawNodes = (obj.nodes || obj.buses) as Record<string, unknown>[] | undefined;
  const rawEdges = (obj.edges || obj.branches || obj.lines || obj.links) as Record<string, unknown>[] | undefined;

  if (Array.isArray(rawEdges)) {
    const parsedEdges = convertRowsToGraph(rawEdges, baseKv);
    const parsedNodes: RawNodeInput[] = Array.isArray(rawNodes)
      ? rawNodes.map((n, i) => ({
          id: String(n.id || n.bus_id || n.name || `BUS-${i + 1}`),
          label: String(n.label || n.name || n.id || `BUS-${i + 1}`),
          node_type: n.node_type ? String(n.node_type) : n.type ? String(n.type) : undefined,
          voltage_kv: toFiniteNumber(n.voltage_kv ?? n.kv) ?? undefined,
          x: toFiniteNumber(n.x) ?? undefined,
          y: toFiniteNumber(n.y) ?? undefined,
          lat: toFiniteNumber(n.lat ?? n.latitude) ?? undefined,
          lon: toFiniteNumber(n.lon ?? n.longitude) ?? undefined,
        }))
      : parsedEdges.nodes;
    return {
      feederName,
      nodes: parsedNodes,
      edges: parsedEdges.edges,
      baseKv: parsedEdges.baseKv || baseKv,
    };
  }

  if (Array.isArray(rawNodes)) {
    return { feederName, ...convertRowsToGraph(rawNodes, baseKv) };
  }

  throw new Error('JSON file does not contain recognizable nodes/buses or edges/branches.');
}

function parseXmlOrCim(text: string): { nodes: RawNodeInput[]; edges: RawEdgeInput[]; baseKv: number } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(text, 'application/xml');
  const edges: RawEdgeInput[] = [];
  const nodes: RawNodeInput[] = [];

  const allEls = Array.from(doc.querySelectorAll('*'));
  allEls.forEach((el, idx) => {
    const tag = el.localName.toLowerCase();
    const attrOrChild = (names: string[]): string | null => {
      for (const name of names) {
        const attr = el.getAttribute(name);
        if (attr) return attr;
        const child = Array.from(el.children).find((c) => c.localName.toLowerCase() === name.toLowerCase());
        if (child?.textContent) return child.textContent.trim();
      }
      return null;
    };

    if (/(branch|line|edge|segment|aclinesegment|link)/i.test(tag)) {
      const src = attrOrChild(['from', 'source', 'from_node', 'from_bus', 'bus1', 'start']);
      const tgt = attrOrChild(['to', 'target', 'to_node', 'to_bus', 'bus2', 'end']);
      if (src && tgt) {
        edges.push({
          id: attrOrChild(['id', 'name', 'branch_id', 'rdf:ID']) || `BR-${edges.length + 1}`,
          source: src,
          target: tgt,
          length_km: toFiniteNumber(attrOrChild(['length_km', 'length', 'km'])) ?? 0.5,
          r1_ohm: toFiniteNumber(attrOrChild(['r1', 'r1_ohm', 'r'])) ?? undefined,
          x1_ohm: toFiniteNumber(attrOrChild(['x1', 'x1_ohm', 'x'])) ?? undefined,
        });
      }
    } else if (/(bus|node|substation|load|connectivitynode)/i.test(tag)) {
      const id = attrOrChild(['id', 'name', 'bus_id', 'rdf:ID']) || `BUS-${idx + 1}`;
      nodes.push({
        id,
        label: attrOrChild(['label', 'name']) || id,
        node_type: tag.includes('substation') ? 'substation' : tag.includes('load') ? 'load' : undefined,
        voltage_kv: toFiniteNumber(attrOrChild(['voltage_kv', 'kv', 'baseVoltage'])) ?? undefined,
      });
    }
  });

  if (edges.length === 0 && nodes.length >= 2) {
    for (let i = 1; i < nodes.length; i++) {
      edges.push({
        id: `BR-${i}`,
        source: nodes[i - 1].id,
        target: nodes[i].id,
        length_km: 0.5,
      });
    }
  }

  return { nodes, edges, baseKv: 15.0 };
}

function parseFreeformText(text: string): { nodes: RawNodeInput[]; edges: RawEdgeInput[]; baseKv: number } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('//'));

  const edges: RawEdgeInput[] = [];
  const nodes: RawNodeInput[] = [];

  for (const line of lines) {
    // Support arrow / dash connections: "SUB -> BUS1 (1.2km)" or "A -- B"
    const arrowMatch = line.match(/^([A-Za-z0-9._-]+)\s*(?:->|=>|--|to)\s*([A-Za-z0-9._-]+)(.*)$/i);
    if (arrowMatch) {
      const [, src, tgt, rest] = arrowMatch;
      const lenMatch = rest.match(/([\d.]+)\s*km/i);
      edges.push({
        id: `BR-${edges.length + 1}`,
        source: src,
        target: tgt,
        length_km: lenMatch ? Number(lenMatch[1]) : 0.5,
      });
      continue;
    }
  }

  if (edges.length === 0) {
    // Treat single-token lines as sequential buses
    const busTokens = lines.filter((l) => l.length <= 60);
    busTokens.forEach((tok, idx) => {
      const id = tok.split(/\s+/)[0].replace(/[^A-Za-z0-9._-]/g, '') || `BUS-${idx + 1}`;
      nodes.push({ id, label: tok });
      if (idx > 0) {
        edges.push({
          id: `BR-${idx}`,
          source: nodes[idx - 1].id,
          target: id,
          length_km: 0.5,
        });
      }
    });
  }

  return { nodes, edges, baseKv: 15.0 };
}

export async function parseAnyNetworkFile(
  file: File,
  existingFeederIds: string[],
  parseViaBackend?: (file: File) => Promise<{ kind: string; sheets?: Record<string, Record<string, unknown>[]>; text?: string }>
): Promise<ParsedNetworkDraft> {
  if (file.size === 0) {
    throw new Error('The selected file is empty.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('File exceeds the 10 MB size limit.');
  }

  const lower = file.name.toLowerCase();
  const baseName = file.name.replace(/\.[^.]+$/, '');
  const feederId = slugifyFeederCode(baseName, existingFeederIds);

  // 1. Excel workbooks (.xlsx / .xls) via backend parser
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    if (!parseViaBackend) {
      throw new Error('Analytics server connection is required to parse Excel (.xlsx / .xls) workbooks.');
    }
    const res = await parseViaBackend(file);
    const sheetRows = res.sheets ? Object.values(res.sheets).flat() : [];
    if (sheetRows.length === 0) {
      throw new Error('No tabular rows found in the uploaded Excel file.');
    }
    const graph = convertRowsToGraph(sheetRows);
    return buildTopologyFromGraph({
      feederId,
      feederName: `${baseName} (${graph.baseKv} kV)`,
      modelSource: `Imported from ${file.name} (Excel)`,
      detectedFormat: 'Excel Workbook',
      rawNodes: graph.nodes,
      rawEdges: graph.edges,
      defaultVoltageKv: graph.baseKv,
    });
  }

  // Read file as text cleanly
  const text = await file.text();
  const trimmed = text.trim();

  // 2. JSON or GeoJSON
  if (lower.endsWith('.json') || lower.endsWith('.geojson') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const graph = parseJsonOrGeoJson(parsed);
      return buildTopologyFromGraph({
        feederId,
        feederName: graph.feederName || `${baseName} (${graph.baseKv} kV)`,
        modelSource: `Imported from ${file.name} (JSON)`,
        detectedFormat: trimmed.includes('"FeatureCollection"') ? 'GeoJSON Network' : 'JSON Topology',
        rawNodes: graph.nodes,
        rawEdges: graph.edges,
        defaultVoltageKv: graph.baseKv,
      });
    } catch (err) {
      if (lower.endsWith('.json') || lower.endsWith('.geojson')) {
        throw err instanceof Error ? err : new Error('Invalid JSON network file.');
      }
    }
  }

  // 3. OpenDSS (.dss or circuit commands)
  if (lower.endsWith('.dss') || /new\s+(?:circuit|line)\./i.test(trimmed)) {
    const dss = parseOpenDssText(trimmed);
    if (dss.edges.length > 0) {
      return buildTopologyFromGraph({
        feederId,
        feederName: dss.feederName ? `${dss.feederName} (${dss.baseKv} kV)` : `${baseName} (${dss.baseKv} kV)`,
        modelSource: `Imported from ${file.name} (OpenDSS)`,
        detectedFormat: 'OpenDSS Circuit Script',
        rawNodes: dss.nodes,
        rawEdges: dss.edges,
        defaultVoltageKv: dss.baseKv,
      });
    }
  }

  // 4. XML / CIM
  if (lower.endsWith('.xml') || lower.endsWith('.cim') || trimmed.startsWith('<')) {
    const xml = parseXmlOrCim(trimmed);
    if (xml.edges.length > 0) {
      return buildTopologyFromGraph({
        feederId,
        feederName: `${baseName} (${xml.baseKv} kV)`,
        modelSource: `Imported from ${file.name} (XML/CIM)`,
        detectedFormat: 'XML / CIM Grid Model',
        rawNodes: xml.nodes,
        rawEdges: xml.edges,
        defaultVoltageKv: xml.baseKv,
      });
    }
  }

  // 5. Delimited tables (.csv, .tsv, .txt)
  const delimitedRows = parseDelimitedText(trimmed);
  if (delimitedRows.length > 0) {
    const graph = convertRowsToGraph(delimitedRows);
    if (graph.edges.length > 0) {
      return buildTopologyFromGraph({
        feederId,
        feederName: `${baseName} (${graph.baseKv} kV)`,
        modelSource: `Imported from ${file.name} (Table)`,
        detectedFormat: 'CSV / Tabular Network',
        rawNodes: graph.nodes,
        rawEdges: graph.edges,
        defaultVoltageKv: graph.baseKv,
      });
    }
  }

  // 6. Fallback freeform text edge/bus extractor
  const free = parseFreeformText(trimmed);
  return buildTopologyFromGraph({
    feederId,
    feederName: `${baseName} (${free.baseKv} kV)`,
    modelSource: `Imported from ${file.name} (Text)`,
    detectedFormat: 'Text Topology List',
    rawNodes: free.nodes,
    rawEdges: free.edges,
    defaultVoltageKv: free.baseKv,
  });
}
