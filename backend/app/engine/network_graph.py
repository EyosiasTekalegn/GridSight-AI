import networkx as nx
from typing import Dict, List, Any, Optional


class GridNetworkGraph:
    def __init__(self):
        self.feeders: Dict[str, Dict[str, Any]] = {}
        self.graphs: Dict[str, nx.DiGraph] = {}
        self._build_models()

    def _build_models(self):
        # 1. IEEE 13-Node Test Feeder (Matches backend/circuits/IEEE13Nodeckt.dss)
        ieee13 = nx.DiGraph()
        ieee13_nodes = [
            ("SourceBus", "Source 115kV", "substation", 115.0, 60, 220),
            ("650", "Substation Bus 650", "substation", 4.16, 170, 220),
            ("RG60", "Regulator RG60", "regulator", 4.16, 260, 220),
            ("632", "Primary Bus 632", "junction", 4.16, 400, 220),
            ("633", "Bus 633", "bus", 4.16, 400, 110),
            ("634", "Load Bus 634 (480V)", "load", 0.48, 530, 110),
            ("645", "Lateral Bus 645", "bus", 4.16, 270, 110),
            ("646", "Lateral End 646", "load", 4.16, 150, 110),
            ("670", "Distributed Load 670", "bus", 4.16, 540, 220),
            ("671", "Main Hub 671", "junction", 4.16, 680, 220),
            ("680", "Feeder End 680", "load", 4.16, 830, 220),
            ("692", "Switch Bus 692", "bus", 4.16, 680, 340),
            ("675", "Load Center 675", "load", 4.16, 830, 340),
            ("684", "Lateral Junction 684", "bus", 4.16, 540, 340),
        ]
        for nid, label, ntype, kv, x, y in ieee13_nodes:
            ieee13.add_node(nid, label=label, node_type=ntype, feeder_id="IEEE-13", voltage_kv=kv, x=x, y=y)

        ieee13_edges = [
            ("L-Sub", "SourceBus", "650", 0.05, 0.02, 0.14, 3, "SubstationXfmr"),
            ("L-Reg", "650", "RG60", 0.02, 0.01, 0.02, 3, "Regulator"),
            ("L-650-632", "RG60", "632", 0.61, 0.13, 0.39, 3, "601"),
            ("L-632-633", "632", "633", 0.15, 0.07, 0.11, 3, "602"),
            ("L-633-634", "633", "634", 0.05, 0.03, 0.08, 3, "XFM1"),
            ("L-632-645", "632", "645", 0.15, 0.12, 0.13, 2, "603"),
            ("L-645-646", "645", "646", 0.09, 0.08, 0.08, 2, "603"),
            ("L-632-670", "632", "670", 0.20, 0.04, 0.13, 3, "601"),
            ("L-670-671", "670", "671", 0.41, 0.09, 0.26, 3, "601"),
            ("L-671-680", "671", "680", 0.30, 0.07, 0.19, 3, "601"),
            ("L-671-692", "671", "692", 0.03, 0.01, 0.02, 3, "601"),
            ("L-692-675", "692", "675", 0.15, 0.03, 0.10, 3, "601"),
            ("L-671-684", "671", "684", 0.09, 0.07, 0.08, 2, "603"),
        ]
        for eid, u, v, length_km, r1, x1, ph, lc in ieee13_edges:
            ieee13.add_edge(u, v, id=eid, feeder_id="IEEE-13", length_km=length_km, r1_ohm=r1, x1_ohm=x1, phases=ph, line_code=lc)

        self._annotate_cumulative(ieee13, "SourceBus")
        self.graphs["IEEE-13"] = ieee13
        self.feeders["IEEE-13"] = {
            "feeder_id": "IEEE-13",
            "feeder_name": "IEEE 13-Node Distribution Feeder (4.16 kV)",
            "model_source": "OpenDSS Standard IEEE Circuit",
            "is_demonstration_fixture": False,
            "source_node": "SourceBus",
        }

        # 2. EEU Reference Distribution Feeder F01 (Demonstration / Reference Fixture)
        eeu_f01 = nx.DiGraph()
        eeu_nodes = [
            ("AA-SUB-01", "Addis Central Sub 33/15kV", "substation", 33.0, 70, 220),
            ("AA-BUS-101", "Main Trunk Bus 101", "bus", 15.0, 210, 220),
            ("AA-BUS-102", "Trunk Junction 102", "junction", 15.0, 360, 220),
            ("AA-LAT-102A", "North Lateral 102A", "bus", 15.0, 360, 105),
            ("AA-LOAD-102B", "Commercial Load 102B", "load", 15.0, 520, 105),
            ("AA-BUS-103", "Trunk Section 103", "bus", 15.0, 520, 220),
            ("AA-BUS-104", "Industrial Tap 104", "junction", 15.0, 680, 220),
            ("AA-LAT-104A", "South Lateral 104A", "load", 15.0, 680, 335),
            ("AA-END-105", "Feeder Terminus 105", "load", 15.0, 830, 220),
        ]
        for nid, label, ntype, kv, x, y in eeu_nodes:
            eeu_f01.add_node(nid, label=label, node_type=ntype, feeder_id="EEU-AA-F01", voltage_kv=kv, x=x, y=y)

        eeu_edges = [
            ("AA-BR-01", "AA-SUB-01", "AA-BUS-101", 1.45, 0.29, 0.52, 3, "ACSR-95"),
            ("AA-BR-02", "AA-BUS-101", "AA-BUS-102", 1.80, 0.36, 0.65, 3, "ACSR-95"),
            ("AA-BR-02A", "AA-BUS-102", "AA-LAT-102A", 1.15, 0.32, 0.44, 3, "ACSR-50"),
            ("AA-BR-02B", "AA-LAT-102A", "AA-LOAD-102B", 0.95, 0.27, 0.36, 3, "ACSR-50"),
            ("AA-BR-03", "AA-BUS-102", "AA-BUS-103", 2.10, 0.42, 0.76, 3, "ACSR-95"),
            ("AA-BR-04", "AA-BUS-103", "AA-BUS-104", 1.65, 0.33, 0.59, 3, "ACSR-95"),
            ("AA-BR-04A", "AA-BUS-104", "AA-LAT-104A", 1.30, 0.36, 0.49, 3, "ACSR-50"),
            ("AA-BR-05", "AA-BUS-104", "AA-END-105", 1.90, 0.38, 0.68, 3, "ACSR-95"),
        ]
        for eid, u, v, length_km, r1, x1, ph, lc in eeu_edges:
            eeu_f01.add_edge(u, v, id=eid, feeder_id="EEU-AA-F01", length_km=length_km, r1_ohm=r1, x1_ohm=x1, phases=ph, line_code=lc)

        self._annotate_cumulative(eeu_f01, "AA-SUB-01")
        self.graphs["EEU-AA-F01"] = eeu_f01
        self.feeders["EEU-AA-F01"] = {
            "feeder_id": "EEU-AA-F01",
            "feeder_name": "EEU Reference Feeder F01 — Addis Central (15 kV)",
            "model_source": "EEU Addis Central Reference Topology",
            "is_demonstration_fixture": True,
            "source_node": "AA-SUB-01",
        }

    BUILT_IN_FEEDER_IDS = {"IEEE-13", "EEU-AA-F01"}

    def _annotate_cumulative(self, g: nx.DiGraph, source: str) -> None:
        if source not in g:
            return
        for nid in g.nodes:
            g.nodes[nid].setdefault("cumulative_distance_km", 0.0)
            g.nodes[nid].setdefault("cumulative_x1_ohm", 0.0)
        g.nodes[source]["cumulative_distance_km"] = 0.0
        g.nodes[source]["cumulative_x1_ohm"] = 0.0
        for u, v in nx.bfs_edges(g, source):
            edge_data = g.edges[u, v]
            g.nodes[v]["cumulative_distance_km"] = round(
                g.nodes[u]["cumulative_distance_km"] + float(edge_data.get("length_km", 0.0)), 3
            )
            g.nodes[v]["cumulative_x1_ohm"] = round(
                g.nodes[u]["cumulative_x1_ohm"] + float(edge_data.get("x1_ohm", 0.0)), 4
            )

    def register_custom_topology(self, topo: Dict[str, Any], owner_id: Optional[str] = None, is_admin: bool = False) -> Dict[str, Any]:
        feeder_id = str(topo.get("feeder_id") or "").strip()
        if not feeder_id or feeder_id in self.BUILT_IN_FEEDER_IDS:
            feeder_id = f"CUSTOM-{len([fid for fid in self.feeders if fid not in self.BUILT_IN_FEEDER_IDS]) + 1:02d}"

        existing = self.feeders.get(feeder_id)
        if existing and existing.get("owner_id") and owner_id and existing["owner_id"] != owner_id and not is_admin:
            raise PermissionError("You do not have permission to replace another user's custom network model.")

        raw_nodes = topo.get("nodes") or []
        raw_edges = topo.get("edges") or []
        if not raw_nodes or not raw_edges:
            raise ValueError("Custom network model must include at least one bus and one branch.")

        g = nx.DiGraph()
        for idx, n in enumerate(raw_nodes):
            nid = str(n.get("id") or f"BUS-{idx + 1}")
            g.add_node(
                nid,
                label=str(n.get("label") or nid),
                node_type=str(n.get("node_type") or ("substation" if idx == 0 else "bus")),
                feeder_id=feeder_id,
                voltage_kv=float(n.get("voltage_kv") or 15.0),
                x=float(n.get("x") if n.get("x") is not None else 70 + idx * 90),
                y=float(n.get("y") if n.get("y") is not None else 220),
                cumulative_distance_km=float(n.get("cumulative_distance_km") or 0.0),
                cumulative_x1_ohm=float(n.get("cumulative_x1_ohm") or 0.0),
            )

        for idx, e in enumerate(raw_edges):
            u = str(e.get("source") or "")
            v = str(e.get("target") or "")
            if not u or not v or u == v:
                continue
            if u not in g:
                g.add_node(u, label=u, node_type="bus", feeder_id=feeder_id, voltage_kv=15.0, x=120, y=220)
            if v not in g:
                g.add_node(v, label=v, node_type="bus", feeder_id=feeder_id, voltage_kv=15.0, x=240, y=220)
            length_km = max(0.01, float(e.get("length_km") or 0.5))
            r1 = float(e.get("r1_ohm") if e.get("r1_ohm") is not None else round(length_km * 0.22, 4))
            x1 = float(e.get("x1_ohm") if e.get("x1_ohm") is not None else round(length_km * 0.42, 4))
            g.add_edge(
                u,
                v,
                id=str(e.get("id") or f"BR-{idx + 1}"),
                feeder_id=feeder_id,
                length_km=round(length_km, 3),
                r1_ohm=round(r1, 5),
                x1_ohm=round(x1, 5),
                phases=int(e.get("phases") or 3),
                line_code=str(e.get("line_code") or "CUSTOM"),
            )

        if g.number_of_edges() == 0:
            raise ValueError("Custom network model contains no valid branch connections.")

        source_node = next(
            (nid for nid, d in g.nodes(data=True) if d.get("node_type") == "substation"),
            next((nid for nid in g.nodes if g.in_degree(nid) == 0), next(iter(g.nodes))),
        )
        self._annotate_cumulative(g, source_node)

        self.graphs[feeder_id] = g
        self.feeders[feeder_id] = {
            "feeder_id": feeder_id,
            "feeder_name": str(topo.get("feeder_name") or f"Custom Feeder ({feeder_id})"),
            "model_source": str(topo.get("model_source") or "Custom Uploaded Network Model"),
            "is_demonstration_fixture": False,
            "source_node": source_node,
            "owner_id": owner_id or (existing.get("owner_id") if existing else None),
        }
        return self.get_topology(feeder_id)  # type: ignore

    def delete_custom_feeder(self, feeder_id: str, actor_id: Optional[str] = None, is_admin: bool = False) -> bool:
        if feeder_id in self.BUILT_IN_FEEDER_IDS:
            raise ValueError(f"Built-in feeder '{feeder_id}' cannot be deleted.")
        existing = self.feeders.get(feeder_id)
        if existing and existing.get("owner_id") and actor_id and existing["owner_id"] != actor_id and not is_admin:
            raise PermissionError("You can only delete custom network models that belong to your account.")
        existed = feeder_id in self.feeders or feeder_id in self.graphs
        self.feeders.pop(feeder_id, None)
        self.graphs.pop(feeder_id, None)
        return existed

    def list_feeders(self, user_id: Optional[str] = None, is_admin: bool = False) -> List[Dict[str, Any]]:
        res = []
        for fid, info in self.feeders.items():
            owner_id = info.get("owner_id")
            if fid not in self.BUILT_IN_FEEDER_IDS and owner_id and user_id and owner_id != user_id and not is_admin:
                continue
            g = self.graphs[fid]
            total_km = round(sum(d["length_km"] for _, _, d in g.edges(data=True)), 2)
            item = {k: v for k, v in info.items() if k != "owner_id"}
            res.append({
                **item,
                "node_count": g.number_of_nodes(),
                "branch_count": g.number_of_edges(),
                "total_length_km": total_km,
            })
        return res

    def get_topology(self, feeder_id: str) -> Optional[Dict[str, Any]]:
        if feeder_id not in self.graphs:
            return None
        g = self.graphs[feeder_id]
        meta = self.feeders[feeder_id]
        nodes = [
            {
                "id": nid,
                "label": data.get("label", nid),
                "node_type": data.get("node_type", "bus"),
                "feeder_id": feeder_id,
                "voltage_kv": data.get("voltage_kv", 15.0),
                "x": data.get("x", 0),
                "y": data.get("y", 0),
                "cumulative_distance_km": data.get("cumulative_distance_km", 0.0),
                "cumulative_x1_ohm": data.get("cumulative_x1_ohm", 0.0),
                "metadata": {"in_degree": g.in_degree(nid), "out_degree": g.out_degree(nid)},
            }
            for nid, data in g.nodes(data=True)
        ]
        edges = [
            {
                "id": data["id"],
                "source": u,
                "target": v,
                "feeder_id": feeder_id,
                "length_km": data["length_km"],
                "r1_ohm": data["r1_ohm"],
                "x1_ohm": data["x1_ohm"],
                "phases": data["phases"],
                "line_code": data["line_code"],
            }
            for u, v, data in g.edges(data=True)
        ]
        return {
            "feeder_id": feeder_id,
            "feeder_name": meta["feeder_name"],
            "model_source": meta["model_source"],
            "is_demonstration_fixture": meta["is_demonstration_fixture"],
            "nodes": nodes,
            "edges": edges,
            "summary": {
                "node_count": len(nodes),
                "edge_count": len(edges),
                "total_length_km": round(sum(e["length_km"] for e in edges), 2),
                "is_tree": nx.is_tree(g.to_undirected()),
            },
        }

    def trace_path(self, feeder_id: str, target_node: str) -> List[str]:
        if feeder_id not in self.graphs:
            return []
        g = self.graphs[feeder_id]
        src = self.feeders[feeder_id]["source_node"]
        try:
            return nx.shortest_path(g, source=src, target=target_node)
        except Exception:
            return []


grid_graph = GridNetworkGraph()

