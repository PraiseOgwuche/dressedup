"""Blocking people and reporting content, for the feed and Pass it on."""

from __future__ import annotations

import logging
from typing import Optional

from fastapi import HTTPException, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.models.closet_listing import ClosetListing
from app.models.moderation import ContentReport, UserBlock
from app.models.social_post import SocialPost
from app.models.social_post_comment import SocialPostComment
from app.models.user import User
from app.models.user_follow import UserFollow

logger = logging.getLogger(__name__)

# Content this many different people reported is hidden from everyone but its author.
REPORTS_TO_HIDE = 3

_TARGETS = {
    "post": SocialPost,
    "comment": SocialPostComment,
    "listing": ClosetListing,
}


class ModerationService:
    @staticmethod
    def hidden_users(db: Session, viewer_id: Optional[int]) -> set[int]:
        """People this viewer blocked, and people who blocked them."""
        if viewer_id is None:
            return set()
        rows = db.query(UserBlock.blocker_id, UserBlock.blocked_id).filter(
            or_(UserBlock.blocker_id == viewer_id, UserBlock.blocked_id == viewer_id)
        )
        return {uid for row in rows for uid in row if uid != viewer_id}

    @staticmethod
    def hidden_content(db: Session, viewer_id: Optional[int], target_type: str) -> set[int]:
        """Content the viewer reported, or enough people did. Authors still see their own."""
        rows = (
            db.query(ContentReport.target_id)
            .filter(ContentReport.target_type == target_type)
            .group_by(ContentReport.target_id)
            .having(func.count(ContentReport.id) >= REPORTS_TO_HIDE)
        )
        if viewer_id is not None:
            rows = rows.filter(ContentReport.author_id != viewer_id)
        hidden = {row[0] for row in rows}
        if viewer_id is not None:
            hidden |= {
                row[0]
                for row in db.query(ContentReport.target_id).filter(
                    ContentReport.target_type == target_type,
                    ContentReport.reporter_id == viewer_id,
                )
            }
        return hidden

    @classmethod
    def can_see(
        cls, db: Session, viewer_id: Optional[int], target_type: str, target_id: int, author_id: int
    ) -> bool:
        return author_id not in cls.hidden_users(db, viewer_id) and target_id not in cls.hidden_content(
            db, viewer_id, target_type
        )

    @classmethod
    def report(cls, db: Session, reporter_id: int, target_type: str, target_id: int, reason: str) -> None:
        target = db.get(_TARGETS[target_type], target_id)
        if not target:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="That's no longer there.")
        if target.user_id == reporter_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You can't report your own.")
        mine = (
            db.query(ContentReport)
            .filter(
                ContentReport.reporter_id == reporter_id,
                ContentReport.target_type == target_type,
                ContentReport.target_id == target_id,
            )
            .first()
        )
        if mine:
            return
        db.add(
            ContentReport(
                reporter_id=reporter_id,
                author_id=target.user_id,
                target_type=target_type,
                target_id=target_id,
                reason=reason,
            )
        )
        db.commit()
        logger.warning(
            "Content reported: %s %s by user %s (author %s): %s",
            target_type, target_id, reporter_id, target.user_id, reason,
        )

    @staticmethod
    def forget_content(db: Session, target_type: str, target_ids: list[int]) -> None:
        """Drops reports about deleted content, so a reused id never starts out hidden."""
        if target_ids:
            db.query(ContentReport).filter(
                ContentReport.target_type == target_type, ContentReport.target_id.in_(target_ids)
            ).delete(synchronize_session=False)

    @staticmethod
    def block(db: Session, viewer_id: int, user_id: int) -> None:
        if viewer_id == user_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You can't block yourself.")
        if not db.get(User, user_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
        pair = (UserBlock.blocker_id == viewer_id, UserBlock.blocked_id == user_id)
        if db.query(UserBlock).filter(*pair).first():
            return
        db.add(UserBlock(blocker_id=viewer_id, blocked_id=user_id))
        db.query(UserFollow).filter(
            or_(
                (UserFollow.follower_id == viewer_id) & (UserFollow.following_id == user_id),
                (UserFollow.follower_id == user_id) & (UserFollow.following_id == viewer_id),
            )
        ).delete(synchronize_session=False)
        db.commit()

    @staticmethod
    def unblock(db: Session, viewer_id: int, user_id: int) -> None:
        db.query(UserBlock).filter(
            UserBlock.blocker_id == viewer_id, UserBlock.blocked_id == user_id
        ).delete(synchronize_session=False)
        db.commit()

    @staticmethod
    def blocked(db: Session, viewer_id: int) -> list[User]:
        return (
            db.query(User)
            .join(UserBlock, UserBlock.blocked_id == User.id)
            .filter(UserBlock.blocker_id == viewer_id)
            .order_by(User.full_name.asc())
            .all()
        )
