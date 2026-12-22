import io
import os
import sys
import time
from typing import Dict
from unittest.mock import patch

import jwt
from fastapi.testclient import TestClient

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app.core.config import settings  # noqa: E402
from app.core.security import DEFAULT_ENGINEER_PERMISSIONS  # noqa: E402
from app.database.memory_store import memory_store  # noqa: E402
from app.engine.network_graph import grid_graph  # noqa: E402
from app.engine.opendss_sim import run_opendss_fault_simulation  # noqa: E402
from app.main import app  # noqa: E402

client = TestClient(app)

TEST_JWT_SECRET = "gridsight-test-only-hs256-signing-secret-32bytes"


def _make_jwt(
    sub: str,
    email: str,
    exp_offset: int = 3600,
    secret: str = TEST_JWT_SECRET,
) -> str:
    now = int(time.time())
    payload = {
        "sub": sub,
        "email": email,
        "aud": "authenticated",
        "exp": now + exp_offset,
        "iat": now,
    }
    return jwt.encode(payload, secret, algorithm="HS256")


def _auth_header(token: str) -> Dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _mock_profile_loader(user_roles: Dict[str, str], custom_perms: Dict[str, Dict[str, bool]] | None = None):
    custom_perms = custom_perms or {}

    def _loader(user_id: str, _token: str):
        role = user_roles.get(user_id, "engineer")
        perms = dict(DEFAULT_ENGINEER_PERMISSIONS)
        if role == "admin":
            perms["manage_users_permissions"] = True
            perms["delete_fault_events"] = True
        else:
            perms["manage_users_permissions"] = False
        if user_id in custom_perms:
            perms.update(custom_perms[user_id])
            if role != "admin":
                perms["manage_users_permissions"] = False
        return role, f"User {user_id}", f"{user_id}@eeu.test", perms

    return _loader


def test_health_endpoint_is_public():
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "healthy"
    assert "opendss" in body
    assert "supabase_secret_configured" not in body


def test_unauthenticated_requests_return_401():
    protected_calls = [
        ("GET", "/api/engine/status"),
        ("GET", "/api/feeders"),
        ("GET", "/api/topology/IEEE-13"),
        ("GET", "/api/events"),
        ("GET", "/api/data-sources"),
        ("GET", "/api/reports"),
        ("GET", "/api/users"),
        ("GET", "/api/audit-logs"),
        ("POST", "/api/fault/analyze"),
        ("POST", "/api/fault/jobs"),
        ("POST", "/api/simulation/opendss"),
    ]
    for method, path in protected_calls:
        res = client.request(method, path)
        assert res.status_code == 401, f"Expected 401 for {method} {path}, got {res.status_code}"


def test_invalid_and_expired_tokens_return_401():
    with patch.object(settings, "SUPABASE_JWT_SECRET", TEST_JWT_SECRET):
        expired = _make_jwt("user-a", "a@eeu.test", exp_offset=-60)
        bad_sig = _make_jwt("user-a", "a@eeu.test", secret="wrong-signing-secret-with-32bytes!")

        for tok in ("not-a-jwt", expired, bad_sig):
            res = client.get("/api/feeders", headers=_auth_header(tok))
            assert res.status_code == 401


def test_non_admin_blocked_from_admin_routes_and_permission_denied():
    roles = {"user-eng": "engineer", "user-ro": "engineer", "user-admin": "admin"}
    perms = {
        "user-ro": {"run_fault_analysis": False, "manage_users_permissions": True},
    }
    with (
        patch.object(settings, "SUPABASE_JWT_SECRET", TEST_JWT_SECRET),
        patch("app.core.security._load_user_profile_and_permissions", side_effect=_mock_profile_loader(roles, perms)),
    ):
        eng_tok = _make_jwt("user-eng", "eng@eeu.test")
        ro_tok = _make_jwt("user-ro", "ro@eeu.test")
        admin_tok = _make_jwt("user-admin", "admin@eeu.test")

        # Engineer cannot call admin endpoints even if a DB flag claimed manage_users_permissions=True
        assert client.get("/api/users", headers=_auth_header(eng_tok)).status_code == 403
        assert client.get("/api/users", headers=_auth_header(ro_tok)).status_code == 403
        assert (
            client.post(
                "/api/users",
                headers=_auth_header(eng_tok),
                json={"full_name": "Test User", "email": "t@eeu.test", "password": "Password123!"},
            ).status_code
            == 403
        )
        assert (
            client.put(
                "/api/users/user-eng/permissions",
                headers=_auth_header(eng_tok),
                json={"permissions": {"manage_users_permissions": True}},
            ).status_code
            == 403
        )

        # User without run_fault_analysis gets 403
        res_ro = client.post(
            "/api/fault/analyze",
            headers=_auth_header(ro_tok),
            json={"feeder_id": "IEEE-13", "nominal_kv": 4.16, "voltage_a": 85, "current_a": 480},
        )
        assert res_ro.status_code == 403

        # Admin is authorized through require_admin (returns 503 if Supabase admin key absent in test env, not 401/403)
        res_admin = client.get("/api/users", headers=_auth_header(admin_tok))
        assert res_admin.status_code in (200, 503)


def test_ownership_protection_across_events_and_custom_feeders():
    roles = {"user-a": "engineer", "user-b": "engineer", "user-admin": "admin"}
    with (
        patch.object(settings, "SUPABASE_JWT_SECRET", TEST_JWT_SECRET),
        patch("app.core.security._load_user_profile_and_permissions", side_effect=_mock_profile_loader(roles)),
    ):
        tok_a = _make_jwt("user-a", "a@eeu.test")
        tok_b = _make_jwt("user-b", "b@eeu.test")
        tok_admin = _make_jwt("user-admin", "admin@eeu.test")

        # User A runs an analysis
        res_a = client.post(
            "/api/fault/analyze",
            headers=_auth_header(tok_a),
            json={
                "feeder_id": "IEEE-13",
                "nominal_kv": 4.16,
                "voltage_a": 85.0,
                "voltage_b": 230.0,
                "voltage_c": 230.0,
                "current_a": 480.0,
                "current_b": 15.0,
                "current_c": 15.0,
                "run_opendss_verification": False,
            },
        )
        assert res_a.status_code == 200
        analysis_id = res_a.json()["data"]["analysis_id"]

        # User B cannot update User A's event
        res_b_patch = client.patch(
            f"/api/events/{analysis_id}",
            headers=_auth_header(tok_b),
            json={"fault_type": "Tampered"},
        )
        assert res_b_patch.status_code == 403

        # User A registers a custom feeder; User B cannot read or delete it; Admin or A can delete it
        custom_topo = {
            "feeder_id": "CUSTOM-OWNERSHIP-1",
            "feeder_name": "Ownership Test Feeder",
            "nodes": [
                {"id": "SUB", "label": "Substation", "node_type": "substation", "voltage_kv": 15.0, "x": 80, "y": 200},
                {"id": "B1", "label": "Bus 1", "node_type": "bus", "voltage_kv": 15.0, "x": 240, "y": 200},
            ],
            "edges": [
                {"id": "L1", "source": "SUB", "target": "B1", "length_km": 1.2, "r1_ohm": 0.3, "x1_ohm": 0.5, "phases": 3, "line_code": "T1"},
            ],
        }
        assert client.post("/api/feeders/custom", headers=_auth_header(tok_a), json=custom_topo).status_code == 200
        assert client.get("/api/topology/CUSTOM-OWNERSHIP-1", headers=_auth_header(tok_b)).status_code == 403
        assert client.delete("/api/feeders/custom/CUSTOM-OWNERSHIP-1", headers=_auth_header(tok_b)).status_code == 403
        assert client.delete("/api/feeders/custom/CUSTOM-OWNERSHIP-1", headers=_auth_header(tok_a)).status_code == 200

        # Cleanup memory store event using admin
        assert client.delete(f"/api/events/{analysis_id}", headers=_auth_header(tok_admin)).status_code == 200
        memory_store.events = [e for e in memory_store.events if e.get("analysis_id") != analysis_id]


def test_upload_validation_rejects_executables_binary_and_bad_headers():
    roles = {"user-eng": "engineer"}
    with (
        patch.object(settings, "SUPABASE_JWT_SECRET", TEST_JWT_SECRET),
        patch("app.core.security._load_user_profile_and_permissions", side_effect=_mock_profile_loader(roles)),
    ):
        tok = _make_jwt("user-eng", "eng@eeu.test")

        # Disallowed extension
        res_exe = client.post(
            "/api/fault/upload",
            headers=_auth_header(tok),
            files={"file": ("malware.exe", io.BytesIO(b"MZ\x90\x00"), "application/octet-stream")},
        )
        assert res_exe.status_code == 400

        # Spoofed CSV containing MZ binary header
        res_spoof = client.post(
            "/api/fault/upload",
            headers=_auth_header(tok),
            files={"file": ("spoof.csv", io.BytesIO(b"MZ\x90\x00fake"), "text/csv")},
        )
        assert res_spoof.status_code == 400

        # Spoofed .xlsx without PKZIP signature
        res_bad_xlsx = client.post(
            "/api/fault/upload",
            headers=_auth_header(tok),
            files={"file": ("bad.xlsx", io.BytesIO(b"not-a-zip-file"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        assert res_bad_xlsx.status_code == 400

        # Disallowed HTML script payload
        res_html = client.post(
            "/api/fault/upload",
            headers=_auth_header(tok),
            files={"file": ("payload.html", io.BytesIO(b"<script>alert(1)</script>"), "text/html")},
        )
        assert res_html.status_code == 400

        # Valid CSV succeeds
        csv_bytes = (
            "time_ms,Va,Vb,Vc,Ia,Ib,Ic\n"
            + "\n".join(f"{i * 1.25},85,-115,-115,480,-10,-10" for i in range(16))
        ).encode("utf-8")
        res_ok = client.post(
            "/api/fault/upload",
            headers=_auth_header(tok),
            files={"file": ("wave.csv", io.BytesIO(csv_bytes), "text/csv")},
            data={"feeder_id": "IEEE-13", "sampling_rate_hz": "800"},
        )
        assert res_ok.status_code == 200
        assert res_ok.json()["rows_parsed"] == 16

        # Valid JSON array of measurement records succeeds
        json_payload = (
            "[" + ",".join(
                f'{{"time_ms":{i * 1.25},"Va":85,"Vb":-115,"Vc":-115,"Ia":480,"Ib":-10,"Ic":-10}}'
                for i in range(16)
            ) + "]"
        ).encode("utf-8")
        res_json = client.post(
            "/api/fault/upload",
            headers=_auth_header(tok),
            files={"file": ("recorder.json", io.BytesIO(json_payload), "application/json")},
            data={"feeder_id": "IEEE-13", "sampling_rate_hz": "800"},
        )
        assert res_json.status_code == 200
        assert res_json.json()["rows_parsed"] == 16
        assert res_json.json()["file_type"] == "JSON"

        # Semicolon-delimited TXT with comments and aliases succeeds
        txt_payload = (
            "# Substation Fault Recorder Export\n"
            "time_ms;voltage_a;voltage_b;voltage_c;current_a;current_b;current_c\n"
            + "\n".join(f"{i * 1.25};85;-115;-115;480;-10;-10" for i in range(16))
        ).encode("utf-8")
        res_txt = client.post(
            "/api/fault/upload",
            headers=_auth_header(tok),
            files={"file": ("event.txt", io.BytesIO(txt_payload), "text/plain")},
            data={"feeder_id": "IEEE-13", "sampling_rate_hz": "800"},
        )
        assert res_txt.status_code == 200
        assert res_txt.json()["rows_parsed"] == 16
        assert res_txt.json()["file_type"] == "TXT"

        # Headerless 8-column COMTRADE ASCII (.dat) succeeds
        dat_payload = "\n".join(
            f"{i + 1},{i * 1250},85,-115,-115,480,-10,-10" for i in range(16)
        ).encode("utf-8")
        res_dat = client.post(
            "/api/fault/upload",
            headers=_auth_header(tok),
            files={"file": ("comtrade.dat", io.BytesIO(dat_payload), "application/octet-stream")},
            data={"feeder_id": "IEEE-13", "sampling_rate_hz": "800"},
        )
        assert res_dat.status_code == 200
        assert res_dat.json()["rows_parsed"] == 16
        assert res_dat.json()["file_type"] == "DAT"

        # Valid XML measurement file succeeds
        xml_rows = "".join(
            f'<sample time_ms="{i * 1.25}" va="85" vb="-115" vc="-115" ia="480" ib="-10" ic="-10" />'
            for i in range(16)
        )
        xml_payload = f"<measurements>{xml_rows}</measurements>".encode("utf-8")
        res_xml = client.post(
            "/api/fault/upload",
            headers=_auth_header(tok),
            files={"file": ("relay.xml", io.BytesIO(xml_payload), "application/xml")},
            data={"feeder_id": "IEEE-13", "sampling_rate_hz": "800"},
        )
        assert res_xml.status_code == 200
        assert res_xml.json()["rows_parsed"] == 16
        assert res_xml.json()["file_type"] == "XML"

        # Clean up uploaded fault events created in memory store
        for res_item in (res_ok, res_json, res_txt, res_dat, res_xml):
            aid = res_item.json()["data"]["analysis_id"]
            memory_store.events = [e for e in memory_store.events if e.get("analysis_id") != aid]
            memory_store.reports = [r for r in memory_store.reports if r.get("analysis_id") != aid]


def test_cors_blocks_unapproved_origins():
    res_bad = client.options(
        "/api/health",
        headers={"Origin": "https://untrusted-attacker.vercel.app", "Access-Control-Request-Method": "GET"},
    )
    assert res_bad.headers.get("access-control-allow-origin") is None

    res_good = client.options(
        "/api/health",
        headers={"Origin": "https://gridsight-ai.vercel.app", "Access-Control-Request-Method": "GET"},
    )
    assert res_good.headers.get("access-control-allow-origin") == "https://gridsight-ai.vercel.app"

    res_preview = client.options(
        "/api/health",
        headers={"Origin": "https://gridsight-ai-git-main-team.vercel.app", "Access-Control-Request-Method": "GET"},
    )
    assert res_preview.headers.get("access-control-allow-origin") == "https://gridsight-ai-git-main-team.vercel.app"


def test_networkx_path_tracing_and_opendss_honest_status():
    path = grid_graph.trace_path("IEEE-13", "675")
    assert path[0] == "SourceBus"
    assert path[-1] == "675"

    res = run_opendss_fault_simulation(fault_bus="671", fault_type="SLG_A", fault_resistance_ohm=5.0)
    assert "engine_available" in res
    assert res["engine_available"] is True
    assert res["converged"] is True
    assert len(res["bus_voltages"]) > 0


def test_full_fault_analyze_pipeline_with_live_opendss():
    roles = {"user-eng": "engineer"}
    with (
        patch.object(settings, "SUPABASE_JWT_SECRET", TEST_JWT_SECRET),
        patch("app.core.security._load_user_profile_and_permissions", side_effect=_mock_profile_loader(roles)),
    ):
        tok = _make_jwt("user-eng", "eng@eeu.test")
        res = client.post(
            "/api/fault/analyze",
            headers=_auth_header(tok),
            json={
                "feeder_id": "IEEE-13",
                "nominal_kv": 4.16,
                "fault_resistance_ohm": 5.0,
                "voltage_a": 85.0,
                "voltage_b": 230.0,
                "voltage_c": 230.0,
                "current_a": 480.0,
                "current_b": 15.0,
                "current_c": 15.0,
                "run_opendss_verification": True,
            },
        )
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["fault_detected"] is True
        dss = data["opendss_comparison"]
        assert dss["engine_available"] is True
        assert len(dss.get("candidate_simulations") or []) >= 1
        assert dss.get("best_opendss_branch") is not None
        memory_store.events = [e for e in memory_store.events if e.get("analysis_id") != data["analysis_id"]]


def test_modern_supabase_secret_and_publishable_key_headers():
    import backend.app.integrations.supabase_client as sc_mod
    from app.integrations.supabase_client import (
        _admin_rest_headers,
        _rest_headers,
        _user_rest_headers,
        get_supabase_admin_client,
    )

    with (
        patch.object(settings, "SUPABASE_URL", "https://example.supabase.co"),
        patch.object(settings, "SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test_key"),
        patch.object(settings, "SUPABASE_SECRET_KEY", "sb_secret_test_key"),
        patch.object(sc_mod, "_cached_admin_client", None),
    ):
        admin_hdrs = _admin_rest_headers()
        assert admin_hdrs is not None
        assert admin_hdrs["apikey"] == "sb_secret_test_key"
        assert "Authorization" not in admin_hdrs

        user_hdrs = _user_rest_headers("user-jwt-token")
        assert user_hdrs is not None
        assert user_hdrs["apikey"] == "sb_publishable_test_key"
        assert user_hdrs["Authorization"] == "Bearer user-jwt-token"
        assert "sb_secret_" not in user_hdrs["Authorization"]

        # _rest_headers with user token always picks user RLS headers, never admin secret
        resolved = _rest_headers("user-jwt-token")
        assert resolved["apikey"] == "sb_publishable_test_key"
        assert resolved["Authorization"] == "Bearer user-jwt-token"

        # Verify SDK admin client explicitly passes auto_refresh_token=False and persist_session=False
        captured = {}

        def _fake_create_client(url, key, options=None):
            captured["url"] = url
            captured["key"] = key
            captured["options"] = options
            return object()

        with patch("supabase.create_client", side_effect=_fake_create_client):
            get_supabase_admin_client()

        assert captured["key"] == "sb_secret_test_key"
        assert captured["options"].auto_refresh_token is False
        assert captured["options"].persist_session is False


def test_idempotent_fault_job_and_worker_mode_queueing():
    roles = {"user-eng": "engineer"}
    base_payload = {
        "feeder_id": "IEEE-13",
        "nominal_kv": 4.16,
        "fault_resistance_ohm": 5.0,
        "voltage_a": 85.0,
        "voltage_b": 230.0,
        "voltage_c": 230.0,
        "current_a": 480.0,
        "current_b": 15.0,
        "current_c": 15.0,
        "run_opendss_verification": False,
    }
    with (
        patch.object(settings, "SUPABASE_JWT_SECRET", TEST_JWT_SECRET),
        patch("app.core.security._load_user_profile_and_permissions", side_effect=_mock_profile_loader(roles)),
        patch.object(settings, "JOB_WORKER_MODE", "worker"),
        patch.object(settings, "SUPABASE_URL", "https://example.supabase.co"),
        patch.object(settings, "SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test_key"),
        patch("app.services.job_manager.find_job_by_idempotency_key_db", return_value=None),
        patch("app.services.job_manager.persist_analysis_job", return_value=True),
    ):
        tok = _make_jwt("user-eng", "eng@eeu.test")
        headers = {**_auth_header(tok), "Idempotency-Key": "idem-worker-001"}
        res1 = client.post("/api/fault/jobs", headers=headers, json=base_payload)
        assert res1.status_code == 200
        body1 = res1.json()
        assert body1["execution_mode"] == "worker"
        assert body1["deduplicated"] is False
        job_id = body1["job_id"]

        # Worker mode leaves it queued without inline execution
        assert memory_store.jobs[job_id]["status"] == "queued"

        # Repeating same Idempotency-Key returns same job_id cleanly
        res2 = client.post("/api/fault/jobs", headers=headers, json=base_payload)
        assert res2.status_code == 200
        body2 = res2.json()
        assert body2["job_id"] == job_id
        assert body2["deduplicated"] is True

        memory_store.jobs.pop(job_id, None)


def test_worker_job_execution_retry_and_failure():
    from app.services.job_manager import execute_claimed_db_job

    updates = []

    def _capture_update(job_id, job_state, **kwargs):
        updates.append((job_id, job_state["status"], job_state.get("error"), kwargs.get("allow_admin_fallback")))

    valid_row = {
        "job_code": "JOB-WRK-1",
        "created_by": "user-eng",
        "attempts": 1,
        "max_attempts": 3,
        "request_payload": {
            "feeder_id": "IEEE-13",
            "nominal_kv": 4.16,
            "fault_resistance_ohm": 5.0,
            "voltage_a": 85.0,
            "voltage_b": 230.0,
            "voltage_c": 230.0,
            "current_a": 480.0,
            "current_b": 15.0,
            "current_c": 15.0,
            "run_opendss_verification": False,
        },
    }
    with patch("app.services.job_manager.update_analysis_job", side_effect=_capture_update):
        execute_claimed_db_job(valid_row, worker_id="worker-test-1")

    assert any(st == "completed" and admin_fb is True for _, st, _, admin_fb in updates)
    # Clean up event created in memory store by worker execution
    memory_store.events = [e for e in memory_store.events if e.get("created_by") != "user-eng"]

    # Transient failure on attempt 1 re-queues; final failure on attempt 3 marks failed
    updates.clear()
    with (
        patch("app.services.job_manager.update_analysis_job", side_effect=_capture_update),
        patch("app.services.job_manager.execute_fault_analysis_pipeline", side_effect=RuntimeError("Transient DB timeout")),
    ):
        execute_claimed_db_job(valid_row, worker_id="worker-test-1")
        assert updates[-1][1] == "queued"

        exhausted_row = {**valid_row, "job_code": "JOB-WRK-2", "attempts": 3}
        execute_claimed_db_job(exhausted_row, worker_id="worker-test-1")
        assert updates[-1][1] == "failed"


def test_migration_004_security_and_bootstrap_definitions():
    mig_path = os.path.abspath(
        os.path.join(BACKEND_DIR, "..", "supabase", "migrations", "004_bootstrap_persistent_worker_storage.sql")
    )
    assert os.path.exists(mig_path)
    sql = open(mig_path, encoding="utf-8").read()
    assert "CREATE OR REPLACE FUNCTION public.bootstrap_first_admin" in sql
    assert "REVOKE ALL ON FUNCTION public.bootstrap_first_admin(UUID) FROM PUBLIC, anon, authenticated;" in sql
    assert "trg_prevent_profile_role_escalation" not in sql or "prevent_profile_role_escalation" in sql
    assert "ALTER TABLE public.profiles ENABLE TRIGGER trg_prevent_profile_role_escalation;" in sql
    assert "CREATE OR REPLACE FUNCTION public.claim_next_analysis_job" in sql
    assert "FOR UPDATE SKIP LOCKED" in sql
    assert "measurement-uploads" in sql


def test_dynamic_custom_network_opendss_simulation_and_persistence():
    roles = {"user-eng": "engineer", "user-other": "engineer"}
    custom_topo = {
        "feeder_id": "CUSTOM-DYN-SIM",
        "feeder_name": "Dynamic Custom Microgrid",
        "nodes": [
            {"id": "SUB-1", "label": "Substation", "node_type": "substation", "voltage_kv": 33.0, "x": 60, "y": 200},
            {"id": "BUS-A", "label": "Primary Bus A", "node_type": "bus", "voltage_kv": 15.0, "x": 200, "y": 200},
            {"id": "BUS-B", "label": "Lateral Bus B", "node_type": "load", "voltage_kv": 15.0, "x": 360, "y": 200},
        ],
        "edges": [
            {"id": "L-SUB-A", "source": "SUB-1", "target": "BUS-A", "length_km": 1.2, "r1_ohm": 0.28, "x1_ohm": 0.52, "phases": 3, "line_code": "T1"},
            {"id": "L-A-B", "source": "BUS-A", "target": "BUS-B", "length_km": 1.8, "r1_ohm": 0.41, "x1_ohm": 0.76, "phases": 3, "line_code": "T1"},
        ],
    }
    with (
        patch.object(settings, "SUPABASE_JWT_SECRET", TEST_JWT_SECRET),
        patch("app.core.security._load_user_profile_and_permissions", side_effect=_mock_profile_loader(roles)),
    ):
        tok = _make_jwt("user-eng", "eng@eeu.test")
        tok_other = _make_jwt("user-other", "other@eeu.test")

        # 1. Dynamic Power Flow Sim on custom feeder (including 33/15 kV step-down + DLG fault)
        sim_res = client.post(
            "/api/simulation/opendss",
            headers=_auth_header(tok),
            json={
                "feeder_id": "CUSTOM-DYN-SIM",
                "fault_bus": "BUS-B",
                "fault_type": "DLG_BC",
                "fault_resistance_ohm": 2.5,
                "measurement_bus": "BUS-A",
                "custom_topology": custom_topo,
            },
        )
        assert sim_res.status_code == 200
        sim_body = sim_res.json()
        assert sim_body["engine_available"] is True
        assert sim_body["converged"] is True
        assert sim_body["feeder_id"] == "CUSTOM-DYN-SIM"
        assert sim_body["measurement_bus"] == "BUS-A"
        assert sim_body["simulation_id"].startswith("SIM-")
        assert len(sim_body["bus_voltages"]) == 3

        # 2. User owns saved simulation; other engineer cannot see it via GET /api/simulation/opendss
        list_own = client.get("/api/simulation/opendss", headers=_auth_header(tok))
        assert list_own.status_code == 200
        assert any(s["simulation_id"] == sim_body["simulation_id"] for s in list_own.json()["simulations"])

        list_other = client.get("/api/simulation/opendss", headers=_auth_header(tok_other))
        assert list_other.status_code == 200
        assert not any(s["simulation_id"] == sim_body["simulation_id"] for s in list_other.json()["simulations"])

        # 3. Phasor fault analysis on custom feeder also runs live OpenDSS verification dynamically
        ana_res = client.post(
            "/api/fault/analyze",
            headers=_auth_header(tok),
            json={
                "feeder_id": "CUSTOM-DYN-SIM",
                "nominal_kv": 15.0,
                "fault_resistance_ohm": 5.0,
                "voltage_a": 95.0,
                "voltage_b": 230.0,
                "voltage_c": 230.0,
                "current_a": 520.0,
                "current_b": 15.0,
                "current_c": 15.0,
                "run_opendss_verification": True,
                "custom_topology": custom_topo,
            },
        )
        assert ana_res.status_code == 200
        ana_data = ana_res.json()["data"]
        assert ana_data["opendss_comparison"] is not None
        assert ana_data["opendss_comparison"]["engine_available"] is True
        assert len(ana_data["opendss_comparison"].get("candidate_simulations") or []) >= 1

        # Cleanup memory store
        memory_store.simulations = [s for s in memory_store.simulations if s.get("simulation_id") != sim_body["simulation_id"]]
        memory_store.events = [e for e in memory_store.events if e.get("analysis_id") != ana_data["analysis_id"]]
        memory_store.reports = [r for r in memory_store.reports if r.get("analysis_id") != ana_data["analysis_id"]]

    mig5_path = os.path.abspath(
        os.path.join(BACKEND_DIR, "..", "supabase", "migrations", "005_opendss_simulations_persistence.sql")
    )
    assert os.path.exists(mig5_path)
    sql5 = open(mig5_path, encoding="utf-8").read()
    assert "CREATE TABLE IF NOT EXISTS public.opendss_simulations" in sql5
    assert "ENABLE ROW LEVEL SECURITY" in sql5


def test_supabase_json_safe_and_format_fault_row_resilience():
    import math
    import numpy as np
    from app.integrations.supabase_client import _format_fault_row, _json_safe

    payload = {
        "scalar": np.float64(12.5),
        "nan_val": float("nan"),
        "inf_val": np.float64(math.inf),
        "arr": np.array([1.0, float("nan"), 3.0]),
    }
    clean = _json_safe(payload)
    assert clean["scalar"] == 12.5
    assert clean["nan_val"] is None
    assert clean["inf_val"] is None
    assert clean["arr"] == [1.0, None, 3.0]

    formatted = _format_fault_row(
        {
            "analysis_code": "FLT-NULL001",
            "feeder_code": None,
            "fault_detected": True,
            "fault_type": None,
            "suspected_branch": None,
            "estimated_distance_km": "NaN",
            "electrical_evidence": {"v_rms": [85.0, float("nan"), "bad"], "i_rms": None},
            "candidates": None,
            "duration_ms": None,
            "data_origin": None,
            "created_at": None,
        }
    )
    assert formatted["analysis_id"] == "FLT-NULL001"
    assert formatted["feeder_id"] == "IEEE-13"
    assert formatted["fault_type"] == "Unknown Event"
    assert formatted["suspected_branch"] == "—"
    assert formatted["estimated_distance_km"] is None
    assert formatted["electrical_evidence"]["v_rms"] == [85.0]
    assert formatted["electrical_evidence"]["i_rms"] == []
    assert formatted["candidates"] == []
    assert formatted["duration_ms"] == 0


def test_module_endpoints_merge_empty_db_with_owner_memory_store():
    roles = {"user-a": "engineer", "user-b": "engineer"}
    event_a = {
        "analysis_id": "FLT-MRG-A1",
        "feeder_id": "IEEE-13",
        "fault_detected": True,
        "fault_type": "Single Line-to-Ground (A-G)",
        "suspected_branch": "L-Sub",
        "estimated_distance_km": 0.033,
        "created_by": "user-a",
        "created_at": "2026-12-18T12:00:00Z",
    }
    report_a = {
        "report_id": "RPT-MRG-A1",
        "analysis_id": "FLT-MRG-A1",
        "title": "IEEE-13 — Single Line-to-Ground (A-G)",
        "feeder_id": "IEEE-13",
        "suspected_branch": "L-Sub",
        "estimated_distance_km": 0.033,
        "created_by": "user-a",
        "created_at": "2026-12-18T12:00:00Z",
    }
    source_a = {
        "id": "DS-MRG-A1",
        "file_name": "sample_a.csv",
        "file_type": "CSV",
        "feeder_id": "IEEE-13",
        "rows_count": 32,
        "validation_status": "Validated",
        "source_kind": "MEASURED UPLOAD",
        "uploaded_by": "user-a",
        "uploaded_at": "2026-12-18T12:00:00Z",
    }
    log_a = {
        "id": "AUD-MRG-A1",
        "actor_id": "user-a",
        "actor_email": "a@eeu.test",
        "actor_name": "User A",
        "module": "Fault Analysis",
        "action": "FAULT_ANALYSIS_EXECUTED",
        "details": "Test merge log",
        "created_at": "2026-12-18T12:00:00Z",
    }

    memory_store.events.insert(0, event_a)
    memory_store.reports.insert(0, report_a)
    memory_store.data_sources.insert(0, source_a)
    memory_store.audit_logs.insert(0, log_a)

    try:
        with (
            patch.object(settings, "SUPABASE_JWT_SECRET", TEST_JWT_SECRET),
            patch("app.core.security._load_user_profile_and_permissions", side_effect=_mock_profile_loader(roles)),
            patch("app.api.routes_faults.fetch_fault_events", return_value=[]),
            patch("app.api.routes_reports.fetch_reports_db", return_value=[]),
            patch("app.api.routes_reports.fetch_data_sources_db", return_value=[]),
            patch("app.api.routes_users.fetch_audit_logs", return_value=[]),
        ):
            tok_a = _make_jwt("user-a", "a@eeu.test")
            tok_b = _make_jwt("user-b", "b@eeu.test")

            ev_a = client.get("/api/events", headers=_auth_header(tok_a))
            ev_b = client.get("/api/events", headers=_auth_header(tok_b))
            assert ev_a.status_code == 200 and any(e["analysis_id"] == "FLT-MRG-A1" for e in ev_a.json()["events"])
            assert ev_b.status_code == 200 and not any(e["analysis_id"] == "FLT-MRG-A1" for e in ev_b.json()["events"])

            rp_a = client.get("/api/reports", headers=_auth_header(tok_a))
            rp_b = client.get("/api/reports", headers=_auth_header(tok_b))
            assert rp_a.status_code == 200 and any(r["report_id"] == "RPT-MRG-A1" for r in rp_a.json()["reports"])
            assert rp_b.status_code == 200 and not any(r["report_id"] == "RPT-MRG-A1" for r in rp_b.json()["reports"])

            ds_a = client.get("/api/data-sources", headers=_auth_header(tok_a))
            ds_b = client.get("/api/data-sources", headers=_auth_header(tok_b))
            assert ds_a.status_code == 200 and any(d["id"] == "DS-MRG-A1" for d in ds_a.json()["data_sources"])
            assert ds_b.status_code == 200 and not any(d["id"] == "DS-MRG-A1" for d in ds_b.json()["data_sources"])

            al_a = client.get("/api/audit-logs", headers=_auth_header(tok_a))
            al_b = client.get("/api/audit-logs", headers=_auth_header(tok_b))
            assert al_a.status_code == 200 and any(l["id"] == "AUD-MRG-A1" for l in al_a.json()["logs"])
            assert al_b.status_code == 200 and not any(l["id"] == "AUD-MRG-A1" for l in al_b.json()["logs"])
    finally:
        memory_store.events = [e for e in memory_store.events if e.get("analysis_id") != "FLT-MRG-A1"]
        memory_store.reports = [r for r in memory_store.reports if r.get("report_id") != "RPT-MRG-A1"]
        memory_store.data_sources = [d for d in memory_store.data_sources if d.get("id") != "DS-MRG-A1"]
        memory_store.audit_logs = [l for l in memory_store.audit_logs if l.get("id") != "AUD-MRG-A1"]


def test_responses_never_leak_api_keys_or_secrets():
    with (
        patch.object(settings, "SUPABASE_URL", "https://secret-project.supabase.co"),
        patch.object(settings, "SUPABASE_PUBLISHABLE_KEY", "sb_publishable_secret_leak_check"),
        patch.object(settings, "SUPABASE_SECRET_KEY", "sb_secret_never_expose_this_key"),
        patch.object(settings, "SUPABASE_JWT_SECRET", "super-secret-jwt-signing-value"),
    ):
        responses = [
            client.get("/"),
            client.get("/api/health"),
            client.get("/api/events"),
            client.get("/api/users"),
            client.get("/api/feeders", headers={"Authorization": "Bearer malformed.jwt.token"}),
        ]
        forbidden_substrings = [
            "sb_secret_",
            "sb_publishable_",
            "never_expose_this_key",
            "super-secret-jwt-signing-value",
            "secret-project.supabase.co",
        ]
        for res in responses:
            text = res.text
            for marker in forbidden_substrings:
                assert marker not in text, f"Unexpected secret marker '{marker}' in response body: {text}"


