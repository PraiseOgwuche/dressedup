"""Destination weather for trip packing (Open-Meteo + Apple WeatherKit).

Re-exports the weather package for backward compatibility.
"""

from app.services.weather.types import DailyWeather, ForecastResult
from app.services.weather.service import WeatherService, daily_weather_tag

__all__ = ["DailyWeather", "ForecastResult", "WeatherService", "daily_weather_tag"]
