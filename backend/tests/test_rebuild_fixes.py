"""Regressions found while rebuilding: deletes, dresses, avatar settings, review flags."""

import uuid
from datetime import date
from unittest.mock import MagicMock, patch
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import event

from app.models.clothing_item import ClothingItem
from app.models.style_signal import StyleSignal
from app.models.user import User
from app.services.vision.anthropic_provider import _TOOL, AnthropicVisionProvider
from app.services.weather.weatherkit import _parse_forecast_date, _weatherkit_datetime


@pytest.fixture
def foreign_keys(db_session):
    """Enforce foreign keys the way Postgres does; SQLite ignores them by default."""
    engine = db_session.get_bind()
    if engine.dialect.name != "sqlite":
        yield
        return

    def enable(connection, _record):
        connection.execute("PRAGMA foreign_keys=ON")

    event.listen(engine, "connect", enable)
    engine.dispose()
    yield
    event.remove(engine, "connect", enable)
    engine.dispose()


def account(client):
    email = f"u-{uuid.uuid4().hex[:8]}@example.com"
    body = {"email": email, "full_name": "Test User", "password": "password123"}
    client.post("/api/v1/auth/register", json=body)
    token = client.post("/api/v1/auth/login", json=body).json()["access_token"]
    return email, {"Authorization": f"Bearer {token}"}


def item(client, auth, name="Tee", category="top", **extra):
    body = {"name": name, "category": category, **extra}
    response = client.post("/api/v1/closet/items", json=body, headers=auth)
    assert response.status_code == 201, response.text
    return response.json()


def ok(response):
    assert response.status_code < 300, response.text
    return response.json() if response.content else None


def test_worn_liked_shared_item_can_be_deleted(client, foreign_keys):
    _, me = account(client)
    _, friend = account(client)
    top = item(client, me)
    ok(
        client.post(
            "/api/v1/outfits/feedback", json={"top_id": top["id"], "signal": "wore"}, headers=me
        )
    )
    post = client.post("/api/v1/social/posts", data={"top_id": top["id"]}, headers=me).json()
    ok(client.post(f"/api/v1/social/posts/{post['id']}/like", headers=friend))

    assert client.delete(f"/api/v1/closet/items/{top['id']}", headers=me).status_code == 204
    assert client.get("/api/v1/closet/items", headers=me).json() == []
    assert client.delete(f"/api/v1/social/posts/{post['id']}", headers=me).status_code == 204


def test_account_deletion_removes_everything(client, foreign_keys, db_session):
    email, me = account(client)
    _, friend = account(client)
    top = item(client, me)
    mine = client.post("/api/v1/social/posts", data={"top_id": top["id"]}, headers=me).json()
    theirs_item = item(client, friend)
    theirs = client.post(
        "/api/v1/social/posts", data={"top_id": theirs_item["id"]}, headers=friend
    ).json()
    ok(client.post(f"/api/v1/social/posts/{mine['id']}/like", headers=friend))
    ok(client.post(f"/api/v1/social/posts/{theirs['id']}/like", headers=me))
    ok(
        client.post(
            f"/api/v1/social/posts/{theirs['id']}/comments", json={"body": "nice"}, headers=me
        )
    )
    ok(
        client.post(
            "/api/v1/outfits/feedback", json={"top_id": top["id"], "signal": "like"}, headers=me
        )
    )
    ok(client.post("/api/v1/closet/imports", json={"expected": 2}, headers=me))
    ok(client.post("/api/v1/trips/plans", json={"destination": "Lagos", "days": 2}, headers=me))

    assert client.delete("/api/v1/auth/me", headers=me).status_code == 204

    assert client.get("/api/v1/auth/me", headers=me).status_code == 401
    assert db_session.query(User).filter(User.email == email).count() == 0
    assert db_session.query(ClothingItem).filter(ClothingItem.id == top["id"]).count() == 0
    assert db_session.query(StyleSignal).filter(StyleSignal.post_id == mine["id"]).count() == 0
    after = client.get(f"/api/v1/social/posts/{theirs['id']}", headers=friend).json()
    assert (after["reactions_count"], after["comments_count"]) == (0, 0)


def test_dress_can_be_shared(client):
    _, me = account(client)
    dress = item(client, me, "Floral midi", "dress")
    response = client.post("/api/v1/social/posts", data={"dress_id": dress["id"]}, headers=me)
    assert response.status_code == 201
    assert response.json()["dress"]["name"] == "Floral midi"


def test_locked_dress_stays_in_the_suitcase(client):
    _, me = account(client)
    dress = item(client, me, "Floral midi", "dress")
    plan = client.post(
        "/api/v1/trips/plans", json={"destination": "Lagos", "days": 2}, headers=me
    ).json()
    response = client.post(
        f"/api/v1/trips/plans/{plan['id']}/packing/reshuffle",
        json={"day": 2, "locked_days": [{"day": 1, "dress_id": dress["id"]}]},
        headers=me,
    ).json()
    assert response["days"][0]["dress"]["id"] == dress["id"]
    assert dress["id"] in [i["id"] for i in response["packing_list"]]


def test_avatar_settings_are_saved_and_checked(client):
    _, me = account(client)
    config = {
        "look": {"skin": "#8D5A3C", "hair": "#17110E", "hairStyle": "afro", "eyes": "#3B2414"},
        "shape": {"build": 0.5, "weight": -0.2, "muscle": 0.25, "height": 0},
    }
    saved = client.patch("/api/v1/auth/me", json={"avatar_config": config}, headers=me).json()
    assert saved["avatar_config"] == config
    assert client.get("/api/v1/auth/me", headers=me).json()["avatar_config"] == config

    config["look"]["skin"] = "url(javascript:alert(1))"
    bad = client.patch("/api/v1/auth/me", json={"avatar_config": config}, headers=me)
    assert bad.status_code == 422


def test_cut_details_can_be_corrected_without_losing_receipt_data(client, db_session):
    _, me = account(client)
    made = item(client, me, cut={"sleeve": "short"}, ai_metadata={"price": 30})
    assert made["cut"] == {"sleeve": "short"}
    changed = client.put(
        f"/api/v1/closet/items/{made['id']}", json={"cut": {"sleeve": "long"}}, headers=me
    ).json()
    assert changed["cut"] == {"sleeve": "long"}
    row = db_session.get(ClothingItem, made["id"])
    assert row.ai_metadata["price"] == 30


def test_missing_brand_alone_needs_no_review():
    draft = AnthropicVisionProvider._to_draft
    base = {"name": "Tee", "category": "top"}
    assert draft({**base, "uncertain_fields": ["brand", "size"]}, False).needs_review is False
    assert draft({**base, "uncertain_fields": ["category"]}, False).needs_review is True


def test_odd_cut_values_are_dropped_not_fatal():
    raw = {"name": "Tee", "category": "top", "cut": {"sleeve": "long", "neckline": "wobbly", "x": 1}}
    cut = AnthropicVisionProvider._to_draft(raw, False).cut
    assert cut.model_dump(exclude_none=True) == {"sleeve": "long"}
    enum = _TOOL["input_schema"]["properties"]["cut"]["properties"]["sleeve"]["enum"]
    assert "three-quarter" in enum


def test_weatherkit_days_follow_the_destination_clock():
    tokyo = ZoneInfo("Asia/Tokyo")
    assert _weatherkit_datetime(date(2026, 7, 24), tokyo) == "2026-07-23T15:00:00Z"
    assert _parse_forecast_date("2026-07-23T15:00:00Z", tokyo) == date(2026, 7, 24)


@patch("app.services.weather.weatherkit._build_weatherkit_jwt", return_value="token")
@patch("app.services.weather.weatherkit._load_private_key", return_value="key")
@patch("app.services.weather.weatherkit.WeatherKitProvider.is_configured", return_value=True)
@patch(
    "app.services.weather.weatherkit.geocode_place",
    return_value=(35.7, 139.7, "Tokyo, Japan", "Asia/Tokyo"),
)
@patch("app.services.weather.weatherkit.httpx.Client")
def test_weatherkit_sends_a_real_time_zone(client_cls, *_):
    from app.services.weather.weatherkit import WeatherKitProvider

    response = MagicMock()
    response.json.return_value = {
        "forecastDaily": {"days": [{"forecastStart": "2026-07-23T15:00:00Z", "temperatureMax": 30}]}
    }
    http = client_cls.return_value.__enter__.return_value
    http.get.return_value = response
    result = WeatherKitProvider.forecast_for_trip("Tokyo", date(2026, 7, 24), date(2026, 7, 24))
    assert http.get.call_args.kwargs["params"]["timezone"] == "Asia/Tokyo"
    assert [d.date for d in result.days] == [date(2026, 7, 24)]
