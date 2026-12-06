import uuid
from datetime import date

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.database import get_db
from app.main import app
from app.models.base import Base
from app.models.profile import Profile
from app.modules.telemetry.interface import TelemetryProcessor
from app.modules.telemetry.registry import get_telemetry_adapter


@pytest_asyncio.fixture
async def db_client():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", connect_args={"check_same_thread": False})
    session_maker = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async def _override_db():
        async with session_maker() as session:
            yield session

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
    pid = str(uuid.uuid4())
    today = date.today().isoformat()

    res1 = await db_client.post(
        "/api/v1/telemetry/daily",
        json={
            "patient_id": pid,
            "encounter_date": today,
            "source": "Health Connect",
            "vitals_snapshot": {"steps": 4200, "resting_hr": 74, "spo2": 98},
        },
    )
    assert res1.status_code == 200
    first_id = res1.json()["encounter_id"]

    res2 = await db_client.post(
        "/api/v1/telemetry/daily",
        json={
            "patient_id": pid,
            "encounter_date": today,
            "source": "Manual Entry",
            "vitals_snapshot": {"systolic_bp": 122, "diastolic_bp": 78},
        },
    )
    assert res2.status_code == 200
    assert res2.json()["encounter_id"] == first_id
    assert res2.json()["vitals_snapshot"]["steps"] == 4200
    assert res2.json()["vitals_snapshot"]["systolic_bp"] == 122

    # Summary is identity-guarded: caller must be this patient's canonical profile.
    async with db_client.session_maker() as session:
        session.add(Profile(id=uuid.UUID(pid), display_name="Telemetry Patient", role="patient"))
        await session.commit()
    summary = await db_client.get(
        f"/api/v1/telemetry/{pid}/summary?days=7", headers={"X-Patient-Id": pid}
    )
    assert summary.status_code == 200
    body = summary.json()
    assert body["days_recorded"] == 1
    assert "Avg Steps 4,200" in body["summary_text"]
    assert "Latest BP 122/78 mmHg" in body["summary_text"]
