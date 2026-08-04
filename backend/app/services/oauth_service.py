"""Verify Apple / Google identity tokens for social sign-in."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Optional

import httpx
from fastapi import HTTPException, status
from jose import jwt
from jose.exceptions import JWTError

from app.config import settings

logger = logging.getLogger(__name__)

_APPLE_JWKS_URL = "https://appleid.apple.com/auth/keys"
_APPLE_ISSUER = "https://appleid.apple.com"
_GOOGLE_TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo"

_apple_jwks_cache: Optional[dict[str, Any]] = None


@dataclass
class SocialIdentity:
    provider: str
    subject: str
    email: Optional[str]
    full_name: Optional[str] = None
    email_verified: bool = False


def _google_audiences() -> list[str]:
    raw = (settings.GOOGLE_CLIENT_IDS or "").strip()
    return [part.strip() for part in raw.split(",") if part.strip()]


def _get_apple_jwks() -> dict[str, Any]:
    global _apple_jwks_cache
    if _apple_jwks_cache is not None:
        return _apple_jwks_cache
    try:
        response = httpx.get(_APPLE_JWKS_URL, timeout=10.0)
        response.raise_for_status()
        _apple_jwks_cache = response.json()
        return _apple_jwks_cache
    except Exception as exc:
        logger.warning("Failed to fetch Apple JWKS: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not verify Apple identity token.",
        ) from exc


def verify_apple_identity_token(
    identity_token: str,
    *,
    full_name: Optional[str] = None,
) -> SocialIdentity:
    try:
        headers = jwt.get_unverified_header(identity_token)
    except JWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Apple identity token.",
        ) from exc

    kid = headers.get("kid")
    keys = _get_apple_jwks().get("keys") or []
    key = next((k for k in keys if k.get("kid") == kid), None)
    if key is None:
        # Refresh once in case keys rotated.
        global _apple_jwks_cache
        _apple_jwks_cache = None
        keys = _get_apple_jwks().get("keys") or []
        key = next((k for k in keys if k.get("kid") == kid), None)
    if key is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Apple identity token key not found.",
        )

    try:
        claims = jwt.decode(
            identity_token,
            key,
            algorithms=[headers.get("alg") or "RS256"],
            audience=settings.APPLE_CLIENT_ID,
            issuer=_APPLE_ISSUER,
            options={"verify_at_hash": False},
        )
    except JWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Apple identity token verification failed.",
        ) from exc

    subject = claims.get("sub")
    if not subject:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Apple identity token missing subject.",
        )

    email = claims.get("email")
    email_verified = str(claims.get("email_verified", "")).lower() in {"true", "1"}
    return SocialIdentity(
        provider="apple",
        subject=str(subject),
        email=email,
        full_name=full_name,
        email_verified=email_verified or bool(email),
    )


def verify_google_id_token(id_token: str) -> SocialIdentity:
    audiences = _google_audiences()
    if not audiences:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google Sign-In is not configured on the server.",
        )

    try:
        response = httpx.get(
            _GOOGLE_TOKENINFO_URL,
            params={"id_token": id_token},
            timeout=10.0,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not verify Google identity token.",
        ) from exc

    if response.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Google identity token.",
        )

    claims = response.json()
    aud = claims.get("aud")
    if aud not in audiences:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google identity token audience mismatch.",
        )

    subject = claims.get("sub")
    if not subject:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google identity token missing subject.",
        )

    email = claims.get("email")
    email_verified = str(claims.get("email_verified", "")).lower() in {"true", "1"}
    name = claims.get("name")
    return SocialIdentity(
        provider="google",
        subject=str(subject),
        email=email,
        full_name=name,
        email_verified=email_verified,
    )
