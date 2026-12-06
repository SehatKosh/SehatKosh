"""consent_requests table + consent_grants.revoked_at / request_id

Revision ID: 0006_consent_requests
Revises: 0005_canonical_profiles
Create Date: 2026-12-06 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0006_consent_requests'
down_revision: Union[str, Sequence[str], None] = '0005_canonical_profiles'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'consent_requests',
        sa.Column('id', sa.Uuid(), primary_key=True, nullable=False),
        sa.Column(
            'patient_id',
            sa.Uuid(),
            sa.ForeignKey('patient_profiles.id', ondelete='CASCADE'),
            nullable=False,
        ),
        sa.Column('doctor_id', sa.Uuid(), nullable=False),
        sa.Column('requested_by', sa.Uuid(), nullable=False),
        sa.Column('kind', sa.String(length=20), server_default='access', nullable=False),
        sa.Column('status', sa.String(length=20), server_default='pending', nullable=False),
        sa.Column('reason', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('resolved_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('source_grant_id', sa.Uuid(), nullable=True),
        sa.Column('grant_id', sa.Uuid(), nullable=True),
        sa.CheckConstraint(
            "status IN ('pending','approved','denied','expired','revoked')",
            name='ck_consent_requests_status',
        ),
        sa.CheckConstraint("kind IN ('access','extension')", name='ck_consent_requests_kind'),
    )
    op.create_index('ix_consent_requests_patient_id', 'consent_requests', ['patient_id'])
    op.create_index('ix_consent_requests_doctor_id', 'consent_requests', ['doctor_id'])
    op.create_index('ix_consent_requests_status', 'consent_requests', ['status'])

    with op.batch_alter_table('consent_grants') as batch:
        batch.add_column(sa.Column('revoked_at', sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column('request_id', sa.Uuid(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('consent_grants') as batch:
        batch.drop_column('request_id')
        batch.drop_column('revoked_at')
    op.drop_index('ix_consent_requests_status', table_name='consent_requests')
    op.drop_index('ix_consent_requests_doctor_id', table_name='consent_requests')
    op.drop_index('ix_consent_requests_patient_id', table_name='consent_requests')
    op.drop_table('consent_requests')
