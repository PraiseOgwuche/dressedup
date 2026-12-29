import io
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from PIL import Image, ImageDraw

from app.config import settings
from app.models.closet_import import ClosetImportPhoto
from app.schemas.closet import GarmentCut
from app.schemas.ingestion import DraftItem
from app.services import closet_import_service, ingestion_service
from app.services.closet_import_service import ClosetImportService
from app.services.image_processing import fingerprint, normalize_photo, same_picture


def picture(seed: int, colour=(180, 40, 30), size=(300, 400)) -> bytes:
    image = Image.new("RGB", size, (235, 232, 226))
    draw = ImageDraw.Draw(image)
    for i in range(6):
        x = (seed * 53 + i * 71) % 200
        y = (seed * 97 + i * 43) % 300
        draw.rectangle([x, y, x + 70, y + 60], fill=tuple((c + i * 25 * (seed % 3)) % 255 for c in colour))
    out = io.BytesIO()
    image.save(out, format="JPEG", quality=92)
    return out.getvalue()


class FakeVision:
    """One garment per photo; `fail` makes the next calls blow up."""

    fail = 0
    review = False
    calls = 0

    def extract_multi_attributes(self, garment_image, label_image=None):
        FakeVision.calls += 1
        if FakeVision.fail:
            FakeVision.fail -= 1
            raise RuntimeError("vision is down")
        return [
            DraftItem(
                name="Rust tee",
                category="top",
                subcategory="t-shirt",
                needs_review=FakeVision.review,
                cut=GarmentCut(sleeve="short", neckline="crew"),
            )
        ]

    def extract_attributes(self, garment_image, label_image=None):
        raise RuntimeError("vision is down")


@pytest.fixture(autouse=True)
def fake_vision(monkeypatch):
    FakeVision.fail, FakeVision.review, FakeVision.calls = 0, False, 0
    monkeypatch.setattr(ingestion_service, "get_vision_provider", lambda: FakeVision())
    monkeypatch.setattr(ingestion_service, "remove_background", lambda data: None)


def start(client, auth, expected):
    response = client.post("/api/v1/closet/imports", json={"expected": expected}, headers=auth)
    assert response.status_code == 201
    return response.json()["id"]


def send(client, auth, import_id, *images):
    files = [("photos", (f"{i}.jpg", data, "image/jpeg")) for i, data in enumerate(images)]
    return client.post(f"/api/v1/closet/imports/{import_id}/photos", files=files, headers=auth)


def current(client, auth):
    return client.get("/api/v1/closet/imports/current", headers=auth).json()


def test_photos_become_closet_items_in_the_background(client, auth_header):
    import_id = start(client, auth_header, 3)
    body = send(client, auth_header, import_id, picture(1), picture(2), picture(3)).json()
    assert body["accepted"] == 3
    assert body["progress"]["waiting"] == 3
    assert body["progress"]["finished"] is False

    ClosetImportService.drain()

    progress = current(client, auth_header)
    assert progress["finished"] is True
    assert progress["items_added"] == 3
    assert progress["items_to_review"] == 0
    items = client.get("/api/v1/closet/items", headers=auth_header).json()
    assert len(items) == 3
    assert items[0]["cut"] == {"sleeve": "short", "neckline": "crew"}


def test_not_finished_while_the_phone_is_still_uploading(client, auth_header):
    import_id = start(client, auth_header, 5)
    send(client, auth_header, import_id, picture(1))
    ClosetImportService.drain()
    assert current(client, auth_header)["finished"] is False
    done = client.post(f"/api/v1/closet/imports/{import_id}/uploaded", headers=auth_header).json()
    assert done["finished"] is True


def test_uncertain_items_are_added_but_flagged(client, auth_header):
    FakeVision.review = True
    import_id = start(client, auth_header, 1)
    send(client, auth_header, import_id, picture(4))
    ClosetImportService.drain()
    assert current(client, auth_header)["items_to_review"] == 1


def test_resending_a_photo_is_harmless(client, auth_header):
    import_id = start(client, auth_header, 1)
    send(client, auth_header, import_id, picture(5))
    body = send(client, auth_header, import_id, picture(5)).json()
    assert body["progress"]["received"] == 1


def test_same_photo_in_a_later_import_waits_for_a_decision(client, auth_header):
    first = start(client, auth_header, 1)
    send(client, auth_header, first, picture(6))
    ClosetImportService.drain()

    second = start(client, auth_header, 1)
    send(client, auth_header, second, picture(6))
    ClosetImportService.drain()
    progress = current(client, auth_header)
    assert progress["duplicates"] == 1
    assert progress["items_added"] == 0
    assert progress["finished"] is True

    url = f"/api/v1/closet/imports/{second}/resolve"
    client.post(url, json={"action": "add"}, headers=auth_header)
    ClosetImportService.drain()
    assert current(client, auth_header)["items_added"] == 1


def test_deleted_items_can_be_imported_again(client, auth_header):
    first = start(client, auth_header, 1)
    send(client, auth_header, first, picture(7))
    ClosetImportService.drain()
    item = client.get("/api/v1/closet/items", headers=auth_header).json()[0]
    client.delete(f"/api/v1/closet/items/{item['id']}", headers=auth_header)

    second = start(client, auth_header, 1)
    body = send(client, auth_header, second, picture(7)).json()
    assert body["progress"]["duplicates"] == 0


def test_a_brief_outage_retries_itself(client, auth_header):
    FakeVision.fail = 1
    import_id = start(client, auth_header, 1)
    send(client, auth_header, import_id, picture(8))
    ClosetImportService.drain()
    assert current(client, auth_header)["items_added"] == 1


def test_a_photo_that_never_works_fails_then_can_be_retried(client, auth_header):
    FakeVision.fail = 3
    import_id = start(client, auth_header, 1)
    send(client, auth_header, import_id, picture(9))
    ClosetImportService.drain()
    progress = current(client, auth_header)
    assert progress["failed"] == 1 and progress["finished"] is True
    assert progress["attention"][0]["error"]

    client.post(
        f"/api/v1/closet/imports/{import_id}/resolve", json={"action": "add"}, headers=auth_header
    )
    ClosetImportService.drain()
    assert current(client, auth_header)["items_added"] == 1


def test_work_interrupted_by_a_restart_is_picked_up(client, auth_header, db_session):
    import_id = start(client, auth_header, 1)
    send(client, auth_header, import_id, picture(10))
    photo = db_session.query(ClosetImportPhoto).filter_by(import_id=import_id).one()
    photo.status = "working"
    photo.attempts = 1
    photo.claimed_at = datetime.now(timezone.utc) - timedelta(seconds=30)
    db_session.commit()

    assert ClosetImportService.drain() == 0  # could still be running elsewhere
    photo.claimed_at = datetime.now(timezone.utc) - timedelta(minutes=10)
    db_session.commit()
    assert ClosetImportService.drain() == 1
    assert current(client, auth_header)["items_added"] == 1


def test_production_never_imports_made_up_clothes(client, auth_header, monkeypatch):
    monkeypatch.setattr(settings, "ENV", "production")
    monkeypatch.setattr(closet_import_service, "vision_is_live", lambda: False)
    import_id = start(client, auth_header, 1)
    send(client, auth_header, import_id, picture(11))
    ClosetImportService.drain()
    progress = current(client, auth_header)
    assert progress["items_added"] == 0
    assert "switched on" in progress["attention"][0]["error"]


def test_imports_are_private(client, auth_header):
    import_id = start(client, auth_header, 1)
    email = f"other-{uuid.uuid4().hex[:8]}@example.com"
    account = {"email": email, "full_name": "Other", "password": "password123"}
    client.post("/api/v1/auth/register", json=account)
    token = client.post("/api/v1/auth/login", json=account).json()["access_token"]
    other = {"Authorization": f"Bearer {token}"}
    assert send(client, other, import_id, picture(1)).status_code == 404
    assert current(client, other) is None


def test_dismissed_import_stops_showing(client, auth_header):
    import_id = start(client, auth_header, 1)
    client.post(f"/api/v1/closet/imports/{import_id}/dismiss", headers=auth_header)
    assert current(client, auth_header) is None


def test_fingerprint_spots_resaves_but_not_other_colours():
    original = picture(12)
    resaved = io.BytesIO()
    Image.open(io.BytesIO(original)).resize((240, 320)).save(resaved, format="JPEG", quality=60)
    assert same_picture(fingerprint(original), fingerprint(resaved.getvalue()))
    assert not same_picture(fingerprint(original), fingerprint(picture(13)))

    black, navy = picture(12, (20, 20, 22)), picture(12, (31, 42, 90))
    assert not same_picture(fingerprint(black), fingerprint(navy))


def test_sideways_photos_are_turned_upright():
    image = Image.new("RGB", (400, 200), (200, 0, 0))
    exif = image.getexif()
    exif[274] = 6
    out = io.BytesIO()
    image.save(out, format="JPEG", exif=exif)
    fixed, _ = normalize_photo(out.getvalue())
    assert Image.open(io.BytesIO(fixed)).size == (200, 400)
