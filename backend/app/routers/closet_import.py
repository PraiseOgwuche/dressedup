from typing import List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models.user import User
from app.schemas.closet_import import (
    ClosetImportCreate,
    ClosetImportResolve,
    ClosetImportResponse,
    ClosetImportUpload,
)
from app.services.closet_import_service import ClosetImportService
from app.utils.dependencies import get_current_user

router = APIRouter(prefix="/closet/imports", tags=["Closet import"])


@router.post("", response_model=ClosetImportResponse, status_code=status.HTTP_201_CREATED)
def start_import(
    payload: ClosetImportCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return ClosetImportService.start(db, current_user.id, payload.expected)


@router.get("/current", response_model=Optional[ClosetImportResponse])
def current_import(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The latest import the user hasn't closed, or null."""
    batch = ClosetImportService.current(db, current_user.id)
    if batch is None:
        return None
    progress = ClosetImportService.progress(db, batch)
    if progress.waiting:
        ClosetImportService.kick()
    return progress


@router.post("/{import_id}/photos", response_model=ClosetImportUpload)
async def add_photos(
    import_id: int,
    photos: List[UploadFile] = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Accepts a handful of photos at a time. Re-sending one is harmless."""
    batch = ClosetImportService.get(db, current_user.id, import_id)
    if len(photos) > settings.IMPORT_UPLOAD_CHUNK:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Send up to {settings.IMPORT_UPLOAD_CHUNK} photos at a time.",
        )
    accepted = 0
    rejected: list[str] = []
    for upload in photos:
        name = upload.filename or "photo"
        data = await upload.read()
        if not (upload.content_type or "").startswith("image/"):
            rejected.append(f"{name} isn't a photo.")
        elif len(data) > settings.MAX_UPLOAD_MB * 1024 * 1024:
            rejected.append(f"{name} is over {settings.MAX_UPLOAD_MB} MB.")
        else:
            await run_in_threadpool(ClosetImportService.add_photo, db, batch, data)
            accepted += 1
    if rejected:
        batch.expected = max(0, (batch.expected or 0) - len(rejected))
        db.commit()
    ClosetImportService.kick()
    return ClosetImportUpload(
        accepted=accepted,
        rejected=rejected,
        progress=ClosetImportService.progress(db, batch),
    )


@router.post("/{import_id}/uploaded", response_model=ClosetImportResponse)
def finish_uploading(
    import_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    batch = ClosetImportService.get(db, current_user.id, import_id)
    ClosetImportService.finish_uploading(db, batch)
    return ClosetImportService.progress(db, batch)


@router.post("/{import_id}/resolve", response_model=ClosetImportResponse)
def resolve_photos(
    import_id: int,
    payload: ClosetImportResolve,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Add or skip photos that failed or look like ones already imported."""
    batch = ClosetImportService.get(db, current_user.id, import_id)
    ClosetImportService.resolve(db, batch, payload.action, payload.photo_ids)
    ClosetImportService.kick()
    return ClosetImportService.progress(db, batch)


@router.post("/{import_id}/dismiss", status_code=status.HTTP_204_NO_CONTENT)
def dismiss_import(
    import_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ClosetImportService.dismiss(db, ClosetImportService.get(db, current_user.id, import_id))
