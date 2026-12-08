import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
import pytest_asyncio
from sqlalchemy import func, select
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.database import get_db
from app.main import app
from app.models.base import Base
from app.models.encounter import ClinicalEncounter
from app.models.patient import PatientProfile
from app.models.profile import Profile
from app.modules.telemetry.interface import TelemetryProcessor
from app.modules.telemetry.registry import get_telemetry_adapter


PID = uuid.uuid4()
OTHER_PID = uuid.uuid4()
NO_CHART_PID = uuid.uuid4()  # canonical Profile exists, PatientProfile does not
TODAY = datetime.now(timezone.utc).date().isoformat()


def _chart(pid: uuid.UUID) -> PatientProfile:
    return PatientProfile(
        id=pid, mrn=f"MRN-{str(pid)[:8]}", cnic_masked="X", phone_masked="X", blood_group="O+", allergies=[]
    )


def _me(pid: uuid.UUID = PID) -> dict:
    return {"X-Patient-Id": str(pid)}


def _body(vitals: dict, pid: uuid.UUID = PID, day: str = TODAY, source: str = "Health Connect") -> dict:
    return {"patient_id": str(pid), "encounter_date": day, "source": source, "vitals_snapshot": vitals}


@pytest_asyncio.fixture
async def db_client():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", connect_args={"check_same_thread": False})
    session_maker = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async def _override_db():
        async with session_maker() as session:
            yield session

    async with session_maker() as session:
        session.add_all([
            Profile(id=PID, display_name="Telemetry Patient", role="patient"),
            Profile(id=OTHER_PID, display_name="Other Patient", role="patient"),
            Profile(id=NO_CHART_PID, display_name="No Chart Patient", role="patient"),
            _chart(PID),
            _chart(OTHER_PID),
        ])
        await session.commit()

    app.dependency_overrides[get_db] = _override_db
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as ac:
        ac.session_maker = session_maker
        yield ac
    app.dependency_overrides.clear()
    await engine.dispose()


@pytest.mark.asyncio
async def test_telemetry_registry_resolves_template_plugin():
    """Validates that real custom telemetry plugins can be dynamically loaded and executed."""
    adapter = get_telemetry_adapter("plugin:plugins.telemetry.template.BandAdapter")
    assert isinstance(adapter, TelemetryProcessor)
    res = await adapter.parse_wearable_payload({"bpm": 76})
    assert res["heart_rate"] == 76


@pytest.mark.asyncio
async def test_telemetry_parse_endpoint(client: AsyncClient):
    """End-to-end telemetry ingestion endpoint test."""
    payload = {"bpm": 80, "oxygen": 97, "step_count": 6500}
    response = await client.post("/api/v1/telemetry/parse", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert "vitals" in data
    assert data["vitals"]["heart_rate"] == 80
    assert data["telemetry_engine_used"] == "mock"


@pytest.mark.asyncio
async def test_daily_telemetry_upsert_and_summary(db_client: AsyncClient):
    """Upserts 1 daily telemetry record per date and returns a concise doctor/AI summary."""
    res1 = await db_client.post(
        "/api/v1/telemetry/daily", json=_body({"steps": 4200, "resting_hr": 74, "spo2": 98}), headers=_me()
    )
    assert res1.status_code == 200
    first_id = res1.json()["encounter_id"]

    res2 = await db_client.post(
        "/api/v1/telemetry/daily",
        json=_body({"systolic_bp": 122, "diastolic_bp": 78}, source="Manual Entry"),
        headers=_me(),
    )
    assert res2.status_code == 200
    assert res2.json()["encounter_id"] == first_id
    assert res2.json()["vitals_snapshot"]["steps"] == 4200
    assert res2.json()["vitals_snapshot"]["systolic_bp"] == 122

    summary = await db_client.get(f"/api/v1/telemetry/{PID}/summary?days=7", headers=_me())
    assert summary.status_code == 200
    body = summary.json()
    assert body["days_recorded"] == 1
    assert "Avg Steps 4,200" in body["summary_text"]
    assert "Latest BP 122/78 mmHg" in body["summary_text"]


@pytest.mark.asyncio
async def test_daily_write_missing_identity_401(db_client: AsyncClient):
    assert (await db_client.post("/api/v1/telemetry/daily", json=_body({"steps": 1}))).status_code == 401


@pytest.mark.asyncio
async def test_daily_write_unknown_identity_401(db_client: AsyncClient):
    res = await db_client.post("/api/v1/telemetry/daily", json=_body({"steps": 1}), headers=_me(uuid.uuid4()))
    assert res.status_code == 401


@pytest.mark.asyncio
async def test_daily_write_for_other_patient_403(db_client: AsyncClient):
    res = await db_client.post("/api/v1/telemetry/daily", json=_body({"steps": 1}, pid=OTHER_PID), headers=_me())
    assert res.status_code == 403


@pytest.mark.asyncio
async def test_daily_write_missing_patient_profile_404_no_autocreate(db_client: AsyncClient):
    res = await db_client.post(
        "/api/v1/telemetry/daily", json=_body({"steps": 1}, pid=NO_CHART_PID), headers=_me(NO_CHART_PID)
    )
    assert res.status_code == 404
    async with db_client.session_maker() as s:
        assert await s.get(PatientProfile, NO_CHART_PID) is None


@pytest.mark.asyncio
async def test_daily_null_does_not_overwrite(db_client: AsyncClient):
    await db_client.post("/api/v1/telemetry/daily", json=_body({"steps": 5000, "spo2": 97}), headers=_me())
    res = await db_client.post(
        "/api/v1/telemetry/daily", json=_body({"steps": None, "spo2": None, "resting_hr": 70}), headers=_me()
    )
    assert res.status_code == 200
    v = res.json()["vitals_snapshot"]
    assert v["steps"] == 5000 and v["spo2"] == 97 and v["resting_hr"] == 70


@pytest.mark.asyncio
async def test_daily_duplicate_sync_single_row(db_client: AsyncClient):
    for _ in range(3):
        res = await db_client.post("/api/v1/telemetry/daily", json=_body({"steps": 100}), headers=_me())
        assert res.status_code == 200
    async with db_client.session_maker() as s:
        count = await s.scalar(
            select(func.count()).select_from(ClinicalEncounter).where(
                ClinicalEncounter.patient_id == PID, ClinicalEncounter.encounter_class == "TELEMETRY_SYNC"
            )
        )
    assert count == 1


@pytest.mark.asyncio
async def test_daily_client_local_date_stored_as_given(db_client: AsyncClient):
    res = await db_client.post("/api/v1/telemetry/daily", json=_body({"steps": 1}, day="2026-01-31"), headers=_me())
    assert res.status_code == 200
    assert res.json()["encounter_date"] == "2026-01-31"


RANGE_CASES = [
    ("heart_rate", 20, 250),
    ("resting_hr", 20, 250),
    ("spo2", 50, 100),
    ("systolic_bp", 50, 260),
    ("diastolic_bp", 30, 160),
    ("blood_glucose", 20, 600),
    ("steps", 0, 100000),
    ("sleep_minutes", 0, 1440),
]


@pytest.mark.asyncio
@pytest.mark.parametrize("field,lo,hi", RANGE_CASES)
async def test_daily_range_limits(db_client: AsyncClient, field: str, lo: int, hi: int):
    for bad in (lo - 1, hi + 1):
        res = await db_client.post("/api/v1/telemetry/daily", json=_body({field: bad}), headers=_me())
        assert res.status_code == 422, (field, bad)
    for ok in (lo, hi):
        res = await db_client.post("/api/v1/telemetry/daily", json=_body({field: ok}), headers=_me())
        assert res.status_code == 200, (field, ok)


@pytest.mark.asyncio
async def test_summary_as_of_window(db_client: AsyncClient):
    old = date(2026, 3, 10)
    for d in (old, old - timedelta(days=3)):
        res = await db_client.post(
            "/api/v1/telemetry/daily", json=_body({"steps": 1000}, day=d.isoformat()), headers=_me()
        )
        assert res.status_code == 200

    # Default (UTC today) window excludes historic rows.
    res = await db_client.get(f"/api/v1/telemetry/{PID}/summary?days=7", headers=_me())
    assert res.json()["days_recorded"] == 0

    res = await db_client.get(f"/api/v1/telemetry/{PID}/summary?days=7&as_of={old.isoformat()}", headers=_me())
    assert res.json()["days_recorded"] == 2

    # Window ends at as_of: rows after as_of are excluded.
    res = await db_client.get(
        f"/api/v1/telemetry/{PID}/summary?days=2&as_of={(old - timedelta(days=1)).isoformat()}", headers=_me()
    )
    assert res.json()["days_recorded"] == 0
    res = await db_client.get(
        f"/api/v1/telemetry/{PID}/summary?days=7&as_of={(old - timedelta(days=1)).isoformat()}", headers=_me()
    )
    assert res.json()["days_recorded"] == 1
