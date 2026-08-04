"""Shared weather types and tag mapping for outfit/trip planning."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Optional


@dataclass
class DailyWeather:
    date: date
    weather_tag: str
    summary: str
    temp_high_c: Optional[float] = None
    temp_low_c: Optional[float] = None
    precipitation_mm: Optional[float] = None


@dataclass
class ForecastResult:
    days: list[DailyWeather]
    source: str
    place_label: str = ""


def temp_weather_tag(max_c: float) -> str:
    if max_c >= 28:
        return "hot"
    if max_c >= 22:
        return "warm"
    if max_c >= 15:
        return "mild"
    return "cold"


def daily_weather_tag(max_c: float, precip_mm: float, condition: str) -> str:
    """Map forecast numbers + condition to a single outfit-engine weather_tag."""
    code = (condition or "").strip()
    if code in _SNOW_CONDITIONS:
        return "snow"
    if precip_mm >= 2.0 or code in _RAIN_CONDITIONS:
        return "rainy"
    return temp_weather_tag(max_c)


def format_summary(
    max_c: float,
    min_c: float,
    precip_mm: float,
    condition_label: str,
) -> str:
    high_f = round(max_c * 9 / 5 + 32)
    low_f = round(min_c * 9 / 5 + 32)
    label = condition_label or "mixed conditions"
    parts = [f"{label}, high {high_f}°F / low {low_f}°F"]
    if precip_mm >= 0.5:
        parts.append(f"{precip_mm:.0f}mm precip")
    return " · ".join(parts)


# WMO weather interpretation codes (Open-Meteo weathercode).
_WMO_SNOW_CODES = frozenset(range(71, 78)) | frozenset({85, 86})
_WMO_RAIN_CODES = frozenset(range(51, 68)) | frozenset(range(80, 83)) | frozenset(range(95, 100))

_WMO_LABELS = {
    0: "clear",
    1: "mostly clear",
    2: "partly cloudy",
    3: "overcast",
    45: "foggy",
    48: "foggy",
    51: "light drizzle",
    61: "rain",
    63: "rain",
    65: "heavy rain",
    71: "snow",
    73: "snow",
    75: "heavy snow",
    80: "rain showers",
    81: "rain showers",
    82: "heavy showers",
    95: "thunderstorms",
}


def wmo_label(code: int) -> str:
    return _WMO_LABELS.get(code, "mixed conditions")


def daily_weather_tag_from_wmo(max_c: float, precip_mm: float, wmo_code: int) -> str:
    if wmo_code in _WMO_SNOW_CODES:
        return "snow"
    if precip_mm >= 2.0 or wmo_code in _WMO_RAIN_CODES:
        return "rainy"
    return temp_weather_tag(max_c)


# Apple WeatherKit conditionCode values (PascalCase in REST responses).
_SNOW_CONDITIONS = frozenset(
    {
        "Snow",
        "HeavySnow",
        "Flurries",
        "Sleet",
        "FreezingDrizzle",
        "FreezingRain",
        "WintryMix",
        "Blizzard",
        "BlowingSnow",
        "Hail",
    }
)

_RAIN_CONDITIONS = frozenset(
    {
        "Rain",
        "HeavyRain",
        "Drizzle",
        "ScatteredThunderstorms",
        "Thunderstorms",
        "IsolatedThunderstorms",
        "StrongStorms",
    }
)

_WEATHERKIT_LABELS = {
    "Clear": "clear",
    "MostlyClear": "mostly clear",
    "PartlyCloudy": "partly cloudy",
    "MostlyCloudy": "mostly cloudy",
    "Cloudy": "overcast",
    "Foggy": "foggy",
    "Haze": "hazy",
    "Smoky": "smoky",
    "Breezy": "breezy",
    "Windy": "windy",
    "Drizzle": "light drizzle",
    "Rain": "rain",
    "HeavyRain": "heavy rain",
    "Snow": "snow",
    "HeavySnow": "heavy snow",
    "Sleet": "sleet",
    "FreezingRain": "freezing rain",
    "Thunderstorms": "thunderstorms",
    "ScatteredThunderstorms": "scattered storms",
    "IsolatedThunderstorms": "isolated storms",
    "Hail": "hail",
    "Blizzard": "blizzard",
}


def weatherkit_label(condition_code: str) -> str:
    return _WEATHERKIT_LABELS.get(condition_code, condition_code or "mixed conditions")
