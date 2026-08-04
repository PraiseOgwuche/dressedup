"""Open-Meteo forecast provider (free, no API key)."""

from __future__ import annotations

from datetime import date

import httpx

from app.config import settings
from app.services.weather.geocode import geocode_destination
from app.services.weather.types import (
    DailyWeather,
    ForecastResult,
    daily_weather_tag_from_wmo,
    format_summary,
    wmo_label,
)

_FORECAST_URL = "https://api.open-meteo.com/v1/forecast"


class OpenMeteoProvider:
    source = "open-meteo"

    @staticmethod
    def forecast_for_trip(destination: str, start: date, end: date) -> ForecastResult:
        lat, lon, place_label = geocode_destination(destination)
        params = {
            "latitude": lat,
            "longitude": lon,
            "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum,weathercode",
            "timezone": "auto",
            "start_date": start.isoformat(),
            "end_date": end.isoformat(),
        }
        with httpx.Client(timeout=settings.WEATHER_API_TIMEOUT_SEC) as client:
            response = client.get(_FORECAST_URL, params=params)
            response.raise_for_status()
            daily = response.json().get("daily") or {}

        dates_raw = daily.get("time") or []
        highs = daily.get("temperature_2m_max") or []
        lows = daily.get("temperature_2m_min") or []
        precips = daily.get("precipitation_sum") or []
        codes = daily.get("weathercode") or []

        if not dates_raw:
            raise ValueError(f"No forecast available for {place_label}")

        forecast: list[DailyWeather] = []
        for i, date_str in enumerate(dates_raw):
            trip_date = date.fromisoformat(date_str)
            max_c = float(highs[i]) if i < len(highs) and highs[i] is not None else 20.0
            min_c = float(lows[i]) if i < len(lows) and lows[i] is not None else max_c - 5
            precip = float(precips[i]) if i < len(precips) and precips[i] is not None else 0.0
            code = int(codes[i]) if i < len(codes) and codes[i] is not None else 0
            label = wmo_label(code)
            tag = daily_weather_tag_from_wmo(max_c, precip, code)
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

        return ForecastResult(days=forecast, source=OpenMeteoProvider.source, place_label=place_label)
