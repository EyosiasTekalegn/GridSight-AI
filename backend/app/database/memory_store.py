from typing import Dict, Any, List


class MemoryStore:
    """User-scoped fallback store used when Supabase credentials are not configured on the backend."""

    def __init__(self):
        self.jobs: Dict[str, Dict[str, Any]] = {}
        self.events: List[Dict[str, Any]] = []
        self.data_sources: List[Dict[str, Any]] = []
        self.reports: List[Dict[str, Any]] = []
        self.audit_logs: List[Dict[str, Any]] = []
        self.simulations: List[Dict[str, Any]] = []


memory_store = MemoryStore()
