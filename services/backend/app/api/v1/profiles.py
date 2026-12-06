from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.models.patient import PatientProfile
from app.models.profile import Profile

router = APIRouter(prefix="/profiles", tags=["Profiles"])


class ProfileListItem(BaseModel):
    id: UUID
    display_name: str
    role: str


class ProfileDetail(BaseModel):
    id: UUID
    display_name: str
    role: str
    facility_id: Optional[UUID] = None
    specialty: Optional[str] = None
    is_demo: bool
    # Patient fields — sourced from patient_profiles (single canonical copy).
    mrn: Optional[str] = None
    age: Optional[int] = None
    gender: Optional[str] = None
    blood_group: Optional[str] = None
    allergies: List[str] = []
    phone: Optional[str] = None
    cnic: Optional[str] = None


@router.get("", response_model=List[ProfileListItem], summary="Login picker profile list")
async def list_profiles(db: AsyncSession = Depends(get_db)) -> List[ProfileListItem]:
    res = await db.execute(select(Profile).order_by(Profile.role, Profile.display_name))
    return [ProfileListItem(id=p.id, display_name=p.display_name, role=p.role) for p in res.scalars()]


@router.get("/{profile_id}", response_model=ProfileDetail, summary="Full profile details")
async def get_profile(profile_id: UUID, db: AsyncSession = Depends(get_db)) -> ProfileDetail:
    profile = await db.get(Profile, profile_id)
    if profile is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found")
    detail = ProfileDetail(
        id=profile.id,
        display_name=profile.display_name,
        role=profile.role,
        facility_id=profile.facility_id,
        specialty=profile.specialty,
        is_demo=profile.is_demo,
    )
    if profile.role == "patient":
        pp = await db.get(PatientProfile, profile.id)
        if pp is not None:
            detail.mrn = pp.mrn
            detail.age = pp.age
            detail.gender = pp.gender
            detail.blood_group = pp.blood_group
            detail.allergies = [a for a in (pp.allergies or []) if isinstance(a, str)]
            detail.phone = pp.phone_masked
            detail.cnic = pp.cnic_masked
    return detail
