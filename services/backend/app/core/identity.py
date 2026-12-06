"""Identity guard: resolve the caller's canonical Profile from identity headers."""
from typing import Optional
from uuid import UUID

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.models.profile import Profile

# Role -> role-specific identity header. X-Actor-Id is accepted for any role.
_ROLE_HEADER = {
    "patient": "patient",
    "doctor": "physician",
    "registrar": "admin",
    "hospital_admin": "admin",
    "super_admin": "admin",
    "researcher": "researcher",
}


def require_profile(*roles: str):
    """Build a dependency returning the caller's Profile.

    401 if no identity header, malformed id, or unknown profile.
    403 if the profile exists but its role is not in ``roles``.
    """
    allowed = set(roles)
    preferred = [h for h in ("patient", "physician", "admin", "researcher")
                 if h in {_ROLE_HEADER[r] for r in allowed}]

    async def _dependency(
        db: AsyncSession = Depends(get_db),
        x_actor_id: Optional[str] = Header(None, alias="X-Actor-Id"),
        x_patient_id: Optional[str] = Header(None, alias="X-Patient-Id"),
        x_physician_id: Optional[str] = Header(None, alias="X-Physician-Id"),
        x_admin_id: Optional[str] = Header(None, alias="X-Admin-Id"),
        x_researcher_id: Optional[str] = Header(None, alias="X-Researcher-Id"),
    ) -> Profile:
        headers = {
            "patient": x_patient_id,
            "physician": x_physician_id,
            "admin": x_admin_id,
            "researcher": x_researcher_id,
        }
        # Prefer headers matching an allowed role, then X-Actor-Id, then any other
        # (so a known caller with the wrong role gets 403, not 401).
        others = [h for h in headers if h not in preferred]
        candidates = [headers[h] for h in preferred] + [x_actor_id] + [headers[h] for h in others]
        raw = next((c for c in candidates if c), None)

        unauthorized = HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unknown or missing identity",
        )
        if not raw:
            raise unauthorized
        try:
            profile_id = UUID(str(raw).strip())
        except ValueError:
            raise unauthorized
        profile = await db.get(Profile, profile_id)
        if profile is None:
            raise unauthorized
        if allowed and profile.role not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Role not permitted for this resource",
            )
        return profile

    return _dependency
