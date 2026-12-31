from datetime import datetime, timedelta, timezone
from typing import Optional
from fastapi import APIRouter, HTTPException, Query
from firebase_admin import firestore

from db.firestore import db

router = APIRouter(prefix="/api/admin", tags=["Admin"])


def _parse_date(value: Optional[str]) -> Optional[datetime]:
    """Parse YYYY-MM-DD or YYYY-MM-DD HH:MM:SS into a naive UTC datetime."""
    if not value or not isinstance(value, str):
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(value.strip(), fmt)
        except ValueError:
            continue
    return None


@router.get("/users")
async def list_admin_users(active_days: int = Query(default=7, ge=1, le=365)):
    """Return user counts, activity status, last used date, and token usage."""
    try:
        cutoff = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=active_days)
        users_list = []
        active_count = 0
        total_tokens = 0

        for doc in db.collection("users").stream():
            data = doc.to_dict() or {}
            uid = data.get("uid") or doc.id

            # Find latest daily_tracker entry for this user
            last_tracker_date: Optional[str] = None
            tracker_docs = (
                db.collection("users")
                .document(doc.id)
                .collection("daily_tracker")
                .order_by("date", direction=firestore.Query.DESCENDING)
                .limit(1)
                .stream()
            )
            for t_doc in tracker_docs:
                t_data = t_doc.to_dict() or {}
                last_tracker_date = t_data.get("date") or t_doc.id

            candidates = [
                last_tracker_date,
                data.get("last_reanalysis_at"),
                data.get("journey_start_date"),
            ]
            parsed_dates = [(c, _parse_date(c)) for c in candidates if _parse_date(c) is not None]
            if parsed_dates:
                last_used_str, last_used_dt = max(parsed_dates, key=lambda item: item[1])
                is_active = last_used_dt >= cutoff
            else:
                last_used_str = None
                is_active = False

            if is_active:
                active_count += 1

            token_usage = int(data.get("token_usage") or 0)
            total_tokens += token_usage

            users_list.append(
                {
                    "uid": uid,
                    "email": data.get("email") or "—",
                    "last_used_at": last_used_str,
                    "is_active": is_active,
                    "token_usage": token_usage,
                    "journey_start_date": data.get("journey_start_date"),
                }
            )

        # Sort most recently active users first
        users_list.sort(key=lambda u: u["last_used_at"] or "", reverse=True)

        total_users = len(users_list)
        return {
            "summary": {
                "total_users": total_users,
                "active_users": active_count,
                "inactive_users": total_users - active_count,
                "total_tokens": total_tokens,
                "active_days_window": active_days,
            },
            "users": users_list,
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load admin users: {exc}")
