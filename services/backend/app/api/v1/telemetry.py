from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Union
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.core.dependencies import get_telemetry_processor
from app.core.identity import require_profile
from app.core.security import require_active_consent
from app.models.profile import Profile
from app.models.encounter import ClinicalEncounter
from app.models.patient import PatientProfile
from app.modules.telemetry.interface import TelemetryProcessor

router = APIRouter(prefix="/telemetry", tags=["Telemetry"])


class TelemetryParseResponse(BaseModel):
    vitals: dict
    telemetry_engine_used: str


TELEMETRY_CLASS = "TELEMETRY_SYNC"
Number = Union[int, float]


class VitalsSnapshot(BaseModel):
    """Known vitals are range-checked (422 on violation); unknown keys pass through."""

    model_config = ConfigDict(extra="allow")

    heart_rate: Optional[Number] = Field(default=None, ge=20, le=250)
    resting_hr: Optional[Number] = Field(default=None, ge=20, le=250)
    spo2: Optional[Number] = Field(default=None, ge=50, le=100)
    systolic_bp: Optional[Number] = Field(default=None, ge=50, le=260)
    diastolic_bp: Optional[Number] = Field(default=None, ge=30, le=160)
    blood_glucose: Optional[Number] = Field(default=None, ge=20, le=600)  # mg/dL
    steps: Optional[int] = Field(default=None, ge=0, le=100000)
    sleep_minutes: Optional[Number] = Field(default=None, ge=0, le=24 * 60)  # 0-24 h

    def non_null(self) -> Dict[str, Any]:
        return {k: v for k, v in self.model_dump().items() if v is not None}


class DailyTelemetryUpsertPayload(BaseModel):
    patient_id: UUID
    # Client-local calendar date; stored exactly as supplied (no server-side TZ shift).
    encounter_date: date
    source: str = Field(default="Wearable Sync", max_length=80)
    vitals_snapshot: VitalsSnapshot = Field(default_factory=VitalsSnapshot)
    fhir_bundle: Dict[str, Any] = Field(default_factory=dict)


class DailyTelemetryRecord(BaseModel):
    encounter_id: UUID
    encounter_date: date
    source: str
    vitals_snapshot: Dict[str, Any]


class TelemetrySummaryResponse(BaseModel):
    patient_id: UUID
    days_requested: int
    days_recorded: int
    summary_text: str
    records: List[DailyTelemetryRecord]


def _format_summary_line(vitals: Dict[str, Any]) -> str:
    parts: List[str] = []
    if vitals.get("steps") is not None:
        parts.append(f"Steps {vitals['steps']}")
    if vitals.get("resting_hr") is not None:
        parts.append(f"HR {vitals['resting_hr']} bpm")
    if vitals.get("spo2") is not None:
        parts.append(f"SpO2 {vitals['spo2']}%")
    if vitals.get("systolic_bp") and vitals.get("diastolic_bp"):
        parts.append(f"BP {vitals['systolic_bp']}/{vitals['diastolic_bp']} mmHg")
    if vitals.get("blood_glucose") is not None:
        parts.append(f"Glucose {vitals['blood_glucose']} mg/dL")
    if vitals.get("sleep_minutes"):
        hrs = round(float(vitals["sleep_minutes"]) / 60.0, 1)
        parts.append(f"Sleep {hrs}h")
    return " | ".join(parts) if parts else "No vitals recorded"


def _build_aggregate_summary(records: List[DailyTelemetryRecord], days: int) -> str:
    if not records:
        return f"No saved telemetry in the last {days} days."

    hr_vals = [r.vitals_snapshot["resting_hr"] for r in records if r.vitals_snapshot.get("resting_hr")]
    spo2_vals = [r.vitals_snapshot["spo2"] for r in records if r.vitals_snapshot.get("spo2")]
    step_vals = [r.vitals_snapshot["steps"] for r in records if r.vitals_snapshot.get("steps") is not None]
    sleep_vals = [r.vitals_snapshot["sleep_minutes"] for r in records if r.vitals_snapshot.get("sleep_minutes")]

    latest = records[0].vitals_snapshot
    parts: List[str] = []
    if step_vals:
        parts.append(f"Avg Steps {round(sum(step_vals) / len(step_vals)):,}")
    if hr_vals:
        parts.append(f"Avg HR {round(sum(hr_vals) / len(hr_vals))} bpm")
    if spo2_vals:
        parts.append(f"Avg SpO2 {round(sum(spo2_vals) / len(spo2_vals))}%")
    if latest.get("systolic_bp") and latest.get("diastolic_bp"):
        parts.append(f"Latest BP {latest['systolic_bp']}/{latest['diastolic_bp']} mmHg")
    if latest.get("blood_glucose") is not None:
        parts.append(f"Latest Glucose {latest['blood_glucose']} mg/dL")
    if sleep_vals:
        parts.append(f"Avg Sleep {round((sum(sleep_vals) / len(sleep_vals)) / 60.0, 1)}h")

    detail = " | ".join(parts) if parts else "Vitals recorded"
    return f"Last {days}d ({len(records)}d recorded): {detail}"


@router.post(
    "/parse",
    response_model=TelemetryParseResponse,
    summary="Parse and normalize wearable telemetry data",
    description="Normalizes raw smartwatch/wearable payload into standardized health vitals.",
)
async def parse_telemetry(
    payload: dict,
    telemetry: TelemetryProcessor = Depends(get_telemetry_processor),
) -> TelemetryParseResponse:
    vitals = await telemetry.parse_wearable_payload(payload)
    return TelemetryParseResponse(
        vitals=vitals,
        telemetry_engine_used=settings.TELEMETRY_ENGINE,
    )


@router.post(
    "/daily",
    response_model=DailyTelemetryRecord,
    status_code=status.HTTP_200_OK,
    summary="Upsert 1 daily telemetry summary record per patient date",
)
async def upsert_daily_telemetry(
    payload: DailyTelemetryUpsertPayload,
    db: AsyncSession = Depends(get_db),
    actor: Profile = Depends(require_profile("patient")),
) -> DailyTelemetryRecord:
    if actor.id != payload.patient_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Patients may only write their own telemetry")
    patient = await db.get(PatientProfile, payload.patient_id)
    if patient is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient profile not found")

    incoming = payload.vitals_snapshot.non_null()
    initial_vitals = {**incoming, "source": payload.source}
    dialect = db.get_bind().dialect.name
    insert_fn = pg_insert if dialect == "postgresql" else sqlite_insert
    insert_stmt = (
        insert_fn(ClinicalEncounter)
        .values(
            patient_id=payload.patient_id,
            physician_name="Wearable Telemetry Engine",
            facility_name=payload.source,
            encounter_date=payload.encounter_date,
            encounter_class=TELEMETRY_CLASS,
            source_type="WEARABLE_BLE",
            verification_status="PATIENT_REPORTED",
            status="FINALIZED",
            vitals_snapshot=initial_vitals,
            soap_objective=f"{payload.source}: {_format_summary_line(initial_vitals)}",
            fhir_bundle=payload.fhir_bundle or {"resourceType": "Bundle", "type": "collection", "entry": []},
        )
        .on_conflict_do_nothing(
            index_elements=["patient_id", "encounter_date", "encounter_class"],
            index_where=ClinicalEncounter.encounter_class == TELEMETRY_CLASS,
        )
    )
    inserted = (await db.execute(insert_stmt)).rowcount == 1

    existing_res = await db.execute(
        select(ClinicalEncounter)
        .where(
            ClinicalEncounter.patient_id == payload.patient_id,
            ClinicalEncounter.encounter_date == payload.encounter_date,
            ClinicalEncounter.encounter_class == TELEMETRY_CLASS,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    encounter = existing_res.scalars().one()

    if not inserted:
        # Null/absent incoming values never overwrite stored ones.
        merged_vitals = {**(encounter.vitals_snapshot or {}), **incoming, "source": payload.source}
        encounter.vitals_snapshot = merged_vitals
        encounter.fhir_bundle = payload.fhir_bundle or encounter.fhir_bundle
        encounter.soap_objective = f"{payload.source}: {_format_summary_line(merged_vitals)}"

    await db.commit()
    await db.refresh(encounter)
    return DailyTelemetryRecord(
        encounter_id=encounter.id,
        encounter_date=encounter.encounter_date,
        source=str((encounter.vitals_snapshot or {}).get("source") or payload.source),
        vitals_snapshot=encounter.vitals_snapshot or {},
    )


@router.get(
    "/{patient_id}/summary",
    response_model=TelemetrySummaryResponse,
    summary="Get concise saved telemetry summary for doctors and AI chat",
)
async def get_telemetry_summary(
    patient_id: UUID,
    days: int = Query(default=7, ge=1, le=90),
    as_of: Optional[date] = Query(default=None, description="Window end date (client-local); default UTC today"),
    db: AsyncSession = Depends(get_db),
    actor: Profile = Depends(require_profile("patient", "doctor")),
) -> TelemetrySummaryResponse:
    if actor.role == "patient":
        if actor.id != patient_id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Patients may only view their own telemetry")
    else:
        # Doctor: requires an active (or break-glass) consent grant; raises 403 otherwise.
        await require_active_consent(
            patient_id=patient_id, physician_id=None, x_patient_id=None, db=db, x_physician_id=actor.id
        )
    end_date = as_of or datetime.now(timezone.utc).date()
    cutoff = end_date - timedelta(days=days - 1)
    res = await db.execute(
        select(ClinicalEncounter)
        .where(
            ClinicalEncounter.patient_id == patient_id,
            ClinicalEncounter.encounter_class == TELEMETRY_CLASS,
            ClinicalEncounter.encounter_date >= cutoff,
            ClinicalEncounter.encounter_date <= end_date,
        )
        .order_by(ClinicalEncounter.encounter_date.desc())
    )
    encounters = res.scalars().all()
    records = [
        DailyTelemetryRecord(
            encounter_id=enc.id,
            encounter_date=enc.encounter_date,
            source=str((enc.vitals_snapshot or {}).get("source") or enc.facility_name or "Wearable"),
            vitals_snapshot=enc.vitals_snapshot or {},
        )
        for enc in encounters
    ]
    return TelemetrySummaryResponse(
        patient_id=patient_id,
        days_requested=days,
        days_recorded=len(records),
        summary_text=_build_aggregate_summary(records, days),
        records=records,
    )
