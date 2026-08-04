"""Weather facade: Open-Meteo and Apple WeatherKit with auto-fallback."""

from __future__ import annotations

import logging
from datetime import date, timedelta
from typing import Optional

from app.config import settings
from app.services.weather.open_meteo import OpenMeteoProvider
from app.services.weather.types import DailyWeather, ForecastResult, daily_weather_tag_from_wmo
from app.services.weather.weatherkit import WeatherKitProvider

logger = logging.getLogger(__name__)

# Backward-compatible alias used by existing tests.
daily_weather_tag = daily_weather_tag_from_wmo


class WeatherService:
    @staticmethod
    def active_provider_name() -> str:
        provider = (settings.WEATHER_PROVIDER or "auto").strip().lower()
        if provider == "weatherkit":
            return WeatherKitProvider.source
        if provider == "openmeteo":
            return OpenMeteoProvider.source
        if WeatherKitProvider.is_configured():
            return WeatherKitProvider.source
        return OpenMeteoProvider.source

    @staticmethod
    def forecast_for_trip(destination: str, start: date, end: date) -> ForecastResult:
        if end < start:
            raise ValueError("end_date must be on or after start_date")
        if not settings.WEATHER_API_ENABLED:
            raise RuntimeError("Weather API is disabled")

        provider = (settings.WEATHER_PROVIDER or "auto").strip().lower()

        if provider in {"weatherkit", "auto"} and WeatherKitProvider.is_configured():
            try:
                return WeatherKitProvider.forecast_for_trip(destination, start, end)
            except Exception as exc:
                if provider == "weatherkit":
                    raise
                logger.warning(
                    "WeatherKit forecast failed for %s (%s); falling back to Open-Meteo",
                    destination,
                    exc,
                )

        return OpenMeteoProvider.forecast_for_trip(destination, start, end)

    @staticmethod
    def geocode(destination: str) -> tuple[float, float, str]:
        from app.services.weather.geocode import geocode_destination

        if not settings.WEATHER_API_ENABLED:
            raise RuntimeError("Weather API is disabled")
        return geocode_destination(destination)

    @staticmethod
    def trip_date_range(
        start: Optional[date],
        end: Optional[date],
        days: int,
    ) -> tuple[Optional[date], Optional[date]]:
        if start and end:
            return start, end
        if start and days >= 1:
            return start, start + timedelta(days=days - 1)
        return start, end


__all__ = ["DailyWeather", "ForecastResult", "WeatherService", "daily_weather_tag"]
