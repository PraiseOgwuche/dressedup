"""Apple WeatherKit REST API forecast provider."""

from __future__ import annotations

import logging
import time
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo

import httpx
from jose import jwt

from app.config import settings
from app.services.weather.geocode import geocode_place
from app.services.weather.types import (
    DailyWeather,
    ForecastResult,
    daily_weather_tag,
    format_summary,
    weatherkit_label,
)

logger = logging.getLogger(__name__)

_WEATHERKIT_BASE = "https://weatherkit.apple.com/api/v1/weather"


class WeatherKitProvider:
    source = "weatherkit"

    @staticmethod
    def is_configured() -> bool:
        return bool(
            settings.WEATHERKIT_TEAM_ID.strip()
            and settings.WEATHERKIT_KEY_ID.strip()
            and _load_private_key()
        )

    @staticmethod
    def forecast_for_trip(destination: str, start: date, end: date) -> ForecastResult:
        if not WeatherKitProvider.is_configured():
            raise RuntimeError(
                "WeatherKit is not configured. Set WEATHERKIT_TEAM_ID, WEATHERKIT_KEY_ID, "
                "and WEATHERKIT_PRIVATE_KEY (or WEATHERKIT_PRIVATE_KEY_PATH)."
            )

        lat, lon, place_label, zone_name = geocode_place(destination)
        zone = _zone(zone_name)
        token = _build_weatherkit_jwt()
        params = {
            "dataSets": "forecastDaily",
            "dailyStart": _weatherkit_datetime(start, zone),
            "dailyEnd": _weatherkit_datetime(end + timedelta(days=1), zone),
            "timezone": zone.key,
        }
        url = f"{_WEATHERKIT_BASE}/en/{lat}/{lon}"
        headers = {"Authorization": f"Bearer {token}"}

        with httpx.Client(timeout=settings.WEATHER_API_TIMEOUT_SEC) as client:
            response = client.get(url, params=params, headers=headers)
            response.raise_for_status()
            payload = response.json()

        days_raw = (payload.get("forecastDaily") or {}).get("days") or []
        if not days_raw:
            raise ValueError(f"No WeatherKit forecast available for {place_label}")

        forecast: list[DailyWeather] = []
        for day in days_raw:
            trip_date = _parse_forecast_date(day.get("forecastStart"), zone)
            if trip_date is None:
                continue
            if trip_date < start or trip_date > end:
                continue

            max_c = _float_or(day.get("temperatureMax"), 20.0)
            min_c = _float_or(day.get("temperatureMin"), max_c - 5)
            precip = _float_or(day.get("precipitationAmount"), 0.0)
            condition = str(day.get("conditionCode") or "")
            tag = daily_weather_tag(max_c, precip, condition)
            label = weatherkit_label(condition)
            forecast.append(
                DailyWeather(
                    date=trip_date,
                    weather_tag=tag,
                    summary=format_summary(max_c, min_c, precip, label),
                    temp_high_c=max_c,
                    temp_low_c=min_c,
                    precipitation_mm=precip,
                )
            )

        forecast.sort(key=lambda d: d.date)
        if not forecast:
            raise ValueError(f"No WeatherKit days in range for {place_label}")

        return ForecastResult(
            days=forecast,
            source=WeatherKitProvider.source,
            place_label=place_label,
        )


def _float_or(value, default: float) -> float:
    try:
        if value is None:
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


def _zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except Exception:
        return ZoneInfo("UTC")


def _weatherkit_datetime(day: date, zone: ZoneInfo) -> str:
    """Local midnight at the destination, expressed in UTC."""
    local = datetime(day.year, day.month, day.day, tzinfo=zone)
    return local.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_forecast_date(raw: str | None, zone: ZoneInfo | None = None) -> date | None:
    if not raw:
        return None
    try:
        if raw.endswith("Z"):
            raw = raw.replace("Z", "+00:00")
        moment = datetime.fromisoformat(raw)
        # Midnight in Tokyo is still yesterday in UTC, so read it on local clocks.
        return (moment.astimezone(zone) if zone and moment.tzinfo else moment).date()
    except ValueError:
        try:
            return date.fromisoformat(raw[:10])
        except ValueError:
            return None


@lru_cache(maxsize=1)
def _load_private_key() -> str:
    inline = settings.WEATHERKIT_PRIVATE_KEY.strip()
    if inline:
        return inline.replace("\\n", "\n")

    path = settings.WEATHERKIT_PRIVATE_KEY_PATH.strip()
    if path:
        key_path = Path(path)
        if not key_path.is_absolute():
            from app.config import _BACKEND_ROOT

            key_path = _BACKEND_ROOT / path
        return key_path.read_text(encoding="utf-8")

    return ""


def _build_weatherkit_jwt() -> str:
    private_key = _load_private_key()
    if not private_key:
        raise RuntimeError("WeatherKit private key is missing")

    now = int(time.time())
    service_id = settings.weatherkit_service_id
    return jwt.encode(
        {
            "iss": settings.WEATHERKIT_TEAM_ID.strip(),
            "iat": now,
            "exp": now + 3600,
            "sub": service_id,
        },
        private_key,
        algorithm="ES256",
        headers={"kid": settings.WEATHERKIT_KEY_ID.strip(), "id": f"{settings.WEATHERKIT_TEAM_ID}.{service_id}"},
    )
