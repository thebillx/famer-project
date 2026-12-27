"""ADR-0018: a person's mark that a flagged field was visited, bound to one image and boundary."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision = "20261227_0010"
down_revision = "20261226_0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "field_visits",
        sa.Column("observation_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("geometry_hash", sa.String(length=64), nullable=False),
        sa.Column("field_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("organization_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("visited_by_user_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("visited_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.PrimaryKeyConstraint("observation_id", "geometry_hash", name="pk_field_visits"),
        sa.ForeignKeyConstraint(
            ["observation_id", "field_id", "organization_id"],
            ["field_acquisitions.id", "field_acquisitions.field_id", "field_acquisitions.organization_id"],
            name="fk_field_visits_acquisition_field_organization",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["visited_by_user_id"], ["users.id"], name="fk_field_visits_user", ondelete="SET NULL"
        ),
    )
    op.create_index("ix_field_visits_field_id", "field_visits", ["field_id"])
    op.create_index("ix_field_visits_organization_id", "field_visits", ["organization_id"])


def downgrade() -> None:
    op.drop_index("ix_field_visits_organization_id", table_name="field_visits")
    op.drop_index("ix_field_visits_field_id", table_name="field_visits")
    op.drop_table("field_visits")
