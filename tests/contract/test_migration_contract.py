import ast
import hashlib
import pathlib
import unittest


MIGRATION = pathlib.Path("apps/api/migrations/versions/20260801_0001_foundation.py")
FIELD_MIGRATION = pathlib.Path("apps/api/migrations/versions/20260801_0002_farm_field.py")
SATELLITE_MIGRATION = pathlib.Path(
    "apps/api/migrations/versions/20260801_0003_satellite_acquisitions.py"
)
OWNER_MIGRATION = pathlib.Path("apps/api/migrations/versions/20260823_0004_farm_owner_scope.py")
OBSERVATION_MIGRATION = pathlib.Path("apps/api/migrations/versions/20260830_0005_observation_analysis.py")
MERGE_MIGRATION = pathlib.Path("apps/api/migrations/versions/20260908_0006_ndvi_history.py")
LINEAGE_MIGRATION = pathlib.Path("apps/api/migrations/versions/20260908_0007_observation_geometry_lineage.py")
HISTORY_RECEIPT_MIGRATION = pathlib.Path(
    "apps/api/migrations/versions/20260926_0008_history_receipts.py"
)
VISIT_MIGRATION = pathlib.Path("apps/api/migrations/versions/20261227_0010_field_visits.py")
REFRESH_MIGRATION = pathlib.Path("apps/api/migrations/versions/20261226_0009_scheduled_refresh.py")


class MigrationContractTests(unittest.TestCase):
    def test_migration_has_upgrade_and_downgrade(self):
        module = ast.parse(MIGRATION.read_text())
        functions = {node.name for node in module.body if isinstance(node, ast.FunctionDef)}
        self.assertIn("upgrade", functions)
        self.assertIn("downgrade", functions)

    def test_core_tables_are_created(self):
        text = MIGRATION.read_text()
        for table in ["users", "organizations", "memberships", "refresh_sessions"]:
            self.assertIn(f'"{table}"', text)
        self.assertIn("uq_membership_org_user", text)

    def test_field_migration_enforces_farm_organization_integrity(self):
        text = FIELD_MIGRATION.read_text()
        self.assertIn("uq_farms_id_organization_id", text)
        self.assertIn("fk_fields_farm_organization", text)
        self.assertIn('["farm_id", "organization_id"]', text)
        self.assertIn('["farms.id", "farms.organization_id"]', text)

    def test_satellite_migration_persists_acquisitions_with_field_organization_integrity(self):
        text = SATELLITE_MIGRATION.read_text()
        self.assertIn("field_acquisitions", text)
        self.assertIn("uq_field_acquisition_item", text)
        self.assertIn("uq_fields_id_organization_id", text)
        self.assertIn("fk_field_acquisitions_field_organization", text)
        self.assertIn('["field_id", "organization_id"]', text)
        self.assertIn('["fields.id", "fields.organization_id"]', text)

    def test_owner_migration_has_transactional_single_owner_backfill(self):
        text = OWNER_MIGRATION.read_text()
        module = ast.parse(text)
        functions = {node.name for node in module.body if isinstance(node, ast.FunctionDef)}
        self.assertIn("upgrade", functions)
        self.assertIn("downgrade", functions)
        self.assertIn('"owner_user_id"', text)
        self.assertIn("20260801_0003", text)
        self.assertIn("organization_owner", text)
        self.assertIn("COUNT(DISTINCT m.user_id) <> 1", text)
        self.assertIn("fk_farms_owner_membership", text)
        self.assertIn('["organization_id", "owner_user_id"]', text)
        self.assertIn('["organization_id", "user_id"]', text)
        self.assertIn("ix_farms_owner_user_id", text)
        self.assertIn("raise RuntimeError", text)

    def test_observation_analysis_migration_is_bounded_and_tenant_bound(self):
        text = OBSERVATION_MIGRATION.read_text()
        self.assertEqual(
            hashlib.sha256(OBSERVATION_MIGRATION.read_bytes()).hexdigest(),
            "17d6721e15e48e90e06f7ffe9eb6016a27820382bbcbf739c3d3c0cb4bf51832",
        )
        self.assertIn('revision = "20260830_0005"', text)
        self.assertIn('down_revision = "20260823_0004"', text)
        self.assertIn("field_observation_analyses", text)
        self.assertIn("fk_observation_analysis_acquisition_field_org", text)
        self.assertIn("uq_field_acquisitions_id_field_organization", text)
        self.assertIn("raster_width > 0 AND raster_width <= 512", text)
        self.assertIn("valid_sample_count <= sample_count", text)
        self.assertIn("raster_crs = 'EPSG:4326'", text)
        self.assertIn("octet_length(raster_tiff) <= 8388608", text)
        self.assertIn("def downgrade()", text)

    def test_observation_branches_converge_without_recreating_shared_constraint(self):
        observation = OBSERVATION_MIGRATION.read_text()
        history = MERGE_MIGRATION.read_text()
        lineage = LINEAGE_MIGRATION.read_text()
        self.assertIn('down_revision = "20260823_0004"', observation)
        self.assertIn("uq_field_acquisitions_id_field_organization", observation)
        self.assertIn('down_revision = "20260830_0005"', history)
        self.assertIn("field_ndvi_snapshots", history)
        self.assertNotIn("uq_field_acquisitions_id_field_organization", history)
        self.assertIn('revision = "20260908_0007"', lineage)
        self.assertIn("geometry_hash", lineage)
        self.assertIn("uq_observation_analysis_analysis_identity", lineage)
        self.assertIn("uq_field_ndvi_snapshot_analysis_identity", lineage)

    def test_bounded_history_receipt_migration_is_forward_only_and_tenant_bound(self):
        text = HISTORY_RECEIPT_MIGRATION.read_text()
        module = ast.parse(text)
        functions = {node.name for node in module.body if isinstance(node, ast.FunctionDef)}
        self.assertEqual(functions & {"upgrade", "downgrade"}, {"upgrade", "downgrade"})
        self.assertIn('revision = "20260926_0008"', text)
        self.assertIn('down_revision = "20260908_0007"', text)
        self.assertIn('"field_backfill_receipts"', text)
        self.assertIn("fk_field_backfill_receipts_field_organization", text)
        self.assertIn("uq_field_backfill_receipt_identity", text)
        self.assertIn('"geometry_hash"', text)
        self.assertIn('"start_at"', text)
        self.assertIn('"end_at"', text)
        self.assertIn("status = 'COMPLETED'", text)
        self.assertNotIn("field_backfill_jobs", text)
        self.assertNotIn("field_geometry_versions", text)

    def test_scheduled_refresh_migration_is_tenant_bound_with_a_deployment_counter(self):
        text = REFRESH_MIGRATION.read_text()
        module = ast.parse(text)
        functions = {node.name for node in module.body if isinstance(node, ast.FunctionDef)}
        self.assertEqual(functions & {"upgrade", "downgrade"}, {"upgrade", "downgrade"})
        self.assertIn('revision = "20261226_0009"', text)
        self.assertIn('down_revision = "20260926_0008"', text)
        self.assertIn('"field_refresh_state"', text)
        self.assertIn("fk_field_refresh_state_field_organization", text)
        self.assertIn('"provider_usage_daily"', text)
        self.assertIn('"usage_date", "provider", "kind"', text)
        self.assertIn("kind IN ('processing', 'catalog')", text)
        # The usage counter is deployment-level and never carries tenant data.
        usage_table = text[text.index('"provider_usage_daily"'):]
        self.assertNotIn("organization_id", usage_table[:usage_table.index("def downgrade")])
        self.assertNotIn("api_usage_daily", text)

    def test_field_visit_migration_is_tenant_bound_and_records_no_cause(self):
        text = VISIT_MIGRATION.read_text()
        self.assertIn('revision = "20261227_0010"', text)
        self.assertIn('down_revision = "20261226_0009"', text)
        self.assertIn("fk_field_visits_acquisition_field_organization", text)
        self.assertIn('"observation_id", "geometry_hash", name="pk_field_visits"', text)
        self.assertIn("def downgrade()", text)
        for column in ("note", "cause", "diagnosis"):
            self.assertNotIn(f'"{column}"', text)


if __name__ == "__main__":
    unittest.main()
