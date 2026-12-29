"""Reporting content and blocking people, on the feed and on Pass it on."""

import uuid

import pytest

API = "/api/v1"


@pytest.fixture
def people(client):
    def make(name):
        body = {"email": f"m-{uuid.uuid4().hex[:8]}@example.com", "full_name": name, "password": "password123"}
        client.post(f"{API}/auth/register", json=body)
        token = client.post(f"{API}/auth/login", json=body).json()["access_token"]
        auth = {"Authorization": f"Bearer {token}"}
        return auth, client.get(f"{API}/auth/me", headers=auth).json()["id"]

    return make


def share(client, auth):
    item = client.post(f"{API}/closet/items", json={"name": "Tee", "category": "top"}, headers=auth).json()
    post = client.post(f"{API}/social/posts", data={"top_id": item["id"]}, headers=auth).json()
    return item["id"], post["id"]


def feed(client, auth):
    return {p["id"] for p in client.get(f"{API}/social/posts?limit=50", headers=auth).json()}


def report(client, auth, kind, target):
    body = {"target_type": kind, "target_id": target, "reason": "spam"}
    return client.post(f"{API}/social/reports", json=body, headers=auth).status_code


def test_reported_post_hides_for_reporter_then_for_everyone(client, people):
    author, _ = people("Author")
    readers = [people(f"Reader {i}")[0] for i in range(4)]
    _, post = share(client, author)

    assert report(client, readers[0], "post", post) == 204
    assert report(client, readers[0], "post", post) == 204  # a repeat counts once
    assert post not in feed(client, readers[0])
    assert post in feed(client, readers[3])

    report(client, readers[1], "post", post)
    report(client, readers[2], "post", post)
    assert post not in feed(client, readers[3])
    assert client.get(f"{API}/social/posts/{post}", headers=readers[3]).status_code == 404
    assert post in feed(client, author)
    assert report(client, author, "post", post) == 400


def test_reported_comment_hides(client, people):
    author, _ = people("Author")
    rude, _ = people("Rude")
    _, post = share(client, author)
    url = f"{API}/social/posts/{post}/comments"
    comment = client.post(url, json={"body": "ugh"}, headers=rude).json()["id"]
    assert client.post(url, json={"body": "   "}, headers=rude).status_code == 400

    assert report(client, author, "comment", comment) == 204
    assert client.get(url, headers=author).json() == []
    assert len(client.get(url, headers=rude).json()) == 1
    activity = client.get(f"{API}/social/activity", headers=author).json()["items"]
    assert not [a for a in activity if a["type"] == "comment"]


def test_block_hides_both_ways_and_can_be_undone(client, people):
    me, my_id = people("Me")
    them, their_id = people("Them")
    _, my_post = share(client, me)
    their_item, their_post = share(client, them)
    client.post(f"{API}/social/users/{my_id}/follow", headers=them)
    listing = client.post(
        f"{API}/marketplace/listings",
        json={"clothing_item_id": their_item, "listing_type": "gift", "condition": "good"},
        headers=them,
    ).json()["id"]
    client.post(f"{API}/marketplace/listings/{listing}/interest", headers=me)

    assert client.post(f"{API}/social/users/{their_id}/block", headers=me).status_code == 204
    assert client.post(f"{API}/social/users/{my_id}/block", headers=me).status_code == 400

    assert their_post not in feed(client, me)
    assert my_post not in feed(client, them)
    assert client.post(f"{API}/social/posts/{my_post}/like", headers=them).status_code == 404
    assert client.post(f"{API}/social/users/{my_id}/follow", headers=them).status_code == 404
    names = {p["id"] for p in client.get(f"{API}/social/people", headers=me).json()}
    assert their_id not in names
    listings = {row["id"] for row in client.get(f"{API}/marketplace/listings", headers=me).json()}
    assert listing not in listings
    assert client.post(f"{API}/marketplace/listings/{listing}/interest", headers=me).status_code == 404
    interests = client.get(f"{API}/marketplace/listings/{listing}/interests", headers=them).json()
    assert interests == []

    assert [b["id"] for b in client.get(f"{API}/social/blocks", headers=me).json()] == [their_id]
    assert client.delete(f"{API}/social/users/{their_id}/block", headers=me).status_code == 204
    assert their_post in feed(client, me)


def test_account_with_blocks_and_reports_can_be_deleted(client, people):
    me, _ = people("Me")
    them, their_id = people("Them")
    _, post = share(client, them)
    report(client, me, "post", post)
    client.post(f"{API}/social/users/{their_id}/block", headers=me)
    assert client.delete(f"{API}/auth/me", headers=them).status_code == 204
    assert client.get(f"{API}/social/blocks", headers=me).json() == []
    assert client.delete(f"{API}/auth/me", headers=me).status_code == 204
