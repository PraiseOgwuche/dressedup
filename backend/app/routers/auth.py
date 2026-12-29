from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session
from app.database import get_db
from app.schemas.user import (
    AppleAuthRequest,
    GoogleAuthRequest,
    UserCreate,
    UserLogin,
    UserResponse,
    UserUpdate,
    Token,
)
from app.services.account_service import AccountService
from app.services.auth_service import AuthService
from app.services.oauth_service import verify_apple_identity_token, verify_google_id_token
from app.utils.dependencies import get_current_user
from app.models.user import User

router = APIRouter(prefix="/auth", tags=["Authentication"])

@router.post("/register", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
def register(user_data: UserCreate, db: Session = Depends(get_db)):
    """Register a new user"""
    user = AuthService.register_user(db, user_data)
    return user

@router.post("/login", response_model=Token)
def login(login_data: UserLogin, db: Session = Depends(get_db)):
    """Login and get access token"""
    access_token = AuthService.authenticate_user(db, login_data)
    return {"access_token": access_token, "token_type": "bearer"}


@router.post("/apple", response_model=Token)
def login_with_apple(payload: AppleAuthRequest, db: Session = Depends(get_db)):
    """Sign in with Apple — verify identity token and return API JWT."""
    identity = verify_apple_identity_token(
        payload.identity_token,
        full_name=payload.full_name,
    )
    access_token = AuthService.login_with_social(db, identity)
    return {"access_token": access_token, "token_type": "bearer"}


@router.post("/google", response_model=Token)
def login_with_google(payload: GoogleAuthRequest, db: Session = Depends(get_db)):
    """Google Sign-In — verify ID token and return API JWT."""
    identity = verify_google_id_token(payload.id_token)
    access_token = AuthService.login_with_social(db, identity)
    return {"access_token": access_token, "token_type": "bearer"}

@router.get("/me", response_model=UserResponse)
def get_current_user_info(current_user: User = Depends(get_current_user)):
    """Get current user information"""
    return current_user


@router.patch("/me", response_model=UserResponse)
def update_current_user(
    payload: UserUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Update profile fields for the signed-in user (name and avatar settings)."""
    return AuthService.update_user(db, current_user, payload)


@router.delete("/me", status_code=status.HTTP_204_NO_CONTENT)
def delete_current_user(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Permanently delete the signed-in user's account, closet and photos."""
    AccountService.delete_account(db, current_user)
