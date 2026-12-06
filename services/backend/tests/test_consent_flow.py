"""Server-side consent flow: registrar request -> patient approve -> doctor 24h access."""
import uuid
from datetime import datetime, timedelta, timezone

import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core import clock
from app.core.database import get_db
from app.main import app
from app.models.audit import AuditLog
from app.models.base import Base
from app.models.consent import ConsentGrant
from app.services.profile_seed import demo_id, seed_demo_profiles

engine = create_async_engine("sqlite+aiosqlite:///:memory:", connect_args={"check_same_thread": False})
Session = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)

PATIENT = demo_id("patient:ahsan")
OTHER_PATIENT = demo_id("patient:ali")
DOCTOR = demo_id("doctor:ayesha-malik")
OTHER_DOCTOR = demo_id("doctor:tariq-khan")
REGISTRAR = demo_id("registrar:bilal-ahmed")

T0 = datetime(2026, 12, 6, 9, 0, tzinfo=timezone.utc)


class FakeClock:
    def __init__(self, now):
        self.now = now

    def __call__(self):
        return self.now

    def advance(self, **kw):
        self.now += timedelta(**kw)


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
    clock.reset_clock()
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)


@pytest_asyncio.fixture
def fake_clock():
    c = FakeClock(T0)
    clock.set_clock(c)
    return c


@pytest_asyncio.fixture
async def client():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as ac:
        yield ac


def reg(h=REGISTRAR):
    return {"X-Admin-Id": str(h)}


def pat(p=PATIENT):
    return {"X-Patient-Id": str(p)}


def doc(d=DOCTOR):
    return {"X-Physician-Id": str(d)}


async def audit_actions():
    async with Session() as s:
        return [r.action_type for r in (await s.execute(select(AuditLog).order_by(AuditLog.timestamp))).scalars()]


async def request_and_approve(client):
    r = await client.post(
        "/api/v1/consent/requests",
        json={"patient_id": str(PATIENT), "doctor_id": str(DOCTOR)},
        headers=reg(),
    )
    assert r.status_code == 201, r.text
    req_id = r.json()["id"]
    a = await client.post(f"/api/v1/consent/requests/{req_id}/approve", headers=pat())
    assert a.status_code == 201, a.text
    return req_id, a.json()


async def dossier(client, d=DOCTOR):
    return await client.get(f"/api/v1/patients/{PATIENT}/dossier", headers=doc(d))


# --- happy path ----------------------------------------------------------------
async def test_full_happy_path(client, fake_clock):
    assert (await dossier(client)).status_code == 403

    r = await client.post(
        "/api/v1/consent/requests",
        json={"patient_id": str(PATIENT), "doctor_id": str(DOCTOR), "reason": "OPD visit"},
        headers=reg(),
    )
    assert r.status_code == 201
    req = r.json()
    assert req["status"] == "pending" and req["requested_by"] == str(REGISTRAR)

    # Both sides poll.
    p = await client.get(f"/api/v1/consent/requests?patient_id={PATIENT}", headers=pat())
    d = await client.get(f"/api/v1/consent/requests?doctor_id={DOCTOR}", headers=doc())
    assert [x["id"] for x in p.json()] == [req["id"]] == [x["id"] for x in d.json()]

    a = await client.post(f"/api/v1/consent/requests/{req['id']}/approve", headers=pat())
    assert a.status_code == 201
    grant = a.json()
    assert grant["physician_id"] == str(DOCTOR) and grant["request_id"] == req["id"]
    granted = datetime.fromisoformat(grant["granted_at"])
    expires = datetime.fromisoformat(grant["expires_at"])
    assert expires - granted == timedelta(hours=24)

    polled = (await client.get(f"/api/v1/consent/requests?doctor_id={DOCTOR}", headers=doc())).json()[0]
    assert polled["status"] == "approved" and polled["grant_id"] == grant["id"]

    res = await dossier(client)
    assert res.status_code == 200
    assert res.json()["consent"]["grant_id"] == grant["id"]
    tel = await client.get(f"/api/v1/telemetry/{PATIENT}/summary", headers=doc())
    assert tel.status_code == 200
    enc = await client.get(f"/api/v1/encounters/patient/{PATIENT}", headers=doc())
    assert enc.status_code == 200
    # Other doctor still locked out.
    assert (await dossier(client, OTHER_DOCTOR)).status_code == 403

    chk = (await client.get(f"/api/v1/consent/check?patient_id={PATIENT}&physician_id={DOCTOR}")).json()
    assert chk["active"] is True


async def test_role_guards(client, fake_clock):
    body = {"patient_id": str(PATIENT), "doctor_id": str(DOCTOR)}
    assert (await client.post("/api/v1/consent/requests", json=body, headers=doc())).status_code == 403
    assert (await client.post("/api/v1/consent/requests", json=body, headers=pat())).status_code == 403
    assert (await client.post("/api/v1/consent/requests", json=body)).status_code == 401
    req_id = (await client.post("/api/v1/consent/requests", json=body, headers=reg())).json()["id"]
    # Registrar / doctor / other patient cannot approve.
    assert (await client.post(f"/api/v1/consent/requests/{req_id}/approve", headers=reg())).status_code == 403
    assert (await client.post(f"/api/v1/consent/requests/{req_id}/approve", headers=doc())).status_code == 403
    assert (await client.post(f"/api/v1/consent/requests/{req_id}/approve", headers=pat(OTHER_PATIENT))).status_code == 403
    # Patient cannot poll someone else's requests.
    assert (await client.get(f"/api/v1/consent/requests?patient_id={PATIENT}", headers=pat(OTHER_PATIENT))).status_code == 403
    assert (await client.get("/api/v1/consent/requests", headers=reg())).status_code == 400


async def test_patient_self_dossier_without_consent(client, fake_clock):
    res = await client.get(f"/api/v1/patients/{PATIENT}/dossier", headers=pat())
    assert res.status_code == 200
    assert res.json()["consent"] is None


# --- deny ----------------------------------------------------------------------
async def test_deny_blocks_access(client, fake_clock):
    r = await client.post(
        "/api/v1/consent/requests",
        json={"patient_id": str(PATIENT), "doctor_id": str(DOCTOR)},
        headers=reg(),
    )
    req_id = r.json()["id"]
    dn = await client.post(f"/api/v1/consent/requests/{req_id}/deny", headers=pat())
    assert dn.status_code == 200 and dn.json()["status"] == "denied"
    assert (await client.post(f"/api/v1/consent/requests/{req_id}/approve", headers=pat())).status_code == 409
    assert (await dossier(client)).status_code == 403


# --- expiry --------------------------------------------------------------------
async def test_grant_expires_after_24h(client, fake_clock):
    await request_and_approve(client)
    fake_clock.advance(hours=23, minutes=59)
    assert (await dossier(client)).status_code == 200
    fake_clock.advance(minutes=2)
    res = await dossier(client)
    assert res.status_code == 403
    assert "expired" in res.json()["detail"].lower()
    assert (await client.get(f"/api/v1/telemetry/{PATIENT}/summary", headers=doc())).status_code == 403
    chk = (await client.get(f"/api/v1/consent/check?patient_id={PATIENT}&physician_id={DOCTOR}")).json()
    assert chk["active"] is False
    assert "CONSENT_EXPIRED_ACCESS_ATTEMPT" in await audit_actions()


async def test_pending_request_expires(client, fake_clock):
    r = await client.post(
        "/api/v1/consent/requests",
        json={"patient_id": str(PATIENT), "doctor_id": str(DOCTOR)},
        headers=reg(),
    )
    req_id = r.json()["id"]
    fake_clock.advance(hours=25)
    polled = (await client.get(f"/api/v1/consent/requests?patient_id={PATIENT}", headers=pat())).json()
    assert polled[0]["status"] == "expired"
    assert (await client.post(f"/api/v1/consent/requests/{req_id}/approve", headers=pat())).status_code == 409


# --- revoke --------------------------------------------------------------------
async def test_revoke_denies_read(client, fake_clock):
    req_id, grant = await request_and_approve(client)
    assert (await dossier(client)).status_code == 200

    # Only the owning patient may revoke.
    assert (await client.post(f"/api/v1/consent/grants/{grant['id']}/revoke", headers=doc())).status_code == 403
    assert (await client.post(f"/api/v1/consent/grants/{grant['id']}/revoke", headers=pat(OTHER_PATIENT))).status_code == 403

    rv = await client.post(f"/api/v1/consent/grants/{grant['id']}/revoke", headers=pat())
    assert rv.status_code == 200
    assert rv.json()["status"] == "revoked" and rv.json()["revoked_at"]
    assert (await client.post(f"/api/v1/consent/grants/{grant['id']}/revoke", headers=pat())).status_code == 409

    assert (await dossier(client)).status_code == 403
    assert (await client.get(f"/api/v1/encounters/patient/{PATIENT}", headers=doc())).status_code == 403
    chk = (await client.get(f"/api/v1/consent/check?patient_id={PATIENT}&physician_id={DOCTOR}")).json()
    assert chk["active"] is False and "revoked" in chk["message"].lower()
    polled = (await client.get(f"/api/v1/consent/requests?doctor_id={DOCTOR}", headers=doc())).json()
    assert polled[0]["status"] == "revoked"
    assert "CONSENT_REVOKED_ACCESS_ATTEMPT" in await audit_actions()


async def test_legacy_grant_respects_revoked_at(client, fake_clock):
    g = await client.post(
        "/api/v1/consent/grant", json={"patient_id": str(PATIENT), "physician_id": str(DOCTOR)}, headers=pat()
    )
    assert g.status_code == 201
    assert (await dossier(client)).status_code == 200
    async with Session() as s:
        row = await s.get(ConsentGrant, uuid.UUID(g.json()["id"]))
        row.revoked_at = fake_clock()
        await s.commit()
    assert (await dossier(client)).status_code == 403


# --- extension -----------------------------------------------------------------
async def test_extension_request(client, fake_clock):
    _, grant = await request_and_approve(client)
    r_other = await client.post(f"/api/v1/consent/grants/{grant['id']}/extend-request", headers=doc(OTHER_DOCTOR))
    assert r_other.status_code == 403
    assert (await client.post(f"/api/v1/consent/grants/{grant['id']}/extend-request", headers=pat())).status_code == 403
    ex = await client.post(
        f"/api/v1/consent/grants/{grant['id']}/extend-request",
        json={"reason": "follow-up labs"},
        headers=doc(),
    )
    assert ex.status_code == 201
    body = ex.json()
    assert body["kind"] == "extension" and body["source_grant_id"] == grant["id"] and body["status"] == "pending"

    fake_clock.advance(hours=20)
    new = await client.post(f"/api/v1/consent/requests/{body['id']}/approve", headers=pat())
    assert new.status_code == 201
    fake_clock.advance(hours=10)  # original expired; extension still valid
    assert (await dossier(client)).status_code == 200


# --- break-glass ---------------------------------------------------------------
async def test_break_glass_validation_and_2h_grant(client, fake_clock):
    base = {
        "patient_id": str(PATIENT),
        "physician_id": str(OTHER_DOCTOR),
        "treating_physician_name": "Dr. Tariq Khan",
        "witness_staff_id": "NURSE-042",
        "justification": "Unconscious patient in ER after road traffic accident.",
    }
    r_short = await client.post("/api/v1/consent/break-glass", headers=reg(), json={**base, "justification": "too short"})
    assert r_short.status_code == 422
    r_ws = await client.post(
        "/api/v1/consent/break-glass",
        headers=reg(),
        json={**base, "justification": " " * 25 + "short"},
    )
    assert r_ws.status_code == 422
    no_witness = {k: v for k, v in base.items() if k != "witness_staff_id"}
    assert (await client.post("/api/v1/consent/break-glass", headers=reg(), json=no_witness)).status_code == 422
    r_blank = await client.post("/api/v1/consent/break-glass", headers=reg(), json={**base, "witness_staff_id": "  "})
    assert r_blank.status_code == 422

    r = await client.post("/api/v1/consent/break-glass", headers=reg(), json=base)
    assert r.status_code == 201
    g = r.json()
    assert g["is_break_glass"] is True
    assert datetime.fromisoformat(g["expires_at"]) - datetime.fromisoformat(g["granted_at"]) == timedelta(hours=2)

    assert (await dossier(client, OTHER_DOCTOR)).status_code == 200
    fake_clock.advance(hours=2, minutes=1)
    assert (await dossier(client, OTHER_DOCTOR)).status_code == 403

    async with Session() as s:
        crit = (await s.execute(select(AuditLog).where(AuditLog.action_type == "BREAK_GLASS_OVERRIDE"))).scalars().all()
    assert len(crit) == 1 and crit[0].severity == "CRITICAL"


# --- audit ---------------------------------------------------------------------
async def test_audit_rows_for_every_action(client, fake_clock):
    await dossier(client)  # denied access
    req_id, grant = await request_and_approve(client)
    await client.post(f"/api/v1/consent/grants/{grant['id']}/extend-request", headers=doc())
    r2 = await client.post(
        "/api/v1/consent/requests",
        json={"patient_id": str(PATIENT), "doctor_id": str(OTHER_DOCTOR)},
        headers=reg(),
    )
    await client.post(f"/api/v1/consent/requests/{r2.json()['id']}/deny", headers=pat())
    await client.post(f"/api/v1/consent/grants/{grant['id']}/revoke", headers=pat())
    await client.post(
        "/api/v1/consent/break-glass",
        headers=reg(),
        json={
            "patient_id": str(OTHER_PATIENT),
            "physician_id": str(DOCTOR),
            "treating_physician_name": "Dr. Ayesha Malik",
            "witness_staff_id": "NURSE-007",
            "justification": "Anaphylaxis, patient unable to consent verbally.",
        },
    )
    actions = await audit_actions()
    for expected in (
        "UNAUTHORIZED_ACCESS_ATTEMPT",
        "CONSENT_REQUESTED",
        "CONSENT_APPROVED",
        "CONSENT_EXTENSION_REQUESTED",
        "CONSENT_DENIED",
        "CONSENT_REVOKED",
        "BREAK_GLASS_OVERRIDE",
    ):
        assert expected in actions, (expected, actions)
    assert actions.count("CONSENT_REQUESTED") == 2


async def test_audit_rows_are_append_only(client, fake_clock):
    await dossier(client)
    async with Session() as s:
        row = (await s.execute(select(AuditLog))).scalars().first()
        row.severity = "INFO"
        try:
            await s.commit()
            raise AssertionError("update should be rejected")
        except RuntimeError:
            await s.rollback()
        row = (await s.execute(select(AuditLog))).scalars().first()
        await s.delete(row)
        try:
            await s.commit()
            raise AssertionError("delete should be rejected")
        except RuntimeError:
            await s.rollback()
    # No mutation routes exposed.
    paths = {(r.path, m) for r in app.routes for m in getattr(r, "methods", set())}
    assert not any("audit" in p and m in {"PUT", "PATCH", "DELETE"} for p, m in paths)


# --- identity guards on /consent/grant and /consent/break-glass ---------------
def _grant_body(p=PATIENT, d=DOCTOR):
    return {"patient_id": str(p), "physician_id": str(d)}


def _bg_body(**kw):
    body = {
        "patient_id": str(PATIENT),
        "physician_id": str(DOCTOR),
        "treating_physician_name": "Dr. Ayesha Malik",
        "witness_staff_id": "NURSE-042",
        "justification": "Unconscious patient in ER after road traffic accident.",
    }
    body.update(kw)
    return body


async def test_grant_requires_identity_header(client):
    assert (await client.post("/api/v1/consent/grant", json=_grant_body())).status_code == 401


async def test_grant_rejects_non_patient_roles(client):
    for h in (doc(), reg()):
        assert (await client.post("/api/v1/consent/grant", json=_grant_body(), headers=h)).status_code == 403


async def test_grant_rejects_other_patients_id(client):
    r = await client.post("/api/v1/consent/grant", json=_grant_body(p=OTHER_PATIENT), headers=pat())
    assert r.status_code == 403


async def test_grant_happy_path(client, fake_clock):
    r = await client.post("/api/v1/consent/grant", json=_grant_body(), headers=pat())
    assert r.status_code == 201
    assert r.json()["patient_id"] == str(PATIENT) and r.json()["physician_id"] == str(DOCTOR)
    assert (await dossier(client)).status_code == 200


async def test_break_glass_requires_identity_header(client):
    assert (await client.post("/api/v1/consent/break-glass", json=_bg_body())).status_code == 401


async def test_break_glass_rejects_non_registrar_roles(client):
    for h in (doc(), pat()):
        assert (await client.post("/api/v1/consent/break-glass", json=_bg_body(), headers=h)).status_code == 403


async def test_break_glass_doctor_id_validation(client):
    no_doc = {k: v for k, v in _bg_body().items() if k != "physician_id"}
    assert (await client.post("/api/v1/consent/break-glass", json=no_doc, headers=reg())).status_code == 422
    bad = await client.post("/api/v1/consent/break-glass", json=_bg_body(physician_id="not-a-uuid"), headers=reg())
    assert bad.status_code == 422
    unknown = await client.post(
        "/api/v1/consent/break-glass", json=_bg_body(physician_id=str(uuid.uuid4())), headers=reg()
    )
    assert unknown.status_code == 422
    not_doc = await client.post(
        "/api/v1/consent/break-glass", json=_bg_body(physician_id=str(OTHER_PATIENT)), headers=reg()
    )
    assert not_doc.status_code == 422
    self_auth = await client.post(
        "/api/v1/consent/break-glass", json=_bg_body(physician_id=str(REGISTRAR)), headers=reg()
    )
    assert self_auth.status_code in (400, 403, 422)


async def test_break_glass_short_justification(client):
    r = await client.post("/api/v1/consent/break-glass", json=_bg_body(justification="too short"), headers=reg())
    assert r.status_code == 422


async def test_break_glass_happy_path_audits_registrar_and_doctor(client, fake_clock):
    r = await client.post("/api/v1/consent/break-glass", json=_bg_body(), headers=reg())
    assert r.status_code == 201
    assert r.json()["physician_id"] == str(DOCTOR) and r.json()["is_break_glass"] is True
    async with Session() as s:
        rows = (await s.execute(select(AuditLog).where(AuditLog.action_type.like("BREAK_GLASS_%")))).scalars().all()
    by_action = {row.action_type: row for row in rows}
    assert by_action["BREAK_GLASS_OVERRIDE"].actor_id == str(REGISTRAR)
    assert by_action["BREAK_GLASS_AUTHORIZER"].actor_id == str(DOCTOR)
    assert all(row.patient_id == str(PATIENT) and row.severity == "CRITICAL" for row in rows)


# --- caller identity (B2) ----------------------------------------------------------
async def test_dossier_unknown_patient_header_is_401(client, fake_clock):
    unknown = uuid.uuid4()
    res = await client.get(f"/api/v1/patients/{unknown}/dossier", headers=pat(unknown))
    assert res.status_code == 401
    assert (await client.get(f"/api/v1/patients/{PATIENT}/dossier")).status_code == 401


async def test_dossier_actor_cannot_claim_other_physician(client, fake_clock):
    await request_and_approve(client)  # Ayesha holds an active grant
    res = await client.get(
        f"/api/v1/patients/{PATIENT}/dossier?physician_id={DOCTOR}",
        headers={"X-Actor-Id": str(OTHER_DOCTOR)},
    )
    assert res.status_code == 403
    assert (await client.get(
        f"/api/v1/patients/{PATIENT}/dossier", headers={"X-Actor-Id": str(uuid.uuid4())}
    )).status_code == 401
    ok = await client.get(f"/api/v1/patients/{PATIENT}/dossier", headers={"X-Actor-Id": str(DOCTOR)})
    assert ok.status_code == 200, ok.text
