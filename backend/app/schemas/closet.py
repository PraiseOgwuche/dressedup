from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field


class GarmentCut(BaseModel):
    """How a garment is made. Every field is optional; the avatar fills gaps from
    the item's type. Values mirror `Cut` in mobile/avatar-engine/src/spec.ts."""

    sleeve: Optional[Literal["none", "cap", "short", "elbow", "three-quarter", "long"]] = None
    neckline: Optional[
        Literal["crew", "v", "scoop", "square", "turtle", "boat", "strapless", "halter", "strappy"]
    ] = None
    collar: Optional[Literal["none", "shirt", "polo", "lapel", "stand", "hood"]] = None
    front: Optional[Literal["closed", "open", "buttoned", "zip"]] = None
    length: Optional[Literal["cropped", "waist", "hip", "thigh", "knee", "midi", "ankle"]] = None
    leg: Optional[Literal["skinny", "slim", "straight", "wide", "flare", "jogger"]] = None
    silhouette: Optional[Literal["fitted", "straight", "a-line", "full"]] = None
    toe: Optional[Literal["round", "pointed", "square", "open"]] = None
    heel: Optional[Literal["flat", "low", "mid", "high", "platform"]] = None
    shaft: Optional[Literal["low", "ankle", "calf", "knee"]] = None
    view: Optional[Literal["flat", "hanger", "worn", "folded", "angled"]] = None


class ClothingItemBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    category: str = Field(min_length=2, max_length=50)
    subcategory: Optional[str] = Field(default=None, max_length=50)
    brand: Optional[str] = Field(default=None, max_length=80)
    product_name: Optional[str] = Field(default=None, max_length=120)
    size: Optional[str] = Field(default=None, max_length=30)
    color: Optional[str] = Field(default=None, max_length=50)
    color_hex: Optional[str] = Field(default=None, max_length=9)
    pattern: Optional[str] = Field(default=None, max_length=40)
    material: Optional[str] = Field(default=None, max_length=120)
    occasion: Optional[list[str]] = None
    formality: Optional[str] = Field(default=None, max_length=40)
    weather_tag: Optional[list[str]] = None
    seasons: Optional[list[str]] = None
    tags: Optional[list[str]] = None
    image_url: Optional[str] = Field(default=None, max_length=500)
    thumbnail_url: Optional[str] = Field(default=None, max_length=500)
    is_clean: bool = True


class ClothingItemCreate(ClothingItemBase):
    # Provenance from AI ingestion; manual adds default to "manual".
    source: str = Field(default="manual", max_length=20)
    confidence: Optional[dict[str, float]] = None
    needs_review: bool = False
    ai_metadata: Optional[dict] = None
    cut: Optional[GarmentCut] = None


class ClothingItemUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    category: Optional[str] = Field(default=None, min_length=2, max_length=50)
    subcategory: Optional[str] = Field(default=None, max_length=50)
    brand: Optional[str] = Field(default=None, max_length=80)
    product_name: Optional[str] = Field(default=None, max_length=120)
    size: Optional[str] = Field(default=None, max_length=30)
    color: Optional[str] = Field(default=None, max_length=50)
    color_hex: Optional[str] = Field(default=None, max_length=9)
    pattern: Optional[str] = Field(default=None, max_length=40)
    material: Optional[str] = Field(default=None, max_length=120)
    occasion: Optional[list[str]] = None
    formality: Optional[str] = Field(default=None, max_length=40)
    weather_tag: Optional[list[str]] = None
    seasons: Optional[list[str]] = None
    tags: Optional[list[str]] = None
    image_url: Optional[str] = Field(default=None, max_length=500)
    thumbnail_url: Optional[str] = Field(default=None, max_length=500)
    is_clean: Optional[bool] = None
    times_worn: Optional[int] = Field(default=None, ge=0)
    needs_review: Optional[bool] = None
    cut: Optional[GarmentCut] = None


class ClothingItemResponse(ClothingItemBase):
    id: int
    user_id: int
    times_worn: int
    wears_since_wash: int
    last_worn_at: Optional[datetime] = None
    last_washed_at: Optional[datetime] = None
    wear_limit: Optional[int] = None
    effective_wear_limit: Optional[int] = None
    source: str
    needs_review: bool
    cut: Optional[dict] = None
    created_at: datetime

    class Config:
        from_attributes = True


class ClosetItemUsage(BaseModel):
    feedback_count: int = 0
    signal_count: int = 0
    post_count: int = 0
    looks_count: int = 0


class ClosetPairPreview(BaseModel):
    title: str
    weather_tag: Optional[str] = None
    occasion: Optional[str] = None
    rationale: Optional[str] = None
    styling_note: Optional[str] = None
    top: Optional[ClothingItemResponse] = None
    bottom: Optional[ClothingItemResponse] = None
    shoes: Optional[ClothingItemResponse] = None
    outerwear: Optional[ClothingItemResponse] = None
    dress: Optional[ClothingItemResponse] = None


class ClosetItemContext(BaseModel):
    item: ClothingItemResponse
    slot: Optional[str] = None
    usage: ClosetItemUsage
    pair_preview: Optional[ClosetPairPreview] = None


class ClosetGap(BaseModel):
    category: str
    closet_count: int
    target: int = 2
    title: str
    reason: str


class ClosetGapsResponse(BaseModel):
    by_category: dict[str, int]
    by_slot: dict[str, int]
    gaps: list[ClosetGap]
    summary: str
    total_items: int


class WashAllRequest(BaseModel):
    # Specific dirty items to wash; omit/empty to wash everything in the hamper.
    item_ids: Optional[list[int]] = None


class LaundrySummary(BaseModel):
    clean_count: int
    dirty_count: int
    laundry_due: bool
    depleted_categories: list[str]
    clean_by_category: dict[str, int]
    dirty_by_category: dict[str, int]
    message: str
