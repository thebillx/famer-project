from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
import json
from decimal import Decimal
import os
from pathlib import Path
import subprocess
import sys
import threading
from urllib.parse import unquote, urlsplit
from uuid import UUID, uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from apps.api.agriscope_api.application import create_app
from apps.api.agriscope_api.api.v1 import auth as auth_api
from apps.api.agriscope_api.api.v1 import health as health_api
from apps.api.agriscope_api.api.v1.satellite import (
    SatelliteAvailableResponse,
    SatelliteEmptySearchResponse,
    SatelliteNotSearchedResponse,
    _search_response,
)
from apps.api.agriscope_api.core.errors import ApiException
from apps.api.agriscope_api.core.security import TokenClaims, TokenType, create_token, parse_token
from apps.api.agriscope_api.providers.cdse_stac import (
    CDSE_STAC_PROVIDER,
    SENTINEL_2_L2A_COLLECTION,
    CdseStacItem,
    CdseStacHistoryResult,
    CdseStacSearchResult,
    CdseStacUnavailable,
)
from apps.api.agriscope_api.providers.cdse_process import (
    CdseContextPreview,
    CdseNdviSummary,
    CdseNdviRaster,
    CdseProcessUnavailable,
    CdseTrueColorPreview,
    context_frame,
)
from apps.api.agriscope_api.services.satellite import OBSERVATION_ANALYSIS_VERSION, SatelliteResponse
from packages.geospatial.agriscope_geospatial.field_geometry import geometry_fingerprint


TEST_DATABASE_ENV = "AGRISCOPE_TEST_DATABASE_URL"
APP_ORIGIN = "http://localhost:3000"
REPOSITORY_ROOT = Path(__file__).resolve().parents[2]


def _test_database_config() -> tuple[str, dict[str, str | int]]:
    raw_url = os.environ.get(TEST_DATABASE_ENV)
    if not raw_url:
        raise RuntimeError(
            f"{TEST_DATABASE_ENV} is required; integration tests never use the development database"
        )

    parsed = urlsplit(raw_url)
    database = unquote(parsed.path.removeprefix("/"))
    username = unquote(parsed.username or "")
    password = unquote(parsed.password or "")
    if (
        parsed.scheme != "postgresql+psycopg"
        or parsed.hostname != "127.0.0.1"
        or parsed.port is None
        or parsed.query
        or parsed.fragment
        or not username.startswith("agriscope_test_")
        or not database.startswith("agriscope_test_")
        or not password
    ):
        raise RuntimeError(
            f"{TEST_DATABASE_ENV} must identify a loopback-only agriscope_test database and user"
        )
    return raw_url, {
        "host": "127.0.0.1",
        "port": parsed.port,
        "dbname": database,
        "user": username,
        "password": password,
    }


@pytest.mark.parametrize(
    "database_url",
    [
        pytest.param(
            "postgresql+psycopg://agriscope_test_user:local-pass@127.0.0.1:5432/agriscope_test_ci",
            id="valid_disposable_local_host",
        ),
        pytest.param(None, id="missing_url"),
        pytest.param(
            "postgresql+psycopg://agriscope:dev-pass@127.0.0.1:5432/agriscope",
            id="development_identity",
        ),
        pytest.param(
            "postgresql://agriscope_test_user:local-pass@127.0.0.1:5432/agriscope_test_ci",
            id="wrong_scheme",
        ),
        pytest.param(
            "postgresql+psycopg://agriscope_test_user:local-pass@127.0.0.1/agriscope_test_ci",
            id="missing_port",
        ),
        pytest.param(
            "postgresql+psycopg://agriscope_test_user:local-pass@localhost:5432/agriscope_test_ci",
            id="non_loopback_host",
        ),
        pytest.param(
            "postgresql+psycopg://agriscope_test_user:local-pass@127.0.0.1:5432/agriscope_test_ci?sslmode=disable",
            id="query_rejected",
        ),
        pytest.param(
            "postgresql+psycopg://agriscope_test_user:local-pass@127.0.0.1:5432/agriscope_test_ci#build",
            id="fragment_rejected",
        ),
        pytest.param(
            "postgresql+psycopg://agriscope_test_user@127.0.0.1:5432/agriscope_test_ci",
            id="missing_password",
        ),
        pytest.param(
            "postgresql+psycopg://agriscope_ci_user:local-pass@127.0.0.1:5432/agriscope_test_ci",
            id="wrong_user_prefix",
        ),
        pytest.param(
            "postgresql+psycopg://agriscope_test_user:local-pass@127.0.0.1:5432/agri_ci_ci",
            id="wrong_database_prefix",
        ),
    ],
)
def test_database_config_url_contract(monkeypatch, database_url: str | None):
    calls = {"connect": 0}

    def guarded_connect(*_args, **_kwargs) -> None:
        calls["connect"] += 1
        raise AssertionError("unexpected database connection while validating URL")

    monkeypatch.setattr(psycopg, "connect", guarded_connect)

    if database_url is None:
        monkeypatch.delenv(TEST_DATABASE_ENV, raising=False)
        with pytest.raises(RuntimeError, match="required"):
            _test_database_config()
        assert calls["connect"] == 0
        return

    monkeypatch.setenv(TEST_DATABASE_ENV, database_url)
    if (
        database_url
        == "postgresql+psycopg://agriscope_test_user:local-pass@127.0.0.1:5432/agriscope_test_ci"
    ):
        parsed, connection = _test_database_config()
        assert parsed == database_url
        assert connection["host"] == "127.0.0.1"
        assert connection["port"] == 5432
        assert connection["user"] == "agriscope_test_user"
        assert connection["dbname"] == "agriscope_test_ci"
        assert connection["password"] == "local-pass"
        assert calls["connect"] == 0
        return

    with pytest.raises(RuntimeError):
        _test_database_config()
    assert calls["connect"] == 0


def _connect():
    _, connection = _test_database_config()
    return psycopg.connect(**connection)


def _truncate_application_tables() -> None:
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "TRUNCATE field_visits, provider_usage_daily, field_refresh_state, field_backfill_receipts, field_ndvi_snapshots, field_observation_analyses, field_acquisitions, fields, farms, refresh_sessions, memberships, organizations, users"
            )


@pytest.fixture(scope="session", autouse=True)
def isolated_database():
    database_url, expected = _test_database_config()
    previous_database_url = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = database_url
    try:
        with psycopg.connect(**expected) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT current_database(), current_user, current_setting('server_version_num'), PostGIS_Lib_Version()"
                )
                database, user, server_version, postgis_version = cur.fetchone()
                assert database == expected["dbname"]
                assert user == expected["user"]
                assert str(server_version).startswith("16")
                assert str(postgis_version).startswith("3.4")
        yield
    finally:
        if previous_database_url is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = previous_database_url


@pytest.fixture(autouse=True)
def clean_database():
    _truncate_application_tables()
    try:
        yield
    finally:
        _truncate_application_tables()


@pytest.fixture
def client():
    app = create_app()
    with TestClient(app) as test_client:
        yield test_client


def _prime_csrf(client: TestClient) -> str:
    response = client.get("/api/v1/auth/csrf")
    assert response.status_code == 200, response.text
    token = response.json()["csrf_token"]
    assert client.cookies["agriscope_csrf"] == token
    client.headers.update({"Origin": APP_ORIGIN, "X-CSRF-Token": token})
    return token


def _register(client: TestClient, email: str = "farmer@example.com") -> dict:
    _prime_csrf(client)
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPass12345",
            "display_name": "Farmer One",
            "organization_name": "North Farm",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_register_persists_user_org_owner_membership_and_sets_cookies(client: TestClient):
    body = _register(client)

    assert body["user"]["email"] == "farmer@example.com"
    assert body["organization"]["name"] == "North Farm"
    assert "agriscope_access" in client.cookies
    assert "agriscope_refresh" in client.cookies

    raw_refresh = client.cookies["agriscope_refresh"]
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT email, password_hash FROM users WHERE email = %s", ("farmer@example.com",)
            )
            user_row = cur.fetchone()
            assert user_row is not None
            assert user_row[1] != "StrongPass12345"

            cur.execute(
                """
                SELECT m.role, m.status
                FROM memberships m
                JOIN users u ON u.id = m.user_id
                WHERE u.email = %s
                """,
                ("farmer@example.com",),
            )
            membership_row = cur.fetchone()
            assert membership_row == ("organization_owner", "active")

            cur.execute("SELECT token_hash FROM refresh_sessions")
            token_hash = cur.fetchone()[0]
            assert token_hash != raw_refresh


def test_duplicate_email_and_invalid_credentials_use_safe_errors(client: TestClient):
    _register(client)
    duplicate = client.post(
        "/api/v1/auth/register",
        json={
            "email": "FARMER@example.com",
            "password": "StrongPass12345",
            "display_name": "Duplicate",
            "organization_name": "Other Farm",
        },
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "email_already_registered"

    failed = client.post(
        "/api/v1/auth/login",
        json={"email": "farmer@example.com", "password": "WrongPass12345"},
    )
    assert failed.status_code == 401
    assert failed.json()["error"]["message"] == "Invalid email or password"


def test_login_me_refresh_rotation_and_logout_revoke_database_session(client: TestClient):
    _register(client)
    client.cookies.clear()
    _prime_csrf(client)
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "farmer@example.com", "password": "StrongPass12345"},
    )
    assert login.status_code == 204
    login_cookies = [value.lower() for value in login.headers.get_list("set-cookie")]
    login_by_name = {value.split("=", 1)[0]: value for value in login_cookies}
    assert "max-age=900" in login_by_name["agriscope_access"]
    assert "path=/" in login_by_name["agriscope_access"]
    assert "max-age=2592000" in login_by_name["agriscope_refresh"]
    assert "path=/api/v1/auth" in login_by_name["agriscope_refresh"]
    assert all(
        "httponly" in value and "samesite=lax" in value and "domain=" not in value
        for value in login_by_name.values()
    )
    old_refresh = client.cookies["agriscope_refresh"]

    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["email"] == "farmer@example.com"

    refresh = client.post("/api/v1/auth/refresh")
    assert refresh.status_code == 204
    refresh_cookie_names = {
        value.split("=", 1)[0].lower() for value in refresh.headers.get_list("set-cookie")
    }
    assert refresh_cookie_names == {"agriscope_access", "agriscope_refresh"}
    new_refresh = client.cookies["agriscope_refresh"]
    assert new_refresh != old_refresh

    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT previous.status, rotated.status
                FROM refresh_sessions rotated
                JOIN refresh_sessions previous ON previous.id = rotated.rotated_from
                """
            )
            rows = cur.fetchall()
            assert rows == [("revoked", "active")]

    client.cookies.set("agriscope_refresh", old_refresh, path="/api/v1/auth")
    old_refresh_response = client.post("/api/v1/auth/refresh")
    assert old_refresh_response.status_code == 401

    client.cookies.set("agriscope_refresh", new_refresh, path="/api/v1/auth")
    logout = client.post("/api/v1/auth/logout")
    assert logout.status_code == 204
    assert "agriscope_access" not in client.cookies

    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT status FROM refresh_sessions WHERE rotated_from IS NOT NULL")
            assert cur.fetchone()[0] == "revoked"


def test_concurrent_refresh_rotates_session_exactly_once(client: TestClient):
    _register(client)
    client.cookies.clear()
    _prime_csrf(client)
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "farmer@example.com", "password": "StrongPass12345"},
    )
    assert login.status_code == 204
    raw_refresh = client.cookies["agriscope_refresh"]
    old_session_id = UUID(
        parse_token(
            raw_refresh, client.app.state.settings.session_secret, TokenType.REFRESH
        ).session_id
    )

    def refresh_once() -> int:
        worker = TestClient(client.app)
        _prime_csrf(worker)
        worker.cookies.set("agriscope_refresh", raw_refresh, path="/api/v1/auth")
        return worker.post("/api/v1/auth/refresh").status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        statuses = sorted(executor.map(lambda _: refresh_once(), range(2)))

    assert statuses == [204, 401]
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT status FROM refresh_sessions WHERE id = %s", (old_session_id,))
            assert cur.fetchone()[0] == "revoked"
            cur.execute(
                """
                SELECT count(*)
                FROM refresh_sessions
                WHERE rotated_from = %s AND status = 'active'
                """,
                (old_session_id,),
            )
            assert cur.fetchone()[0] == 1
            cur.execute(
                """
                SELECT count(*)
                FROM refresh_sessions
                WHERE token_hash = %s
                """,
                (raw_refresh,),
            )
            assert cur.fetchone()[0] == 0


def test_expired_and_wrong_type_refresh_rejected(client: TestClient):
    _register(client)
    app = client.app
    settings = app.state.settings

    class BucketKinds:
        def __init__(self) -> None:
            self.calls: list[tuple[str, ...]] = []

        def check(self, buckets) -> None:
            self.calls.append(tuple(bucket.kind for bucket in buckets))

    limiter = BucketKinds()
    app.state.rate_limiter = limiter
    expired = create_token(
        TokenClaims(
            subject=str(uuid4()),
            token_type=TokenType.REFRESH,
            expires_at=datetime.now(UTC) - timedelta(seconds=1),
            session_id=str(uuid4()),
        ),
        settings.session_secret,
    )
    client.cookies.set("agriscope_refresh", expired, path="/api/v1/auth")
    assert client.post("/api/v1/auth/refresh").status_code == 401
    assert limiter.calls[-1] == ("session-ip", "session-token")

    wrong_type = create_token(
        TokenClaims(
            subject=str(uuid4()),
            token_type=TokenType.ACCESS,
            expires_at=datetime.now(UTC) + timedelta(minutes=5),
        ),
        settings.session_secret,
    )
    client.cookies.set("agriscope_refresh", wrong_type, path="/api/v1/auth")
    assert client.post("/api/v1/auth/refresh").status_code == 401
    assert limiter.calls[-1] == ("session-ip", "session-token")


def test_csrf_bootstrap_rotation_headers_and_cookie_attributes(client: TestClient):
    first_response = client.get("/api/v1/auth/csrf")
    first = first_response.json()["csrf_token"]
    second_response = client.get("/api/v1/auth/csrf")
    second = second_response.json()["csrf_token"]

    assert first != second
    assert first_response.headers["cache-control"] == "no-store"
    assert first_response.headers["vary"] == "Origin"
    cookie = first_response.headers.get_list("set-cookie")[0].lower()
    assert "agriscope_csrf=" in cookie
    assert "max-age=900" in cookie
    assert "path=/" in cookie
    assert "samesite=lax" in cookie
    assert "domain=" not in cookie
    assert "httponly" not in cookie


@pytest.mark.parametrize(
    "origin",
    [None, "null", "not-an-origin", "https://localhost:3000", "http://localhost:3001"],
)
def test_invalid_origin_rejects_registration_before_limiter_or_database(
    client: TestClient, origin: str | None
):
    token = _prime_csrf(client)
    client.headers.pop("Origin", None)
    if origin is not None:
        client.headers["Origin"] = origin
    before_keys = client.app.state.rate_limiter.active_entry_count()

    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "blocked@example.com",
            "password": "StrongPass12345",
            "display_name": "Blocked",
            "organization_name": "Blocked Farm",
        },
        headers={"X-CSRF-Token": token},
    )

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "csrf_failed"
    assert client.app.state.rate_limiter.active_entry_count() == before_keys
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT count(*) FROM users WHERE email = 'blocked@example.com'")
            assert cur.fetchone()[0] == 0


def test_duplicate_origin_and_mismatched_token_fail_closed(client: TestClient):
    token = _prime_csrf(client)
    payload = {
        "email": "blocked@example.com",
        "password": "StrongPass12345",
        "display_name": "Blocked",
        "organization_name": "Blocked Farm",
    }
    duplicate_origin = client.post(
        "/api/v1/auth/register",
        json=payload,
        headers=[
            ("origin", APP_ORIGIN),
            ("origin", APP_ORIGIN),
            ("x-csrf-token", token),
        ],
    )
    mismatched_token = client.post(
        "/api/v1/auth/register",
        json=payload,
        headers={"Origin": APP_ORIGIN, "X-CSRF-Token": "not-the-cookie-token"},
    )
    assert duplicate_origin.status_code == 403
    assert mismatched_token.status_code == 403


def test_bearer_only_mutation_skips_csrf_but_auth_cookie_presence_enforces(client: TestClient):
    _register(client, "bearer@example.com")
    access_token = client.cookies["agriscope_access"]
    client.cookies.clear()
    client.headers.clear()
    client.headers["Authorization"] = f"Bearer {access_token}"

    bearer_only = client.post("/api/v1/organizations", json={"name": "Bearer Farm"})
    assert bearer_only.status_code == 201, bearer_only.text

    client.cookies.set("agriscope_access", access_token, path="/")
    cookie_bearing = client.post("/api/v1/organizations", json={"name": "Cookie Farm"})
    assert cookie_bearing.status_code == 403
    assert cookie_bearing.json()["error"]["code"] == "csrf_failed"


def test_logout_is_idempotent_exempt_from_limiter_and_clears_matching_cookies(client: TestClient):
    _register(client, "logout@example.com")

    class RejectEveryLimit:
        def check(self, _buckets) -> None:
            raise AssertionError("logout must not consult the limiter")

    client.app.state.rate_limiter = RejectEveryLimit()
    response = client.post("/api/v1/auth/logout")
    assert response.status_code == 204
    assert not {"agriscope_access", "agriscope_refresh", "agriscope_csrf"} & set(client.cookies)

    set_cookies = [value.lower() for value in response.headers.get_list("set-cookie")]
    by_name = {value.split("=", 1)[0]: value for value in set_cookies}
    assert set(by_name) == {"agriscope_access", "agriscope_refresh", "agriscope_csrf"}
    assert "path=/" in by_name["agriscope_access"]
    assert "httponly" in by_name["agriscope_access"]
    assert "path=/api/v1/auth" in by_name["agriscope_refresh"]
    assert "httponly" in by_name["agriscope_refresh"]
    assert "path=/" in by_name["agriscope_csrf"]
    assert "httponly" not in by_name["agriscope_csrf"]
    assert all("domain=" not in value and "samesite=lax" in value for value in by_name.values())

    client.cookies.set("agriscope_csrf", "again", path="/")
    client.headers.update({"Origin": APP_ORIGIN, "X-CSRF-Token": "again"})
    assert client.post("/api/v1/auth/logout").status_code == 204


@pytest.mark.parametrize("failure", ["revoke", "commit"])
def test_logout_terminal_cleanup_survives_transaction_failures(
    client: TestClient,
    monkeypatch,
    failure: str,
):
    _register(client, f"logout-{failure}@example.com")
    events: list[str] = []

    class FailingSession:
        async def commit(self) -> None:
            events.append("commit")
            if failure == "commit":
                raise RuntimeError("commit fixture failure")

        async def rollback(self) -> None:
            events.append("rollback")
            raise RuntimeError("rollback fixture failure")

        async def close(self) -> None:
            events.append("close")
            raise RuntimeError("close fixture failure")

    def session_factory():
        events.append("factory")
        return FailingSession()

    async def logout(_service, _session, _raw_refresh_token) -> None:
        events.append("revoke")
        if failure == "revoke":
            raise RuntimeError("revoke fixture failure")

    client.app.state.session_factory = session_factory
    monkeypatch.setattr(auth_api.AuthService, "logout", logout)

    response = client.post("/api/v1/auth/logout")
    assert response.status_code == 204
    assert not {"agriscope_access", "agriscope_refresh", "agriscope_csrf"} & set(client.cookies)
    if failure == "revoke":
        assert events == ["factory", "revoke", "rollback", "close"]
    else:
        assert events == ["factory", "revoke", "commit", "rollback", "close"]
    assert {
        value.split("=", 1)[0].lower() for value in response.headers.get_list("set-cookie")
    } == {"agriscope_access", "agriscope_refresh", "agriscope_csrf"}


@pytest.mark.parametrize("refresh_value", [None, "malformed-refresh-fixture"])
def test_logout_missing_or_malformed_refresh_never_opens_a_session(
    client: TestClient,
    refresh_value: str | None,
):
    _register(client, "logout-no-session@example.com")
    if refresh_value is None:
        client.cookies.delete("agriscope_refresh", path="/api/v1/auth")
    else:
        client.cookies.set(
            "agriscope_refresh",
            refresh_value,
            domain="testserver.local",
            path="/api/v1/auth",
        )

    def forbidden_session_factory():
        raise AssertionError("invalid refresh state must not open or mutate a session")

    client.app.state.session_factory = forbidden_session_factory
    response = client.post("/api/v1/auth/logout")
    assert response.status_code == 204
    assert not {"agriscope_access", "agriscope_refresh", "agriscope_csrf"} & set(client.cookies)


def test_validation_errors_exclude_raw_input_context_and_pii(client: TestClient):
    private_email = "private.person@example.com"
    private_password = "TopSecret9"
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": private_email,
            "password": private_password,
            "display_name": {"private": "display-value"},
        },
    )
    assert response.status_code == 422
    body = response.json()
    rendered = response.text
    assert private_email not in rendered
    assert private_password not in rendered
    assert '"password"' not in rendered.lower()
    assert "display-value" not in rendered
    errors = body["error"]["details"]["errors"]
    assert errors
    for item in errors:
        assert set(item) == {"loc", "type", "message"}
        assert isinstance(item["loc"], list)
        assert isinstance(item["type"], str)
        assert item["message"] in {"Field required", "Invalid value"}
    assert "input" not in rendered
    assert "ctx" not in rendered


def test_refresh_limit_keys_use_valid_subject_or_privacy_safe_token_fallback(client: TestClient):
    class CapturingLimiter:
        def __init__(self) -> None:
            self.calls: list[tuple[tuple[str, str], ...]] = []

        def check(self, buckets) -> None:
            self.calls.append(tuple((bucket.kind, bucket.value) for bucket in buckets))

    _register(client, "refresh-buckets@example.com")
    limiter = CapturingLimiter()
    client.app.state.rate_limiter = limiter
    valid_refresh = client.cookies["agriscope_refresh"]
    valid_subject = parse_token(
        valid_refresh,
        client.app.state.settings.session_secret,
        TokenType.REFRESH,
    ).subject
    assert client.post("/api/v1/auth/refresh").status_code == 204
    assert [kind for kind, _value in limiter.calls[-1]] == ["session-ip", "session-subject"]
    assert limiter.calls[-1][1][1] == valid_subject

    client.cookies.set("agriscope_refresh", "malformed-private-token", path="/api/v1/auth")
    assert client.post("/api/v1/auth/refresh").status_code == 401
    assert [kind for kind, _value in limiter.calls[-1]] == ["session-ip", "session-token"]

    client.cookies.delete("agriscope_refresh", path="/api/v1/auth")
    assert client.post("/api/v1/auth/refresh").status_code == 401
    assert [kind for kind, _value in limiter.calls[-1]] == ["session-ip"]


def test_organization_tenant_scope_and_disabled_membership(client: TestClient):
    first = _register(client, "owner@example.com")
    org_id = first["organization"]["id"]
    farm = _create_farm(client, org_id, name="privacy-scope-farm")
    field = _create_field(client, farm["id"], name="privacy-scope-field")
    second_client = TestClient(client.app)
    second = _register(second_client, "other@example.com")
    foreign_org_id = second["organization"]["id"]

    own_list = client.get("/api/v1/organizations")
    assert own_list.status_code == 200
    assert [item["id"] for item in own_list.json()] == [org_id]

    own_get = client.get(f"/api/v1/organizations/{org_id}")
    assert own_get.status_code == 200

    foreign_get = client.get(f"/api/v1/organizations/{foreign_org_id}")
    assert foreign_get.status_code == 404
    assert foreign_get.json()["error"]["code"] == "not_found"

    random_get = client.get(f"/api/v1/organizations/{uuid4()}")
    assert random_get.status_code == 404

    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT count(*) FROM memberships WHERE organization_id = %s", (org_id,))
            assert cur.fetchone()[0] == 1

    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE memberships SET status = 'disabled' WHERE organization_id = %s", (org_id,)
            )
    disabled_org_list = client.get("/api/v1/organizations")
    assert disabled_org_list.status_code == 200
    assert disabled_org_list.json() == []
    disabled_farms = client.get("/api/v1/farms")
    assert disabled_farms.status_code == 200
    assert disabled_farms.json() == []
    disabled_farm = client.get(f"/api/v1/farms/{farm['id']}")
    assert disabled_farm.status_code == 404
    assert disabled_farm.json()["error"]["code"] == "not_found"
    disabled_field = client.get(f"/api/v1/fields/{field['id']}")
    assert disabled_field.status_code == 404
    assert disabled_field.json()["error"]["code"] == "not_found"

    client.app.state.cdse_stac_provider = FakeAvailableProvider()
    client.app.state.cdse_process_provider = FakeProcessProvider()
    limiter = TrackingLimiter()
    client.app.state.rate_limiter = limiter
    latest = client.get(f"/api/v1/fields/{field['id']}/satellite/latest")
    search = client.post(f"/api/v1/fields/{field['id']}/satellite/search-latest")
    preview = client.get(f"/api/v1/fields/{field['id']}/satellite/preview")
    ndvi = client.get(f"/api/v1/fields/{field['id']}/satellite/ndvi-summary")

    assert latest.status_code == 404
    assert search.status_code == 404
    assert preview.status_code == 404
    assert ndvi.status_code == 404
    assert limiter.calls == []
    assert client.app.state.cdse_stac_provider.calls == 0
    assert client.app.state.cdse_process_provider.render_calls == []
    assert client.app.state.cdse_process_provider.summary_calls == []
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT count(*) FROM field_acquisitions WHERE field_id = %s", (field["id"],)
            )
            assert cur.fetchone()[0] == 0

    disabled = client.get(f"/api/v1/organizations/{org_id}/members")
    assert disabled.status_code == 404


def test_create_organization_requires_authentication_and_health_masks_dependencies(
    client: TestClient,
):
    anonymous = TestClient(client.app)
    unauthorized = anonymous.post("/api/v1/organizations", json={"name": "Other"})
    assert unauthorized.status_code == 401
    assert "error" in unauthorized.json()

    live = anonymous.get("/health/live")
    assert live.status_code == 200
    assert live.json() == {"status": "live"}

    ready = anonymous.get("/health/ready")
    assert ready.status_code == 200
    assert ready.json()["status"] == "ready"

    dependencies = anonymous.get("/health/dependencies")
    assert dependencies.status_code == 200
    assert dependencies.json()["database"] == "ok"


VALID_FIELD_GEOMETRY = {
    "type": "Polygon",
    "coordinates": [
        [
            [98.9801, 18.7901],
            [98.9811, 18.7901],
            [98.9811, 18.7911],
            [98.9801, 18.7911],
            [98.9801, 18.7901],
        ]
    ],
}


def _create_farm(client: TestClient, organization_id: str, name: str = "Farm 1") -> dict:
    response = client.post(
        "/api/v1/farms",
        json={"organization_id": organization_id, "name": name, "province": "Chiang Mai"},
    )
    assert response.status_code == 201, response.text
    return response.json()


def _create_field(client: TestClient, farm_id: str, name: str = "Field A") -> dict:
    response = client.post(
        f"/api/v1/farms/{farm_id}/fields",
        json={"name": name, "geometry": VALID_FIELD_GEOMETRY},
    )
    assert response.status_code == 201, response.text
    return response.json()


class FakeAvailableProvider:
    calls = 0
    geometries: list[dict] = []

    async def search_latest(self, geometry, *, now=None):
        self.calls += 1
        self.geometries.append(geometry)
        searched_at = now or datetime.now(UTC)
        return CdseStacSearchResult(
            item=CdseStacItem(
                provider=CDSE_STAC_PROVIDER,
                collection=SENTINEL_2_L2A_COLLECTION,
                item_id="S2A_MSIL2A_20260730T034541_TEST",
                acquired_at=datetime(2026, 7, 30, 3, 45, 41, tzinfo=UTC),
                cloud_cover_percent=12.4,
            ),
            searched_at=searched_at,
        )


class FakeNoDataProvider:
    def __init__(self) -> None:
        self.calls = 0

    async def search_latest(self, geometry, *, now=None):
        self.calls += 1
        return CdseStacSearchResult(item=None, searched_at=now or datetime.now(UTC))


class FakeProcessProvider:
    def __init__(self) -> None:
        self.render_calls: list[tuple[dict, datetime]] = []
        self.summary_calls: list[tuple[dict, datetime]] = []
        self.raster_calls: list[tuple[dict, datetime]] = []
        self.context_calls: list[tuple[dict, datetime]] = []
        self.context_valid_pixel_ratio = 0.8

    async def render_true_color(self, geometry, *, acquired_at, exact_observation=False):
        self.render_calls.append((geometry, acquired_at))
        return CdseTrueColorPreview(image_png=b"\x89PNG\x0d\x0a\x1a\x0a", valid_pixel_ratio=0.8)

    async def render_true_color_context(self, geometry, *, acquired_at):
        self.context_calls.append((geometry, acquired_at))
        return CdseContextPreview(image_png=b"\x89PNG\x0d\x0a\x1a\x0a",
            valid_pixel_ratio=self.context_valid_pixel_ratio, frame=context_frame(geometry))

    async def summarize_ndvi(self, geometry, *, acquired_at, exact_observation=False):
        self.summary_calls.append((geometry, acquired_at))
        return CdseNdviSummary(
            mean=0.5,
            minimum=0.1,
            maximum=0.9,
            standard_deviation=0.05,
            sample_count=100,
            valid_sample_count=80,
            valid_pixel_ratio=0.8,
        )

    async def render_ndvi_raster(self, geometry, *, acquired_at):
        import numpy as np
        from rasterio.io import MemoryFile
        from rasterio.transform import from_bounds

        self.raster_calls.append((geometry, acquired_at))
        before = acquired_at.day < 20
        values = np.full((4, 4), 0.75 if before else 0.70, dtype=np.float32)
        if not before:
            values[1:3, 1:3] = 0.45
        valid = np.ones((4, 4), dtype=np.float32)
        ring = geometry["coordinates"][0]
        west, east = min(point[0] for point in ring), max(point[0] for point in ring)
        south, north = min(point[1] for point in ring), max(point[1] for point in ring)
        with MemoryFile() as memory:
            with memory.open(driver="GTiff", width=4, height=4, count=2, dtype="float32",
                crs="EPSG:4326", transform=from_bounds(west, south, east, north, 4, 4),
                compress="deflate") as dataset:
                dataset.write(values, 1)
                dataset.write(valid, 2)
            body = memory.read()
        return CdseNdviRaster(body, 4, 4, (west, south, east, north), "EPSG:4326", 1.0)


class SingleFlightProcessProvider(FakeProcessProvider):
    def __init__(self) -> None:
        super().__init__()
        self._calls_lock = threading.Lock()
        self.summary_started = threading.Event()
        self.release_summary = threading.Event()

    async def summarize_ndvi(self, geometry, *, acquired_at, exact_observation=False):
        with self._calls_lock:
            self.summary_calls.append((geometry, acquired_at))
        self.summary_started.set()
        assert self.release_summary.wait(timeout=5)
        return CdseNdviSummary(
            mean=0.5,
            minimum=0.1,
            maximum=0.9,
            standard_deviation=0.05,
            sample_count=100,
            valid_sample_count=80,
            valid_pixel_ratio=0.8,
        )

    async def render_ndvi_raster(self, geometry, *, acquired_at):
        return await super().render_ndvi_raster(geometry, acquired_at=acquired_at)


class FakeUnavailableProvider:
    def __init__(self) -> None:
        self.calls = 0

    async def search_latest(self, geometry, *, now=None):
        self.calls += 1
        raise CdseStacUnavailable("fixture unavailable")


class TrackingLimiter:
    def __init__(self, *, reject: bool = False) -> None:
        self.reject = reject
        self.calls: list[tuple[str, ...]] = []

    def check(self, buckets) -> None:
        self.calls.append(tuple(bucket.kind for bucket in buckets))
        if self.reject:
            raise ApiException("rate_limited", "Too many requests", 429, {"retry_after": 30})


def test_farm_and_field_crud_persists_geometry_and_area(client: TestClient):
    registered = _register(client)
    organization_id = registered["organization"]["id"]

    farm = _create_farm(client, organization_id)
    listed_farms = client.get("/api/v1/farms")
    assert listed_farms.status_code == 200
    assert [item["id"] for item in listed_farms.json()] == [farm["id"]]

    created_field = client.post(
        f"/api/v1/farms/{farm['id']}/fields",
        json={"name": "Field A", "geometry": VALID_FIELD_GEOMETRY},
    )
    assert created_field.status_code == 201, created_field.text
    field = created_field.json()
    assert field["geometry"]["type"] == "Polygon"
    assert float(field["area_sqm"]) > 0
    assert float(field["area_rai"]) == round(float(field["area_sqm"]) / 1600, 4)

    reloaded_farm = client.get(f"/api/v1/farms/{farm['id']}")
    assert reloaded_farm.status_code == 200
    reloaded_fields = client.get(f"/api/v1/farms/{farm['id']}/fields")
    assert reloaded_fields.status_code == 200
    assert reloaded_fields.json()[0]["id"] == field["id"]
    assert reloaded_fields.json()[0]["geometry"] == field["geometry"]

    moved_geometry = {
        "type": "Polygon",
        "coordinates": [
            [
                [98.9802, 18.7901],
                [98.9812, 18.7901],
                [98.9812, 18.7911],
                [98.9802, 18.7911],
                [98.9802, 18.7901],
            ]
        ],
    }
    patched = client.patch(
        f"/api/v1/fields/{field['id']}",
        json={"name": "Field A North", "geometry": moved_geometry},
    )
    assert patched.status_code == 200
    assert patched.json()["name"] == "Field A North"
    assert patched.json()["geometry"] == moved_geometry

    delete_field = client.delete(f"/api/v1/fields/{field['id']}")
    assert delete_field.status_code == 204
    assert client.get(f"/api/v1/fields/{field['id']}").status_code == 404

    delete_farm = client.delete(f"/api/v1/farms/{farm['id']}")
    assert delete_farm.status_code == 204
    assert client.get(f"/api/v1/farms/{farm['id']}").status_code == 404


def test_field_farm_organization_integrity_is_enforced_by_database(client: TestClient):
    first = _register(client, "db-owner-one@example.com")
    first_farm = _create_farm(client, first["organization"]["id"], "Farm One")

    second_client = TestClient(client.app)
    second = _register(second_client, "db-owner-two@example.com")
    second_farm = _create_farm(second_client, second["organization"]["id"], "Farm Two")

    api_field = client.post(
        f"/api/v1/farms/{first_farm['id']}/fields",
        json={"name": "Valid DB Field", "geometry": VALID_FIELD_GEOMETRY},
    )
    assert api_field.status_code == 201, api_field.text

    with _connect() as conn:
        with conn.cursor() as cur:
            with pytest.raises(psycopg.errors.ForeignKeyViolation):
                cur.execute(
                    """
                    INSERT INTO fields (farm_id, organization_id, name, geometry, area_sqm, area_rai, status)
                    VALUES (
                      %s,
                      %s,
                      'Mismatched tenant field',
                      ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326)::geometry(Polygon, 4326),
                      1.00,
                      0.0006,
                      'active'
                    )
                    """,
                    (
                        second_farm["id"],
                        first["organization"]["id"],
                        json.dumps(VALID_FIELD_GEOMETRY),
                    ),
                )


def test_invalid_field_geometry_rejected(client: TestClient):
    registered = _register(client)
    farm = _create_farm(client, registered["organization"]["id"])
    invalid = {
        "type": "Polygon",
        "coordinates": [[[98.0, 18.0], [99.0, 19.0], [98.0, 19.0], [99.0, 18.0], [98.0, 18.0]]],
    }
    response = client.post(
        f"/api/v1/farms/{farm['id']}/fields", json={"name": "Bad", "geometry": invalid}
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_geometry"


def test_farm_field_tenant_isolation_and_viewer_mutation_denial(client: TestClient):
    owner = _register(client, "owner-field@example.com")
    owner_org_id = owner["organization"]["id"]
    farm = _create_farm(client, owner_org_id)
    field = client.post(
        f"/api/v1/farms/{farm['id']}/fields",
        json={"name": "Field A", "geometry": VALID_FIELD_GEOMETRY},
    ).json()

    other_client = TestClient(client.app)
    _register(other_client, "other-field@example.com")
    assert other_client.get(f"/api/v1/farms/{farm['id']}").status_code == 404
    assert other_client.get(f"/api/v1/fields/{field['id']}").status_code == 404

    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM users WHERE email = %s", ("other-field@example.com",))
            other_user_id = cur.fetchone()[0]
            cur.execute(
                """
                INSERT INTO memberships (organization_id, user_id, role, status, joined_at)
                VALUES (%s, %s, 'viewer', 'active', now())
                """,
                (owner_org_id, other_user_id),
            )

    viewer_create = other_client.post(
        "/api/v1/farms",
        json={"organization_id": owner_org_id, "name": "Viewer Farm"},
    )
    assert viewer_create.status_code == 403
    same_org_farms = other_client.get("/api/v1/farms")
    assert same_org_farms.status_code == 200
    assert same_org_farms.json() == []
    assert other_client.get(f"/api/v1/farms/{farm['id']}").status_code == 404
    assert other_client.get(f"/api/v1/farms/{farm['id']}/fields").status_code == 404
    assert other_client.get(f"/api/v1/fields/{field['id']}").status_code == 404
    assert (
        other_client.patch(f"/api/v1/farms/{farm['id']}", json={"name": "Hidden"}).status_code
        == 404
    )
    assert other_client.delete(f"/api/v1/farms/{farm['id']}").status_code == 404
    assert (
        other_client.post(
            f"/api/v1/farms/{farm['id']}/fields",
            json={"name": "Hidden", "geometry": VALID_FIELD_GEOMETRY},
        ).status_code
        == 404
    )
    assert (
        other_client.patch(f"/api/v1/fields/{field['id']}", json={"name": "Hidden"}).status_code
        == 404
    )
    assert other_client.delete(f"/api/v1/fields/{field['id']}").status_code == 404


def test_creator_privacy_and_org_owner_override_after_role_change(client: TestClient):
    creator = _register(client, "creator-privacy@example.com")
    creator_org_id = creator["organization"]["id"]
    farm = _create_farm(client, creator_org_id, "Creator Farm")
    field = _create_field(client, farm["id"], "Creator Field")

    teammate_client = TestClient(client.app)
    _register(teammate_client, "teammate-privacy@example.com")

    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id FROM users WHERE email = %s",
                ("creator-privacy@example.com",),
            )
            creator_user_id = cur.fetchone()[0]
            cur.execute(
                "SELECT id FROM users WHERE email = %s",
                ("teammate-privacy@example.com",),
            )
            teammate_user_id = cur.fetchone()[0]
            cur.execute(
                """
                UPDATE memberships
                SET organization_id = %s, role = 'viewer', status = 'active'
                WHERE user_id = %s
                """,
                (creator_org_id, teammate_user_id),
            )
            cur.execute(
                """
                UPDATE memberships
                SET role = 'viewer'
                WHERE user_id = %s
                """,
                (creator_user_id,),
            )

    same_org_farms = teammate_client.get("/api/v1/farms").json()
    assert same_org_farms == []
    assert teammate_client.get(f"/api/v1/farms/{farm['id']}").status_code == 404
    assert teammate_client.get(f"/api/v1/fields/{field['id']}").status_code == 404

    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE memberships
                SET role = 'organization_owner'
                WHERE user_id = %s
                """,
                (teammate_user_id,),
            )

    assert teammate_client.get("/api/v1/farms").json()[0]["id"] == farm["id"]
    assert teammate_client.get(f"/api/v1/farms/{farm['id']}").status_code == 200
    assert teammate_client.get(f"/api/v1/farms/{farm['id']}/fields").status_code == 200
    assert teammate_client.get(f"/api/v1/fields/{field['id']}").status_code == 200
    assert (
        teammate_client.patch(
            f"/api/v1/farms/{farm['id']}", json={"name": "Owner Override Farm"}
        ).status_code
        == 200
    )
    assert (
        teammate_client.patch(
            f"/api/v1/fields/{field['id']}", json={"name": "Owner Override Field"}
        ).status_code
        == 200
    )

    assert client.get("/api/v1/farms").json()[0]["id"] == farm["id"]
    assert client.get(f"/api/v1/farms/{farm['id']}").status_code == 200
    assert client.get(f"/api/v1/farms/{farm['id']}/fields").status_code == 200
    assert client.get(f"/api/v1/fields/{field['id']}").status_code == 200
    assert (
        client.post(
            "/api/v1/farms",
            json={"organization_id": creator_org_id, "name": "Viewer Cannot Create"},
        ).status_code
        == 403
    )
    assert (
        client.patch(f"/api/v1/farms/{farm['id']}", json={"name": "Creator Farm II"}).status_code
        == 403
    )
    assert (
        client.patch(f"/api/v1/fields/{field['id']}", json={"name": "Creator Field II"}).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/farms/{farm['id']}/fields",
            json={"name": "Viewer Cannot Create", "geometry": VALID_FIELD_GEOMETRY},
        ).status_code
        == 403
    )
    assert client.delete(f"/api/v1/fields/{field['id']}").status_code == 403
    assert client.delete(f"/api/v1/farms/{farm['id']}").status_code == 403


def test_satellite_search_persists_latest_acquisition_idempotently_and_uses_persisted_geometry(
    client: TestClient,
):
    registered = _register(client, "satellite-owner@example.com")
    farm = _create_farm(client, registered["organization"]["id"])
    field = _create_field(client, farm["id"])
    provider = FakeAvailableProvider()
    client.app.state.cdse_stac_provider = provider

    initial = client.get(f"/api/v1/fields/{field['id']}/satellite/latest")
    assert initial.status_code == 200
    assert initial.json() == {
        "field_id": field["id"],
        "status": "not_searched",
        "acquisition": None,
        "searched_at": None,
        "message_th": "ยังไม่มีผลการค้นหาดาวเทียมที่บันทึกไว้",
    }

    first = client.post(f"/api/v1/fields/{field['id']}/satellite/search-latest")
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["status"] == "available"
    assert body["acquisition"]["collection"] == SENTINEL_2_L2A_COLLECTION
    assert body["acquisition"]["item_id"] == "S2A_MSIL2A_20260730T034541_TEST"
    assert body["acquisition"]["cloud_cover_percent"] == 12.4
    assert provider.geometries == [field["geometry"]]

    second = client.post(f"/api/v1/fields/{field['id']}/satellite/search-latest")
    assert second.status_code == 200
    latest = client.get(f"/api/v1/fields/{field['id']}/satellite/latest")
    assert latest.status_code == 200
    assert latest.json()["acquisition"]["item_id"] == body["acquisition"]["item_id"]

    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT count(*), max(organization_id::text), max(provider_metadata::text)
                FROM field_acquisitions
                WHERE field_id = %s
                """,
                (field["id"],),
            )
            count, organization_id, metadata = cur.fetchone()
            assert count == 1
            assert str(organization_id) == field["organization_id"]
            assert "features" not in metadata


def test_satellite_no_data_unavailable_auth_and_tenant_scope(client: TestClient):
    registered = _register(client, "satellite-scope@example.com")
    farm = _create_farm(client, registered["organization"]["id"])
    field = _create_field(client, farm["id"])

    anonymous = TestClient(client.app)
    assert (
        anonymous.post(f"/api/v1/fields/{field['id']}/satellite/search-latest").status_code == 401
    )

    client.app.state.cdse_stac_provider = FakeNoDataProvider()
    no_data = client.post(f"/api/v1/fields/{field['id']}/satellite/search-latest")
    assert no_data.status_code == 200
    assert no_data.json()["status"] == "no_data"
    assert no_data.json()["acquisition"] is None
    assert no_data.json()["searched_at"] is not None

    client.app.state.cdse_stac_provider = FakeUnavailableProvider()
    unavailable = client.post(f"/api/v1/fields/{field['id']}/satellite/search-latest")
    assert unavailable.status_code == 200
    assert unavailable.json()["status"] == "temporarily_unavailable"
    assert unavailable.json()["acquisition"] is None
    assert unavailable.json()["searched_at"] is not None
    latest_after_negative = client.get(f"/api/v1/fields/{field['id']}/satellite/latest")
    assert latest_after_negative.json()["status"] == "not_searched"
    assert latest_after_negative.json()["searched_at"] is None

    other_client = TestClient(client.app)
    _register(other_client, "satellite-foreign@example.com")
    assert (
        other_client.post(f"/api/v1/fields/{field['id']}/satellite/search-latest").status_code
        == 404
    )
    assert client.post(f"/api/v1/fields/{uuid4()}/satellite/search-latest").status_code == 404

    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute("UPDATE fields SET status = 'deleted' WHERE id = %s", (field["id"],))
    assert client.post(f"/api/v1/fields/{field['id']}/satellite/search-latest").status_code == 404


def test_security_ordering_blocks_limiter_repository_and_provider_side_effects(client: TestClient):
    owner = _register(client, "ordering-owner@example.com")
    farm = _create_farm(client, owner["organization"]["id"])
    field = _create_field(client, farm["id"])
    provider = FakeNoDataProvider()
    client.app.state.cdse_stac_provider = provider

    limiter = TrackingLimiter()
    client.app.state.rate_limiter = limiter
    anonymous = TestClient(client.app)
    assert (
        anonymous.post(f"/api/v1/fields/{field['id']}/satellite/search-latest").status_code == 401
    )
    assert limiter.calls == []
    assert provider.calls == 0
    csrf_rejected = client.post(
        f"/api/v1/fields/{field['id']}/satellite/search-latest",
        headers={"Origin": APP_ORIGIN, "X-CSRF-Token": "mismatch"},
    )
    assert csrf_rejected.status_code == 403
    assert limiter.calls == []
    assert provider.calls == 0

    other = TestClient(client.app)
    _register(other, "ordering-other@example.com")
    limiter.calls.clear()
    foreign = other.post(f"/api/v1/fields/{field['id']}/satellite/search-latest")
    assert foreign.status_code == 404
    assert limiter.calls == []
    assert provider.calls == 0

    rejected_limiter = TrackingLimiter(reject=True)
    client.app.state.rate_limiter = rejected_limiter
    limited_search = client.post(f"/api/v1/fields/{field['id']}/satellite/search-latest")
    assert limited_search.status_code == 429
    assert limited_search.headers["retry-after"] == "30"
    assert rejected_limiter.calls == [("satellite-subject", "satellite-field")]
    assert provider.calls == 0

    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT count(*) FROM field_acquisitions WHERE field_id = %s", (field["id"],)
            )
            assert cur.fetchone()[0] == 0
            cur.execute(
                "SELECT count(*) FROM farms WHERE organization_id = %s",
                (owner["organization"]["id"],),
            )
            before = cur.fetchone()[0]
    limited_mutation = client.post(
        "/api/v1/farms",
        json={"organization_id": owner["organization"]["id"], "name": "Never created"},
    )
    assert limited_mutation.status_code == 429
    assert rejected_limiter.calls[-1] == ("mutation-ip", "mutation-subject")
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT count(*) FROM farms WHERE organization_id = %s",
                (owner["organization"]["id"],),
            )
            assert cur.fetchone()[0] == before


def test_role_failure_precedes_limiter_and_mutation(client: TestClient):
    owner = _register(client, "ordering-role-owner@example.com")
    owner_org_id = owner["organization"]["id"]
    viewer = TestClient(client.app)
    _register(viewer, "ordering-viewer@example.com")
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM users WHERE email = %s", ("ordering-viewer@example.com",))
            viewer_id = cur.fetchone()[0]
            cur.execute(
                """
                INSERT INTO memberships (organization_id, user_id, role, status, joined_at)
                VALUES (%s, %s, 'viewer', 'active', now())
                """,
                (owner_org_id, viewer_id),
            )

    limiter = TrackingLimiter()
    client.app.state.rate_limiter = limiter
    response = viewer.post(
        "/api/v1/farms",
        json={"organization_id": owner_org_id, "name": "Viewer must not create"},
    )
    assert response.status_code == 403
    assert limiter.calls == []
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT count(*) FROM farms WHERE organization_id = %s", (owner_org_id,))
            assert cur.fetchone()[0] == 0


def test_satellite_viewer_can_search_and_database_rejects_mismatched_field_organization(
    client: TestClient,
):
    owner = _register(client, "satellite-db-owner@example.com")
    owner_org_id = owner["organization"]["id"]
    farm = _create_farm(client, owner_org_id)
    field = _create_field(client, farm["id"])

    viewer = TestClient(client.app)
    _register(viewer, "satellite-viewer@example.com")
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM users WHERE email = %s", ("satellite-viewer@example.com",))
            viewer_user_id = cur.fetchone()[0]
            cur.execute(
                """
                INSERT INTO memberships (organization_id, user_id, role, status, joined_at)
                VALUES (%s, %s, 'viewer', 'active', now())
                """,
                (owner_org_id, viewer_user_id),
            )
    viewer.app.state.cdse_stac_provider = FakeAvailableProvider()
    _prime_csrf(viewer)
    viewer.app.state.rate_limiter = TrackingLimiter()
    viewer_search = viewer.post(f"/api/v1/fields/{field['id']}/satellite/search-latest")
    assert viewer_search.status_code == 404
    assert viewer.app.state.rate_limiter.calls == []
    assert viewer.app.state.cdse_stac_provider.calls == 0

    other = _register(TestClient(client.app), "satellite-db-other@example.com")
    with _connect() as conn:
        with conn.cursor() as cur:
            with pytest.raises(psycopg.errors.ForeignKeyViolation):
                cur.execute(
                    """
                    INSERT INTO field_acquisitions (
                      field_id,
                      organization_id,
                      provider,
                      collection,
                      provider_item_id,
                      acquired_at,
                      cloud_cover_percent,
                      search_status,
                      searched_at,
                      provider_metadata
                    )
                    VALUES (%s, %s, 'cdse_stac', 'sentinel-2-l2a', 'mismatched-item', now(), %s, 'available', now(), '{}')
                    """,
                    (field["id"], other["organization"]["id"], Decimal("12.40")),
                )


def test_hidden_field_satellite_endpoints_return_generic_not_found_before_side_effects(
    client: TestClient,
):
    owner = _register(client, "satellite-hidden-owner@example.com")
    farm = _create_farm(client, owner["organization"]["id"])
    field = _create_field(client, farm["id"])

    client.app.state.cdse_stac_provider = FakeAvailableProvider()
    owner_search = client.post(f"/api/v1/fields/{field['id']}/satellite/search-latest")
    assert owner_search.status_code == 200

    teammate = TestClient(client.app)
    teammate_user = _register(teammate, "satellite-hidden-viewer@example.com")
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM users WHERE email = %s", (teammate_user["user"]["email"],))
            teammate_user_id = cur.fetchone()[0]
            cur.execute(
                """
                UPDATE memberships
                SET organization_id = %s, role = 'viewer', status = 'active'
                WHERE user_id = %s
                """,
                (owner["organization"]["id"], teammate_user_id),
            )

    teammate.app.state.cdse_stac_provider = FakeAvailableProvider()
    process_provider = FakeProcessProvider()
    teammate.app.state.cdse_process_provider = process_provider
    _prime_csrf(teammate)
    teammate.app.state.rate_limiter = TrackingLimiter()

    latest = teammate.get(f"/api/v1/fields/{field['id']}/satellite/latest")
    search = teammate.post(f"/api/v1/fields/{field['id']}/satellite/search-latest")
    preview = teammate.get(f"/api/v1/fields/{field['id']}/satellite/preview")
    ndvi = teammate.get(f"/api/v1/fields/{field['id']}/satellite/ndvi-summary")

    assert latest.status_code == 404
    assert search.status_code == 404
    assert preview.status_code == 404
    assert ndvi.status_code == 404
    assert teammate.app.state.rate_limiter.calls == []
    assert teammate.app.state.cdse_stac_provider.calls == 0
    assert process_provider.render_calls == []
    assert process_provider.summary_calls == []

    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT count(*) FROM field_acquisitions WHERE field_id = %s", (field["id"],)
            )
            assert cur.fetchone()[0] == 1


def test_satellite_response_models_reject_impossible_discriminator_shapes():
    field_id = str(uuid4())
    now = datetime.now(UTC)
    valid_initial = SatelliteNotSearchedResponse(
        field_id=field_id,
        status="not_searched",
        acquisition=None,
        searched_at=None,
        message_th="ยังไม่มีผลการค้นหาดาวเทียมที่บันทึกไว้",
    )
    assert valid_initial.searched_at is None
    with pytest.raises(ValidationError):
        SatelliteNotSearchedResponse(
            field_id=field_id,
            status="not_searched",
            acquisition=None,
            searched_at=now,
            message_th="invalid",
        )
    with pytest.raises(ValidationError):
        SatelliteEmptySearchResponse(
            field_id=field_id,
            status="no_data",
            acquisition=None,
            searched_at=None,
            message_th="invalid",
        )
    with pytest.raises(ValidationError):
        SatelliteAvailableResponse(
            field_id=field_id,
            status="available",
            acquisition=None,
            searched_at=now,
            message_th="invalid",
        )
    with pytest.raises(ValueError, match="cannot return not_searched"):
        _search_response(
            SatelliteResponse(
                field_id=UUID(field_id),
                status="not_searched",
                acquisition=None,
                searched_at=None,
                message_th="initial state is GET-only",
            )
        )


def test_observation_history_raster_and_change_end_to_end(client: TestClient):
    registered = _register(client, "wave2a-owner@example.com")
    farm = _create_farm(client, registered["organization"]["id"])
    field = _create_field(client, farm["id"], "A02")
    before_at = datetime(2026, 8, 17, 3, tzinfo=UTC)
    after_at = datetime(2026, 8, 22, 3, tzinfo=UTC)
    with _connect() as conn:
        with conn.cursor() as cur:
            observation_ids = []
            for suffix, acquired_at, cloud in (("BEFORE", before_at, 2.0), ("AFTER", after_at, 6.0)):
                cur.execute("""
                    INSERT INTO field_acquisitions
                      (field_id, organization_id, provider, collection, provider_item_id,
                       acquired_at, cloud_cover_percent, search_status, searched_at, provider_metadata)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,'available',now(),%s::jsonb)
                    RETURNING id
                """, (field["id"], field["organization_id"], CDSE_STAC_PROVIDER,
                    SENTINEL_2_L2A_COLLECTION, f"S2_{suffix}", acquired_at, cloud,
                    json.dumps({"geometry_hash": geometry_fingerprint(field["geometry"])})))
                observation_ids.append(str(cur.fetchone()[0]))

    class TemporalProvider(FakeProcessProvider):
        async def summarize_ndvi(self, geometry, *, acquired_at, exact_observation=False):
            self.summary_calls.append((geometry, acquired_at))
            mean = 0.75 if acquired_at.day < 20 else 0.62
            return CdseNdviSummary(mean=mean, minimum=0.4, maximum=0.85,
                standard_deviation=0.08, sample_count=100, valid_sample_count=90,
                valid_pixel_ratio=0.9)

    provider = TemporalProvider()
    client.app.state.cdse_process_provider = provider
    history = client.get(f"/api/v1/fields/{field['id']}/observations")
    assert history.status_code == 200
    assert [item["observation_id"] for item in history.json()] == observation_ids[::-1]
    assert [item["cloud_percent"] for item in history.json()] == [6.0, 2.0]
    assert all(item["analysis_eligible"] is True for item in history.json())
    assert all(item["analysis_ready"] is False for item in history.json())
    assert all(item["comparison_eligible"] is True for item in history.json())

    for observation_id, expected in zip(observation_ids, (0.75, 0.62), strict=True):
        preview = client.get(f"/api/v1/fields/{field['id']}/observations/{observation_id}/preview")
        assert preview.status_code == 200
        summary = client.get(f"/api/v1/fields/{field['id']}/observations/{observation_id}/ndvi-summary")
        assert summary.status_code == 200, summary.text
        assert summary.json()["ndvi_mean"] == expected
        assert summary.json()["guidance"]["code"] == "HIGH"
        assert summary.json()["guidance"]["tone"] == "positive"
        assert summary.json()["guidance"]["policy_version"] == "agriscope-ndvi-guidance-v1"
        raster = client.get(f"/api/v1/fields/{field['id']}/observations/{observation_id}/ndvi-raster")
        assert raster.status_code == 200
        assert raster.json()["crs"] == "EPSG:4326"
        assert raster.json()["value_min"] == pytest.approx(0.45 if expected == 0.62 else 0.75)
        assert raster.json()["value_max"] == pytest.approx(0.70 if expected == 0.62 else 0.75)
        image = client.get(raster.json()["image_url"])
        assert image.status_code == 200 and image.content.startswith(b"\x89PNG")

    params = {"before": observation_ids[0], "after": observation_ids[1]}
    change = client.get(f"/api/v1/fields/{field['id']}/change", params=params)
    assert change.status_code == 200, change.text
    change_body = change.json()
    assert change_body["before_observation_ndvi_mean"] == pytest.approx(0.75)
    assert change_body["after_observation_ndvi_mean"] == pytest.approx(0.62)
    assert change_body["before_ndvi"] == pytest.approx(0.75)
    assert change_body["after_ndvi"] == pytest.approx(0.6375)
    assert change_body["ndvi_delta"] == pytest.approx(-0.1125)
    assert change_body["support"] == {
        "common_valid_pixel_count": 16,
        "field_grid_pixel_count": 16,
        "common_support_ratio": 1.0,
        "minimum_required_ratio": 0.4,
        "policy_version": "common-field-grid-v1-provisional",
        "denominator": "FIELD_GRID_PIXEL_CENTERS",
        "reason": "SUFFICIENT_COMMON_SUPPORT",
    }
    assert change_body["changed_area_rai"] > 0
    assert change_body["geometry"]["type"] == "MultiPolygon"
    assert change_body["guidance"]["code"] == "INSPECT"
    assert change_body["guidance"]["tone"] == "watch"
    assert change_body["guidance"]["actions"]
    assert len(provider.summary_calls) == 2
    assert len(provider.raster_calls) == 2
    ready_history = client.get(f"/api/v1/fields/{field['id']}/observations")
    assert ready_history.status_code == 200
    assert all(item["analysis_ready"] is True for item in ready_history.json())
    assert client.get(f"/api/v1/fields/{field['id']}/change", params=params).status_code == 200
    assert len(provider.summary_calls) == 2 and len(provider.raster_calls) == 2
    client.app.state.rate_limiter = TrackingLimiter()
    reversed_params = {"before": observation_ids[1], "after": observation_ids[0]}
    assert client.get(f"/api/v1/fields/{field['id']}/change", params=reversed_params).status_code == 422
    same_params = {"before": observation_ids[0], "after": observation_ids[0]}
    assert client.get(f"/api/v1/fields/{field['id']}/change", params=same_params).status_code == 422

    other_field = _create_field(client, farm["id"], "B01")
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute("""
                INSERT INTO field_acquisitions
                  (field_id, organization_id, provider, collection, provider_item_id,
                   acquired_at, cloud_cover_percent, search_status, searched_at, provider_metadata)
                VALUES (%s,%s,%s,%s,'S2_OTHER',%s,3,'available',now(),'{}'::jsonb)
                RETURNING id
            """, (other_field["id"], other_field["organization_id"], CDSE_STAC_PROVIDER,
                SENTINEL_2_L2A_COLLECTION, before_at))
            other_observation_id = str(cur.fetchone()[0])
            cur.execute("""
                INSERT INTO field_acquisitions
                  (field_id, organization_id, provider, collection, provider_item_id,
                   acquired_at, cloud_cover_percent, search_status, searched_at, provider_metadata)
                VALUES (%s,%s,%s,%s,'S2_CLOUD',%s,84,'available',now(),'{}'::jsonb)
                RETURNING id
            """, (field["id"], field["organization_id"], CDSE_STAC_PROVIDER,
                SENTINEL_2_L2A_COLLECTION, after_at + timedelta(days=5)))
            cloudy_observation_id = str(cur.fetchone()[0])
            cur.execute("""
                INSERT INTO field_acquisitions
                  (field_id, organization_id, provider, collection, provider_item_id,
                   acquired_at, cloud_cover_percent, search_status, searched_at, provider_metadata)
                VALUES (%s,%s,%s,%s,'S2_UNAVAILABLE',%s,5,'unavailable',now(),'{}'::jsonb)
                RETURNING id
            """, (field["id"], field["organization_id"], CDSE_STAC_PROVIDER,
                SENTINEL_2_L2A_COLLECTION, after_at + timedelta(days=10)))
            unavailable_observation_id = str(cur.fetchone()[0])
    client.app.state.rate_limiter = TrackingLimiter()
    cross_field = {"before": other_observation_id, "after": observation_ids[1]}
    assert client.get(f"/api/v1/fields/{field['id']}/change", params=cross_field).status_code == 404
    calls_before_cloud = (len(provider.render_calls), len(provider.summary_calls), len(provider.raster_calls))
    cloudy = client.get(f"/api/v1/fields/{field['id']}/observations/{cloudy_observation_id}/ndvi-summary")
    assert cloudy.status_code == 422
    assert cloudy.json()["error"]["code"] == "satellite_insufficient_quality"
    assert (len(provider.render_calls), len(provider.summary_calls), len(provider.raster_calls)) == calls_before_cloud
    unavailable = client.get(f"/api/v1/fields/{field['id']}/observations/{unavailable_observation_id}/preview")
    assert unavailable.status_code == 422
    assert unavailable.json()["error"]["code"] == "observation_unavailable"
    assert (len(provider.render_calls), len(provider.summary_calls), len(provider.raster_calls)) == calls_before_cloud

    preview_path = f"/api/v1/fields/{field['id']}/observations/{observation_ids[0]}/preview"
    clipped = client.get(preview_path)
    assert clipped.status_code == 200
    assert "x-preview-bounds" not in clipped.headers
    assert provider.context_calls == []
    context = client.get(preview_path, params={"view": "context"})
    assert context.status_code == 200, context.text
    assert context.headers["content-type"] == "image/png"
    assert context.headers["cache-control"] == "private, no-store"
    expected_bounds = context_frame(provider.context_calls[0][0]).bounds
    assert context.headers["x-preview-bounds"] == ",".join(f"{value:.6f}" for value in expected_bounds)
    assert provider.context_calls == [(provider.context_calls[0][0], before_at)]
    cors = client.get(preview_path, params={"view": "context"}, headers={"Origin": APP_ORIGIN})
    assert "x-preview-bounds" in cors.headers["access-control-expose-headers"].lower()
    provider.context_valid_pixel_ratio = 0.2
    poor = client.get(preview_path, params={"view": "context"})
    assert poor.status_code == 422
    assert poor.json()["error"]["code"] == "satellite_insufficient_quality"
    provider.context_valid_pixel_ratio = 0.8
    assert client.get(preview_path, params={"view": "wide"}).status_code == 422
    calls_before_cloud = (len(provider.render_calls), len(provider.summary_calls), len(provider.raster_calls))
    context_calls = len(provider.context_calls)

    anonymous = TestClient(client.app)
    assert anonymous.get(f"/api/v1/fields/{field['id']}/observations").status_code == 401
    assert anonymous.get(f"/api/v1/fields/{field['id']}/observations/{observation_ids[0]}/preview").status_code == 401
    assert anonymous.get(preview_path, params={"view": "context"}).status_code == 401
    assert (len(provider.render_calls), len(provider.summary_calls), len(provider.raster_calls)) == calls_before_cloud

    foreign = TestClient(client.app)
    _register(foreign, "wave2a-foreign@example.com")
    assert foreign.get(f"/api/v1/fields/{field['id']}/observations").status_code == 404
    assert foreign.get(f"/api/v1/fields/{field['id']}/observations/{observation_ids[0]}/ndvi-raster").status_code == 404
    assert foreign.get(preview_path, params={"view": "context"}).status_code == 404
    assert len(provider.context_calls) == context_calls

    # Reads of stored analysis spend only the read budget, far past the provider budget of 10.
    summary_path = f"/api/v1/fields/{field['id']}/observations/{observation_ids[0]}/ndvi-summary"
    provider_calls = (len(provider.render_calls), len(provider.summary_calls), len(provider.raster_calls))
    for _ in range(client.app.state.settings.rate_limit_satellite_field + 5):
        assert client.get(summary_path).status_code == 200
        assert client.get(f"/api/v1/fields/{field['id']}/change", params=params).status_code == 200
    assert (len(provider.render_calls), len(provider.summary_calls), len(provider.raster_calls)) == provider_calls
    real_limiter = client.app.state.rate_limiter
    tracking = TrackingLimiter()
    client.app.state.rate_limiter = tracking
    assert client.get(summary_path).status_code == 200
    assert client.get(f"/api/v1/fields/{field['id']}/observations/{observation_ids[0]}/ndvi-raster").status_code == 200
    assert client.get(f"/api/v1/fields/{field['id']}/change", params=params).status_code == 200
    assert tracking.calls == [("satellite-read-subject", "satellite-read-field")] * 3
    # A cache miss spends the read budget and then the provider budget before computing.
    with _connect() as conn:
        conn.execute(
            "DELETE FROM field_observation_analyses WHERE observation_id = %s", (observation_ids[0],)
        )
    tracking.calls.clear()
    assert client.get(summary_path).status_code == 200
    assert tracking.calls == [
        ("satellite-read-subject", "satellite-read-field"),
        ("satellite-subject", "satellite-field"),
    ]
    assert len(provider.summary_calls) > provider_calls[1]
    rejecting = TrackingLimiter(reject=True)
    client.app.state.rate_limiter = rejecting
    assert client.get(summary_path).status_code == 429
    assert rejecting.calls == [("satellite-read-subject", "satellite-read-field")]
    client.app.state.rate_limiter = real_limiter

    # Synthetic demo rows keep their cached measurements but never receive farmer guidance.
    with _connect() as conn:
        conn.execute(
            "UPDATE field_acquisitions SET provider = 'agriscope-demo' WHERE id = %s",
            (observation_ids[1],),
        )
    synthetic_summary = client.get(f"/api/v1/fields/{field['id']}/observations/{observation_ids[1]}/ndvi-summary")
    assert synthetic_summary.status_code == 200, synthetic_summary.text
    assert synthetic_summary.json()["ndvi_mean"] == 0.62
    assert synthetic_summary.json()["guidance"] is None
    real_summary = client.get(f"/api/v1/fields/{field['id']}/observations/{observation_ids[0]}/ndvi-summary")
    assert real_summary.json()["guidance"]["code"] == "HIGH"
    synthetic_change = client.get(f"/api/v1/fields/{field['id']}/change", params=params)
    assert synthetic_change.status_code == 200, synthetic_change.text
    assert synthetic_change.json()["guidance"] is None
    synthetic_overview = client.get(f"/api/v1/farms/{farm['id']}/inspection-overview")
    assert synthetic_overview.status_code == 200, synthetic_overview.text
    overview_item = next(item for item in synthetic_overview.json() if item["field_id"] == field["id"])
    assert overview_item["level_guidance"] is None
    assert overview_item["change_guidance"] is None


def test_concurrent_cold_cache_analysis_computes_provider_products_once(client: TestClient):
    registered = _register(client, "single-flight-owner@example.com")
    farm = _create_farm(client, registered["organization"]["id"])
    field = _create_field(client, farm["id"], "SINGLE-FLIGHT")
    acquired_at = datetime(2026, 8, 20, 3, tzinfo=UTC)
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO field_acquisitions
                  (field_id, organization_id, provider, collection, provider_item_id,
                   acquired_at, cloud_cover_percent, search_status, searched_at, provider_metadata)
                VALUES (%s,%s,%s,%s,'SINGLE_FLIGHT_ITEM',%s,5,'available',now(),%s::jsonb)
                RETURNING id
                """,
                (
                    field["id"],
                    field["organization_id"],
                    CDSE_STAC_PROVIDER,
                    SENTINEL_2_L2A_COLLECTION,
                    acquired_at,
                    json.dumps({"geometry_hash": geometry_fingerprint(field["geometry"])}),
                ),
            )
            observation_id = str(cur.fetchone()[0])

    provider = SingleFlightProcessProvider()
    client.app.state.cdse_process_provider = provider
    access_token = client.cookies["agriscope_access"]

    def request_summary() -> int:
        worker = TestClient(client.app)
        worker.cookies.set("agriscope_access", access_token, path="/")
        return worker.get(
            f"/api/v1/fields/{field['id']}/observations/{observation_id}/ndvi-summary"
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        first = executor.submit(request_summary)
        assert provider.summary_started.wait(timeout=5)
        second = executor.submit(request_summary)
        provider.release_summary.set()
        statuses = sorted((first.result(timeout=10), second.result(timeout=10)))

    assert statuses == [200, 200]
    assert len(provider.summary_calls) == 1
    assert len(provider.raster_calls) == 1


def test_concurrent_legacy_ndvi_summary_computes_provider_once(client: TestClient):
    registered = _register(client, "legacy-single-flight-owner@example.com")
    farm = _create_farm(client, registered["organization"]["id"])
    field = _create_field(client, farm["id"], "LEGACY-SINGLE-FLIGHT")
    acquired_at = datetime(2026, 8, 20, 3, tzinfo=UTC)
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO field_acquisitions
                  (field_id, organization_id, provider, collection, provider_item_id,
                   acquired_at, cloud_cover_percent, search_status, searched_at, provider_metadata)
                VALUES (%s,%s,%s,%s,'LEGACY_SINGLE_FLIGHT_ITEM',%s,5,'available',now(),%s::jsonb)
                """,
                (
                    field["id"],
                    field["organization_id"],
                    CDSE_STAC_PROVIDER,
                    SENTINEL_2_L2A_COLLECTION,
                    acquired_at,
                    json.dumps({"geometry_hash": geometry_fingerprint(field["geometry"])}),
                ),
            )

    provider = SingleFlightProcessProvider()
    client.app.state.cdse_process_provider = provider
    access_token = client.cookies["agriscope_access"]

    def request_summary() -> int:
        worker = TestClient(client.app)
        worker.cookies.set("agriscope_access", access_token, path="/")
        return worker.get(
            f"/api/v1/fields/{field['id']}/satellite/ndvi-summary"
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        first = executor.submit(request_summary)
        assert provider.summary_started.wait(timeout=5)
        second = executor.submit(request_summary)
        provider.release_summary.set()
        statuses = sorted((first.result(timeout=10), second.result(timeout=10)))

    assert statuses == [200, 200]
    assert len(provider.summary_calls) == 1


def test_legacy_observation_keeps_preview_but_reports_unverified_analysis(client: TestClient):
    registered = _register(client, "legacy-observation-owner@example.com")
    farm = _create_farm(client, registered["organization"]["id"])
    field = _create_field(client, farm["id"], "LEGACY")
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO field_acquisitions
                  (field_id, organization_id, provider, collection, provider_item_id,
                   acquired_at, cloud_cover_percent, search_status, searched_at, provider_metadata)
                VALUES (%s,%s,%s,%s,'LEGACY_ITEM',%s,5,'available',now(),'{}'::jsonb)
                RETURNING id
                """,
                (field["id"], field["organization_id"], CDSE_STAC_PROVIDER,
                 SENTINEL_2_L2A_COLLECTION, datetime(2026, 8, 20, 3, tzinfo=UTC)),
            )
            observation_id = str(cur.fetchone()[0])

    provider = FakeProcessProvider()
    client.app.state.cdse_process_provider = provider
    history = client.get(f"/api/v1/fields/{field['id']}/observations")
    assert history.status_code == 200
    assert history.json()[0]["imagery_available"] is True
    assert history.json()[0]["analysis_eligible"] is False
    assert history.json()[0]["analysis_ready"] is False
    preview = client.get(f"/api/v1/fields/{field['id']}/observations/{observation_id}/preview")
    assert preview.status_code == 200
    summary = client.get(f"/api/v1/fields/{field['id']}/observations/{observation_id}/ndvi-summary")
    assert summary.status_code == 422
    assert summary.json()["error"]["code"] == "observation_provenance_unavailable"
    assert provider.summary_calls == []


def test_geometry_edit_changes_analysis_identity_without_overwriting_history(client: TestClient):
    registered = _register(client, "geometry-lineage-owner@example.com")
    farm = _create_farm(client, registered["organization"]["id"])
    field = _create_field(client, farm["id"], "LINEAGE")
    original_geometry = field["geometry"]
    original_hash = geometry_fingerprint(original_geometry)
    acquired_at = datetime(2026, 8, 20, 3, tzinfo=UTC)
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO field_acquisitions
                  (field_id, organization_id, provider, collection, provider_item_id,
                   acquired_at, cloud_cover_percent, search_status, searched_at, provider_metadata)
                VALUES (%s,%s,%s,%s,'LINEAGE_ITEM',%s,5,'available',now(),%s::jsonb)
                RETURNING id
                """,
                (
                    field["id"],
                    field["organization_id"],
                    CDSE_STAC_PROVIDER,
                    SENTINEL_2_L2A_COLLECTION,
                    acquired_at,
                    json.dumps({"geometry_hash": original_hash}),
                ),
            )
            observation_id = str(cur.fetchone()[0])

    provider = FakeProcessProvider()
    client.app.state.cdse_process_provider = provider
    first_summary = client.get(
        f"/api/v1/fields/{field['id']}/observations/{observation_id}/ndvi-summary"
    )
    assert first_summary.status_code == 200
    assert len(provider.summary_calls) == 1

    renamed = client.patch(
        f"/api/v1/fields/{field['id']}", json={"name": "LINEAGE RENAMED"}
    )
    assert renamed.status_code == 200
    renamed_history = client.get(f"/api/v1/fields/{field['id']}/observations")
    assert renamed_history.status_code == 200
    renamed_observation = renamed_history.json()[0]
    assert renamed_observation["geometry_hash"] == original_hash
    assert renamed_observation["analysis_eligible"] is True
    assert renamed_observation["analysis_ready"] is True
    reused_summary = client.get(
        f"/api/v1/fields/{field['id']}/observations/{observation_id}/ndvi-summary"
    )
    assert reused_summary.status_code == 200
    assert len(provider.summary_calls) == 1

    moved_geometry = {
        "type": "Polygon",
        "coordinates": [
            [
                [98.9802, 18.7901],
                [98.9812, 18.7901],
                [98.9812, 18.7911],
                [98.9802, 18.7911],
                [98.9802, 18.7901],
            ]
        ],
    }
    moved = client.patch(
        f"/api/v1/fields/{field['id']}",
        json={"geometry": moved_geometry},
    )
    assert moved.status_code == 200
    moved_history = client.get(f"/api/v1/fields/{field['id']}/observations")
    assert moved_history.status_code == 200
    moved_observation = moved_history.json()[0]
    assert moved_observation["geometry_hash"] == original_hash
    assert moved_observation["analysis_eligible"] is False
    assert moved_observation["analysis_ready"] is False
    assert moved_observation["comparison_eligible"] is False
    blocked_summary = client.get(
        f"/api/v1/fields/{field['id']}/observations/{observation_id}/ndvi-summary"
    )
    assert blocked_summary.status_code == 422
    assert blocked_summary.json()["error"]["code"] == "observation_provenance_unavailable"
    assert len(provider.summary_calls) == 1

    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT count(*), array_agg(geometry_hash)
                FROM field_observation_analyses
                WHERE observation_id = %s
                """,
                (observation_id,),
            )
            count, hashes = cur.fetchone()
            assert count == 1
            assert hashes == [original_hash]


class FakeHistoryProvider:
    def __init__(self):
        self.calls = 0
        self.failure = False
        self.truncated = False
        self.empty = False
        self.started = threading.Event()
        self.release = None

    async def search_history(self, geometry, *, start, end, max_pages):
        self.calls += 1
        self.started.set()
        if self.release is not None:
            assert self.release.wait(timeout=5)
        if self.failure:
            raise CdseStacUnavailable("private upstream failure")
        items = tuple(CdseStacItem(
            provider=CDSE_STAC_PROVIDER,
            collection=SENTINEL_2_L2A_COLLECTION,
            item_id=f"HISTORY_{index}",
            acquired_at=datetime(2026, 7, 20 + index, 3, tzinfo=UTC),
            cloud_cover_percent=cloud,
            provider_metadata={"untrusted_secret": "must not persist"},
        ) for index, cloud in enumerate((5.0, 90.0)))
        return CdseStacHistoryResult(
            items=() if self.empty else items,
            searched_at=datetime.now(UTC), page_count=2, truncated=self.truncated,
        )


def _history_fixture(client):
    owner = _register(client, "history-owner@example.com")
    farm = _create_farm(client, owner["organization"]["id"])
    field = _create_field(client, farm["id"])
    provider = FakeHistoryProvider()
    client.app.state.cdse_stac_provider = provider
    return owner, field, provider, f"/api/v1/fields/{field['id']}/observations/backfill"


HISTORY_RANGE = {"start_date": "2026-07-01", "end_date": "2026-07-31"}


def test_history_atomic_receipt_replay_and_original_geometry_lineage(client):
    _owner, field, provider, url = _history_fixture(client)
    result = client.post(url, json=HISTORY_RANGE)
    assert result.status_code == 200, result.text
    receipt = result.json()
    assert receipt["status"] == "COMPLETED"
    assert (receipt["catalog_found_count"], receipt["persisted_count"], receipt["rejected_count"]) == (2, 2, 1)
    assert client.get(f"{url}/{receipt['id']}").json() == receipt
    assert client.post(url, json=HISTORY_RANGE).json() == receipt
    assert provider.calls == 1
    history = client.get(f"/api/v1/fields/{field['id']}/observations").json()
    original_hash = geometry_fingerprint(field["geometry"])
    assert len(history) == 2
    assert all(row["geometry_hash"] == original_hash for row in history)
    with _connect() as conn:
        rows = conn.execute("SELECT provider_metadata FROM field_acquisitions").fetchall()
        assert all("untrusted_secret" not in row[0] for row in rows)
    moved = json.loads(json.dumps(field["geometry"]))
    for point in moved["coordinates"][0]:
        point[0] += 0.0002
    assert client.patch(f"/api/v1/fields/{field['id']}", json={"geometry": moved}).status_code == 200
    again = client.post(url, json=HISTORY_RANGE)
    assert again.status_code == 200, again.text
    assert again.json()["id"] != receipt["id"]
    assert again.json()["persisted_count"] == 0
    assert provider.calls == 2
    history = client.get(f"/api/v1/fields/{field['id']}/observations").json()
    assert all(row["geometry_hash"] == original_hash and not row["analysis_eligible"] for row in history)


@pytest.mark.parametrize("failure_kind", ["failure", "truncated"])
def test_history_failure_rolls_back_receipt_and_acquisitions_then_retries(client, failure_kind):
    _owner, _field, provider, url = _history_fixture(client)
    setattr(provider, failure_kind, True)
    response = client.post(url, json=HISTORY_RANGE)
    assert response.status_code == (503 if failure_kind == "failure" else 422)
    assert "private upstream" not in response.text
    with _connect() as conn:
        assert conn.execute("SELECT count(*) FROM field_backfill_receipts").fetchone()[0] == 0
        assert conn.execute("SELECT count(*) FROM field_acquisitions").fetchone()[0] == 0
    setattr(provider, failure_kind, False)
    retried = client.post(url, json=HISTORY_RANGE)
    assert retried.status_code == 200, retried.text
    assert retried.json()["persisted_count"] == 2
    assert provider.calls == 2


def test_history_empty_range_commits_explicit_receipt(client):
    _owner, _field, provider, url = _history_fixture(client)
    provider.empty = True
    response = client.post(url, json=HISTORY_RANGE)
    assert response.status_code == 200, response.text
    assert response.json()["catalog_found_count"] == 0
    assert response.json()["no_history_reason"] == "NO_CATALOG_RESULTS_IN_BOUNDED_RANGE"


def test_history_concurrent_identical_requests_share_one_committed_receipt(client):
    _owner, _field, provider, url = _history_fixture(client)
    provider.release = threading.Event()
    cookies = dict(client.cookies)
    csrf = client.headers["X-CSRF-Token"]

    def discover():
        worker = TestClient(client.app)
        worker.cookies.update(cookies)
        return worker.post(url, json=HISTORY_RANGE, headers={"Origin": APP_ORIGIN, "X-CSRF-Token": csrf})

    with ThreadPoolExecutor(max_workers=2) as executor:
        first = executor.submit(discover)
        assert provider.started.wait(timeout=5)
        second = executor.submit(discover)
        provider.release.set()
        responses = [first.result(timeout=10), second.result(timeout=10)]
    assert [response.status_code for response in responses] == [200, 200]
    assert responses[0].json() == responses[1].json()
    assert provider.calls == 1
    with _connect() as conn:
        assert conn.execute("SELECT count(*) FROM field_backfill_receipts").fetchone()[0] == 1
        assert conn.execute("SELECT count(*) FROM field_acquisitions").fetchone()[0] == 2


def test_history_authorization_denies_provider_work_and_hides_receipts(client):
    owner, field, provider, url = _history_fixture(client)
    receipt = client.post(url, json=HISTORY_RANGE).json()
    provider.calls = 0
    stranger = TestClient(client.app)
    other = _register(stranger, "history-stranger@example.com")
    assert stranger.post(url, json=HISTORY_RANGE).status_code == 404
    assert stranger.get(f"{url}/{receipt['id']}").status_code == 404
    with _connect() as conn:
        conn.execute("INSERT INTO memberships (organization_id,user_id,role,status,joined_at) VALUES (%s,%s,'field_manager','active',now())", (owner["organization"]["id"], other["user"]["id"]))
    assert stranger.post(url, json=HISTORY_RANGE).status_code == 404
    assert stranger.get(f"{url}/{receipt['id']}").status_code == 404
    with _connect() as conn:
        conn.execute("UPDATE memberships SET role='viewer' WHERE organization_id=%s AND user_id=%s", (owner["organization"]["id"], owner["user"]["id"]))
    assert client.post(url, json=HISTORY_RANGE).status_code == 403
    assert client.get(f"{url}/{receipt['id']}").status_code == 200
    with _connect() as conn:
        conn.execute("UPDATE memberships SET status='disabled' WHERE organization_id=%s AND user_id=%s", (owner["organization"]["id"], owner["user"]["id"]))
    assert client.post(url, json=HISTORY_RANGE).status_code == 404
    anonymous = TestClient(client.app)
    assert anonymous.post(url, json=HISTORY_RANGE).status_code == 401
    assert provider.calls == 0


def test_history_range_csrf_and_rate_gates_precede_provider(client):
    _owner, _field, provider, url = _history_fixture(client)
    invalid = [
        {}, {"start_date": "2026-07-01"},
        {**HISTORY_RANGE, "unexpected": True},
        {**HISTORY_RANGE, "start_at": "2026-07-01T00:00:00Z"},
        {"start_at": "2026-07-01T00:00:00", "end_at": "2026-07-02T00:00:00Z"},
        {"start_at": "2026-07-02T00:00:00Z", "end_at": "2026-07-01T00:00:00Z"},
        {"start_at": "2024-07-01T00:00:00Z", "end_at": "2026-07-01T00:00:01Z"},
    ]
    for payload in invalid:
        response = client.post(url, json=payload)
        assert response.status_code == 422, response.text
    assert client.post(url, json=HISTORY_RANGE, headers={"X-CSRF-Token": "invalid"}).status_code == 403
    assert provider.calls == 0
    # A failed provider call consumes the same bounded provider budget as success.
    provider.failure = True
    for _ in range(client.app.state.settings.rate_limit_satellite_field):
        assert client.post(url, json=HISTORY_RANGE).status_code == 503
    calls = provider.calls
    assert client.post(url, json=HISTORY_RANGE).status_code == 429
    assert provider.calls == calls


def _cached_overview_analysis(
    conn,
    *,
    field: dict,
    acquired_at: datetime,
    value: float,
    item_id: str,
    geometry_hash: str | None = None,
    valid_mask=None,
    raster_bounds: tuple[float, float, float, float] | None = None,
    lower_corner: float | None = None,
) -> str:
    import numpy as np
    from rasterio.io import MemoryFile
    from rasterio.transform import from_bounds

    ring = field["geometry"]["coordinates"][0]
    west = min(point[0] for point in ring)
    south = min(point[1] for point in ring)
    east = max(point[0] for point in ring)
    north = max(point[1] for point in ring)
    if raster_bounds is not None:
        west, south, east, north = raster_bounds
    transform = from_bounds(west, south, east, north, 4, 4)
    values = np.full((4, 4), value, dtype="float32")
    if lower_corner is not None:
        values[0, 0] = lower_corner
    valid = (
        np.ones((4, 4), dtype="float32")
        if valid_mask is None
        else np.asarray(valid_mask, dtype="float32")
    )
    assert valid.shape == values.shape
    profile = {
        "driver": "GTiff",
        "height": 4,
        "width": 4,
        "count": 2,
        "dtype": "float32",
        "crs": "EPSG:4326",
        "transform": transform,
        "nodata": -9999.0,
    }
    with MemoryFile() as memory:
        with memory.open(**profile) as dataset:
            dataset.write(values, 1)
            dataset.write(valid, 2)
        raster_tiff = memory.read()

    current_hash = geometry_fingerprint(field["geometry"])
    stored_hash = geometry_hash or current_hash
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO field_acquisitions
              (field_id, organization_id, provider, collection, provider_item_id,
               acquired_at, cloud_cover_percent, search_status, searched_at, provider_metadata)
            VALUES (%s,%s,%s,%s,%s,%s,5,'available',now(),%s::jsonb)
            RETURNING id
            """,
            (
                field["id"],
                field["organization_id"],
                CDSE_STAC_PROVIDER,
                SENTINEL_2_L2A_COLLECTION,
                item_id,
                acquired_at,
                json.dumps({"geometry_hash": stored_hash}),
            ),
        )
        observation_id = cur.fetchone()[0]
        valid_count = int((valid > 0.5).sum())
        ratio = valid_count / values.size
        cur.execute(
            """
            INSERT INTO field_observation_analyses
              (observation_id, field_id, organization_id, acquired_at, algorithm_version,
               geometry_hash, ndvi_mean, ndvi_min, ndvi_max, ndvi_stddev, sample_count,
               valid_sample_count, valid_pixel_ratio, raster_tiff, raster_crs,
               raster_bounds, raster_width, raster_height)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,0,%s,%s,%s,%s,'EPSG:4326',%s::jsonb,4,4)
            """,
            (
                observation_id,
                field["id"],
                field["organization_id"],
                acquired_at,
                OBSERVATION_ANALYSIS_VERSION,
                stored_hash,
                value,
                value,
                value,
                values.size,
                valid_count,
                ratio,
                raster_tiff,
                json.dumps([west, south, east, north]),
            ),
        )
    return str(observation_id)


def test_farm_inspection_overview_uses_cached_current_geometry_only(client: TestClient):
    registered = _register(client, "inspection-owner@example.com")
    farm = _create_farm(client, registered["organization"]["id"], "Inspection Farm")
    needs = _create_field(client, farm["id"], "Needs inspection")
    measured = _create_field(client, farm["id"], "Measured increase")
    insufficient = _create_field(client, farm["id"], "Insufficient support")
    first = _create_field(client, farm["id"], "First observation")
    no_analysis = _create_field(client, farm["id"], "No analysis")

    left = [
        [1, 1, 0, 0],
        [1, 1, 0, 0],
        [1, 1, 0, 0],
        [1, 1, 0, 0],
    ]
    right = [
        [0, 0, 1, 1],
        [0, 0, 1, 1],
        [0, 0, 1, 1],
        [0, 0, 1, 1],
    ]
    with _connect() as conn:
        _cached_overview_analysis(
            conn, field=needs, acquired_at=datetime(2026, 8, 12, 3, tzinfo=UTC),
            value=0.70, item_id="OVERVIEW_NEEDS_BEFORE"
        )
        needs_latest = _cached_overview_analysis(
            conn, field=needs, acquired_at=datetime(2026, 8, 22, 3, tzinfo=UTC),
            value=0.40, item_id="OVERVIEW_NEEDS_AFTER"
        )
        _cached_overview_analysis(
            conn, field=measured, acquired_at=datetime(2026, 8, 12, 3, tzinfo=UTC),
            value=0.40, item_id="OVERVIEW_MEASURED_BEFORE"
        )
        measured_latest = _cached_overview_analysis(
            conn, field=measured, acquired_at=datetime(2026, 8, 22, 3, tzinfo=UTC),
            value=0.50, item_id="OVERVIEW_MEASURED_AFTER"
        )
        _cached_overview_analysis(
            conn, field=measured, acquired_at=datetime(2026, 8, 30, 3, tzinfo=UTC),
            value=-0.80, item_id="OVERVIEW_STALE_GEOMETRY", geometry_hash="f" * 64
        )
        _cached_overview_analysis(
            conn, field=insufficient, acquired_at=datetime(2026, 8, 12, 3, tzinfo=UTC),
            value=0.50, item_id="OVERVIEW_SUPPORT_BEFORE", valid_mask=left
        )
        _cached_overview_analysis(
            conn, field=insufficient, acquired_at=datetime(2026, 8, 22, 3, tzinfo=UTC),
            value=0.45, item_id="OVERVIEW_SUPPORT_AFTER", valid_mask=right
        )
        first_latest = _cached_overview_analysis(
            conn, field=first, acquired_at=datetime(2026, 8, 22, 3, tzinfo=UTC),
            value=0.61, item_id="OVERVIEW_FIRST"
        )

    response = client.get(f"/api/v1/farms/{farm['id']}/inspection-overview")
    assert response.status_code == 200, response.text
    overview = response.json()
    assert [item["status"] for item in overview] == [
        "NEEDS_INSPECTION",
        "MEASURED",
        "NOT_ASSESSABLE",
        "FIRST_OBSERVATION",
        "NO_ANALYSIS",
    ]
    by_field = {item["field_id"]: item for item in overview}

    priority = by_field[needs["id"]]
    assert priority["needs_inspection"] is True
    assert priority["latest_observation_id"] == needs_latest
    assert priority["direction"] == "decreased"
    assert priority["ndvi_delta"] == pytest.approx(-0.30, abs=1e-6)
    assert priority["changed_area_rai"] is not None
    assert priority["changed_area_rai"] > 0
    assert priority["change_guidance"]["code"] == "INSPECT"

    measured_item = by_field[measured["id"]]
    assert measured_item["needs_inspection"] is False
    assert measured_item["latest_observation_id"] == measured_latest
    assert measured_item["latest_ndvi_mean"] == pytest.approx(0.50, abs=1e-6)
    assert measured_item["direction"] == "increased"
    assert measured_item["ndvi_delta"] == pytest.approx(0.10, abs=1e-6)
    assert measured_item["changed_area_rai"] == 0
    assert measured_item["level_guidance"]["code"] == "MODERATE"
    assert measured_item["change_guidance"]["code"] == "INCREASED"

    insufficient_item = by_field[insufficient["id"]]
    assert insufficient_item["needs_inspection"] is False
    assert insufficient_item["ndvi_delta"] is None
    assert insufficient_item["changed_area_rai"] is None
    assert insufficient_item["common_support_ratio"] == 0
    assert insufficient_item["change_guidance"]["code"] == "NOT_ASSESSABLE"
    assert insufficient_item["change_guidance"]["tone"] == "insufficient"

    first_item = by_field[first["id"]]
    assert first_item["latest_observation_id"] == first_latest
    assert first_item["previous_observation_id"] is None
    assert first_item["change_guidance"] is None
    assert by_field[no_analysis["id"]]["latest_observation_id"] is None
    assert by_field[no_analysis["id"]]["level_guidance"] is None
    assert by_field[no_analysis["id"]]["change_guidance"] is None

    foreign = TestClient(client.app)
    other = _register(foreign, "inspection-foreign@example.com")
    assert foreign.get(f"/api/v1/farms/{farm['id']}/inspection-overview").status_code == 404
    with _connect() as conn:
        conn.execute(
            "INSERT INTO memberships (organization_id,user_id,role,status,joined_at) "
            "VALUES (%s,%s,'field_manager','active',now())",
            (registered["organization"]["id"], other["user"]["id"]),
        )
    assert foreign.get(f"/api/v1/farms/{farm['id']}/inspection-overview").status_code == 404

    with _connect() as conn:
        conn.execute("UPDATE farms SET status='disabled' WHERE id=%s", (farm["id"],))
    assert client.get(f"/api/v1/farms/{farm['id']}/inspection-overview").status_code == 404


def test_overview_asks_for_a_visit_only_when_the_drop_is_large_enough(client: TestClient):
    registered = _register(client, "inspection-extent@example.com")
    farm = _create_farm(client, registered["organization"]["id"], "Extent Farm")
    field = _create_field(client, farm["id"], "One corner")
    with _connect() as conn:
        for day, corner in ((12, None), (22, 0.40)):
            _cached_overview_analysis(
                conn, field=field, acquired_at=datetime(2026, 8, day, 3, tzinfo=UTC),
                value=0.60, lower_corner=corner, item_id=f"EXTENT_{day}"
            )
        # One cell in sixteen: under 5% only once the field is larger than the raster's own size.
        conn.execute("UPDATE fields SET area_sqm = area_sqm * 2 WHERE id = %s", (field["id"],))
    item = _overview_item(client, field)
    assert item["changed_area_rai"] > 0
    assert (item["status"], item["needs_inspection"]) == ("MEASURED", False)
    assert item["change_guidance"]["code"] == "STABLE"


@pytest.mark.parametrize(
    ("third", "status", "compared_with_first"),
    [(None, "AWAITING_CONFIRMATION", True), (0.12, "NEEDS_INSPECTION", True), (0.69, "MEASURED", True)],
)
def test_a_sudden_whole_field_drop_waits_for_the_next_image(
    client: TestClient, third: float | None, status: str, compared_with_first: bool
):
    registered = _register(client, f"inspection-sudden-{status.lower()}@example.com")
    farm = _create_farm(client, registered["organization"]["id"], "Sudden Farm")
    field = _create_field(client, farm["id"], "Sudden drop")
    with _connect() as conn:
        first = _cached_overview_analysis(
            conn, field=field, acquired_at=datetime(2026, 8, 12, 3, tzinfo=UTC),
            value=0.70, item_id="SUDDEN_1"
        )
        latest = _cached_overview_analysis(
            conn, field=field, acquired_at=datetime(2026, 8, 17, 3, tzinfo=UTC),
            value=0.10, item_id="SUDDEN_2"
        )
        if third is not None:
            latest = _cached_overview_analysis(
                conn, field=field, acquired_at=datetime(2026, 8, 22, 3, tzinfo=UTC),
                value=third, item_id="SUDDEN_3"
            )
    item = _overview_item(client, field)
    assert (item["status"], item["needs_inspection"]) == (status, status == "NEEDS_INSPECTION")
    assert item["latest_observation_id"] == latest
    # A confirming image is read against the greenness before the drop, not against the drop itself.
    assert (item["previous_observation_id"] == first) is compared_with_first


HALF_LEFT = [[1, 1, 0, 0]] * 4
HALF_RIGHT = [[0, 0, 1, 1]] * 4


@pytest.mark.parametrize(
    ("later", "status", "answered_by"),
    [
        # Still as low, a little lower, or lower again: the same request stays up.
        ([(0.50, None)], "NEEDS_INSPECTION", 1),
        ([(0.50, None)] * 6, "NEEDS_INSPECTION", 6),
        ([(0.50, None), (0.10, None)], "NEEDS_INSPECTION", 2),
        # Back near the greenness before the drop, and steady after that.
        ([(0.66, None)], "MEASURED", 1),
        ([(0.66, None), (0.62, None)], "MEASURED", 2),
        # Images that cannot be compared with each other do not take the request back.
        ([(0.50, HALF_LEFT), (0.50, [[0, 0, 0, 1]] * 4)], "NEEDS_INSPECTION", 1),
    ],
)
def test_a_drop_stays_until_the_field_recovers(client: TestClient, later, status, answered_by):
    _, field, before, _ = _flagged_field(client, f"hold-{abs(hash(str(later)))}@example.com")
    ids = []
    with _connect() as conn:
        for index, (value, mask) in enumerate(later):
            ids.append(_cached_overview_analysis(
                conn, field=field, acquired_at=datetime(2026, 9, 1 + index * 3, 3, tzinfo=UTC),
                value=value, item_id=f"HOLD_{index}", valid_mask=mask
            ))
    item = _overview_item(client, field)
    assert (item["status"], item["needs_inspection"]) == (status, status == "NEEDS_INSPECTION")
    assert item["latest_observation_id"] == ids[answered_by - 1]
    if status == "NEEDS_INSPECTION":
        assert item["previous_observation_id"] == before
        assert client.post(_visit_path(field, ids[answered_by - 1])).status_code == 200


@pytest.mark.parametrize(
    ("images", "compared_with"),
    [
        # A poor image between the green one and the loss does not hide the loss.
        ([(0.70, None), (0.70, [[0, 0, 0, 1]] * 4), (0.50, HALF_LEFT), (0.50, None)], 0),
        # A poor first image does not block the good ones after it.
        ([(0.70, [[0, 0, 0, 1]] * 4), (0.70, HALF_LEFT), (0.50, None)], 1),
    ],
)
def test_a_poor_image_does_not_hide_a_drop(client: TestClient, images, compared_with):
    registered = _register(client, f"poor-image-{compared_with}@example.com")
    farm = _create_farm(client, registered["organization"]["id"], "Poor Farm")
    field = _create_field(client, farm["id"], "Poor image")
    with _connect() as conn:
        ids = [
            _cached_overview_analysis(
                conn, field=field, acquired_at=datetime(2026, 8, 7 + index * 5, 3, tzinfo=UTC),
                value=value, item_id=f"POOR_{index}", valid_mask=mask
            )
            for index, (value, mask) in enumerate(images)
        ]
    item = _overview_item(client, field)
    assert item["status"] == "NEEDS_INSPECTION"
    assert (item["previous_observation_id"], item["latest_observation_id"]) == (ids[compared_with], ids[-1])


def test_a_confirmed_sudden_drop_stays_on_the_fourth_image(client: TestClient):
    registered = _register(client, "hold-sudden@example.com")
    farm = _create_farm(client, registered["organization"]["id"], "Sudden Farm")
    field = _create_field(client, farm["id"], "Sudden drop")
    with _connect() as conn:
        ids = [
            _cached_overview_analysis(
                conn, field=field, acquired_at=datetime(2026, 8, 7 + index * 5, 3, tzinfo=UTC),
                value=value, item_id=f"FOURTH_{index}"
            )
            for index, value in enumerate((0.70, 0.10, 0.10, 0.10))
        ]
    item = _overview_item(client, field)
    assert item["status"] == "NEEDS_INSPECTION"
    assert (item["previous_observation_id"], item["latest_observation_id"]) == (ids[0], ids[3])


def test_a_visit_ends_the_request_and_only_a_further_drop_asks_again(client: TestClient):
    _, field, _, latest = _flagged_field(client, "hold-visited@example.com")
    assert client.post(_visit_path(field, latest)).status_code == 200
    with _connect() as conn:
        same = _cached_overview_analysis(
            conn, field=field, acquired_at=datetime(2026, 9, 1, 3, tzinfo=UTC), value=0.50, item_id="AFTER_SAME"
        )
    item = _overview_item(client, field)
    assert (item["status"], item["previous_observation_id"]) == ("MEASURED", latest)
    with _connect() as conn:
        _cached_overview_analysis(
            conn, field=field, acquired_at=datetime(2026, 9, 6, 3, tzinfo=UTC), value=0.30, item_id="AFTER_LOWER"
        )
    item = _overview_item(client, field)
    assert (item["status"], item["previous_observation_id"]) == ("NEEDS_INSPECTION", same)
    assert item["visited_at"] is None


def _visit_path(field: dict, observation_id: str) -> str:
    return f"/api/v1/fields/{field['id']}/observations/{observation_id}/visit"


def _overview_item(client: TestClient, field: dict) -> dict:
    response = client.get(f"/api/v1/farms/{field['farm_id']}/inspection-overview")
    assert response.status_code == 200, response.text
    return next(item for item in response.json() if item["field_id"] == field["id"])


def _flagged_field(client: TestClient, email: str) -> tuple[dict, dict, str, str]:
    registered = _register(client, email)
    farm = _create_farm(client, registered["organization"]["id"], "Visit Farm")
    field = _create_field(client, farm["id"], "Visit field")
    with _connect() as conn:
        before = _cached_overview_analysis(
            conn, field=field, acquired_at=datetime(2026, 8, 12, 3, tzinfo=UTC),
            value=0.70, item_id="VISIT_BEFORE"
        )
        latest = _cached_overview_analysis(
            conn, field=field, acquired_at=datetime(2026, 8, 22, 3, tzinfo=UTC),
            value=0.50, item_id="VISIT_LATEST"
        )
    return registered, field, before, latest


def test_visit_mark_keeps_evidence_and_ends_with_a_newer_drop(client: TestClient):
    _, field, before, latest = _flagged_field(client, "visit-owner@example.com")
    flagged = _overview_item(client, field)
    assert flagged["status"] == "NEEDS_INSPECTION"
    assert flagged["visited_at"] is None

    # Only the image the field is flagged for now can be marked.
    for wrong in (before, "00000000-0000-0000-0000-000000000000"):
        refused = client.post(_visit_path(field, wrong))
        assert refused.status_code == 409
        assert refused.json()["error"]["code"] == "visit_not_current"

    marked = client.post(_visit_path(field, latest))
    assert marked.status_code == 200, marked.text
    assert marked.json()["observation_id"] == latest
    repeated = client.post(_visit_path(field, latest))
    assert repeated.json() == marked.json()
    assert _count("SELECT count(*) FROM field_visits") == 1

    # The satellite evidence is untouched: visited never reads as measured-and-fine.
    visited = _overview_item(client, field)
    assert visited.pop("visited_at") == marked.json()["visited_at"]
    assert visited == {key: value for key, value in flagged.items() if key != "visited_at"}

    # An older image that arrives late does not undo a visit made after the latest one.
    with _connect() as conn:
        _cached_overview_analysis(
            conn, field=field, acquired_at=datetime(2026, 8, 17, 3, tzinfo=UTC),
            value=0.72, item_id="VISIT_LATE_OLDER"
        )
    assert _overview_item(client, field)["visited_at"] is not None

    with _connect() as conn:
        newer = _cached_overview_analysis(
            conn, field=field, acquired_at=datetime(2026, 9, 1, 3, tzinfo=UTC),
            value=0.30, item_id="VISIT_NEWER_DROP"
        )
    again = _overview_item(client, field)
    assert again["latest_observation_id"] == newer
    assert again["status"] == "NEEDS_INSPECTION"
    assert again["visited_at"] is None
    assert client.post(_visit_path(field, latest)).status_code == 409


def test_visit_mark_can_be_taken_back_and_is_bound_to_the_boundary(client: TestClient):
    _, field, _, latest = _flagged_field(client, "visit-undo@example.com")
    path = _visit_path(field, latest)
    assert client.delete(path).status_code == 204
    assert client.post(path).status_code == 200
    assert client.delete(path).status_code == 204
    assert _overview_item(client, field)["visited_at"] is None

    assert client.post(path).status_code == 200
    with _connect() as conn:
        conn.execute("UPDATE field_visits SET geometry_hash = %s", ("f" * 64,))
    assert _overview_item(client, field)["visited_at"] is None


def test_visit_mark_refuses_fields_without_a_measured_drop(client: TestClient):
    registered = _register(client, "visit-unflagged@example.com")
    farm = _create_farm(client, registered["organization"]["id"], "Unflagged Farm")
    rising = _create_field(client, farm["id"], "Rising")
    first = _create_field(client, farm["id"], "First")
    with _connect() as conn:
        _cached_overview_analysis(
            conn, field=rising, acquired_at=datetime(2026, 8, 12, 3, tzinfo=UTC),
            value=0.40, item_id="VISIT_RISING_BEFORE"
        )
        rising_latest = _cached_overview_analysis(
            conn, field=rising, acquired_at=datetime(2026, 8, 22, 3, tzinfo=UTC),
            value=0.50, item_id="VISIT_RISING_LATEST"
        )
        first_latest = _cached_overview_analysis(
            conn, field=first, acquired_at=datetime(2026, 8, 22, 3, tzinfo=UTC),
            value=0.50, item_id="VISIT_FIRST"
        )
    assert client.post(_visit_path(rising, rising_latest)).status_code == 409
    assert client.post(_visit_path(first, first_latest)).status_code == 409
    assert _count("SELECT count(*) FROM field_visits") == 0


def test_visit_mark_enforces_tenant_role_and_csrf(client: TestClient):
    registered, field, _, latest = _flagged_field(client, "visit-tenant@example.com")
    path = _visit_path(field, latest)
    foreign = TestClient(client.app)
    assert foreign.post(path).status_code == 401
    other = _register(foreign, "visit-foreign@example.com")
    assert foreign.post(path).status_code == 404
    assert foreign.delete(path).status_code == 404

    # A colleague who does not own the farm still cannot see it; a viewer who owns it cannot mark.
    with _connect() as conn:
        conn.execute(
            "INSERT INTO memberships (organization_id,user_id,role,status,joined_at) "
            "VALUES (%s,%s,'field_manager','active',now())",
            (registered["organization"]["id"], other["user"]["id"]),
        )
    assert foreign.post(path).status_code == 404
    with _connect() as conn:
        conn.execute("UPDATE farms SET owner_user_id=%s WHERE id=%s", (other["user"]["id"], field["farm_id"]))
        conn.execute("UPDATE memberships SET role='viewer' WHERE user_id=%s", (other["user"]["id"],))
    assert foreign.post(path).status_code == 403
    assert foreign.delete(path).status_code == 403

    token = client.headers.pop("X-CSRF-Token")
    assert client.post(path).status_code == 403
    client.headers["X-CSRF-Token"] = token
    assert _count("SELECT count(*) FROM field_visits") == 0

    with _connect() as conn:
        with pytest.raises(psycopg.errors.ForeignKeyViolation):
            conn.execute(
                "INSERT INTO field_visits (observation_id,geometry_hash,field_id,organization_id) "
                "VALUES (%s,%s,%s,%s)",
                (latest, "a" * 64, field["id"], other["organization"]["id"]),
            )


def test_readiness_returns_503_and_masks_database_failure(client: TestClient, monkeypatch):
    async def broken_database_check(_engine):
        raise RuntimeError("postgres password=should-never-leak")

    monkeypatch.setattr(health_api, "check_database", broken_database_check)
    anonymous = TestClient(client.app)

    live = anonymous.get("/health/live")
    assert live.status_code == 200
    assert live.json() == {"status": "live"}

    ready = anonymous.get("/health/ready")
    assert ready.status_code == 503
    assert ready.json()["error"]["code"] == "not_ready"
    assert ready.json()["error"]["message"] == "Service is not ready"
    assert "password" not in ready.text
    assert "postgres" not in ready.text

    dependencies = anonymous.get("/health/dependencies")
    assert dependencies.status_code == 200
    assert dependencies.json()["database"] == "unavailable"
    assert "password" not in dependencies.text


def test_farm_inspection_overview_uses_distinct_acquisition_times(client: TestClient):
    registered = _register(client, "inspection-distinct-time@example.com")
    farm = _create_farm(client, registered["organization"]["id"], "Distinct Time Farm")
    field = _create_field(client, farm["id"], "Same timestamp")

    acquired_at = datetime(2026, 8, 22, 3, tzinfo=UTC)
    with _connect() as conn:
        _cached_overview_analysis(
            conn,
            field=field,
            acquired_at=acquired_at,
            value=0.60,
            item_id="OVERVIEW_SAME_TIME_A",
        )
        _cached_overview_analysis(
            conn,
            field=field,
            acquired_at=acquired_at,
            value=0.20,
            item_id="OVERVIEW_SAME_TIME_B",
        )

    response = client.get(f"/api/v1/farms/{farm['id']}/inspection-overview")
    assert response.status_code == 200, response.text
    assert len(response.json()) == 1
    item = response.json()[0]
    assert item["field_id"] == field["id"]
    assert item["status"] == "FIRST_OBSERVATION"
    assert item["needs_inspection"] is False
    assert item["previous_observation_id"] is None
    assert item["previous_acquired_at"] is None
    assert item["ndvi_delta"] is None
    assert item["changed_area_rai"] is None
    assert datetime.fromisoformat(item["latest_acquired_at"]) == acquired_at


def test_farm_inspection_overview_isolates_incompatible_field_rasters(client: TestClient):
    registered = _register(client, "inspection-isolation@example.com")
    farm = _create_farm(client, registered["organization"]["id"], "Isolation Farm")
    valid = _create_field(client, farm["id"], "Valid comparison")
    incompatible = _create_field(client, farm["id"], "Incompatible comparison")

    with _connect() as conn:
        _cached_overview_analysis(
            conn,
            field=valid,
            acquired_at=datetime(2026, 8, 12, 3, tzinfo=UTC),
            value=0.70,
            item_id="OVERVIEW_ISOLATION_VALID_BEFORE",
        )
        _cached_overview_analysis(
            conn,
            field=valid,
            acquired_at=datetime(2026, 8, 22, 3, tzinfo=UTC),
            value=0.40,
            item_id="OVERVIEW_ISOLATION_VALID_AFTER",
        )

        _cached_overview_analysis(
            conn,
            field=incompatible,
            acquired_at=datetime(2026, 8, 12, 3, tzinfo=UTC),
            value=0.55,
            item_id="OVERVIEW_ISOLATION_BAD_BEFORE",
        )
        ring = incompatible["geometry"]["coordinates"][0]
        west = min(point[0] for point in ring)
        south = min(point[1] for point in ring)
        east = max(point[0] for point in ring)
        north = max(point[1] for point in ring)
        _cached_overview_analysis(
            conn,
            field=incompatible,
            acquired_at=datetime(2026, 8, 22, 3, tzinfo=UTC),
            value=0.35,
            item_id="OVERVIEW_ISOLATION_BAD_AFTER",
            raster_bounds=(west + 0.0001, south, east + 0.0001, north),
        )

    response = client.get(f"/api/v1/farms/{farm['id']}/inspection-overview")
    assert response.status_code == 200, response.text
    by_field = {item["field_id"]: item for item in response.json()}

    assert by_field[valid["id"]]["status"] == "NEEDS_INSPECTION"
    assert by_field[valid["id"]]["needs_inspection"] is True
    assert by_field[valid["id"]]["changed_area_rai"] > 0

    isolated = by_field[incompatible["id"]]
    assert isolated["status"] == "NOT_ASSESSABLE"
    assert isolated["needs_inspection"] is False
    assert isolated["ndvi_delta"] is None
    assert isolated["changed_area_rai"] is None
    assert isolated["common_support_ratio"] is None


def test_demo_seed_refuses_production_environment():
    env = os.environ.copy()
    env["APP_ENV"] = "production"
    result = subprocess.run(
        [sys.executable, "scripts/demo_seed.py", "--quiet"],
        cwd=REPOSITORY_ROOT,
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert result.returncode != 0
    assert "Refusing to seed demo data" in result.stderr


def test_demo_seed_defaults_to_the_real_mae_hia_sample(client: TestClient):
    env = os.environ.copy()
    env["APP_ENV"] = "test"
    for _ in range(2):
        result = subprocess.run(
            [sys.executable, "scripts/demo_seed.py", "--quiet"],
            cwd=REPOSITORY_ROOT,
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
        assert result.returncode == 0, result.stderr

    _prime_csrf(client)
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "demo@agriscope.local", "password": "DemoPass12345"},
    )
    assert login.status_code == 204, login.text
    farms = client.get("/api/v1/farms").json()
    assert [farm["name"] for farm in farms] == ["พื้นที่สาธิตแม่เหียะ · Sentinel-2 จริง"]
    (item,) = client.get(f"/api/v1/farms/{farms[0]['id']}/inspection-overview").json()
    assert item["status"] == "MEASURED"
    assert item["changed_area_rai"] == 0
    # Computed from the archived pixels on the live pipeline's grid.
    assert item["previous_ndvi_mean"] == pytest.approx(0.560763, abs=1e-5)
    assert item["latest_ndvi_mean"] == pytest.approx(0.577832, abs=1e-5)
    history = client.get(f"/api/v1/fields/{item['field_id']}/observations").json()
    assert [entry["acquired_at"][:10] for entry in history] == ["2025-02-12", "2025-02-02"]
    assert {entry["source"] for entry in history} == {"Sentinel-2 · เก็บไว้ล่วงหน้า"}


def test_demo_seed_upgrades_a_database_with_an_older_outline_or_a_found_scene(client: TestClient):
    env = os.environ.copy()
    env["APP_ENV"] = "test"
    seed = [sys.executable, "scripts/demo_seed.py", "--quiet"]
    options = {"cwd": REPOSITORY_ROOT, "env": env, "capture_output": True, "timeout": 60, "check": True}

    def sample():
        (farm,) = client.get("/api/v1/farms").json()
        (item,) = client.get(f"/api/v1/farms/{farm['id']}/inspection-overview").json()
        assert item["status"] == "MEASURED"
        assert item["latest_ndvi_mean"] == pytest.approx(0.577832, abs=1e-5)
        history = client.get(f"/api/v1/fields/{item['field_id']}/observations").json()
        assert len(history) == 2
        for entry in history:
            assert entry["analysis_eligible"] and entry["analysis_ready"]
            assert entry["source"] == "Sentinel-2 · เก็บไว้ล่วงหน้า"
            assert entry["imagery_available"] is False
        return item["field_id"]

    subprocess.run(seed, **options)
    _prime_csrf(client)
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "demo@agriscope.local", "password": "DemoPass12345"},
    )
    assert login.status_code == 204, login.text
    first = sample()

    # A history search found the scenes first: same outline, not yet labelled as cached.
    with _connect() as conn:
        conn.execute(
            "UPDATE field_acquisitions SET provider_metadata = "
            "jsonb_build_object('geometry_hash', provider_metadata->>'geometry_hash')"
        )
    subprocess.run(seed, **options)
    assert sample() == first

    # The same two scenes are stored for an older outline of the demo field.
    with _connect() as conn:
        conn.execute(
            """
            UPDATE fields SET geometry = ST_GeomFromText(
              'POLYGON((98.9268 18.7648, 98.928 18.7648, 98.928 18.7659, 98.9268 18.7659, 98.9268 18.7648))', 4326)
            """
        )
        conn.execute(
            "UPDATE field_acquisitions SET provider_metadata = "
            "provider_metadata || '{\"geometry_hash\": \"older\"}'::jsonb"
        )
        conn.execute("UPDATE field_observation_analyses SET geometry_hash = repeat('0', 64)")
    subprocess.run(seed, **options)
    second = sample()
    assert second != first
    subprocess.run(seed, **options)
    assert sample() == second
    with _connect() as conn:
        assert conn.execute(
            "SELECT status FROM fields WHERE id = %s", (first,)
        ).fetchone() == ("deleted",)
        assert conn.execute(
            "SELECT count(*) FROM field_acquisitions WHERE field_id = %s", (first,)
        ).fetchone() == (2,)


def test_earlier_synthetic_demo_farm_leaves_the_list_but_keeps_its_rows(client: TestClient):
    env = os.environ.copy()
    env["APP_ENV"] = "test"
    seed = [sys.executable, "scripts/demo_seed.py", "--quiet"]
    options = {"cwd": REPOSITORY_ROOT, "env": env, "capture_output": True, "timeout": 60, "check": True}
    subprocess.run(seed, **options)
    name = "สวนสาธิตเชียงใหม่ · ข้อมูลจำลอง"
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO organizations (name, slug, status, default_locale, default_timezone)
            VALUES ('Other', 'other', 'active', 'th', 'Asia/Bangkok')
            """
        )
        conn.execute(
            """
            INSERT INTO memberships (organization_id, user_id, role, status, joined_at)
            SELECT organization.id, owner.id, 'organization_owner', 'active', now()
            FROM organizations organization, users owner
            WHERE organization.slug='other' AND owner.email='demo@agriscope.local'
            """
        )
        conn.execute(
            """
            INSERT INTO farms (organization_id, owner_user_id, name, province, status)
            SELECT organization.id, owner.id, farm.name, 'เชียงใหม่', 'active'
            FROM organizations organization, users owner,
                 (VALUES (%s), ('ฟาร์มที่ผู้ใช้สร้างเอง')) AS farm(name)
            WHERE owner.email='demo@agriscope.local'
            """,
            (name,),
        )
    subprocess.run(seed, **options)
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT organization.slug, farm.name, farm.status
            FROM farms farm JOIN organizations organization ON organization.id=farm.organization_id
            """
        ).fetchall()
    assert set(rows) == {
        ("agriscope-demo", "พื้นที่สาธิตแม่เหียะ · Sentinel-2 จริง", "active"),
        ("agriscope-demo", "ฟาร์มที่ผู้ใช้สร้างเอง", "active"),
        ("agriscope-demo", name, "deleted"),
        ("other", "ฟาร์มที่ผู้ใช้สร้างเอง", "active"),
        ("other", name, "active"),
    }


def test_stored_synthetic_observation_never_offers_an_image(client: TestClient):
    env = os.environ.copy()
    env["APP_ENV"] = "test"
    subprocess.run(
        [sys.executable, "scripts/demo_seed.py", "--quiet"],
        cwd=REPOSITORY_ROOT, env=env, capture_output=True, timeout=60, check=True,
    )
    with _connect() as conn:
        field_id, observation_id = conn.execute(
            """
            INSERT INTO field_acquisitions (
              field_id, organization_id, provider, collection, provider_item_id,
              acquired_at, cloud_cover_percent, search_status, searched_at, provider_metadata
            )
            SELECT id, organization_id, 'agriscope-demo', 'demo', 'demo-1',
                   '2026-09-20T03:00:00Z', 10, 'available', now(), '{"demo": true}'::jsonb
            FROM fields
            RETURNING field_id, id
            """
        ).fetchone()
    _prime_csrf(client)
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "demo@agriscope.local", "password": "DemoPass12345"},
    )
    assert login.status_code == 204, login.text
    latest = client.get(f"/api/v1/fields/{field_id}/observations").json()[0]
    assert latest["source"] == "ข้อมูลสาธิต"
    assert latest["imagery_available"] is False
    for path, code in (
        ("satellite/preview", "demo_preview_unavailable"),
        ("satellite/ndvi-summary", "demo_cached_analysis_only"),
        (f"observations/{observation_id}/preview", "demo_preview_unavailable"),
    ):
        response = client.get(f"/api/v1/fields/{field_id}/{path}")
        assert response.status_code == 422, response.text
        assert response.json()["error"]["code"] == code


def test_real_demo_prefetch_refuses_production_and_missing_credentials():
    env = os.environ.copy()
    env["DATABASE_URL"] = os.environ["DATABASE_URL"]
    env["APP_ENV"] = "production"
    env["CDSE_CLIENT_ID"] = ""
    env["CDSE_CLIENT_SECRET"] = ""

    production = subprocess.run(
        [sys.executable, "scripts/demo_prefetch_real.py"],
        cwd=REPOSITORY_ROOT,
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert production.returncode != 0
    assert "Refusing real demo prefetch" in production.stderr

    env["APP_ENV"] = "test"
    missing_credentials = subprocess.run(
        [sys.executable, "scripts/demo_prefetch_real.py"],
        cwd=REPOSITORY_ROOT,
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert missing_credentials.returncode != 0
    assert "CDSE_CLIENT_ID and CDSE_CLIENT_SECRET are required" in missing_credentials.stderr


def test_real_cached_demo_reuses_real_sentinel_analysis_without_provider_calls(
    client: TestClient,
):
    registered = _register(client, "real-cache-demo@example.com")
    farm = _create_farm(client, registered["organization"]["id"], "Real Cached Demo")
    field = _create_field(
        client,
        farm["id"],
        "หน้าต่างวิเคราะห์ · ไม่ใช่ขอบเขตกรรมสิทธิ์",
    )

    with _connect() as conn:
        before_id = _cached_overview_analysis(
            conn,
            field=field,
            acquired_at=datetime(2026, 9, 10, 3, tzinfo=UTC),
            value=0.66,
            item_id="REAL_CACHE_BEFORE",
        )
        after_id = _cached_overview_analysis(
            conn,
            field=field,
            acquired_at=datetime(2026, 9, 20, 3, tzinfo=UTC),
            value=0.43,
            item_id="REAL_CACHE_AFTER",
        )
        metadata = json.dumps(
            {
                "demo_cached_real": True,
                "demo_privacy_note": (
                    "analysis window only; not a cadastral boundary or ownership claim"
                ),
            }
        )
        conn.execute(
            """
            UPDATE field_acquisitions
            SET provider_metadata = provider_metadata || %s::jsonb
            WHERE id IN (%s, %s)
            """,
            (metadata, before_id, after_id),
        )

    latest = client.get(f"/api/v1/fields/{field['id']}/satellite/latest")
    assert latest.status_code == 200, latest.text
    assert latest.json()["acquisition"]["provider"] == CDSE_STAC_PROVIDER
    assert (
        latest.json()["message_th"]
        == "พบ Sentinel-2 จริงที่เก็บไว้ล่วงหน้าสำหรับสาธิต"
    )

    history_response = client.get(f"/api/v1/fields/{field['id']}/observations")
    assert history_response.status_code == 200, history_response.text
    history = history_response.json()
    assert len(history) == 2
    assert all(item["source"] == "Sentinel-2 · เก็บไว้ล่วงหน้า" for item in history)
    assert all(item["imagery_available"] is False for item in history)
    assert all(item["analysis_ready"] is True for item in history)

    class FailOnProviderUse:
        def __getattr__(self, name):
            raise AssertionError(f"real cached demo attempted provider method: {name}")

    client.app.state.cdse_process_provider = FailOnProviderUse()

    legacy_preview = client.get(f"/api/v1/fields/{field['id']}/satellite/preview")
    assert legacy_preview.status_code == 409
    assert legacy_preview.json()["error"]["code"] == "demo_cached_preview_unavailable"

    legacy_summary = client.get(
        f"/api/v1/fields/{field['id']}/satellite/ndvi-summary"
    )
    assert legacy_summary.status_code == 409
    assert legacy_summary.json()["error"]["code"] == "demo_cached_analysis_only"

    current, previous = history[0], history[1]
    preview = client.get(
        f"/api/v1/fields/{field['id']}/observations/"
        f"{current['observation_id']}/preview"
    )
    assert preview.status_code == 409
    assert preview.json()["error"]["code"] == "demo_cached_preview_unavailable"

    summary = client.get(
        f"/api/v1/fields/{field['id']}/observations/"
        f"{current['observation_id']}/ndvi-summary"
    )
    assert summary.status_code == 200, summary.text
    assert summary.json()["observation_id"] == current["observation_id"]

    raster = client.get(
        f"/api/v1/fields/{field['id']}/observations/"
        f"{current['observation_id']}/ndvi-raster"
    )
    assert raster.status_code == 200, raster.text

    change = client.get(
        f"/api/v1/fields/{field['id']}/change",
        params={
            "before": previous["observation_id"],
            "after": current["observation_id"],
        },
    )
    assert change.status_code == 200, change.text
    assert change.json()["status"] == "USABLE"
    assert change.json()["changed_area_rai"] > 0


def _seed_two_observations(field: dict) -> list[str]:
    ids = []
    with _connect() as conn:
        with conn.cursor() as cur:
            for suffix, acquired_at in (("Q1", datetime(2026, 8, 17, 3, tzinfo=UTC)), ("Q2", datetime(2026, 8, 22, 3, tzinfo=UTC))):
                cur.execute("""
                    INSERT INTO field_acquisitions
                      (field_id, organization_id, provider, collection, provider_item_id,
                       acquired_at, cloud_cover_percent, search_status, searched_at, provider_metadata)
                    VALUES (%s,%s,%s,%s,%s,%s,5.0,'available',now(),%s::jsonb)
                    RETURNING id
                """, (field["id"], field["organization_id"], CDSE_STAC_PROVIDER,
                    SENTINEL_2_L2A_COLLECTION, f"S2_{suffix}", acquired_at,
                    json.dumps({"geometry_hash": geometry_fingerprint(field["geometry"])})))
                ids.append(str(cur.fetchone()[0]))
    return ids


def _processing_count() -> int:
    with _connect() as conn:
        row = conn.execute(
            "SELECT request_count FROM provider_usage_daily WHERE provider = 'cdse' AND kind = 'processing'"
        ).fetchone()
    return 0 if row is None else row[0]


def test_processing_quota_stops_new_work_without_refunds_and_keeps_cached_reads(client: TestClient):
    from dataclasses import replace

    from apps.api.agriscope_api.services.provider_usage import ProviderUsageGuard

    registered = _register(client, "quota-owner@example.com")
    farm = _create_farm(client, registered["organization"]["id"])
    field = _create_field(client, farm["id"], "Q01")
    first_id, second_id = _seed_two_observations(field)
    guard = ProviderUsageGuard(client.app.state.session_factory,
        replace(client.app.state.settings, cdse_daily_hard_limit_requests=3))

    class ReservingProvider(FakeProcessProvider):
        """Reserves each processing request first, as CdseProcessClient does."""

        async def summarize_ndvi(self, geometry, *, acquired_at, exact_observation=False):
            await guard.reserve_processing()
            return await super().summarize_ndvi(geometry, acquired_at=acquired_at)

        async def render_ndvi_raster(self, geometry, *, acquired_at):
            await guard.reserve_processing()
            return await super().render_ndvi_raster(geometry, acquired_at=acquired_at)

    provider = ReservingProvider()
    client.app.state.cdse_process_provider = provider
    first_path = f"/api/v1/fields/{field['id']}/observations/{first_id}/ndvi-summary"
    second_path = f"/api/v1/fields/{field['id']}/observations/{second_id}/ndvi-summary"

    assert client.get(first_path).status_code == 200
    assert _processing_count() == 2

    # The third request fits, the fourth does not: the analysis fails part-way and the
    # reservation it already made is not refunded.
    exhausted = client.get(second_path)
    assert exhausted.status_code == 503, exhausted.text
    assert exhausted.json()["error"]["code"] == "provider_quota_exhausted"
    assert _processing_count() == 3
    with _connect() as conn:
        cached = conn.execute(
            "SELECT count(*) FROM field_observation_analyses WHERE observation_id = %s", (second_id,)
        ).fetchone()[0]
    assert cached == 0

    # Cached results stay readable at the cap and spend nothing.
    calls_before = len(provider.summary_calls)
    cached_read = client.get(first_path)
    assert cached_read.status_code == 200
    assert len(provider.summary_calls) == calls_before
    again = client.get(second_path)
    assert again.status_code == 503
    assert again.json()["error"]["code"] == "provider_quota_exhausted"
    assert _processing_count() == 3


def test_concurrent_reservations_never_pass_the_hard_limit():
    import asyncio
    from dataclasses import replace

    from apps.api.agriscope_api.core.config import load_settings
    from apps.api.agriscope_api.db.session import create_engine, create_session_factory
    from apps.api.agriscope_api.providers.cdse_process import CdseProcessQuotaExhausted
    from apps.api.agriscope_api.services.provider_usage import ProviderUsageGuard

    async def run() -> list[object]:
        settings = replace(load_settings(), cdse_daily_hard_limit_requests=5)
        engine = create_engine(settings)
        try:
            guard = ProviderUsageGuard(create_session_factory(engine), settings)
            await guard.record_catalog()
            return await asyncio.gather(*(guard.reserve_processing() for _ in range(25)), return_exceptions=True)
        finally:
            await engine.dispose()

    results = asyncio.run(run())
    assert sum(result is None for result in results) == 5
    assert all(isinstance(result, CdseProcessQuotaExhausted) for result in results if result is not None)
    assert _processing_count() == 5
    with _connect() as conn:
        catalog = conn.execute(
            "SELECT request_count FROM provider_usage_daily WHERE provider = 'cdse' AND kind = 'catalog'"
        ).fetchone()[0]
    assert catalog == 1


# --- ADR-0016 scheduled refresh -------------------------------------------------------

class _JobStac:
    """A catalog that returns one fixed item (or none), counting searches."""

    def __init__(self, item_id: str | None = "S2B_MSIL2A_20260820T034541_JOB",
        acquired_at: datetime = datetime(2026, 8, 20, 3, 45, 41, tzinfo=UTC)) -> None:
        self.item_id = item_id
        self.acquired_at = acquired_at
        self.calls = 0

    async def search_latest(self, geometry, *, now=None):
        self.calls += 1
        searched_at = now or datetime.now(UTC)
        if self.item_id is None:
            return CdseStacSearchResult(item=None, searched_at=searched_at)
        return CdseStacSearchResult(item=CdseStacItem(provider=CDSE_STAC_PROVIDER,
            collection=SENTINEL_2_L2A_COLLECTION, item_id=self.item_id,
            acquired_at=self.acquired_at, cloud_cover_percent=5.0), searched_at=searched_at)


class _RateLimitedStac:
    async def search_latest(self, geometry, *, now=None):
        from apps.api.agriscope_api.providers.cdse_stac import CdseStacRateLimited

        raise CdseStacRateLimited("fixture rate limited")


class _UnmeasurableProcess(FakeProcessProvider):
    async def summarize_ndvi(self, geometry, *, acquired_at, exact_observation=False):
        self.summary_calls.append((geometry, acquired_at))
        return CdseNdviSummary(mean=0.5, minimum=0.1, maximum=0.9, standard_deviation=0.05,
            sample_count=100, valid_sample_count=10, valid_pixel_ratio=0.1)


class _QuotaProcess(FakeProcessProvider):
    async def summarize_ndvi(self, geometry, *, acquired_at, exact_observation=False):
        from apps.api.agriscope_api.providers.cdse_process import CdseProcessQuotaExhausted

        self.summary_calls.append((geometry, acquired_at))
        raise CdseProcessQuotaExhausted("daily cdse processing cap reached")


class _OutageProcess(FakeProcessProvider):
    async def summarize_ndvi(self, geometry, *, acquired_at, exact_observation=False):
        self.summary_calls.append((geometry, acquired_at))
        raise CdseProcessUnavailable("fixture outage")


def _run_refresh(stac, process, **overrides):
    import asyncio
    from dataclasses import replace

    from apps.api.agriscope_api.core.config import load_settings
    from apps.api.agriscope_api.db.session import create_engine, create_session_factory
    from apps.api.agriscope_api.jobs.refresh_fields import RefreshJob
    from apps.api.agriscope_api.services.provider_usage import ProviderUsageGuard

    async def run():
        settings = replace(load_settings(), **{"cdse_client_id": "fixture-id",
            "cdse_client_secret": "fixture-secret", "refresh_field_delay_seconds": 0, **overrides})
        engine = create_engine(settings)
        try:
            factory = create_session_factory(engine)
            job = RefreshJob(engine=engine, session_factory=factory, settings=settings,
                stac_provider=stac, process_provider=process, guard=ProviderUsageGuard(factory, settings))
            return await job.run()
        finally:
            await engine.dispose()

    return asyncio.run(run())


def _refresh_state(field_id: str):
    with _connect() as conn:
        return conn.execute(
            "SELECT last_outcome, consecutive_failures, warm_failures FROM field_refresh_state WHERE field_id = %s",
            (field_id,),
        ).fetchone()


def _count(sql: str, *params) -> int:
    with _connect() as conn:
        return conn.execute(sql, params).fetchone()[0]


def test_scheduled_refresh_discovers_warms_and_converges(client: TestClient):
    registered = _register(client, "refresh-owner@example.com")
    field = _create_field(client, _create_farm(client, registered["organization"]["id"])["id"], "R01")
    stac, process = _JobStac(), FakeProcessProvider()

    first = _run_refresh(stac, process)
    assert (first.status, first.fields_checked, first.warmed) == ("completed", 1, 1)
    assert (first.outcomes, first.discovered) == ({"new_image": 1}, 1)
    assert _refresh_state(field["id"]) == ("new_image", 0, {})
    assert _count("SELECT count(*) FROM field_acquisitions WHERE field_id = %s", field["id"]) == 1
    assert _count("SELECT count(*) FROM field_observation_analyses WHERE field_id = %s", field["id"]) == 1
    # The cached analysis now feeds the farm overview without anyone opening the field.
    overview = client.get(f"/api/v1/farms/{field['farm_id']}/inspection-overview")
    assert overview.status_code == 200, overview.text

    second = _run_refresh(stac, process)
    assert (second.outcomes, second.warmed) == ({"no_new_image": 1}, 0)
    assert _count("SELECT count(*) FROM field_acquisitions WHERE field_id = %s", field["id"]) == 1
    assert _count("SELECT count(*) FROM field_observation_analyses WHERE field_id = %s", field["id"]) == 1
    assert len(process.summary_calls) == 1
    assert _count("SELECT request_count FROM provider_usage_daily WHERE kind = 'catalog'") == 2


def test_scheduled_refresh_warms_an_image_left_by_a_failed_run(client: TestClient):
    registered = _register(client, "refresh-retry@example.com")
    field = _create_field(client, _create_farm(client, registered["organization"]["id"])["id"], "R02")
    stac = _JobStac()

    failed = _run_refresh(stac, _OutageProcess())
    assert failed.outcomes == {"provider_unavailable": 1}
    assert _refresh_state(field["id"])[:2] == ("provider_unavailable", 1)
    assert _count("SELECT count(*) FROM field_observation_analyses WHERE field_id = %s", field["id"]) == 0

    recovered = _run_refresh(stac, FakeProcessProvider())
    assert (recovered.outcomes, recovered.warmed) == ({"no_new_image": 1}, 1)
    assert _refresh_state(field["id"])[:2] == ("no_new_image", 0)


def test_scheduled_refresh_caps_unmeasurable_warm_attempts_and_caches_nothing(client: TestClient):
    registered = _register(client, "refresh-cloudy@example.com")
    field = _create_field(client, _create_farm(client, registered["organization"]["id"])["id"], "R03")
    stac, process = _JobStac(), _UnmeasurableProcess()

    for _ in range(4):
        summary = _run_refresh(stac, process, refresh_max_warm_attempts=3)
        assert summary.warmed == 0
    assert len(process.summary_calls) == 3
    assert list(_refresh_state(field["id"])[2].values()) == [3]
    assert _count("SELECT count(*) FROM field_observation_analyses WHERE field_id = %s", field["id"]) == 0
    # Never presented as measured or normal: the observation is not analysis-ready.
    history = client.get(f"/api/v1/fields/{field['id']}/observations").json()
    assert [item["analysis_ready"] for item in history] == [False]


def test_scheduled_refresh_caps_each_unmeasurable_image_separately(client: TestClient):
    registered = _register(client, "refresh-two-cloudy@example.com")
    field = _create_field(client, _create_farm(client, registered["organization"]["id"])["id"], "R05")
    older_id, newer_id = _seed_two_observations(field)
    process = _UnmeasurableProcess()

    # Both images fail every run; each is tried exactly the cap, not reset by the other.
    for _ in range(5):
        _run_refresh(_JobStac(item_id=None), process, refresh_max_warm_attempts=3)
    tried = [acquired_at for _, acquired_at in process.summary_calls]
    assert len(tried) == 6
    assert len(set(tried)) == 2 and all(tried.count(day) == 3 for day in set(tried))
    assert _refresh_state(field["id"])[2] == {older_id: 3, newer_id: 3}

    # A newer image that also fails pushes the oldest out of the latest two; the capped
    # image still in the window stays capped and is not retried.
    calls_before = len(process.summary_calls)
    _run_refresh(_JobStac(acquired_at=datetime(2026, 8, 27, 3, tzinfo=UTC)), process, refresh_max_warm_attempts=3)
    new_calls = process.summary_calls[calls_before:]
    assert [acquired_at.day for _, acquired_at in new_calls] == [27]
    state = _refresh_state(field["id"])[2]
    assert state[newer_id] == 3 and older_id not in state and sorted(state.values()) == [1, 3]
    assert _count("SELECT count(*) FROM field_observation_analyses WHERE field_id = %s", field["id"]) == 0


def test_scheduled_refresh_never_warms_a_geometry_mismatch(client: TestClient):
    registered = _register(client, "refresh-geometry@example.com")
    field = _create_field(client, _create_farm(client, registered["organization"]["id"])["id"], "R04")
    with _connect() as conn:
        conn.execute("""
            INSERT INTO field_acquisitions (field_id, organization_id, provider, collection, provider_item_id,
              acquired_at, cloud_cover_percent, search_status, searched_at, provider_metadata)
            VALUES (%s,%s,%s,%s,'S2_OLD_SHAPE',%s,5.0,'available',now(),%s::jsonb)
        """, (field["id"], field["organization_id"], CDSE_STAC_PROVIDER, SENTINEL_2_L2A_COLLECTION,
            datetime(2026, 8, 10, 3, tzinfo=UTC), json.dumps({"geometry_hash": "0" * 64})))
    process = FakeProcessProvider()

    summary = _run_refresh(_JobStac(item_id=None), process)
    assert (summary.outcomes, summary.warmed) == ({"no_data": 1}, 0)
    assert process.summary_calls == []


def test_scheduled_refresh_selects_only_active_non_demo_fields_in_scope(client: TestClient):
    owners, fields = [], []
    for index in range(4):
        # Registering signs the client in as that owner, so each farm is made right after.
        owner = _register(client, f"refresh-scope-{index}@example.com")
        owners.append(owner)
        fields.append(_create_field(client, _create_farm(client, owner["organization"]["id"])["id"], f"S{index}"))
    with _connect() as conn:
        conn.execute("UPDATE organizations SET slug = 'agriscope-demo' WHERE id = %s", (owners[1]["organization"]["id"],))
        conn.execute("UPDATE organizations SET status = 'suspended' WHERE id = %s", (owners[2]["organization"]["id"],))
        conn.execute("UPDATE fields SET status = 'archived' WHERE id = %s", (fields[3]["id"],))
    process = FakeProcessProvider()

    summary = _run_refresh(_JobStac(), process)
    assert summary.fields_checked == 1
    assert _refresh_state(fields[0]["id"])[0] == "new_image"
    for skipped in fields[1:]:
        assert _refresh_state(skipped["id"]) is None
        assert _count("SELECT count(*) FROM field_acquisitions WHERE field_id = %s", skipped["id"]) == 0
    # Each written row stays in its own organization.
    assert _count("""
        SELECT count(*) FROM field_acquisitions a JOIN fields f ON f.id = a.field_id
        WHERE a.organization_id <> f.organization_id
    """) == 0


def test_scheduled_refresh_stops_on_quota_rate_limit_and_repeated_outages(client: TestClient):
    owner = _register(client, "refresh-stop@example.com")
    farm = _create_farm(client, owner["organization"]["id"])
    for name in ("T1", "T2", "T3"):
        _create_field(client, farm["id"], name)

    quota = _run_refresh(_JobStac(), _QuotaProcess())
    assert (quota.fields_checked, quota.stopped_reason) == (1, "quota_stopped")
    assert quota.outcomes == {"quota_stopped": 1}

    limited = _run_refresh(_RateLimitedStac(), FakeProcessProvider())
    assert (limited.fields_checked, limited.stopped_reason) == (1, "provider_rate_limited")

    outages = _run_refresh(FakeUnavailableProvider(), FakeProcessProvider(),
        refresh_max_consecutive_provider_failures=2)
    assert (outages.fields_checked, outages.stopped_reason) == (2, "consecutive_provider_failures")


def test_scheduled_refresh_without_credentials_discovers_but_does_not_process(client: TestClient):
    owner = _register(client, "refresh-nocreds@example.com")
    field = _create_field(client, _create_farm(client, owner["organization"]["id"])["id"], "U1")
    process = FakeProcessProvider()

    summary = _run_refresh(_JobStac(), process, cdse_client_id="", cdse_client_secret="")
    assert summary.outcomes == {"processing_unconfigured": 1}
    assert _count("SELECT count(*) FROM field_acquisitions WHERE field_id = %s", field["id"]) == 1
    assert process.summary_calls == []


def test_scheduled_refresh_lock_blocks_a_second_concurrent_run(client: TestClient):
    owner = _register(client, "refresh-lock@example.com")
    _create_field(client, _create_farm(client, owner["organization"]["id"])["id"], "L1")
    stac = _JobStac()
    with _connect() as holder:
        holder.execute("SELECT pg_advisory_lock(hashtext('agriscope.scheduled_field_refresh'))")
        blocked = _run_refresh(stac, FakeProcessProvider())
        holder.execute("SELECT pg_advisory_unlock(hashtext('agriscope.scheduled_field_refresh'))")
    assert (blocked.status, blocked.fields_checked, stac.calls) == ("skipped_locked", 0, 0)
    assert _run_refresh(stac, FakeProcessProvider()).status == "completed"


def test_demo_seed_renames_the_old_demo_field_in_place():
    import asyncio

    from apps.api.agriscope_api.core.config import load_settings
    from apps.api.agriscope_api.db.session import create_engine, create_session_factory
    from apps.api.agriscope_api.demo import (
        LEGACY_REAL_DEMO_FIELD_NAMES,
        REAL_DEMO_FIELD_NAME,
        ensure_real_demo_target,
    )

    async def seed() -> str:
        settings = load_settings()
        engine = create_engine(settings)
        try:
            session = create_session_factory(engine)()
            try:
                target = await ensure_real_demo_target(session, settings)
                await session.commit()
                return str(target.field_id)
            finally:
                await session.close()
        finally:
            await engine.dispose()

    first_id = asyncio.run(seed())
    # A database seeded before the rename still holds the old name on the same outline.
    with _connect() as conn:
        conn.execute("UPDATE fields SET name = %s WHERE id = %s", (LEGACY_REAL_DEMO_FIELD_NAMES[0], first_id))
    seed_id = asyncio.run(seed())

    assert seed_id == first_id
    with _connect() as conn:
        rows = conn.execute(
            "SELECT id::text, name FROM fields WHERE farm_id = (SELECT farm_id FROM fields WHERE id = %s) AND status = 'active'",
            (first_id,),
        ).fetchall()
    assert rows == [(first_id, REAL_DEMO_FIELD_NAME)]


def _run_account_job(*arguments: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, "-m", "apps.api.agriscope_api.jobs.accounts", *arguments],
        cwd=REPOSITORY_ROOT, capture_output=True, text=True, timeout=30, check=False,
    )


def _login(client: TestClient, email: str, password: str) -> int:
    client.cookies.clear()
    _prime_csrf(client)
    return client.post("/api/v1/auth/login", json={"email": email, "password": password}).status_code


def test_owner_can_reset_a_forgotten_password_and_old_sessions_end(client: TestClient):
    _register(client, "forgot@example.com")
    result = _run_account_job("reset-password", "Forgot@Example.com")
    assert result.returncode == 0, result.stderr
    password = result.stdout.strip().removeprefix("New password: ")
    assert client.post("/api/v1/auth/refresh").status_code == 401
    assert _login(client, "forgot@example.com", "StrongPass12345") == 401
    assert _login(client, "forgot@example.com", password) == 204
    assert _run_account_job("reset-password", "nobody@example.com").returncode == 1


def test_owner_can_delete_one_account_for_good_without_touching_another(client: TestClient):
    from apps.api.agriscope_api.jobs.accounts import ORGANIZATION_TABLES

    _register(client, "stays@example.com")
    client.cookies.clear()
    organization_id = _register(client, "leaves@example.com")["organization"]["id"]
    farm = client.post(
        "/api/v1/farms",
        json={"organization_id": organization_id, "name": "Area", "province": "Chiang Mai"},
    )
    assert farm.status_code == 201, farm.text

    assert _run_account_job("delete", "leaves@example.com").returncode == 1
    with _connect() as conn, conn.cursor() as cur:
        cur.execute("SELECT count(*) FROM users")
        assert cur.fetchone()[0] == 2
        # A new table with tenant data must be added to the deletion list.
        cur.execute(
            "SELECT table_name FROM information_schema.columns"
            " WHERE table_schema = 'public' AND column_name = 'organization_id'"
        )
        assert {row[0] for row in cur.fetchall()} == set(ORGANIZATION_TABLES)

    result = _run_account_job("delete", "leaves@example.com", "--yes")
    assert result.returncode == 0, result.stderr
    with _connect() as conn, conn.cursor() as cur:
        cur.execute("SELECT email FROM users")
        assert cur.fetchall() == [("stays@example.com",)]
        cur.execute("SELECT count(*) FROM farms")
        assert cur.fetchone()[0] == 0
        cur.execute("SELECT count(*) FROM organizations")
        assert cur.fetchone()[0] == 1


def test_an_account_that_shares_an_organization_is_not_deleted(client: TestClient):
    organization_id = _register(client, "first@example.com")["organization"]["id"]
    client.cookies.clear()
    second = _register(client, "second@example.com")["user"]["id"]
    with _connect() as conn, conn.cursor() as cur:
        cur.execute(
            "INSERT INTO memberships (id, organization_id, user_id, role, status)"
            " VALUES (%s, %s, %s, 'viewer', 'active')",
            (uuid4(), organization_id, second),
        )
    result = _run_account_job("delete", "first@example.com", "--yes")
    assert result.returncode == 1
    assert "shares an organization" in result.stderr
    with _connect() as conn, conn.cursor() as cur:
        cur.execute("SELECT count(*) FROM users")
        assert cur.fetchone()[0] == 2


def test_text_the_database_cannot_store_is_refused_as_input(client: TestClient):
    registered = _register(client, "nul-owner@example.com")
    farm = _create_farm(client, registered["organization"]["id"])
    field = _create_field(client, farm["id"], "NUL")
    for response in (
        client.post("/api/v1/farms", json={"organization_id": farm["organization_id"], "name": "a\x00b"}),
        client.patch(f"/api/v1/farms/{farm['id']}", json={"province": "a\x00b"}),
        client.patch(f"/api/v1/fields/{field['id']}", json={"name": "a\x00b"}),
        client.post("/api/v1/organizations", json={"name": "a\x00b"}),
        client.post("/api/v1/auth/login", json={"email": "a\x00b@example.com", "password": "x"}),
    ):
        assert response.status_code == 422, response.text


def test_many_images_at_once_neither_fail_nor_stall_other_pages(client: TestClient):
    """Each image waits on the provider and also reserves quota over a second connection."""
    import asyncio

    import httpx

    from apps.api.agriscope_api.application import PROVIDER_SLOTS
    from apps.api.agriscope_api.services.provider_usage import ProviderUsageGuard

    registered = _register(client, "many-images@example.com")
    farm = _create_farm(client, registered["organization"]["id"])
    field = _create_field(client, farm["id"], "MANY")
    observation_id, _second = _seed_two_observations(field)
    app = client.app
    headers = {"Authorization": f"Bearer {client.cookies['agriscope_access']}"}
    asked = PROVIDER_SLOTS * 3

    async def scenario():
        from apps.api.agriscope_api.core.rate_limit import FixedWindowRateLimiter
        from apps.api.agriscope_api.db.session import create_engine, create_session_factory

        engine = create_engine(app.state.settings)
        app.state.session_factory = create_session_factory(engine)
        app.state.provider_slots = asyncio.Semaphore(PROVIDER_SLOTS)
        app.state.rate_limiter = TrackingLimiter()
        app.state.daily_rate_limiter = FixedWindowRateLimiter(secret="s" * 32, window_seconds=86400, max_entries=100)
        guard = ProviderUsageGuard(app.state.session_factory, app.state.settings)
        full, release = asyncio.Event(), asyncio.Event()
        running = 0
        most = 0

        class WaitingProvider(FakeProcessProvider):
            async def render_true_color(self, geometry, **kwargs):
                nonlocal running, most
                running += 1
                most = max(most, running)
                if running == PROVIDER_SLOTS:
                    full.set()
                await release.wait()
                await guard.reserve_processing()
                running -= 1
                return await super().render_true_color(geometry, **kwargs)

        app.state.cdse_process_provider = WaitingProvider()
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test", headers=headers) as http:
                images = [
                    asyncio.create_task(http.get(f"/api/v1/fields/{field['id']}/observations/{observation_id}/preview"))
                    for _ in range(asked)
                ]
                await asyncio.wait_for(full.wait(), timeout=10)
                plain = await asyncio.wait_for(asyncio.gather(*(http.get("/api/v1/auth/me") for _ in range(10))), timeout=5)
                release.set()
                results = await asyncio.wait_for(asyncio.gather(*images), timeout=20)
        finally:
            await engine.dispose()
        return [item.status_code for item in plain], [item.status_code for item in results], most

    plain, images, most = asyncio.run(scenario())
    assert plain == [200] * 10
    assert images == [200] * asked
    assert most == PROVIDER_SLOTS


def test_one_person_cannot_use_up_the_shared_daily_satellite_work(client: TestClient):
    from apps.api.agriscope_api.core.rate_limit import FixedWindowRateLimiter, RateLimitBucket

    registered = _register(client, "daily-share@example.com")
    farm = _create_farm(client, registered["organization"]["id"])
    field = _create_field(client, farm["id"], "DAILY")
    observation_id, _second = _seed_two_observations(field)
    provider = FakeProcessProvider()
    client.app.state.cdse_process_provider = provider
    limit = client.app.state.settings.rate_limit_satellite_daily_subject
    limiter = FixedWindowRateLimiter(secret="s" * 32, window_seconds=86400, max_entries=100)
    client.app.state.daily_rate_limiter = limiter
    for _ in range(limit - 1):
        limiter.check([RateLimitBucket("satellite-daily-subject", registered["user"]["id"], limit)])
    preview = f"/api/v1/fields/{field['id']}/observations/{observation_id}/preview"
    assert client.get(preview).status_code == 200
    refused = client.get(preview)
    assert refused.status_code == 429
    assert int(refused.headers["Retry-After"]) > 900
    assert len(provider.render_calls) == 1
