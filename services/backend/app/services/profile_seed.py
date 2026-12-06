"""Idempotent DEMO profile seed.

DEMO DATA ONLY — every profile here is labelled ``is_demo=True``. Names and
values are generic placeholders; no real medical history is stored.

IDs are deterministic (uuid5) so backend, web and mobile see the same IDs
across restarts and environments. Running the seed repeatedly never creates
duplicates: rows are looked up by primary key and only inserted if missing.
"""
import logging
import uuid
from typing import Dict, List

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.facility import Facility
from app.models.patient import PatientProfile
from app.models.profile import Profile

logger = logging.getLogger(__name__)

_NS = uuid.UUID("5e4a7c05-0000-4000-8000-000000000001")


def demo_id(key: str) -> uuid.UUID:
    return uuid.uuid5(_NS, key)


DEMO_FACILITY_ID = demo_id("facility:demo-hospital")

# --- DEMO patients (generic values only) ---------------------------------
DEMO_PATIENTS: List[Dict] = [
    {"key": "patient:ahsan", "name": "Ahsan", "age": 28, "gender": "Male", "blood_group": "B+", "allergies": ["Penicillin"]},
    {"key": "patient:ali", "name": "Ali", "age": 34, "gender": "Male", "blood_group": "O+", "allergies": ["Sulfa"]},
    {"key": "patient:ashehal", "name": "Ashehal", "age": 25, "gender": "Female",
     "blood_group": "A+", "allergies": ["Aspirin"]},
    {"key": "patient:fatima-zahra", "name": "Fatima Zahra", "age": 41, "gender": "Female",
     "blood_group": "AB+", "allergies": ["Ibuprofen"]},
    {"key": "patient:hira-malik", "name": "Hira Malik", "age": 30, "gender": "Female",
     "blood_group": "O-", "allergies": ["Latex"]},
]

# --- DEMO staff / admin / research profiles ------------------------------
DEMO_STAFF: List[Dict] = [
    {"key": "doctor:ayesha-malik", "name": "Dr. Ayesha Malik", "role": "doctor", "specialty": "Cardiology", "facility": True},
    {"key": "doctor:tariq-khan", "name": "Dr. Tariq Khan", "role": "doctor",
     "specialty": "Internal Medicine", "facility": True},
    {"key": "registrar:bilal-ahmed", "name": "Bilal Ahmed", "role": "registrar", "facility": True},
    {"key": "hospital_admin:sanaullah-qureshi", "name": "Sanaullah Qureshi", "role": "hospital_admin", "facility": True},
    {"key": "super_admin:1", "name": "Super Admin 1", "role": "super_admin"},
    {"key": "super_admin:2", "name": "Super Admin 2", "role": "super_admin"},
    {"key": "super_admin:3", "name": "Super Admin 3", "role": "super_admin"},
    {"key": "researcher:nadia-hussain", "name": "Dr. Nadia Hussain", "role": "researcher"},
]


async def seed_demo_profiles(db: AsyncSession) -> int:
    """Insert any missing DEMO profiles. Returns number of profiles inserted."""
    inserted = 0

    if await db.get(Facility, DEMO_FACILITY_ID) is None:
        existing = await db.execute(select(Facility).where(Facility.code == "DEMO-HOSP"))
        if existing.scalars().first() is None:
            db.add(Facility(
                id=DEMO_FACILITY_ID,
                name="SehatKosh Demo Hospital",
                code="DEMO-HOSP",
                facility_type="PUBLIC_TERTIARY",
            ))
            await db.flush()
    facility = await db.get(Facility, DEMO_FACILITY_ID)
    facility_id = facility.id if facility else None

    for i, p in enumerate(DEMO_PATIENTS, start=1):
        pid = demo_id(p["key"])
        if await db.get(Profile, pid) is None:
            db.add(Profile(id=pid, display_name=p["name"], role="patient", is_demo=True))
            inserted += 1
        if await db.get(PatientProfile, pid) is None:
            db.add(PatientProfile(
                id=pid,
                mrn=f"DEMO-MRN-{i:03d}",
                cnic=None,
                cnic_masked=f"00000-*****0{i}-0",
                phone_masked=f"+92-300-***000{i}",
                blood_group=p["blood_group"],
                full_name=p["name"],
                age=p["age"],
                gender=p["gender"],
                allergies=list(p["allergies"]),
            ))

    for s in DEMO_STAFF:
        sid = demo_id(s["key"])
        if await db.get(Profile, sid) is None:
            db.add(Profile(
                id=sid,
                display_name=s["name"],
                role=s["role"],
                specialty=s.get("specialty"),
                facility_id=facility_id if s.get("facility") else None,
                is_demo=True,
            ))
            inserted += 1

    await db.commit()
    if inserted:
        logger.info("Seeded %d demo profiles", inserted)
    return inserted
