"""dedupe TELEMETRY_SYNC encounters + partial unique index (patient_id, encounter_date, encounter_class)

Revision ID: 0007_telemetry_daily_unique
Revises: 0006_consent_requests
Create Date: 2026-12-06 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0007_telemetry_daily_unique'
down_revision: Union[str, Sequence[str], None] = '0006_consent_requests'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

INDEX_NAME = 'uq_clinical_encounters_telemetry_daily'
WHERE = "encounter_class = 'TELEMETRY_SYNC'"


def upgrade() -> None:
    # Keep the latest row (created_at, then id as tiebreaker) per patient/day; delete the rest.
    op.execute(sa.text(
        """
        DELETE FROM clinical_encounters
        WHERE encounter_class = 'TELEMETRY_SYNC'
          AND id IN (
            SELECT id FROM (
              SELECT id, ROW_NUMBER() OVER (
                PARTITION BY patient_id, encounter_date, encounter_class
                ORDER BY created_at DESC, id DESC
              ) AS rn
              FROM clinical_encounters
              WHERE encounter_class = 'TELEMETRY_SYNC'
            ) ranked
            WHERE ranked.rn > 1
          )
        """
    ))
    op.create_index(
        INDEX_NAME,
        'clinical_encounters',
        ['patient_id', 'encounter_date', 'encounter_class'],
        unique=True,
        sqlite_where=sa.text(WHERE),
        postgresql_where=sa.text(WHERE),
    )


def downgrade() -> None:
    op.drop_index(INDEX_NAME, table_name='clinical_encounters')
