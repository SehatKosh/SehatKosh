from typing import Optional
from uuid import UUID

from fastapi import Depends, Header, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import as_aware, utcnow
from app.core.database import get_db
from app.models.audit import AuditLog
from app.models.consent import ConsentGrant


async def require_active_consent(
    patient_id: UUID,
    physician_id: Optional[UUID] = Query(None),
    x_patient_id: Optional[UUID] = Header(None, alias="X-Patient-Id"),
    db: AsyncSession = Depends(get_db),
    x_physician_id: Optional[UUID] = Header(None, alias="X-Physician-Id"),
) -> Optional[ConsentGrant]:
    """
    Enforces active 24-hour consent or patient record ownership (BOLA / IDOR protection).
    - If X-Patient-Id matches the requested patient_id, access is granted to the record owner.
    - Otherwise, requires active 24-hour consent or active emergency break-glass grant for physician.
    Raises 403 Forbidden if consent is missing, inactive, or expired.
    """
    # 1. Patient Record Ownership (Self-Access)
    if x_patient_id and x_patient_id == patient_id:
        return None

    effective_physician_id = physician_id or x_physician_id
    if not effective_physician_id:
        await log_audit_event(
            db=db,
            actor_id="anonymous",
            action_type="UNAUTHORIZED_ACCESS_ATTEMPT",
            patient_id=str(patient_id),
            severity="WARNING",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No active consent session found",
        )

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
