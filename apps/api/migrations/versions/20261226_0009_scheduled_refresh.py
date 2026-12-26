"""ADR-0016: per-field refresh state and the deployment-wide provider usage counter."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision = "20261226_0009"
down_revision = "20260926_0008"
branch_labels = None
depends_on = None

REFRESH_OUTCOMES = (
    "new_image",
    "no_new_image",
    "no_data",
    "provider_unavailable",
    "processing_unconfigured",
    "quota_stopped",
    "skipped_inactive",
    "failed",
)


def upgrade() -> None:
    op.create_table(
        "field_refresh_state",
        sa.Column("field_id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("organization_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_outcome", sa.String(length=32), nullable=False),
        sa.Column("consecutive_failures", sa.Integer(), nullable=False, server_default="0"),
        # Unmeasurable warm attempts per acquisition id, kept only for the current latest two.
        sa.Column("warm_failures", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.ForeignKeyConstraint(
            ["field_id", "organization_id"],
            ["fields.id", "fields.organization_id"],
            name="fk_field_refresh_state_field_organization",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["organization_id"],
            ["organizations.id"],
            name="fk_field_refresh_state_organization",
            ondelete="CASCADE",
        ),
        sa.CheckConstraint(
            "last_outcome IN (" + ", ".join(f"'{outcome}'" for outcome in REFRESH_OUTCOMES) + ")",
            name="ck_field_refresh_state_outcome",
        ),
        sa.CheckConstraint("consecutive_failures >= 0", name="ck_field_refresh_state_failures"),
        sa.CheckConstraint("jsonb_typeof(warm_failures) = 'object'", name="ck_field_refresh_state_warm_failures"),
    )
    op.create_index("ix_field_refresh_state_checked", "field_refresh_state", ["last_checked_at"])
    op.create_index("ix_field_refresh_state_organization_id", "field_refresh_state", ["organization_id"])

    # Deployment-level: one CDSE credential serves every tenant, so this holds no tenant data.
    op.create_table(
        "provider_usage_daily",
        sa.Column("usage_date", sa.Date(), nullable=False),
        sa.Column("provider", sa.String(length=32), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("request_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.PrimaryKeyConstraint("usage_date", "provider", "kind", name="pk_provider_usage_daily"),
        sa.CheckConstraint("kind IN ('processing', 'catalog')", name="ck_provider_usage_daily_kind"),
        sa.CheckConstraint("request_count >= 0", name="ck_provider_usage_daily_count"),
    )


def downgrade() -> None:
    op.drop_table("provider_usage_daily")
    op.drop_index("ix_field_refresh_state_organization_id", table_name="field_refresh_state")
    op.drop_index("ix_field_refresh_state_checked", table_name="field_refresh_state")
    op.drop_table("field_refresh_state")
