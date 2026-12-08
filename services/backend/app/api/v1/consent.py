from datetime import timedelta
from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import as_aware, utcnow
from app.core.database import get_db
from app.core.identity import require_profile
from app.core.security import find_active_grant, log_audit_event
from app.models.consent import ConsentGrant, ConsentRequest
from app.models.patient import PatientProfile
from app.models.profile import Profile
from app.schemas.consent import (
    BreakGlassRequest,
    ConsentCheckResponse,
    ConsentGrantCreate,
    ConsentGrantRead,
    ConsentRequestCreate,
    ConsentRequestRead,
    ExtensionRequestCreate,
)

GRANT_HOURS = 24
BREAK_GLASS_HOURS = 2
REQUEST_TTL_HOURS = 24

router = APIRouter(prefix="/consent", tags=["Consent Management"])


@router.post(
    "/grant",
    response_model=ConsentGrantRead,
    status_code=status.HTTP_201_CREATED,
    summary="Issue or extend a 24-hour consent grant",
)
async def create_consent_grant(
    payload: ConsentGrantCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    caller: Profile = Depends(require_profile("patient")),
) -> ConsentGrantRead:
    """
    Grants a physician temporary access (default 24h) to patient clinical records.
    Only the patient themself may grant (caller id must equal patient_id).
    """
    if caller.id != payload.patient_id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Patients may only grant consent for themselves")
    # Verify or ensure patient exists
    p_stmt = select(PatientProfile).where(PatientProfile.id == payload.patient_id)
    p_res = await db.execute(p_stmt)
    patient = p_res.scalars().first()
    if not patient:
        patient = PatientProfile(
            id=payload.patient_id,
            mrn=f"MRN-{str(payload.patient_id)[:8].upper()}",
            cnic_masked="XXXXX-XXXXXXX-X",
            phone_masked="+92 XXX XXXXXXX",
            blood_group="Unknown",
            allergies=[],
        )
        db.add(patient)
        await db.flush()

    now = utcnow()
    expires_at = now + timedelta(hours=payload.validity_hours)

    grant = ConsentGrant(
        patient_id=payload.patient_id,
        physician_id=payload.physician_id,
        status="active",
        granted_at=now,
        expires_at=expires_at,
        is_break_glass=False,
    )
    db.add(grant)
    await db.commit()
    await db.refresh(grant)

    client_ip = request.client.host if request.client else None
    await log_audit_event(
        db=db,
        actor_id=str(payload.physician_id),
        action_type="CONSENT_DISPATCH",
        patient_id=str(payload.patient_id),
        ip_address=client_ip,
        severity="INFO",
    )

    return grant


@router.post(
    "/break-glass",
    response_model=ConsentGrantRead,
    status_code=status.HTTP_201_CREATED,
    summary="Execute emergency break-glass consent override",
)
async def break_glass_override(
    payload: BreakGlassRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    caller: Profile = Depends(require_profile("registrar")),
) -> ConsentGrantRead:
    """
    Creates an emergency 2-hour access grant bypassing normal patient consent.
    Registrar-only; physician_id must be an existing doctor distinct from the caller.
    Requires minimum 20 character clinical justification.
    Generates CRITICAL AuditLog entries for the registrar and authorizing doctor.
    """
    if payload.physician_id == caller.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Authorizing doctor must differ from caller")
    doctor = await db.get(Profile, payload.physician_id)
    if doctor is None or doctor.role != "doctor":
        raise HTTPException(422, detail="physician_id must be an existing doctor")
    # Verify or ensure patient exists
    p_stmt = select(PatientProfile).where(PatientProfile.id == payload.patient_id)
    p_res = await db.execute(p_stmt)
    patient = p_res.scalars().first()
    if not patient:
        patient = PatientProfile(
            id=payload.patient_id,
            mrn=f"MRN-{str(payload.patient_id)[:8].upper()}",
            cnic_masked="XXXXX-XXXXXXX-X",
            phone_masked="+92 XXX XXXXXXX",
            blood_group="Unknown",
            allergies=[],
        )
        db.add(patient)
        await db.flush()

    now = utcnow()
    expires_at = now + timedelta(hours=BREAK_GLASS_HOURS)
    physician_id = payload.physician_id

    grant = ConsentGrant(
        patient_id=payload.patient_id,
        physician_id=physician_id,
        status="active",
        granted_at=now,
        expires_at=expires_at,
        is_break_glass=True,
        justification=(
            f"TREAT-DOC: {payload.treating_physician_name} | "
            f"WITNESS: {payload.witness_staff_id} | "
            f"REASON: {payload.justification}"
        ),
    )
    db.add(grant)
    await db.commit()
    await db.refresh(grant)

    client_ip = request.client.host if request.client else None
    await log_audit_event(
        db=db,
        actor_id=str(caller.id),
        action_type="BREAK_GLASS_OVERRIDE",
        patient_id=str(payload.patient_id),
        ip_address=client_ip,
        severity="CRITICAL",
    )
    # audit_logs has no details column; record the authorizing doctor as a paired row.
    await log_audit_event(
        db=db,
        actor_id=str(physician_id),
        action_type="BREAK_GLASS_AUTHORIZER",
        patient_id=str(payload.patient_id),
        ip_address=client_ip,
        severity="CRITICAL",
    )

    return grant


@router.get(
    "/check",
    response_model=ConsentCheckResponse,
    summary="Check active consent status for patient and physician",
)
async def check_consent(
    patient_id: UUID = Query(...),
    physician_id: UUID = Query(...),
    db: AsyncSession = Depends(get_db),
) -> ConsentCheckResponse:
    grant = await find_active_grant(db, patient_id, physician_id)
    if grant is not None:
        return ConsentCheckResponse(
            active=True,
            grant_id=grant.id,
            expires_at=grant.expires_at,
            is_break_glass=grant.is_break_glass,
            message="Consent active",
        )

    stmt = (
        select(ConsentGrant)
        .where(
            ConsentGrant.patient_id == patient_id,
            ConsentGrant.physician_id == physician_id,
        )
        .order_by(ConsentGrant.granted_at.desc())
    )
    latest = (await db.execute(stmt)).scalars().first()
    if latest is None:
        return ConsentCheckResponse(active=False, message="No active consent found")
    if latest.revoked_at is not None or latest.status == "revoked":
        message = "Consent revoked by patient"
    else:
        if latest.status == "active":
            latest.status = "expired"
            await db.commit()
        message = "Consent session expired"
    return ConsentCheckResponse(
        active=False,
        grant_id=latest.id,
        expires_at=latest.expires_at,
        is_break_glass=latest.is_break_glass,
        message=message,
    )


# ─── Request / approve / deny / revoke / extend (polling-based) ──────────────

def _ip(request: Request) -> Optional[str]:
    return request.client.host if request.client else None


async def _expire_if_stale(db: AsyncSession, req: ConsentRequest) -> bool:
    """Pending requests lapse after REQUEST_TTL_HOURS. Returns True if expired."""
    if req.status == "pending" and as_aware(req.created_at) + timedelta(hours=REQUEST_TTL_HOURS) <= utcnow():
        req.status = "expired"
        req.resolved_at = utcnow()
        await db.commit()
        return True
    return req.status == "expired"


async def _load_request(db: AsyncSession, request_id: UUID, actor: Profile) -> ConsentRequest:
    req = await db.get(ConsentRequest, request_id)
    if req is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Consent request not found")
    if req.patient_id != actor.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not your consent request")
    if await _expire_if_stale(db, req):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Consent request expired")
    if req.status != "pending":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Consent request already {req.status}")
    return req


@router.post(
    "/requests",
    response_model=ConsentRequestRead,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar requests patient consent for a doctor",
)
async def create_consent_request(
    payload: ConsentRequestCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor: Profile = Depends(require_profile("registrar")),
) -> ConsentRequest:
    if await db.get(PatientProfile, payload.patient_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient not found")
    doctor = await db.get(Profile, payload.doctor_id)
    if doctor is None or doctor.role != "doctor":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Doctor not found")

    req = ConsentRequest(
        patient_id=payload.patient_id,
        doctor_id=payload.doctor_id,
        requested_by=actor.id,
        kind="access",
        status="pending",
        reason=payload.reason,
        created_at=utcnow(),
    )
    db.add(req)
    await db.commit()
    await db.refresh(req)
    await log_audit_event(db, str(actor.id), "CONSENT_REQUESTED", str(payload.patient_id), _ip(request))
    return req


@router.get(
    "/requests",
    response_model=List[ConsentRequestRead],
    summary="Poll consent requests by patient_id and/or doctor_id",
)
async def list_consent_requests(
    patient_id: Optional[UUID] = Query(None),
    doctor_id: Optional[UUID] = Query(None),
    status_filter: Optional[str] = Query(None, alias="status"),
    db: AsyncSession = Depends(get_db),
    actor: Profile = Depends(require_profile("patient", "doctor", "registrar", "hospital_admin")),
) -> List[ConsentRequest]:
    if patient_id is None and doctor_id is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="patient_id or doctor_id is required")
    if actor.role == "patient" and patient_id != actor.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Patients may only poll their own requests")
    if actor.role == "doctor" and doctor_id != actor.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Doctors may only poll their own requests")

    stmt = select(ConsentRequest).order_by(ConsentRequest.created_at.desc())
    if patient_id is not None:
        stmt = stmt.where(ConsentRequest.patient_id == patient_id)
    if doctor_id is not None:
        stmt = stmt.where(ConsentRequest.doctor_id == doctor_id)
    rows = list((await db.execute(stmt)).scalars().all())
    for r in rows:
        await _expire_if_stale(db, r)
    if status_filter:
        rows = [r for r in rows if r.status == status_filter]
    return rows


@router.post(
    "/requests/{request_id}/approve",
    response_model=ConsentGrantRead,
    status_code=status.HTTP_201_CREATED,
    summary="Patient approves a request; issues a 24-hour grant",
)
async def approve_consent_request(
    request_id: UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor: Profile = Depends(require_profile("patient")),
) -> ConsentGrant:
    req = await _load_request(db, request_id, actor)
    now = utcnow()
    grant = ConsentGrant(
        patient_id=req.patient_id,
        physician_id=req.doctor_id,
        status="active",
        granted_at=now,
        expires_at=now + timedelta(hours=GRANT_HOURS),
        is_break_glass=False,
        request_id=req.id,
    )
    db.add(grant)
    await db.flush()
    req.status = "approved"
    req.resolved_at = now
    req.grant_id = grant.id
    await db.commit()
    await db.refresh(grant)
    action = "CONSENT_EXTENSION_APPROVED" if req.kind == "extension" else "CONSENT_APPROVED"
    await log_audit_event(db, str(actor.id), action, str(req.patient_id), _ip(request))
    return grant


@router.post(
    "/requests/{request_id}/deny",
    response_model=ConsentRequestRead,
    summary="Patient denies a pending consent request",
)
async def deny_consent_request(
    request_id: UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor: Profile = Depends(require_profile("patient")),
) -> ConsentRequest:
    req = await _load_request(db, request_id, actor)
    req.status = "denied"
    req.resolved_at = utcnow()
    await db.commit()
    await db.refresh(req)
    await log_audit_event(db, str(actor.id), "CONSENT_DENIED", str(req.patient_id), _ip(request))
    return req


@router.post(
    "/grants/{grant_id}/revoke",
    response_model=ConsentGrantRead,
    summary="Patient revokes an active grant",
)
async def revoke_consent_grant(
    grant_id: UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor: Profile = Depends(require_profile("patient")),
) -> ConsentGrant:
    grant = await db.get(ConsentGrant, grant_id)
    if grant is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Consent grant not found")
    if grant.patient_id != actor.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not your consent grant")
    if grant.revoked_at is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Consent grant already revoked")
    now = utcnow()
    grant.revoked_at = now
    grant.status = "revoked"
    if grant.request_id is not None:
        req = await db.get(ConsentRequest, grant.request_id)
        if req is not None:
            req.status = "revoked"
            req.resolved_at = now
    await db.commit()
    await db.refresh(grant)
    await log_audit_event(db, str(actor.id), "CONSENT_REVOKED", str(grant.patient_id), _ip(request), "WARNING")
    return grant


@router.post(
    "/grants/{grant_id}/extend-request",
    response_model=ConsentRequestRead,
    status_code=status.HTTP_201_CREATED,
    summary="Doctor asks the patient to extend an existing grant",
)
async def request_grant_extension(
    grant_id: UUID,
    request: Request,
    payload: Optional[ExtensionRequestCreate] = None,
    db: AsyncSession = Depends(get_db),
    actor: Profile = Depends(require_profile("doctor")),
) -> ConsentRequest:
    grant = await db.get(ConsentGrant, grant_id)
    if grant is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Consent grant not found")
    if grant.physician_id != actor.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not your consent grant")
    if grant.revoked_at is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Revoked grants cannot be extended")
    req = ConsentRequest(
        patient_id=grant.patient_id,
        doctor_id=actor.id,
        requested_by=actor.id,
        kind="extension",
        status="pending",
        reason=payload.reason if payload else None,
        created_at=utcnow(),
        source_grant_id=grant.id,
    )
    db.add(req)
    await db.commit()
    await db.refresh(req)
    await log_audit_event(db, str(actor.id), "CONSENT_EXTENSION_REQUESTED", str(grant.patient_id), _ip(request))
    return req
