from pydantic import BaseModel, EmailStr, Field
from datetime import datetime
from typing import Literal, Optional

class UserBase(BaseModel):
    email: EmailStr
    full_name: str

class UserCreate(UserBase):
    password: str

class UserLogin(BaseModel):
    email: EmailStr
    password: str

_HEX = r"^#[0-9a-fA-F]{6}$"

class AvatarLook(BaseModel):
    skin: str = Field(pattern=_HEX)
    hair: str = Field(pattern=_HEX)
    hairStyle: Literal["bald", "buzz", "short", "afro", "bob", "long", "bun"]
    eyes: str = Field(pattern=_HEX)

class AvatarShape(BaseModel):
    build: float = Field(ge=0, le=1)
    weight: float = Field(ge=-1, le=1)
    muscle: float = Field(ge=-1, le=1)
    height: float = Field(ge=-1, le=1)

class AvatarConfig(BaseModel):
    look: AvatarLook
    shape: AvatarShape

class UserUpdate(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    avatar_config: Optional[AvatarConfig] = None
    avatar_url: Optional[str] = Field(default=None, max_length=512)

class AppleAuthRequest(BaseModel):
    identity_token: str = Field(min_length=20)
    full_name: Optional[str] = Field(default=None, max_length=200)

class GoogleAuthRequest(BaseModel):
    id_token: str = Field(min_length=20)

class UserResponse(UserBase):
    id: int
    is_active: bool
    is_premium: bool
    premium_trial_ends_at: Optional[datetime] = None
    avatar_url: Optional[str] = None
    avatar_config: Optional[AvatarConfig] = None
    created_at: datetime

    class Config:
        from_attributes = True

class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"

class TokenData(BaseModel):
    user_id: Optional[int] = None
