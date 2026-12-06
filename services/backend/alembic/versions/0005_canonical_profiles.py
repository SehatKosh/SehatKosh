"""canonical_profiles

Revision ID: 0005_canonical_profiles
Revises: 0004_enterprise_emr_provenance
Create Date: 2026-12-06 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0005_canonical_profiles'
down_revision: Union[str, Sequence[str], None] = '0004_enterprise_emr_provenance'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'profiles',
        sa.Column('id', sa.Uuid(), primary_key=True, nullable=False),
        sa.Column('display_name', sa.String(length=255), nullable=False),
        sa.Column('role', sa.String(length=32), nullable=False),
        sa.Column(
            'facility_id',
            sa.Uuid(),
            sa.ForeignKey('facilities.id', ondelete='SET NULL'),
            nullable=True,
        ),
        sa.Column('specialty', sa.String(length=120), nullable=True),
        sa.Column('is_demo', sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column(
            'created_at',
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "role IN ('patient','doctor','registrar','hospital_admin','super_admin','researcher')",
            name='ck_profiles_role',
        ),
    )
    op.create_index('ix_profiles_role', 'profiles', ['role'])
    op.create_index('ix_profiles_facility_id', 'profiles', ['facility_id'])


def downgrade() -> None:
    op.drop_index('ix_profiles_facility_id', table_name='profiles')
    op.drop_index('ix_profiles_role', table_name='profiles')
    op.drop_table('profiles')
