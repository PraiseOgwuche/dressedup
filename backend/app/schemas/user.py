from pydantic import BaseModel, EmailStr, Field
from datetime import datetime
from typing import Optional

class UserBase(BaseModel):
    email: EmailStr
    full_name: str

class UserCreate(UserBase):
    password: str

class UserLogin(BaseModel):
    email: EmailStr
    password: str

class UserUpdate(BaseModel):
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
    created_at: datetime

    class Config:
        from_attributes = True

class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"

class TokenData(BaseModel):
    user_id: Optional[int] = None
