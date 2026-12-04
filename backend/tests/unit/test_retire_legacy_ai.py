"""Offline data migration checks; no application startup or real database."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

import sqlalchemy as sa


path = Path(__file__).resolve().parents[2] / "migrations/versions/0008_retire_legacy_ai.py"
spec = importlib.util.spec_from_file_location("retire_legacy_ai", path)
migration = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)


class RetireLegacyAiTests(unittest.TestCase):
    def migrate(self, initial):
        engine = sa.create_engine("sqlite://")
        metadata = sa.MetaData()
        settings = sa.Table("settings", metadata, sa.Column("key", sa.String, primary_key=True),
                            sa.Column("value", sa.Text))
        metadata.create_all(engine)
        with engine.begin() as connection:
            if initial:
                connection.execute(settings.insert(), [{"key": key, "value": value} for key, value in initial.items()])
            with patch.object(migration.op, "get_bind", return_value=connection):
                migration.upgrade()
                first = dict(connection.execute(sa.select(settings)).all())
                migration.upgrade()
                self.assertEqual(dict(connection.execute(sa.select(settings)).all()), first)
                migration.downgrade()
                self.assertEqual(dict(connection.execute(sa.select(settings)).all()), first)
        engine.dispose()
        self.assertTrue(set(migration.LEGACY_KEYS).isdisjoint(first))
        return first

    def test_preserves_canonical_and_unrelated_settings(self):  # [TC_CFG_015]
        initial = {"fire_threshold": "50.0", "smoke_threshold": "30.0", "persistence": "2", "cooldown": "15.0",
                   "ai_confidence_threshold": ".25", "ai_persistence_frames": "4", "ai_cooldown_seconds": "30",
                   "alarm_sound_enabled": "false"}
        self.assertEqual(self.migrate(initial), {key: value for key, value in initial.items()
                                               if key not in migration.LEGACY_KEYS})

    def test_backfills_only_missing_keys_from_legacy(self):  # [TC_CFG_016]
        result = self.migrate({"fire_threshold": "50", "ai_confidence_threshold": ".4",
                               "ai_persistence_frames": "3", "ai_cooldown_seconds": "30"})
        self.assertEqual(result, {"fire_threshold": "50", "smoke_threshold": "40.0",
                                  "persistence": "3", "cooldown": "30.0"})

    def test_invalid_legacy_values_keep_old_normalized_behavior(self):  # [TC_CFG_017]
        result = self.migrate({"ai_confidence_threshold": "nan", "ai_persistence_frames": "100",
                               "ai_cooldown_seconds": "broken"})
        self.assertEqual(result, {"fire_threshold": "25.0", "smoke_threshold": "25.0",
                                  "persistence": "30", "cooldown": "5"})

    def test_empty_database_uses_canonical_defaults(self):  # [TC_CFG_018]
        self.assertEqual(self.migrate({}), {"fire_threshold": "50", "smoke_threshold": "30",
                                           "persistence": "2", "cooldown": "15"})

    def test_invalid_canonical_values_preserve_legacy_fallback(self):  # [TC_CFG_019]
        result = self.migrate({"fire_threshold": "nan", "cooldown": "bad",
                               "ai_confidence_threshold": ".4", "ai_cooldown_seconds": "30"})
        self.assertEqual(result, {"fire_threshold": "40.0", "smoke_threshold": "40.0",
                                  "persistence": "2", "cooldown": "30.0"})


if __name__ == "__main__":
    unittest.main()
