"""Canonical profiles: seed idempotency, picker/detail endpoints, identity guard."""
import uuid
from datetime import datetime, timedelta, timezone

import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.database import get_db
from app.main import app
from app.models.base import Base
from app.models.consent import ConsentGrant
from app.models.encounter import ClinicalEncounter
from app.models.patient import PatientProfile
from app.models.profile import Profile
from app.services.profile_seed import DEMO_PATIENTS, DEMO_STAFF, demo_id, seed_demo_profiles

engine = create_async_engine("sqlite+aiosqlite:///:memory:", connect_args={"check_same_thread": False})
Session = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

AHSAN = demo_id("patient:ahsan")
ALI = demo_id("patient:ali")
DR_AYESHA = demo_id("doctor:ayesha-malik")
DR_TARIQ = demo_id("doctor:tariq-khan")
SUPER1 = demo_id("super_admin:1")
RESEARCHER = demo_id("researcher:nadia-hussain")
REGISTRAR = demo_id("registrar:bilal-ahmed")
UNKNOWN = uuid.uuid4()


@pytest_asyncio.fixture(autouse=True)
async def db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async def _get_db():
        async with Session() as s:
            yield s

    app.dependency_overrides[get_db] = _get_db
    async with Session() as s:
        await seed_demo_profiles(s)
    yield
    app.dependency_overrides.clear()
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)


@pytest_asyncio.fixture
async def client():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as ac:
        yield ac


# --- seed --------------------------------------------------------------------
async def test_seed_is_idempotent():
    async with Session() as s:
        assert await seed_demo_profiles(s) == 0
        assert await seed_demo_profiles(s) == 0
        total = (await s.execute(select(func.count()).select_from(Profile))).scalar_one()
        patients = (await s.execute(select(func.count()).select_from(PatientProfile))).scalar_one()
    assert total == len(DEMO_PATIENTS) + len(DEMO_STAFF) == 13
    assert patients == 5


async def test_seed_roles_and_demo_flag():
    async with Session() as s:
        rows = (await s.execute(select(Profile))).scalars().all()
    roles = {}
    for r in rows:
        assert r.is_demo is True
        roles[r.role] = roles.get(r.role, 0) + 1
    assert roles == {"patient": 5, "doctor": 2, "registrar": 1, "hospital_admin": 1, "super_admin": 3, "researcher": 1}
    names = {r.display_name for r in rows}
    assert {"Ahsan", "Ali", "Ashehal", "Fatima Zahra", "Hira Malik", "Super Admin 1", "Dr. Nadia Hussain"} <= names


# --- endpoints ---------------------------------------------------------------
async def test_list_profiles_picker_fields_only(client):
    res = await client.get("/api/v1/profiles")
    assert res.status_code == 200
    data = res.json()
    assert len(data) == 13
    assert all(set(p) == {"id", "display_name", "role"} for p in data)


async def test_get_patient_profile_reads_canonical_patient_row(client):
    res = await client.get(f"/api/v1/profiles/{AHSAN}")
    assert res.status_code == 200
    body = res.json()
    assert body["role"] == "patient" and body["display_name"] == "Ahsan"
    assert body["allergies"] == ["Penicillin"] and body["blood_group"] == "B+"
    # Dossier banner reads the same row (no second copy)
    now = datetime.now(timezone.utc)
    async with Session() as s:
        s.add(ConsentGrant(patient_id=AHSAN, physician_id=DR_AYESHA, status="active",
                           granted_at=now, expires_at=now + timedelta(hours=24)))
        await s.commit()
    dossier = await client.get(f"/api/v1/patients/{AHSAN}/dossier", headers={"X-Physician-Id": str(DR_AYESHA)})
    assert dossier.status_code == 200
    assert dossier.json()["allergies"] == ["Penicillin"]


async def test_get_doctor_profile(client):
    body = (await client.get(f"/api/v1/profiles/{DR_AYESHA}")).json()
    assert body["specialty"] == "Cardiology" and body["facility_id"] is not None


async def test_get_profile_404(client):
    assert (await client.get(f"/api/v1/profiles/{UNKNOWN}")).status_code == 404


async def test_safety_check_uses_profile_allergies(client):
    res = await client.post(
        "/api/v1/clinical/check-interactions",
        json={"patient_id": str(AHSAN), "proposed_medications": ["Amoxicillin 500mg"]},
    )
    assert res.status_code == 200
    assert res.json()["safe"] is False
    assert any("enicillin" in a["trigger"] or "enicillin" in a["detail"] for a in res.json()["alerts"])


# --- audit logs (super_admin only) -------------------------------------------
async def test_audit_logs_missing_header_401(client):
    assert (await client.get("/api/v1/audit/logs")).status_code == 401


async def test_audit_logs_unknown_id_401(client):
    res = await client.get("/api/v1/audit/logs", headers={"X-Admin-Id": str(UNKNOWN)})
    assert res.status_code == 401


async def test_audit_logs_malformed_id_401(client):
    res = await client.get("/api/v1/audit/logs", headers={"X-Admin-Id": "not-a-uuid"})
    assert res.status_code == 401


async def test_audit_logs_wrong_role_403(client):
    res = await client.get("/api/v1/audit/logs", headers={"X-Admin-Id": str(REGISTRAR)})
    assert res.status_code == 403
    res = await client.get("/api/v1/audit/logs", headers={"X-Patient-Id": str(AHSAN)})
    assert res.status_code == 403


async def test_audit_logs_super_admin_ok(client):
    res = await client.get("/api/v1/audit/logs", headers={"X-Admin-Id": str(SUPER1)})
    assert res.status_code == 200
    res = await client.get("/api/v1/audit/logs", headers={"X-Actor-Id": str(SUPER1)})
    assert res.status_code == 200


# --- research export (researcher | super_admin) ------------------------------
async def test_research_export_unknown_401(client):
    res = await client.post("/api/v1/research/export", json={}, headers={"X-Researcher-Id": str(UNKNOWN)})
    assert res.status_code == 401


async def test_research_export_wrong_role_403(client):
    res = await client.post("/api/v1/research/export", json={}, headers={"X-Physician-Id": str(DR_AYESHA)})
    assert res.status_code == 403


async def test_research_export_allowed_roles(client):
    r1 = await client.post("/api/v1/research/export", json={}, headers={"X-Researcher-Id": str(RESEARCHER)})
    r2 = await client.post("/api/v1/research/export", json={}, headers={"X-Admin-Id": str(SUPER1)})
    assert r1.status_code == 200 and r2.status_code == 200
    assert len(r1.json()) == 5


# --- telemetry summary (self patient | consented doctor) ---------------------
async def _seed_telemetry():
    async with Session() as s:
        s.add(ClinicalEncounter(
            id=uuid.uuid4(),
            patient_id=AHSAN,
            physician_name="Wearable",
            facility_name="Wearable",
            encounter_date=datetime.now(timezone.utc).date(),
            document_s3_key="",
            encounter_class="TELEMETRY_SYNC",
            vitals_snapshot={"steps": 1000},
            fhir_bundle={},
        ))
        await s.commit()


async def test_telemetry_summary_missing_401(client):
    assert (await client.get(f"/api/v1/telemetry/{AHSAN}/summary")).status_code == 401


async def test_telemetry_summary_unknown_401(client):
    res = await client.get(f"/api/v1/telemetry/{AHSAN}/summary", headers={"X-Patient-Id": str(UNKNOWN)})
    assert res.status_code == 401


async def test_telemetry_summary_self_ok(client):
    await _seed_telemetry()
    res = await client.get(f"/api/v1/telemetry/{AHSAN}/summary", headers={"X-Patient-Id": str(AHSAN)})
    assert res.status_code == 200


async def test_telemetry_summary_other_patient_403(client):
    res = await client.get(f"/api/v1/telemetry/{AHSAN}/summary", headers={"X-Patient-Id": str(ALI)})
    assert res.status_code == 403


async def test_telemetry_summary_wrong_role_403(client):
    res = await client.get(f"/api/v1/telemetry/{AHSAN}/summary", headers={"X-Admin-Id": str(SUPER1)})
    assert res.status_code == 403


async def test_telemetry_summary_doctor_without_consent_403(client):
    res = await client.get(f"/api/v1/telemetry/{AHSAN}/summary", headers={"X-Physician-Id": str(DR_TARIQ)})
    assert res.status_code == 403


async def test_telemetry_summary_doctor_with_consent_ok(client):
    now = datetime.now(timezone.utc)
    async with Session() as s:
        s.add(ConsentGrant(
            patient_id=AHSAN, physician_id=DR_AYESHA, status="active",
            granted_at=now, expires_at=now + timedelta(hours=24),
        ))
        await s.commit()
    res = await client.get(f"/api/v1/telemetry/{AHSAN}/summary", headers={"X-Physician-Id": str(DR_AYESHA)})
    assert res.status_code == 200
    # Other doctor still blocked
    res = await client.get(f"/api/v1/telemetry/{AHSAN}/summary", headers={"X-Physician-Id": str(DR_TARIQ)})
    assert res.status_code == 403
