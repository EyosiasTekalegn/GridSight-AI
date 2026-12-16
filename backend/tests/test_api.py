import os
import sys
from fastapi.testclient import TestClient

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app.main import app  # noqa: E402
from app.engine.network_graph import grid_graph  # noqa: E402
from app.engine.opendss_sim import run_opendss_fault_simulation  # noqa: E402

client = TestClient(app)


def test_health_endpoint():
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "healthy"
    assert "opendss" in body


def test_feeders_and_topology():
    res = client.get("/api/feeders")
    assert res.status_code == 200
    feeders = res.json()["feeders"]
    assert len(feeders) >= 2

    topo_res = client.get("/api/topology/IEEE-13")
    assert topo_res.status_code == 200
    topo = topo_res.json()
    assert topo["feeder_id"] == "IEEE-13"
    assert len(topo["nodes"]) > 5
    assert len(topo["edges"]) > 5


def test_networkx_path_tracing():
    path = grid_graph.trace_path("IEEE-13", "675")
    assert path[0] == "SourceBus"
    assert path[-1] == "675"


def test_fault_analysis_endpoint():
    payload = {
        "feeder_id": "IEEE-13",
        "nominal_kv": 4.16,
        "voltage_a": 85.0,
        "voltage_b": 230.0,
        "voltage_c": 230.0,
        "current_a": 480.0,
        "current_b": 15.0,
        "current_c": 15.0,
        "run_opendss_verification": False,
    }
    res = client.post("/api/fault/analyze", json=payload)
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["fault_detected"] is True
    assert "A-G" in data["fault_type"]
    assert len(data["candidates"]) > 0


def test_opendss_simulation_handles_environment_honestly():
    res = run_opendss_fault_simulation(fault_bus="671", fault_type="SLG_A", fault_resistance_ohm=5.0)
    assert "engine_available" in res
    if res["engine_available"]:
        assert res["converged"] is True
        assert len(res["bus_voltages"]) > 0
    else:
        assert res["error"] is not None
