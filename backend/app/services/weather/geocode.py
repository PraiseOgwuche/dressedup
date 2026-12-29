"""Geocode destination strings to coordinates (Open-Meteo geocoding API)."""

from __future__ import annotations

import httpx

from app.config import settings

_GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"


def geocode_destination(destination: str) -> tuple[float, float, str]:
    lat, lon, label, _ = geocode_place(destination)
    return lat, lon, label


def geocode_place(destination: str) -> tuple[float, float, str, str]:
    """Coordinates, display label and IANA time zone for a place name."""
    params = {"name": destination.strip(), "count": 5, "language": "en", "format": "json"}
    with httpx.Client(timeout=settings.WEATHER_API_TIMEOUT_SEC) as client:
        response = client.get(_GEOCODE_URL, params=params)
        response.raise_for_status()
        results = response.json().get("results") or []

    if not results:
        raise ValueError(f"Could not find weather location for “{destination}”")

    best = results[0]
    label = ", ".join(
        part for part in (best.get("name"), best.get("admin1"), best.get("country")) if part
    )
    return float(best["latitude"]), float(best["longitude"]), label, best.get("timezone") or "UTC"
