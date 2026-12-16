from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, EmailStr, Field
from typing import Dict, Optional
from app.integrations.supabase_client import (
    get_supabase_admin_client,
    record_audit_log,
    fetch_audit_logs,
)
from app.database.memory_store import memory_store

router = APIRouter(tags=["Users, Permissions & Audit Logs"])


class CreateUserRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(..., min_length=6, max_length=128)


class UpdatePermissionsRequest(BaseModel):
    permissions: Dict[str, bool]


class AuditLogCreateRequest(BaseModel):
    actor_id: Optional[str] = None
    actor_email: str = "system"
    actor_name: str = "System"
    module: str
    action: str
    target_id: Optional[str] = None
    details: str = ""


@router.get("/api/users")
def list_users_and_permissions():
    client = get_supabase_admin_client()
    if client is None:
        raise HTTPException(
            status_code=503,
            detail="SUPABASE_URL and SUPABASE_SECRET_KEY must be configured on the backend to list and manage Supabase users.",
        )
    try:
        profiles = client.table("profiles").select("*").order("created_at", desc=False).execute().data or []
        perms = client.table("user_permissions").select("*").execute().data or []
        perm_map = {p["user_id"]: p["permissions"] for p in perms}
        users = [
            {
                "id": prof["id"],
                "full_name": prof.get("full_name", ""),
                "email": prof.get("email", ""),
                "created_at": prof.get("created_at"),
                "permissions": perm_map.get(prof["id"], {}),
            }
            for prof in profiles
        ]
        return {"users": users}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to query users: {exc}")


@router.post("/api/users")
def create_user(payload: CreateUserRequest):
    client = get_supabase_admin_client()
    if client is None:
        raise HTTPException(
            status_code=503,
            detail="SUPABASE_URL and SUPABASE_SECRET_KEY must be configured on the backend to create Supabase users.",
        )
    try:
        created = client.auth.admin.create_user({
            "email": payload.email,
            "password": payload.password,
            "email_confirm": True,
            "user_metadata": {"full_name": payload.full_name},
        })
        user = created.user
        if not user:
            raise HTTPException(status_code=500, detail="Supabase Auth did not return a user object.")

        client.table("profiles").upsert({
            "id": user.id,
            "email": payload.email,
            "full_name": payload.full_name,
        }).execute()

        default_perms = {
            "view_dashboard": True,
            "view_network": True,
            "view_analysis": True,
            "view_events": True,
            "view_sources": True,
            "view_reports": True,
            "view_audit_log": True,
            "view_settings": True,
            "view_kpi_health": True,
            "view_kpi_feeders": True,
            "view_kpi_analyses": True,
            "view_kpi_faults": True,
            "view_kpi_latency": True,
            "run_fault_analysis": True,
            "run_opendss_sim": True,
            "upload_data_sources": True,
            "edit_fault_events": True,
            "delete_fault_events": False,
            "export_reports_pdf": True,
            "export_reports_csv": True,
            "manage_users_permissions": False,
        }
        client.table("user_permissions").upsert({
            "user_id": user.id,
            "permissions": default_perms,
        }).execute()

        record_audit_log(
            actor_email="admin-api",
            actor_name="Settings Admin",
            module="Settings",
            action="USER_CREATED",
            target_id=user.id,
            details=f"Created user {payload.full_name} ({payload.email})",
        )

        return {
            "user": {
                "id": user.id,
                "full_name": payload.full_name,
                "email": payload.email,
                "permissions": default_perms,
            }
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to create user: {exc}")


@router.put("/api/users/{user_id}/permissions")
def update_user_permissions(user_id: str, payload: UpdatePermissionsRequest):
    client = get_supabase_admin_client()
    if client is None:
        raise HTTPException(
            status_code=503,
            detail="SUPABASE_URL and SUPABASE_SECRET_KEY must be configured on the backend to update user permissions.",
        )
    try:
        client.table("user_permissions").upsert({
            "user_id": user_id,
            "permissions": payload.permissions,
        }).execute()

        record_audit_log(
            actor_email="admin-api",
            actor_name="Settings Admin",
            module="Settings",
            action="PERMISSIONS_UPDATED",
            target_id=user_id,
            details=f"Updated {len(payload.permissions)} permission flags for user {user_id}",
        )
        return {"success": True, "user_id": user_id, "permissions": payload.permissions}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to update permissions: {exc}")


@router.get("/api/audit-logs")
def get_audit_logs():
    db_logs = fetch_audit_logs()
    if db_logs is not None:
        return {"source": "supabase", "logs": db_logs}
    return {"source": "session_memory", "logs": memory_store.audit_logs}


@router.post("/api/audit-logs")
def post_audit_log(payload: AuditLogCreateRequest):
    entry = record_audit_log(
        actor_id=payload.actor_id,
        actor_email=payload.actor_email,
        actor_name=payload.actor_name,
        module=payload.module,
        action=payload.action,
        target_id=payload.target_id,
        details=payload.details,
    )
    return {"success": True, "log": entry}
