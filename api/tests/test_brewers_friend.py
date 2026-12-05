# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Tests for the Brewer's Friend brew session proxy, against a stubbed upstream."""
import asyncio
import json
import logging
import traceback
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from core.config import get_settings
from core.errors import ApiError
from main_oss import app
from oss.routers.brewers_friend import brewers_friend_key
from oss.services import brewers_friend as service

KEY = "bf-key-4f9c1e7a-recognisable-value"
AUTH = {"Authorization": "Bearer " + get_settings().api_key.get_secret_value()}
HEADERS = AUTH
LIST_PATH = "/integrations/brewers-friend/brew-sessions"
FIXTURES = Path(__file__).parent / "fixtures" / "brewers_friend"

_LIST_BODY = {
    "message": "success",
    "count": 2,
    "brewsessions": [
        {
            "id": 1000001, "recipeid": 2000001, "recipe_title": "Example Pale Ale",
            "batchcode": "2026-001", "userdate": "2026-11-20", "phase": "Fermenting",
            "totalwater": 8.1, "mash_water_unit": "qt", "userunit": "us",
            "loginid": 9999, "author": "Example Brewer", "token": "secret-token",
            "url": "https://example.invalid/session/1", "brand_new_field": "x",
        },
        {"id": 1000002, "recipe_title": None},
    ],
}
_DETAIL_BODY = {
    "message": "success",
    "count": 1,
    "brewsessions": [
        {
            "id": 1000001, "recipe_title": "Example Pale Ale", "batchcode": "2026-001",
            "userdate": "2026-11-20", "phase": "Fermenting", "totalwater": 8.1,
            "mash_water_unit": "qt", "loginid": 9999, "owner_email": "someone@example.invalid",
            "current_stats": {
                "og": "1.052", "og_unit": "sg", "fg": "", "fg_unit": "", "abv": "",
                "ph": "5.2", "temp": "", "temp_unit": "", "updated": "2026-11-22 08:00:00",
                "internal": "drop",
            },
            "recipe": {
                "title": "Example Pale Ale", "stylename": "American Pale Ale", "batchsize": 5.5,
                "displayunits": "us", "srmecbmorey": 12.3, "ibutinseth": 38.0, "og": 1.054,
                "fg": 1.012, "iburager": 40, "notes": "private", "userid": 77,
            },
        }
    ],
}


@pytest.fixture(autouse=True)
def configured_key(monkeypatch):
    """The server has a Brewer's Friend key configured."""
    monkeypatch.setattr(get_settings(), "brewers_friend_api_key", SecretStr(KEY))


@pytest.fixture(name="upstream")
def upstream_fixture():
    """Stub api.brewersfriend.com: `handler` answers, `requests` and `client_kwargs` record."""
    real_client = httpx.AsyncClient
    stub = SimpleNamespace(
        handler=lambda request: httpx.Response(200, json=_LIST_BODY),
        requests=[],
        client_kwargs={},
    )

    def factory(**kwargs):
        stub.client_kwargs = kwargs

        def record(request):
            stub.requests.append(request)
            return stub.handler(request)

        return real_client(transport=httpx.MockTransport(record), **kwargs)

    with patch("oss.services.brewers_friend.httpx.AsyncClient", factory):
        yield stub


def _json(body, status=200, headers=None):
    return lambda request: httpx.Response(status, json=body, headers=headers)


def _status(code, headers=None):
    return lambda request: httpx.Response(code, json={"message": "x"}, headers=headers)


def test_list_projects_allowlisted_fields(app_client, upstream):
    """The list carries only allowlisted fields; a missing listed field is null."""
    r = app_client.get(LIST_PATH, headers=HEADERS)
    assert r.status_code == 200
    body = r.json()
    assert body["count"] == 2
    assert body["brewSessions"][0] == {
        "id": 1000001, "recipeTitle": "Example Pale Ale", "batchCode": "2026-001",
        "userDate": "2026-11-20", "phase": "Fermenting", "totalWater": 8.1,
        "mashWaterUnit": "qt",
    }
    assert body["brewSessions"][1]["batchCode"] is None
    text = r.text
    for dropped in ("loginid", "Example Brewer", "secret-token", "example.invalid", "brand_new"):
        assert dropped not in text
    assert len(upstream.requests) == 1


def test_detail_projects_allowlisted_fields(app_client, upstream):
    """The detail has the session and recipe allowlist; everything else is dropped."""
    upstream.handler = _json(_DETAIL_BODY)
    r = app_client.get(f"{LIST_PATH}/1000001", headers=HEADERS)
    assert r.status_code == 200
    session = r.json()["brewSession"]
    assert session["recipe"] == {
        "title": "Example Pale Ale", "styleName": "American Pale Ale", "batchSize": 5.5,
        "displayUnits": "us", "srmEcbMorey": 12.3, "ibuTinseth": 38.0, "og": 1.054, "fg": 1.012,
    }
    assert "currentStats" not in session
    for dropped in (
        "loginid", "owner_email", "someone@", "private", "internal", "iburager", "1.052",
        "current_stats", "currentStats",
    ):
        assert dropped not in r.text


def test_detail_without_a_recipe_object(app_client, upstream):
    """A session without a recipe object has an all-null recipe."""
    upstream.handler = _json({"brewsessions": [{"id": 5}]})
    session = app_client.get(f"{LIST_PATH}/5", headers=HEADERS).json()["brewSession"]
    assert session["recipe"]["title"] is None
    assert session["batchCode"] is None


# The tests below run on scrubbed copies of real Brewer's Friend answers
# (tests/fixtures/brewers_friend).

def _captured(name):
    return json.loads((FIXTURES / name).read_text())


_CAPTURED_ROW = {
    "id": 1, "recipeTitle": "Sample Pale Ale", "batchCode": "SAMPLE001", "userDate": "2026-01-15",
    "mashWaterUnit": "qt",
}
_NOT_ALLOWLISTED = (
    "loginid", "recipeid", "folder", "chillmethod", "userunit", "equipment_profile",
    "session_notes",
    "device_", "cost", "recipetoken", "author", "waternotes", "notes", "url", "brewmethod",
)


def _assert_only_allowlisted(text):
    for name in _NOT_ALLOWLISTED:
        assert name not in text, name


def test_captured_list_is_projected_to_the_allowlist(app_client, upstream):
    """The real list answer gives five rows of the allowlisted fields and nothing else."""
    upstream.handler = _json(_captured("brewsessions_list.json"))
    r = app_client.get(LIST_PATH, headers=HEADERS)
    assert r.status_code == 200
    body = r.json()
    assert body["count"] == 5
    assert len(body["brewSessions"]) == 5
    for row in body["brewSessions"]:
        assert set(row) == {
            "id", "recipeTitle", "batchCode", "userDate", "phase", "totalWater", "mashWaterUnit"}
    assert {row["phase"] for row in body["brewSessions"]} == {"Planning", "Ready To Drink"}
    assert body["brewSessions"][0] == {
        **_CAPTURED_ROW, "phase": "Planning", "totalWater": 7.9375}
    _assert_only_allowlisted(r.text)


def test_captured_page_counts_the_page_not_the_account(app_client, upstream):
    """Brewer's Friend states the account's total as count; the route counts the page returned."""
    page = _captured("brewsessions_page_limit2_offset2.json")
    assert page["count"] == 5
    upstream.handler = _json(page)
    r = app_client.get(f"{LIST_PATH}?limit=2&offset=2", headers=HEADERS)
    assert r.json()["count"] == 2
    assert len(r.json()["brewSessions"]) == 2
    assert dict(upstream.requests[0].url.params) == {"limit": "2", "offset": "2"}


def test_captured_page_past_the_end_is_an_empty_result(app_client, upstream):
    """A page past the end is 200 with an empty list although count still names the total."""
    page = _captured("brewsessions_empty_page.json")
    assert page["count"] == 5 and page["brewsessions"] == []
    upstream.handler = _json(page)
    r = app_client.get(f"{LIST_PATH}?offset=40", headers=HEADERS)
    assert (r.status_code, r.json()) == (200, {"count": 0, "brewSessions": []})


def test_captured_unknown_session_is_not_found(app_client, upstream):
    """An unknown id is answered 200 with an empty list; the route maps it to not found."""
    upstream.handler = _json(_captured("brewsession_unknown_id.json"))
    r = app_client.get(f"{LIST_PATH}/999", headers=HEADERS)
    assert (r.status_code, r.json()["error"]) == (404, "brewersfriend_not_found")


def test_captured_bad_key_is_502_key_rejected(app_client, upstream):
    """The real 401 body for a bad key is a rejected key, never a 401 from this route."""
    upstream.handler = lambda request: httpx.Response(401, json=_captured("error_bad_key.json"))
    for path in (LIST_PATH, f"{LIST_PATH}/1"):
        r = app_client.get(path, headers=HEADERS)
        assert (r.status_code, r.json()["error"]) == (502, "brewersfriend_key_rejected")
        assert "invalid api key" not in r.text


def test_captured_session_detail_has_no_measured_values(app_client, upstream):
    """A session with a reading returns its recipe values, and never its current stats."""
    upstream.handler = _json(_captured("brewsession_detail_ready_to_drink_5.json"))
    r = app_client.get(f"{LIST_PATH}/1", headers=HEADERS)
    assert r.status_code == 200
    session = r.json()["brewSession"]
    assert session["phase"] == "Ready To Drink"
    assert session["recipe"] == {
        "title": "Sample Pale Ale", "styleName": "American Pale Ale", "batchSize": 6.5,
        "displayUnits": "us", "srmEcbMorey": 15.77, "ibuTinseth": 39.79, "og": 1.055, "fg": 1.013,
    }
    assert set(session) == {
        "id", "recipeTitle", "batchCode", "userDate", "phase", "totalWater", "mashWaterUnit",
        "recipe",
    }
    assert "currentStats" not in session
    assert "1.015" not in r.text and "current_stats" not in r.text
    _assert_only_allowlisted(r.text)
    assert "boilsize" not in r.text and "efficiency" not in r.text


@pytest.mark.parametrize("number", [1, 2, 3, 4])
def test_captured_planning_session_has_a_null_recipe(app_client, upstream, number):
    """A planning session has a null recipe upstream: recipe fields are null, the title stays."""
    body = _captured(f"brewsession_detail_planning_{number}.json")
    assert body["brewsessions"][0]["recipe"] is None
    upstream.handler = _json(body)
    r = app_client.get(f"{LIST_PATH}/1", headers=HEADERS)
    assert r.status_code == 200
    session = r.json()["brewSession"]
    assert session["phase"] == "Planning"
    assert session["recipeTitle"] == "Sample Pale Ale"
    assert set(session["recipe"].values()) == {None}
    assert "currentStats" not in session


def test_import_marker_is_written_and_parsed_by_one_definition():
    """What the marker helper writes, the parser reads back; other lines and ids give none."""
    assert service.session_id_from_notes(service.import_marker("123")) == "123"
    assert service.session_id_from_notes(f"first\n{service.import_marker('9')}\nlast") == "9"
    assert service.session_id_from_notes(service.import_marker("12x")) is None
    assert service.session_id_from_notes(service.import_marker("")) is None
    assert service.session_id_from_notes(f"{service.import_marker('5')} extra") is None
    assert service.session_id_from_notes(None) is None


def test_outbound_request_is_fixed_and_key_only_in_header(app_client, upstream):
    """Host, path and query are fixed; the key is only in X-API-KEY; no redirects or proxies."""
    app_client.get(
        f"{LIST_PATH}?limit=5&offset=10&url=http://evil.invalid&host=evil.invalid",
        headers={
            **HEADERS, "Host-Override": "http://evil.invalid", "X-Forwarded-Host": "evil.invalid",
        },
    )
    request = upstream.requests[0]
    assert request.url.scheme == "https"
    assert request.url.host == "api.brewersfriend.com"
    assert request.url.path == "/v1/brewsessions"
    assert dict(request.url.params) == {"limit": "5", "offset": "10"}
    assert request.headers["X-API-KEY"] == KEY
    assert KEY not in str(request.url)
    assert "X-Brewers-Friend-Key" not in request.headers
    assert "Authorization" not in request.headers
    assert upstream.client_kwargs["follow_redirects"] is False
    assert upstream.client_kwargs["trust_env"] is False
    timeout = upstream.client_kwargs["timeout"]
    assert (timeout.connect, timeout.read) == (3.0, 10.0)


def test_detail_path_is_fixed(app_client, upstream):
    """The detail call goes to /v1/brewsessions/{id} with no query."""
    upstream.handler = _json(_DETAIL_BODY)
    app_client.get(f"{LIST_PATH}/1000001?limit=3", headers=HEADERS)
    request = upstream.requests[0]
    assert request.url.host == "api.brewersfriend.com"
    assert request.url.path == "/v1/brewsessions/1000001"
    assert not request.url.params


def test_redirect_is_not_followed(app_client, upstream):
    """An upstream redirect is an upstream failure, and the target is never requested."""
    upstream.handler = _status(302, {"Location": "https://other.invalid/"})
    r = app_client.get(LIST_PATH, headers=HEADERS)
    assert (r.status_code, r.json()["error"]) == (502, "brewersfriend_unavailable")
    assert len(upstream.requests) == 1


@pytest.mark.parametrize("code", [401, 403])
def test_key_rejected_is_502_never_401(app_client, upstream, code):
    """Upstream 401 and 403 are a rejected key, answered 502."""
    upstream.handler = _status(code)
    for path in (LIST_PATH, f"{LIST_PATH}/1"):
        r = app_client.get(path, headers=HEADERS)
        assert (r.status_code, r.json()["error"]) == (502, "brewersfriend_key_rejected")


def test_empty_list_and_list_404_are_empty_200(app_client, upstream):
    """No sessions, and an offset past the end, are a normal empty result."""
    upstream.handler = _json({"message": "success", "count": 0, "brewsessions": []})
    r = app_client.get(LIST_PATH, headers=HEADERS)
    assert (r.status_code, r.json()) == (200, {"count": 0, "brewSessions": []})
    upstream.handler = _status(404)
    r = app_client.get(f"{LIST_PATH}?offset=40", headers=HEADERS)
    assert (r.status_code, r.json()) == (200, {"count": 0, "brewSessions": []})


def test_detail_404_is_not_found(app_client, upstream):
    """An unknown session is 404 brewersfriend_not_found."""
    upstream.handler = _status(404)
    r = app_client.get(f"{LIST_PATH}/42", headers=HEADERS)
    assert (r.status_code, r.json()["error"]) == (404, "brewersfriend_not_found")


def test_rate_limited_carries_retry_after(app_client, upstream):
    """Upstream 429 is 429 brewersfriend_rate_limited, with Retry-After when it was sent."""
    upstream.handler = _status(429, {"Retry-After": "30"})
    r = app_client.get(LIST_PATH, headers=HEADERS)
    assert (r.status_code, r.json()["error"], r.headers["Retry-After"]) == (
        429, "brewersfriend_rate_limited", "30")
    upstream.handler = _status(429)
    r = app_client.get(LIST_PATH, headers=HEADERS)
    assert r.status_code == 429
    assert "Retry-After" not in r.headers


@pytest.mark.parametrize("handler", [
    _status(500),
    _status(503),
    lambda request: httpx.Response(200, content=b"<html>not json</html>"),
    lambda request: httpx.Response(200, json=[1, 2]),
    lambda request: httpx.Response(200, json={"brewsessions": "nope"}),
    lambda request: httpx.Response(200, content=b"x" * (1024 * 1024 + 1)),
    lambda request: httpx.Response(200, content=b"{}", headers={"Content-Length": "5000000"}),
    lambda request: (_ for _ in ()).throw(httpx.ConnectError("no route")),
])
def test_upstream_failures_are_502_unavailable(app_client, upstream, handler):
    """5xx, connection failure, oversized, non-JSON and misshapen bodies are 502."""
    upstream.handler = handler
    r = app_client.get(LIST_PATH, headers=HEADERS)
    assert (r.status_code, r.json()["error"]) == (502, "brewersfriend_unavailable")


@pytest.mark.parametrize("raised", [httpx.ConnectTimeout("t"), httpx.ReadTimeout("t")])
def test_timeouts_are_504(app_client, upstream, raised):
    """No answer within the limit is 504 brewersfriend_unavailable."""
    def handler(_request):
        raise raised
    upstream.handler = handler
    r = app_client.get(LIST_PATH, headers=HEADERS)
    assert (r.status_code, r.json()["error"]) == (504, "brewersfriend_unavailable")


def test_total_time_limit_is_enforced(app_client, upstream):
    """A stalled upstream is cut off by the total limit, not left waiting."""
    async def stall(_request):
        await asyncio.sleep(5)
        return httpx.Response(200, json=_LIST_BODY)
    upstream.handler = stall
    with patch("oss.services.brewers_friend._TOTAL_TIMEOUT", 0.05):
        r = app_client.get(LIST_PATH, headers=HEADERS)
    assert (r.status_code, r.json()["error"]) == (504, "brewersfriend_unavailable")


@pytest.mark.parametrize("configured_value", [
    "", "   ", "k" * 257, "bad\xe9key", "tab\tkey",
])
def test_unusable_configured_key_is_424_without_upstream_call(
        app_client, upstream, monkeypatch, caplog, configured_value):
    """A missing, empty or malformed configured key is 424 brewersfriend_not_configured."""
    monkeypatch.setattr(get_settings(), "brewers_friend_api_key", SecretStr(configured_value))
    for path in (LIST_PATH, f"{LIST_PATH}/1"):
        r = app_client.get(path, headers=HEADERS)
        assert (r.status_code, r.json()["error"]) == (424, "brewersfriend_not_configured")
        if configured_value.strip():
            assert configured_value.strip() not in _all_outputs(r, caplog)
    assert not upstream.requests


def test_request_header_is_not_a_key_source(app_client, upstream, monkeypatch):
    """A key header on the request is ignored: with no configured key it is still a 424."""
    monkeypatch.setattr(get_settings(), "brewers_friend_api_key", SecretStr(""))
    r = app_client.get(LIST_PATH, headers={**AUTH, "X-Brewers-Friend-Key": "caller-supplied-key"})
    assert (r.status_code, r.json()["error"]) == (424, "brewersfriend_not_configured")
    assert not upstream.requests


def test_configured_key_is_used_whatever_the_request_header_says(app_client, upstream):
    """The upstream call carries the configured key, never one from the request."""
    app_client.get(LIST_PATH, headers={**AUTH, "X-Brewers-Friend-Key": "caller-supplied-key"})
    assert upstream.requests[0].headers["X-API-KEY"] == KEY


def test_configured_key_is_trimmed(app_client, upstream, monkeypatch):
    """Whitespace around the configured value, as an env file can leave it, is not sent."""
    monkeypatch.setattr(get_settings(), "brewers_friend_api_key", SecretStr(f"  {KEY}\n"))
    app_client.get(LIST_PATH, headers=HEADERS)
    assert upstream.requests[0].headers["X-API-KEY"] == KEY


def test_key_source_is_an_overridable_dependency(app_client, upstream, monkeypatch):
    """A deployment can supply the key through the dependency instead of the configuration."""
    monkeypatch.setattr(get_settings(), "brewers_friend_api_key", SecretStr(""))
    monkeypatch.setitem(app.dependency_overrides, brewers_friend_key, lambda: "supplied-key")
    r = app_client.get(LIST_PATH, headers=HEADERS)
    assert r.status_code == 200
    assert upstream.requests[0].headers["X-API-KEY"] == "supplied-key"


def test_validate_key_rejects_an_unusable_key():
    """The shared key check is a 422 that never repeats the key."""
    with pytest.raises(ApiError) as caught:
        service.validate_key("tab\tkey")
    assert (caught.value.status_code, caught.value.error) == (422, "validation_error")
    assert "tab" not in str(caught.value.detail)
    assert service.validate_key(KEY) == KEY
    with pytest.raises(ApiError):
        service.validate_key(None)


@pytest.mark.parametrize("path", [
    f"{LIST_PATH}/abc", f"{LIST_PATH}/1234567890123456789", f"{LIST_PATH}/12x",
    f"{LIST_PATH}?limit=0", f"{LIST_PATH}?limit=101", f"{LIST_PATH}?offset=-1",
    f"{LIST_PATH}?limit=x",
])
def test_invalid_path_or_query_is_422_without_upstream_call(app_client, upstream, path):
    """A bad session id, limit or offset is 422 validation_error."""
    r = app_client.get(path, headers=HEADERS)
    assert (r.status_code, r.json()["error"]) == (422, "validation_error")
    assert not upstream.requests


def test_missing_api_key_is_401_whatever_the_key_header(app_client, upstream):
    """Only the app's own credential produces 401, and it is checked first."""
    for path in (LIST_PATH, f"{LIST_PATH}/1", f"{LIST_PATH}?limit=0"):
        for headers in ({"X-Brewers-Friend-Key": KEY}, {}, {"X-Brewers-Friend-Key": ""}):
            r = app_client.get(path, headers=headers)
            assert (r.status_code, r.json()["error"]) == (401, "unauthorized")
    assert not upstream.requests


def _all_outputs(response, caplog):
    return "\n".join([
        response.text,
        "\n".join(f"{k}: {v}" for k, v in response.headers.items()),
        caplog.text,
        "\n".join(record.getMessage() for record in caplog.records),
    ])


@pytest.mark.parametrize("handler", [
    _json(_LIST_BODY),
    _json(_DETAIL_BODY),
    _status(401),
    _status(404),
    _status(429, {"Retry-After": "7"}),
    _status(500),
    lambda request: httpx.Response(200, content=b"not json"),
    lambda request: (_ for _ in ()).throw(httpx.ConnectError("no route")),
    lambda request: (_ for _ in ()).throw(httpx.ReadTimeout("slow")),
])
def test_key_is_never_logged_or_echoed(app_client, upstream, caplog, handler):
    """No log record, response body or response header holds the key, on any path."""
    caplog.set_level(logging.DEBUG)
    upstream.handler = handler
    for path in (LIST_PATH, f"{LIST_PATH}/1", f"{LIST_PATH}?limit=0"):
        r = app_client.get(path, headers=HEADERS)
        assert KEY not in _all_outputs(r, caplog)


@pytest.mark.usefixtures("upstream")
def test_key_is_never_logged_on_an_unhandled_exception(caplog):
    """An unexpected failure outside the outbound call answers a fixed 500 with no key logged."""
    caplog.set_level(logging.DEBUG)
    with patch("oss.routers.brewers_friend.service.list_brew_sessions",
               side_effect=RuntimeError("stub failure")):
        with TestClient(app, base_url="http://testserver/api",
                        raise_server_exceptions=False) as client:
            r = client.get(LIST_PATH, headers=HEADERS)
    assert r.status_code == 500
    assert "stub failure" in caplog.text
    assert KEY not in _all_outputs(r, caplog)


@pytest.mark.parametrize("error", [
    RuntimeError(f"boom {KEY}"),
    ValueError(f"bad value {KEY}"),
    KeyError(KEY),
    UnicodeError(KEY),
    httpx.LocalProtocolError(f"illegal header {KEY}"),
])
def test_unexpected_outbound_exception_is_unavailable_and_carries_no_key(
        app_client, upstream, caplog, error):
    """An unexpected exception whose text holds the key becomes brewersfriend_unavailable."""
    caplog.set_level(logging.DEBUG)

    def explode(_request):
        raise error
    upstream.handler = explode
    for path in (LIST_PATH, f"{LIST_PATH}/1"):
        r = app_client.get(path, headers=HEADERS)
        assert (r.status_code, r.json()["error"]) == (502, "brewersfriend_unavailable")
        assert KEY not in _all_outputs(r, caplog)


@pytest.mark.parametrize("call", [
    lambda: service.list_brew_sessions(KEY, 20, 0),
    lambda: service.get_brew_session(KEY, "1"),
])
async def test_raised_error_has_no_key_in_its_traceback(upstream, call):
    """The error raised for an unexpected exception shows no key in its full traceback text."""
    def explode(_request):
        raise RuntimeError(f"boom {KEY}")
    upstream.handler = explode
    with pytest.raises(ApiError) as caught:
        await call()
    trace = "".join(traceback.format_exception(caught.value))
    assert caught.value.error == "brewersfriend_unavailable"
    assert KEY not in trace
    assert caught.value.__cause__ is None and caught.value.__suppress_context__


@pytest.mark.usefixtures("upstream")
def test_call_is_logged_as_route_status_and_duration(app_client, caplog):
    """The log line for a call names the route and upstream status, and nothing from the body."""
    caplog.set_level(logging.INFO, logger="oss.services.brewers_friend")
    app_client.get(LIST_PATH, headers=HEADERS)
    lines = [r.getMessage() for r in caplog.records if r.name == "oss.services.brewers_friend"]
    assert len(lines) == 1
    assert "brew-sessions" in lines[0]
    assert "upstream_status=200" in lines[0]
    assert "duration_ms=" in lines[0]
    assert "Example Pale Ale" not in lines[0]


@pytest.mark.usefixtures("upstream")
def test_key_is_not_stored(app_client):
    """The key is not written to the cache."""
    with patch("core.cache.write_key") as write, patch("core.cache.increment_key") as incr:
        app_client.get(LIST_PATH, headers=HEADERS)
    assert not write.called
    assert not incr.called
