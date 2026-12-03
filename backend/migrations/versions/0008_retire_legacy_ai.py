"""Retire duplicate bot-modal AI settings without changing effective detection."""
import math

from alembic import op
import sqlalchemy as sa

revision = "0008_retire_legacy_ai"
down_revision = "0007_history_audit_indexes"
branch_labels = None
depends_on = None

LEGACY_KEYS = ("ai_confidence_threshold", "ai_persistence_frames", "ai_cooldown_seconds")


def _number(values, key, fallback, low, high):
    # Freeze the old normalization here: migrations must not import mutable rules.
    try:
        value = float(values.get(key, fallback))
        return min(high, max(low, value)) if math.isfinite(value) else fallback
    except (TypeError, ValueError):
        return fallback


def upgrade():
    settings = sa.table("settings", sa.column("key", sa.String), sa.column("value", sa.Text))
    bind = op.get_bind()
    keys = (*LEGACY_KEYS, "fire_threshold", "smoke_threshold", "persistence", "cooldown")
    values = dict(bind.execute(sa.select(settings.c.key, settings.c.value).where(settings.c.key.in_(keys))).all())
    confidence = _number(values, "ai_confidence_threshold", .25, 0, 1) * 100
    replacements = {
        "fire_threshold": confidence,
        "smoke_threshold": confidence,
        "persistence": int(_number(values, "ai_persistence_frames", 2, 1, 30)),
        "cooldown": _number(values, "ai_cooldown_seconds", 5, 0, 3600),
    }
    if not any(key in values for key in LEGACY_KEYS):
        replacements = {"fire_threshold": 50, "smoke_threshold": 30, "persistence": 2, "cooldown": 15}
    # Keep canonical values exactly as saved, even when they differ from legacy.
    for key, value in replacements.items():
        if key not in values:
            bind.execute(settings.insert().values(key=key, value=str(value)))
        else:
            try:
                valid = math.isfinite(float(values[key]))
            except (TypeError, ValueError):
                valid = False
            if not valid:
                bind.execute(settings.update().where(settings.c.key == key).values(value=str(value)))
    bind.execute(settings.delete().where(settings.c.key.in_(LEGACY_KEYS)))


def downgrade():
    # Old code already reads canonical keys first; recreating conflicting settings
    # is unnecessary. Keep the canonical values when rolling application code back.
    pass
