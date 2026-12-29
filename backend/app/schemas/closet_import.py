from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field

PhotoStatus = Literal["queued", "working", "done", "failed", "duplicate"]


class ClosetImportCreate(BaseModel):
    expected: int = Field(ge=1, le=1000)


class ClosetImportPhotoResponse(BaseModel):
    id: int
    status: PhotoStatus
    image_url: str
    item_ids: list[int] = Field(default_factory=list)
    error: Optional[str] = None


class ClosetImportResponse(BaseModel):
    id: int
    expected: int
    received: int
    waiting: int
    done: int
    failed: int
    duplicates: int
    items_added: int
    items_to_review: int
    # Photos needing a decision: failed ones to retry, duplicates to add or skip.
    attention: list[ClosetImportPhotoResponse] = Field(default_factory=list)
    finished: bool
    created_at: datetime


class ClosetImportUpload(BaseModel):
    accepted: int
    rejected: list[str] = Field(default_factory=list)
    progress: ClosetImportResponse


class ClosetImportResolve(BaseModel):
    """`add` queues the photo (again); `skip` drops it from the list."""

    action: Literal["add", "skip"]
    photo_ids: Optional[list[int]] = None
