"""Permanent account deletion, which the App Store requires apps to offer."""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.models.closet_import import ClosetImport, ClosetImportPhoto
from app.models.closet_listing import ClosetListing
from app.models.clothing_item import ClothingItem
from app.models.daily_routine import DailyRoutine
from app.models.email_ingest_log import EmailIngestLog
from app.models.listing_interest import ListingInterest
from app.models.moderation import ContentReport, UserBlock
from app.models.outfit_feedback import OutfitFeedback
from app.models.push_token import PushToken
from app.models.social_post import SocialPost
from app.models.social_post_comment import SocialPostComment
from app.models.social_post_like import SocialPostLike
from app.models.style_signal import StyleSignal
from app.models.trip_plan import TripPlan
from app.models.user import User
from app.models.user_feed_state import UserFeedState
from app.models.user_follow import UserFollow
from app.services.closet_service import forget_items
from app.services.storage import get_storage_provider


class AccountService:
    @staticmethod
    def delete_account(db: Session, user: User) -> None:
        uid = user.id
        item_ids = [r[0] for r in db.query(ClothingItem.id).filter(ClothingItem.user_id == uid)]
        post_ids = [r[0] for r in db.query(SocialPost.id).filter(SocialPost.user_id == uid)]
        listing_ids = [r[0] for r in db.query(ClosetListing.id).filter(ClosetListing.user_id == uid)]
        media = AccountService._media(db, uid)

        def drop(model, *where) -> None:
            db.query(model).filter(*where).delete(synchronize_session=False)

        # Leave other people's posts with honest counts once this user's likes
        # and comments go.
        for model, counter in (
            (SocialPostLike, SocialPost.reactions_count),
            (SocialPostComment, SocialPost.comments_count),
        ):
            touched = [
                r[0]
                for r in db.query(model.post_id).filter(model.user_id == uid).distinct()
            ]
            drop(model, model.user_id == uid)
            for post_id in touched:
                left = db.query(model).filter(model.post_id == post_id).count()
                db.query(SocialPost).filter(SocialPost.id == post_id).update(
                    {counter: left}, synchronize_session=False
                )

        # Other people's history can point at this user's posts and clothes.
        if post_ids:
            db.query(StyleSignal).filter(StyleSignal.post_id.in_(post_ids)).update(
                {StyleSignal.post_id: None}, synchronize_session=False
            )
            drop(SocialPostLike, SocialPostLike.post_id.in_(post_ids))
            drop(SocialPostComment, SocialPostComment.post_id.in_(post_ids))
        if listing_ids:
            drop(ListingInterest, ListingInterest.listing_id.in_(listing_ids))
        forget_items(db, item_ids)

        for model in (
            StyleSignal,
            OutfitFeedback,
            ListingInterest,
            ClosetListing,
            SocialPost,
            ClosetImportPhoto,
            ClosetImport,
            ClothingItem,
            UserFeedState,
            PushToken,
            DailyRoutine,
            TripPlan,
            EmailIngestLog,
        ):
            drop(model, model.user_id == uid)
        drop(ContentReport, (ContentReport.reporter_id == uid) | (ContentReport.author_id == uid))
        drop(UserBlock, (UserBlock.blocker_id == uid) | (UserBlock.blocked_id == uid))
        drop(UserFollow, (UserFollow.follower_id == uid) | (UserFollow.following_id == uid))
        drop(User, User.id == uid)
        db.commit()

        storage = get_storage_provider()
        for url in media:
            storage.delete(url)

    @staticmethod
    def _media(db: Session, uid: int) -> set[str]:
        urls: set[str] = set()
        for row in db.query(ClothingItem.image_url, ClothingItem.thumbnail_url).filter(
            ClothingItem.user_id == uid
        ):
            urls.update(u for u in row if u)
        for column, owner in (
            (SocialPost.photo_url, SocialPost.user_id),
            (ClosetImportPhoto.image_url, ClosetImportPhoto.user_id),
        ):
            urls.update(r[0] for r in db.query(column).filter(owner == uid) if r[0])
        return urls
