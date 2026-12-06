from typing import Optional
from uuid import UUID

from fastapi import Depends, Header, HTTPException, Query, status
from pydantic.fields import FieldInfo
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import as_aware, utcnow
from app.core.database import get_db
from app.models.audit import AuditLog
from app.models.consent import ConsentGrant
from app.models.profile import Profile


def _hdr(value):
    """Direct (non-FastAPI) calls leave Header/Query defaults as FieldInfo; treat those as absent."""
    return None if isinstance(value, FieldInfo) else value


async def require_active_consent(
    patient_id: UUID,
    physician_id: Optional[UUID] = Query(None),
    x_patient_id: Optional[UUID] = Header(None, alias="X-Patient-Id"),
    db: AsyncSession = Depends(get_db),
    x_physician_id: Optional[UUID] = Header(None, alias="X-Physician-Id"),
    x_actor_id: Optional[str] = Header(None, alias="X-Actor-Id"),
) -> Optional[ConsentGrant]:
    """
    Enforces patient record ownership or an active consent grant (BOLA / IDOR protection).
    - The caller identity (X-Actor-Id, else X-Patient-Id / X-Physician-Id) must be a known profile (401).
    - A patient may only read their own record; any other claimed id must match the caller (403).
    - A doctor needs an active 24-hour consent or break-glass grant (403 otherwise).
    """
    physician_id = _hdr(physician_id)
    x_patient_id = _hdr(x_patient_id)
    x_physician_id = _hdr(x_physician_id)
    x_actor_id = _hdr(x_actor_id)

    async def _deny(code: int, detail: str, actor: str = "anonymous"):
        await log_audit_event(
            db=db,
            actor_id=actor,
            action_type="UNAUTHORIZED_ACCESS_ATTEMPT",
            patient_id=str(patient_id),
            severity="WARNING",
        )
        raise HTTPException(status_code=code, detail=detail)

    # 1. Resolve the caller identity.
    if x_actor_id:
        raw = x_actor_id
    elif x_patient_id and x_patient_id == patient_id:
        raw = x_patient_id
    else:
        raw = x_physician_id or x_patient_id
    if not raw:
        await _deny(status.HTTP_401_UNAUTHORIZED, "Unknown or missing identity")
    try:
        caller_id = raw if isinstance(raw, UUID) else UUID(str(raw).strip())
    except ValueError:
        await _deny(status.HTTP_401_UNAUTHORIZED, "Unknown or missing identity")
    caller = await db.get(Profile, caller_id)
    if caller is None:
        await _deny(status.HTTP_401_UNAUTHORIZED, "Unknown or missing identity")
    actor = str(caller_id)

    # 2. Every other claimed id must match the authenticated caller.
    if x_actor_id and any(c is not None and c != caller_id for c in (x_patient_id, x_physician_id)):
        await _deny(status.HTTP_403_FORBIDDEN, "Identity headers do not match caller", actor)
    if physician_id is not None and physician_id != caller_id:
        await _deny(status.HTTP_403_FORBIDDEN, "physician_id does not match caller", actor)

    # 3. Patient record ownership (self-access).
    if caller.role == "patient":
        if caller_id == patient_id:
            return None
        await _deny(status.HTTP_403_FORBIDDEN, "No active consent session found", actor)
    if caller.role != "doctor":
        await _deny(status.HTTP_403_FORBIDDEN, "Role not permitted for this resource", actor)

    effective_physician_id = caller_id

    grant = await find_active_grant(db, patient_id, effective_physician_id)
    if grant is not None:
        return grant

    # No usable grant: classify the most recent one for the audit trail.
    stmt = (
        select(ConsentGrant)
        .where(
            ConsentGrant.patient_id == patient_id,
            ConsentGrant.physician_id == effective_physician_id,
        )
        .order_by(ConsentGrant.granted_at.desc())
    )
    latest = (await db.execute(stmt)).scalars().first()

    if latest is not None and latest.revoked_at is None and latest.status in ("active", "expired"):
        if latest.status != "expired":
            latest.status = "expired"
            await db.commit()
        await log_audit_event(
            db=db,
            actor_id=str(effective_physician_id),
            action_type="CONSENT_EXPIRED_ACCESS_ATTEMPT",
            patient_id=str(patient_id),
            severity="WARNING",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Consent session expired. Re-authorization required.",
        )

    action = "CONSENT_REVOKED_ACCESS_ATTEMPT" if latest is not None and latest.revoked_at else "UNAUTHORIZED_ACCESS_ATTEMPT"
    await log_audit_event(
        db=db,
        actor_id=str(effective_physician_id),
        action_type=action,
        patient_id=str(patient_id),
        severity="WARNING",
    )
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="No active consent session found",
    )


def grant_is_active(grant: ConsentGrant, now=None) -> bool:
    """Active = status 'active', not revoked, not past expires_at (break-glass included)."""
    now = now or utcnow()
    return (
        grant.status == "active"
        and grant.revoked_at is None
        and as_aware(grant.expires_at) > now
    )


async def find_active_grant(db: AsyncSession, patient_id: UUID, physician_id: UUID) -> Optional[ConsentGrant]:
    stmt = (
        select(ConsentGrant)
        .where(
            ConsentGrant.patient_id == patient_id,
            ConsentGrant.physician_id == physician_id,
            ConsentGrant.status == "active",
            ConsentGrant.revoked_at.is_(None),
        )
        .order_by(ConsentGrant.expires_at.desc())
    )
    now = utcnow()
    for g in (await db.execute(stmt)).scalars().all():
        if grant_is_active(g, now):
            return g
    return None


async def log_audit_event(
    db: AsyncSession,
    actor_id: str,
    action_type: str,
    patient_id: Optional[str] = None,
    ip_address: Optional[str] = None,
    severity: str = "INFO",
) -> AuditLog:
    """
    Writes an immutable audit log entry into PostgreSQL.
    """
    entry = AuditLog(
        actor_id=str(actor_id),
        patient_id=str(patient_id) if patient_id else None,
        action_type=action_type,
        ip_address=ip_address,
        severity=severity,
    )
    db.add(entry)
    await db.commit()
    await db.refresh(entry)
    return entry
