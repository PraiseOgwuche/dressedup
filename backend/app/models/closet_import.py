from sqlalchemy import JSON, Column, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.database import Base


class ClosetImport(Base):
    """One "load my closet" session: a set of photos worked through in the background."""

    __tablename__ = "closet_imports"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    # How many photos the phone intends to send; uploads may still be in flight.
    expected = Column(Integer, nullable=False, default=0, server_default="0")
    dismissed_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    photos = relationship(
        "ClosetImportPhoto",
        back_populates="batch",
        cascade="all, delete-orphan",
        order_by="ClosetImportPhoto.id",
    )


class ClosetImportPhoto(Base):
    """The queue itself. Rows survive restarts, so a sleeping server loses nothing."""

    __tablename__ = "closet_import_photos"

    id = Column(Integer, primary_key=True, index=True)
    import_id = Column(
        Integer, ForeignKey("closet_imports.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    # queued -> working -> done | failed; duplicate waits for the user to decide.
    status = Column(String(16), nullable=False, default="queued", server_default="queued", index=True)
    image_url = Column(String(500), nullable=False)
    ext = Column(String(8), nullable=False, default="jpg", server_default="jpg")
    checksum = Column(String(64), nullable=False, index=True)
    fingerprint = Column(String(200), nullable=True)
    attempts = Column(Integer, nullable=False, default=0, server_default="0")
    claimed_at = Column(DateTime(timezone=True), nullable=True)
    item_ids = Column(JSON, nullable=True)
    error = Column(String(300), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    batch = relationship("ClosetImport", back_populates="photos")
