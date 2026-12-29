"""0021 avatar settings, dress slot on posts, whole-closet import queue

Additive only: new nullable columns and two new tables.

Revision ID: 0021_avatar_and_imports
Revises: 0020_oauth_subs
Create Date: 2026-12-29 00:00:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0021_avatar_and_imports"
down_revision: Union[str, None] = "0020_oauth_subs"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("users", sa.Column("avatar_config", sa.JSON(), nullable=True))
    op.add_column(
        "social_posts",
        sa.Column("dress_id", sa.Integer(), sa.ForeignKey("clothing_items.id"), nullable=True),
    )

    op.create_table(
        "closet_imports",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("expected", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("dismissed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_closet_imports_id", "closet_imports", ["id"])
    op.create_index("ix_closet_imports_user_id", "closet_imports", ["user_id"])

    op.create_table(
        "closet_import_photos",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "import_id",
            sa.Integer(),
            sa.ForeignKey("closet_imports.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="queued"),
        sa.Column("image_url", sa.String(length=500), nullable=False),
        sa.Column("ext", sa.String(length=8), nullable=False, server_default="jpg"),
        sa.Column("checksum", sa.String(length=64), nullable=False),
        sa.Column("fingerprint", sa.String(length=200), nullable=True),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("item_ids", sa.JSON(), nullable=True),
        sa.Column("error", sa.String(length=300), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    for column in ("id", "import_id", "user_id", "status", "checksum"):
        op.create_index(f"ix_closet_import_photos_{column}", "closet_import_photos", [column])


def downgrade() -> None:
    op.drop_table("closet_import_photos")
    op.drop_table("closet_imports")
    op.drop_column("social_posts", "dress_id")
    op.drop_column("users", "avatar_config")
