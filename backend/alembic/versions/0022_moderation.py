"""0022 blocking people and reporting content

Additive only: two new tables.

Revision ID: 0022_moderation
Revises: 0021_avatar_and_imports
Create Date: 2026-12-29 00:00:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0022_moderation"
down_revision: Union[str, None] = "0021_avatar_and_imports"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _user(name: str) -> sa.Column:
    return sa.Column(name, sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)


def upgrade() -> None:
    op.create_table(
        "user_blocks",
        sa.Column("id", sa.Integer(), primary_key=True),
        _user("blocker_id"),
        _user("blocked_id"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.UniqueConstraint("blocker_id", "blocked_id", name="uq_user_blocks_pair"),
    )
    for column in ("id", "blocker_id", "blocked_id"):
        op.create_index(f"ix_user_blocks_{column}", "user_blocks", [column])

    op.create_table(
        "content_reports",
        sa.Column("id", sa.Integer(), primary_key=True),
        _user("reporter_id"),
        _user("author_id"),
        sa.Column("target_type", sa.String(length=16), nullable=False),
        sa.Column("target_id", sa.Integer(), nullable=False),
        sa.Column("reason", sa.String(length=40), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.UniqueConstraint("reporter_id", "target_type", "target_id", name="uq_content_reports_once"),
    )
    for column in ("id", "reporter_id", "author_id", "target_id"):
        op.create_index(f"ix_content_reports_{column}", "content_reports", [column])


def downgrade() -> None:
    op.drop_table("content_reports")
    op.drop_table("user_blocks")
