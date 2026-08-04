"""Tests for weather provider selection and fallback."""

from datetime import date
from unittest.mock import patch

from app.services.weather.service import WeatherService
from app.services.weather.types import DailyWeather, ForecastResult


@patch("app.services.weather.service.settings")
@patch("app.services.weather.service.WeatherKitProvider.is_configured", return_value=True)
@patch("app.services.weather.service.WeatherKitProvider.forecast_for_trip")
def test_auto_prefers_weatherkit(mock_wk, _configured, mock_settings):
    mock_settings.WEATHER_API_ENABLED = True
    mock_settings.WEATHER_PROVIDER = "auto"
    mock_wk.return_value = ForecastResult(
        days=[DailyWeather(date=date(2026, 7, 1), weather_tag="warm", summary="warm")],
        source="weatherkit",
    )

    result = WeatherService.forecast_for_trip("Paris", date(2026, 7, 1), date(2026, 7, 1))
    assert result.source == "weatherkit"
    mock_wk.assert_called_once()


@patch("app.services.weather.service.settings")
@patch("app.services.weather.service.WeatherKitProvider.is_configured", return_value=True)
@patch("app.services.weather.service.OpenMeteoProvider.forecast_for_trip")
@patch("app.services.weather.service.WeatherKitProvider.forecast_for_trip", side_effect=RuntimeError("wk down"))
def test_auto_falls_back_to_open_meteo(mock_wk, mock_om, _configured, mock_settings):
    mock_settings.WEATHER_API_ENABLED = True
    mock_settings.WEATHER_PROVIDER = "auto"
    mock_om.return_value = ForecastResult(
        days=[DailyWeather(date=date(2026, 7, 1), weather_tag="mild", summary="mild")],
        source="open-meteo",
    )

    result = WeatherService.forecast_for_trip("Paris", date(2026, 7, 1), date(2026, 7, 1))
    assert result.source == "open-meteo"
    mock_wk.assert_called_once()
    mock_om.assert_called_once()
