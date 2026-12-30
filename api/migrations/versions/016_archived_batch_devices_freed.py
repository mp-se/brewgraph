# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Free the devices of batches that are already archived.

Archiving a batch releases its devices and clears its nominated gravity, pressure and
temperature devices. This revision applies the same rule to batches archived earlier. It
only changes data, so it can be run again and a downgrade leaves the data as it is.

Revision ID: 016
Revises: 015
"""
from alembic import op

revision = "016"
down_revision = "015"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Unlink devices from archived batches and clear the batches' nominated devices."""
    op.execute(
        "UPDATE device SET batch_id = NULL, batch_role = NULL "
        "WHERE batch_id IN (SELECT id FROM batch WHERE status = 'archived')"
    )
    op.execute(
        "UPDATE batch SET gravity_device_id = NULL, pressure_device_id = NULL, "
        "temp_device_id = NULL WHERE status = 'archived'"
    )


def downgrade() -> None:
    """Nothing to undo: the links that were removed are not recorded."""
