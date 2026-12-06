import uuid
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Optional

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, String, Text
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import UUID

from app.models.base import Base

if TYPE_CHECKING:
    from app.models.patient import PatientProfile
    from app.models.facility import Facility


_UUID = UUID(as_uuid=True).with_variant(PG_UUID(as_uuid=True), "postgresql")

CONSENT_REQUEST_STATUSES = ("pending", "approved", "denied", "expired", "revoked")


class ConsentGrant(Base):
    __tablename__ = "consent_grants"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True).with_variant(PG_UUID(as_uuid=True), "postgresql"),
        primary_key=True,
        default=uuid.uuid4,
    )
    patient_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True).with_variant(PG_UUID(as_uuid=True), "postgresql"),
        ForeignKey("patient_profiles.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    physician_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True).with_variant(PG_UUID(as_uuid=True), "postgresql"),
        nullable=False,
        index=True,
    )
    facility_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True).with_variant(PG_UUID(as_uuid=True), "postgresql"),
        ForeignKey("facilities.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    status: Mapped[str] = mapped_column(String(20), default="active", nullable=False)  # active, expired, revoked
    granted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )
    is_break_glass: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    justification: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    request_id: Mapped[Optional[uuid.UUID]] = mapped_column(_UUID, nullable=True)

    patient: Mapped["PatientProfile"] = relationship(
        "PatientProfile",
        back_populates="consent_grants",
    )
    facility: Mapped[Optional["Facility"]] = relationship("Facility")


class ConsentRequest(Base):
    """Registrar-initiated (or doctor extension) request awaiting patient decision."""

    __tablename__ = "consent_requests"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending','approved','denied','expired','revoked')",
            name="ck_consent_requests_status",
        ),
        CheckConstraint("kind IN ('access','extension')", name="ck_consent_requests_kind"),
    )

    id: Mapped[uuid.UUID] = mapped_column(_UUID, primary_key=True, default=uuid.uuid4)
    patient_id: Mapped[uuid.UUID] = mapped_column(
        _UUID, ForeignKey("patient_profiles.id", ondelete="CASCADE"), nullable=False, index=True
    )
    doctor_id: Mapped[uuid.UUID] = mapped_column(_UUID, nullable=False, index=True)
    requested_by: Mapped[uuid.UUID] = mapped_column(_UUID, nullable=False)
    kind: Mapped[str] = mapped_column(String(20), default="access", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="pending", nullable=False, index=True)
    reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    source_grant_id: Mapped[Optional[uuid.UUID]] = mapped_column(_UUID, nullable=True)
    grant_id: Mapped[Optional[uuid.UUID]] = mapped_column(_UUID, nullable=True)
