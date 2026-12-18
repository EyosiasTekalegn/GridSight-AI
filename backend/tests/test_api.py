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
