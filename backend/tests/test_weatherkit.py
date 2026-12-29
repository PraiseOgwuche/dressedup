"""Tests for Apple WeatherKit provider and tag mapping."""

from datetime import date
from unittest.mock import MagicMock, patch

import pytest

from app.services.weather.types import (
    daily_weather_tag,
    daily_weather_tag_from_wmo,
    weatherkit_label,
)
from app.services.weather.weatherkit import WeatherKitProvider, _parse_forecast_date


def test_daily_weather_tag_from_wmo_hot():
    assert daily_weather_tag_from_wmo(32.0, 0.0, 0) == "hot"


def test_daily_weather_tag_from_wmo_rain():
    assert daily_weather_tag_from_wmo(24.0, 5.0, 61) == "rainy"


def test_daily_weather_tag_weatherkit_snow():
    assert daily_weather_tag(10.0, 0.0, "HeavySnow") == "snow"


def test_daily_weather_tag_weatherkit_rain():
    assert daily_weather_tag(24.0, 0.0, "Rain") == "rainy"


def test_weatherkit_label():
    assert weatherkit_label("MostlyClear") == "mostly clear"


def test_parse_forecast_date_iso():
    assert _parse_forecast_date("2026-07-24T04:00:00Z") == date(2026, 7, 24)


@patch("app.services.weather.weatherkit.settings")
def test_weatherkit_not_configured(mock_settings):
    mock_settings.WEATHERKIT_TEAM_ID = ""
    mock_settings.WEATHERKIT_KEY_ID = ""
    mock_settings.WEATHERKIT_PRIVATE_KEY = ""
    mock_settings.WEATHERKIT_PRIVATE_KEY_PATH = ""
    assert WeatherKitProvider.is_configured() is False

    with pytest.raises(RuntimeError, match="not configured"):
        WeatherKitProvider.forecast_for_trip("Paris", date(2026, 7, 1), date(2026, 7, 2))


@patch("app.services.weather.weatherkit._build_weatherkit_jwt", return_value="token")
@patch("app.services.weather.weatherkit.geocode_place", return_value=(48.85, 2.35, "Paris, France", "Europe/Paris"))
@patch("app.services.weather.weatherkit.httpx.Client")
@patch("app.services.weather.weatherkit.settings")
def test_weatherkit_forecast_parsing(mock_settings, mock_client_cls, _geo, _jwt):
    mock_settings.WEATHER_API_TIMEOUT_SEC = 5.0
    mock_settings.WEATHERKIT_TEAM_ID = "TEAM"
    mock_settings.WEATHERKIT_KEY_ID = "KEY"
    mock_settings.WEATHERKIT_PRIVATE_KEY = "fake-key"
    mock_settings.WEATHERKIT_PRIVATE_KEY_PATH = ""

    response = MagicMock()
    response.raise_for_status.return_value = None
    response.json.return_value = {
        "forecastDaily": {
            "days": [
                {
                    "forecastStart": "2026-07-24T04:00:00Z",
                    "temperatureMax": 31.0,
                    "temperatureMin": 23.0,
                    "precipitationAmount": 0.0,
                    "conditionCode": "Clear",
                },
                {
                    "forecastStart": "2026-07-25T04:00:00Z",
                    "temperatureMax": 28.0,
                    "temperatureMin": 22.0,
                    "precipitationAmount": 8.0,
                    "conditionCode": "Rain",
                },
            ]
        }
    }
    mock_client = MagicMock()
    mock_client.__enter__.return_value = mock_client
    mock_client.get.return_value = response
    mock_client_cls.return_value = mock_client

    with patch("app.services.weather.weatherkit._load_private_key", return_value="fake-key"):
        result = WeatherKitProvider.forecast_for_trip(
            "Paris",
            date(2026, 7, 24),
            date(2026, 7, 25),
        )

    assert result.source == "weatherkit"
    assert len(result.days) == 2
    assert result.days[0].weather_tag == "hot"
    assert result.days[1].weather_tag == "rainy"
    assert result.place_label == "Paris, France"
