"""Whole-closet import: photos are queued in the database and worked through in
the background, so the phone can upload hundreds and walk away.

Confident items go straight into the closet. Uncertain ones go in too, flagged
`needs_review`, so nothing blocks on the user.
"""

from __future__ import annotations

import hashlib
import logging
import threading
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import HTTPException, status
from sqlalchemy import or_
from sqlalchemy.orm import Session

import app.database as database
from app.config import settings
from app.models.closet_import import ClosetImport, ClosetImportPhoto
from app.models.clothing_item import ClothingItem
from app.schemas.closet import ClothingItemCreate
from app.schemas.closet_import import (
    ClosetImportPhotoResponse,
    ClosetImportResponse,
)
from app.schemas.ingestion import DraftItem
from app.services.closet_service import ClosetService
from app.services.image_processing import (
    fetch_stored_image_bytes,
    fingerprint,
    normalize_photo,
    same_picture,
)
from app.services.ingestion_service import IngestionService
from app.services.storage import get_storage_provider
from app.services.vision import vision_is_live

logger = logging.getLogger(__name__)

_MAX_ATTEMPTS = 3
# A worker that hasn't reported back in this long died with its server.
_STALE_AFTER = timedelta(minutes=4)

_lock = threading.Lock()
_active = 0


class ClosetImportService:
    # ----- requests ---------------------------------------------------------

    @staticmethod
    def start(db: Session, user_id: int, expected: int) -> ClosetImportResponse:
        batch = ClosetImport(user_id=user_id, expected=expected)
        db.add(batch)
        db.commit()
        db.refresh(batch)
        return ClosetImportService.progress(db, batch)

    @staticmethod
    def get(db: Session, user_id: int, import_id: int) -> ClosetImport:
        batch = (
            db.query(ClosetImport)
            .filter(ClosetImport.id == import_id, ClosetImport.user_id == user_id)
            .first()
        )
        if not batch:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Import not found")
        return batch

    @staticmethod
    def current(db: Session, user_id: int) -> Optional[ClosetImport]:
        return (
            db.query(ClosetImport)
            .filter(ClosetImport.user_id == user_id, ClosetImport.dismissed_at.is_(None))
            .order_by(ClosetImport.id.desc())
            .first()
        )

    @staticmethod
    def add_photo(db: Session, batch: ClosetImport, data: bytes) -> ClosetImportPhoto:
        """Stores and queues one photo. Safe to call again after a dropped upload."""
        data, ext = normalize_photo(data)
        checksum = hashlib.sha256(data).hexdigest()
        resent = (
            db.query(ClosetImportPhoto)
            .filter(ClosetImportPhoto.import_id == batch.id, ClosetImportPhoto.checksum == checksum)
            .first()
        )
        if resent:
            return resent

        print_ = fingerprint(data)
        photo = ClosetImportPhoto(
            import_id=batch.id,
            user_id=batch.user_id,
            image_url=get_storage_provider().save(data, ext=ext, subdir="items"),
            ext=ext,
            checksum=checksum,
            fingerprint=print_,
            status="duplicate" if ClosetImportService._seen(db, batch.user_id, checksum, print_) else "queued",
        )
        db.add(photo)
        db.commit()
        db.refresh(photo)
        return photo

    @staticmethod
    def _seen(db: Session, user_id: int, checksum: str, print_: Optional[str]) -> bool:
        """True when this picture is already in the closet, or on its way in."""
        earlier = (
            db.query(ClosetImportPhoto)
            .filter(
                ClosetImportPhoto.user_id == user_id,
                ClosetImportPhoto.status.in_(["queued", "working", "done"]),
            )
            .all()
        )
        matches = [
            p for p in earlier if p.checksum == checksum or same_picture(p.fingerprint, print_)
        ]
        for match in matches:
            if match.status != "done":
                return True
            # Items the user has since deleted may be imported afresh.
            if match.item_ids and (
                db.query(ClothingItem.id).filter(ClothingItem.id.in_(match.item_ids)).first()
            ):
                return True
        return False

    @staticmethod
    def resolve(
        db: Session, batch: ClosetImport, action: str, photo_ids: Optional[list[int]]
    ) -> None:
        query = db.query(ClosetImportPhoto).filter(
            ClosetImportPhoto.import_id == batch.id,
            ClosetImportPhoto.status.in_(["failed", "duplicate"]),
        )
        if photo_ids is not None:
            query = query.filter(ClosetImportPhoto.id.in_(photo_ids))
        photos = query.all()
        for photo in photos:
            if action == "add":
                photo.status = "queued"
                photo.attempts = 0
                photo.error = None
            else:
                db.delete(photo)
        if action == "skip":
            batch.expected = max(0, (batch.expected or 0) - len(photos))
        db.commit()

    @staticmethod
    def finish_uploading(db: Session, batch: ClosetImport) -> None:
        """The phone has nothing more to send, whatever it promised at the start."""
        batch.expected = (
            db.query(ClosetImportPhoto).filter(ClosetImportPhoto.import_id == batch.id).count()
        )
        db.commit()

    @staticmethod
    def dismiss(db: Session, batch: ClosetImport) -> None:
        batch.dismissed_at = datetime.now(timezone.utc)
        db.commit()

    @staticmethod
    def progress(db: Session, batch: ClosetImport) -> ClosetImportResponse:
        photos = (
            db.query(ClosetImportPhoto)
            .filter(ClosetImportPhoto.import_id == batch.id)
            .order_by(ClosetImportPhoto.id)
            .all()
        )
        count = lambda *states: sum(1 for p in photos if p.status in states)  # noqa: E731
        item_ids = [i for p in photos for i in (p.item_ids or [])]
        items = (
            db.query(ClothingItem.id, ClothingItem.needs_review)
            .filter(ClothingItem.id.in_(item_ids))
            .all()
            if item_ids
            else []
        )
        waiting = count("queued", "working")
        return ClosetImportResponse(
            id=batch.id,
            expected=max(batch.expected or 0, len(photos)),
            received=len(photos),
            waiting=waiting,
            done=count("done"),
            failed=count("failed"),
            duplicates=count("duplicate"),
            items_added=len(items),
            items_to_review=sum(1 for i in items if i.needs_review),
            attention=[
                ClosetImportPhotoResponse(
                    id=p.id,
                    status=p.status,
                    image_url=p.image_url,
                    item_ids=p.item_ids or [],
                    error=p.error,
                )
                for p in photos
                if p.status in ("failed", "duplicate")
            ],
            finished=waiting == 0 and len(photos) >= (batch.expected or 0),
            created_at=batch.created_at,
        )

    # ----- background work --------------------------------------------------

    @staticmethod
    def kick() -> None:
        """Makes sure workers are running. Called on upload, on every progress
        check and at startup, so work resumes by itself after a restart."""
        global _active
        with _lock:
            for _ in range(settings.IMPORT_WORKERS - _active):
                _active += 1
                threading.Thread(target=ClosetImportService._work, daemon=True).start()

    @staticmethod
    def _work() -> None:
        global _active
        try:
            ClosetImportService.drain()
        except Exception:
            logger.exception("closet import worker stopped")
        finally:
            with _lock:
                _active -= 1

    @staticmethod
    def drain() -> int:
        """Works through queued photos until none are left. Returns how many."""
        handled = 0
        while True:
            db = database.SessionLocal()
            try:
                photo = ClosetImportService._claim(db)
                if photo is None:
                    return handled
                ClosetImportService._process(db, photo)
                handled += 1
            finally:
                db.close()

    @staticmethod
    def _claim(db: Session) -> Optional[ClosetImportPhoto]:
        now = datetime.now(timezone.utc)
        ready = or_(
            ClosetImportPhoto.status == "queued",
            (ClosetImportPhoto.status == "working") & (ClosetImportPhoto.claimed_at < now - _STALE_AFTER),
        )
        while True:
            row = (
                db.query(ClosetImportPhoto.id, ClosetImportPhoto.attempts)
                .filter(ready)
                # Fewest attempts first, so one stubborn photo can't hold up the rest.
                .order_by(ClosetImportPhoto.attempts, ClosetImportPhoto.id)
                .first()
            )
            if row is None:
                return None
            if row.attempts >= _MAX_ATTEMPTS:
                db.query(ClosetImportPhoto).filter(ClosetImportPhoto.id == row.id, ready).update(
                    {"status": "failed", "error": "This photo couldn't be read."},
                    synchronize_session=False,
                )
                db.commit()
                continue
            # The WHERE clause makes this safe with several workers.
            won = (
                db.query(ClosetImportPhoto)
                .filter(ClosetImportPhoto.id == row.id, ready, ClosetImportPhoto.attempts == row.attempts)
                .update(
                    {"status": "working", "claimed_at": now, "attempts": row.attempts + 1},
                    synchronize_session=False,
                )
            )
            db.commit()
            if won:
                return db.get(ClosetImportPhoto, row.id)

    @staticmethod
    def _process(db: Session, photo: ClosetImportPhoto) -> None:
        photo_id = photo.id
        attempts = photo.attempts
        try:
            if settings.ENV == "production" and not vision_is_live():
                # Never fill a real closet with the stub's made-up clothes.
                photo.status = "failed"
                photo.error = "Photo recognition isn't switched on for this server yet."
                db.commit()
                return

            if photo.item_ids:  # an earlier worker got this far, then died
                photo.status = "done"
                db.commit()
                return

            data = fetch_stored_image_bytes(photo.image_url)
            if data is None:
                raise RuntimeError("stored photo is missing")
            entries = IngestionService.split_photo(data, photo.ext, photo.image_url)
            # The user may have skipped this photo or closed their account meanwhile.
            db.expire_all()
            photo = db.get(ClosetImportPhoto, photo_id)
            if photo is None:
                return
            ids = []
            for entry in entries:
                item = ClosetService.create_item(
                    db,
                    photo.user_id,
                    ClosetImportService._to_item(entry.draft, entry.image_url, entry.thumbnail_url),
                )
                ids.append(item.id)
                # Saved as we go: a crash halfway must not add the same items twice.
                photo.item_ids = list(ids)
                db.commit()
            photo.status = "done"
            photo.error = None
            db.commit()
        except Exception as exc:
            logger.warning("import photo %s failed (attempt %s): %s", photo_id, attempts, exc)
            db.rollback()
            photo = db.get(ClosetImportPhoto, photo_id)
            if photo is None:
                return
            if photo.item_ids:
                photo.status = "done"
            elif attempts >= _MAX_ATTEMPTS:
                photo.status = "failed"
                photo.error = "This photo couldn't be read."
            else:
                photo.status = "queued"
            db.commit()

    @staticmethod
    def _to_item(draft: DraftItem, image_url: str, thumbnail_url: str) -> ClothingItemCreate:
        return ClothingItemCreate(
            name=draft.name[:120],
            category=draft.category,
            subcategory=(draft.subcategory or None) and draft.subcategory[:50],
            brand=(draft.brand or None) and draft.brand[:80],
            product_name=(draft.product_name or None) and draft.product_name[:120],
            size=(draft.size or None) and draft.size[:30],
            color=(draft.color or None) and draft.color[:50],
            color_hex=(draft.color_hex or None) and draft.color_hex[:9],
            pattern=draft.pattern,
            material=(draft.material or None) and draft.material[:120],
            occasion=draft.occasion or None,
            formality=draft.formality,
            weather_tag=draft.weather_tag or None,
            seasons=draft.seasons or None,
            image_url=image_url,
            thumbnail_url=thumbnail_url,
            source="photo",
            confidence=draft.confidence or None,
            needs_review=draft.needs_review,
            cut=draft.cut,
        )
