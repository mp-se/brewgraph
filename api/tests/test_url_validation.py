# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""Tests for user-typed URL validation: the shared helper, forwarding targets and device URLs."""
import pytest

from core.config import get_settings
from core.utils import validate_http_url
from tests.conftest import truncate_database
from tests.test_device import DEVICE_DATA

headers = {
    "Authorization": "Bearer " + get_settings().api_key.get_secret_value(),
    "Content-Type": "application/json",
}

ISPINDEL_URL = "http://log.brewfather.net/ispindel?id=abc123"


def _target(type_, url, measurement="gravity"):
    return {
        "name": "Target",
        "measurement": measurement,
        "type": type_,
        "enabled": True,
        "config": {"url": url},
    }


@pytest.mark.parametrize("url", [
    "http://example.com/x",
    "https://example.com:8443/x?y=1",
    "http://192.168.1.5",
    "http://[2001:db8::1]:80/",
])
def test_helper_accepts_valid_urls(url):
    """Well-formed http(s) URLs are returned unchanged."""
    assert validate_http_url(url, field="url") == url


@pytest.mark.parametrize("url,expected", [
    ("", "must start with http:// or https://"),
    ("//spindel?id=1", "must start with http:// or https://"),
    ("javascript:alert(1)", "must start with http:// or https://"),
    ("file:///etc/passwd", "must start with http:// or https://"),
    ("ftp://example.com/x", "must start with http:// or https://"),
    ("http://", "must include a host name"),
    ("http:///path", "must include a host name"),
    ("http://:80/x", "must include a host name"),
    ("http://user:pass@example.com/", "must not contain a username or password"),
    ("http://user@example.com/", "must not contain a username or password"),
    ("http://exa mple.com/", "must not contain spaces or control characters"),
    ("http://example.com/\n", "must not contain spaces or control characters"),
    ("http://example.com:abc/", "is not a valid URL"),
    ("http://example.com:99999/", "is not a valid URL"),
    ("http://[::1/", "is not a valid URL"),
])
def test_helper_rejects_malformed_urls(url, expected):
    """Each malformed form is rejected with a message naming the field."""
    with pytest.raises(ValueError, match=f"^url {expected}"):
        validate_http_url(url, field="url")


def test_helper_scheme_set_and_length():
    """A https-only field rejects http; max_length counts the whole URL."""
    with pytest.raises(ValueError, match="^link must start with https://"):
        validate_http_url("http://example.com", field="link", schemes=("https",))
    assert validate_http_url("https://example.com", field="link", schemes=("https",))
    with pytest.raises(ValueError, match="^url must be at most 20 characters"):
        validate_http_url("http://example.com/long", field="url", max_length=20)


def test_init():
    """Reset database state before the scenario group."""
    truncate_database()


@pytest.mark.parametrize("type_,url", [
    ("ispindel_forward", ISPINDEL_URL),
    ("ispindel_forward", "https://log.brewfather.net/ispindel?id=abc123&x=1"),
    ("brewfather_forward", "http://log.brewfather.net/stream?id=abc123"),
    ("custom_forward", "https://log.brewfather.net/anything"),
    ("ispindel_forward", "https://8.8.8.8/other-path"),
])
def test_integration_accepts_valid_urls(app_client, type_, url):
    """Valid forms are saved; custom_forward and other hosts are not path-checked."""
    test_init()
    body = _target(type_, url)
    if type_ == "custom_forward":
        body["config"]["template"] = "x=${gravity}"
    assert app_client.post("/integrations", json=body, headers=headers).status_code == 201


@pytest.mark.parametrize("url,expected", [
    ("http://log.brewfather.net//spindel?id=abc", "http://log.brewfather.net/ispindel?id=<id>"),
    ("http://log.brewfather.net/ispindel", "http://log.brewfather.net/ispindel?id=<id>"),
    ("http://log.brewfather.net/ispindel?id=", "http://log.brewfather.net/ispindel?id=<id>"),
    ("http://log.brewfather.net/ispindel/?id=1", "http://log.brewfather.net/ispindel?id=<id>"),
    ("http://log.brewfather.net/stream?id=1", "http://log.brewfather.net/ispindel?id=<id>"),
    ("javascript:alert(1)", "config.url must start with http:// or https://"),
    ("file:///etc/passwd", "config.url must start with http:// or https://"),
    ("http://user:pw@example.com/x", "config.url must not contain a username or password"),
    ("http://exam ple.com/x", "config.url must not contain spaces or control characters"),
    ("https:///x", "config.url must include a host name"),
    ("http://example.com/" + "a" * 2048, "config.url must be at most 2048 characters"),
])
def test_integration_rejects_bad_urls(app_client, url, expected):
    """A bad forwarding URL is a 422 whose message names the field or the expected form."""
    test_init()
    r = app_client.post("/integrations", json=_target("ispindel_forward", url), headers=headers)
    assert r.status_code == 422
    assert expected in r.text


def test_brewfather_forward_expects_stream_path(app_client):
    """A brewfather_forward target names /stream as the expected path."""
    test_init()
    body = _target("brewfather_forward", "http://log.brewfather.net/ispindel?id=1")
    r = app_client.post("/integrations", json=body, headers=headers)
    assert r.status_code == 422
    assert "http://log.brewfather.net/stream?id=<id>" in r.text


def test_patch_checks_merged_config_against_stored_type(app_client):
    """A PATCH of config.url is checked against the stored row's type."""
    test_init()
    created = app_client.post(
        "/integrations", json=_target("ispindel_forward", ISPINDEL_URL), headers=headers
    ).json()
    path = f"/integrations/{created['id']}"
    bad = app_client.patch(
        path, json={"config": {"url": "http://log.brewfather.net//spindel?id=abc"}},
        headers=headers,
    )
    assert bad.status_code == 422
    assert "ispindel?id=<id>" in bad.text
    good = app_client.patch(
        path, json={"config": {"url": "https://log.brewfather.net/ispindel?id=zzz"}},
        headers=headers,
    )
    assert good.status_code == 200


@pytest.mark.parametrize("url,expected", [
    ("javascript:alert(1)", "url must start with http:// or https://"),
    ("ftp://device.local/", "url must start with http:// or https://"),
    ("http://", "url must include a host name"),
    ("http://u:p@device.local/", "url must not contain a username or password"),
    ("http://device .local/", "url must not contain spaces or control characters"),
])
def test_device_rejects_bad_urls(app_client, url, expected):
    """A malformed device URL is a 422 on create and on update."""
    test_init()
    r = app_client.post("/devices", json={**DEVICE_DATA, "url": url}, headers=headers)
    assert r.status_code == 422
    assert expected in r.text
    created = app_client.post("/devices", json=DEVICE_DATA, headers=headers).json()
    r = app_client.patch(f"/devices/{created['id']}", json={"url": url}, headers=headers)
    assert r.status_code == 422


def test_device_url_over_length_rejected_and_empty_allowed(app_client):
    """A device URL over 80 characters is rejected; an empty one means none."""
    test_init()
    too_long = "http://device.local/" + "a" * 61
    r = app_client.post("/devices", json={**DEVICE_DATA, "url": too_long}, headers=headers)
    assert r.status_code == 422
    r = app_client.post("/devices", json={**DEVICE_DATA, "url": ""}, headers=headers)
    assert r.status_code == 201
