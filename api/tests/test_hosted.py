import json
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from mycoradar.hosted import Gateway, serve
from mycoradar.main import app
from mycoradar.settings import Settings

KEY = "a" * 64
AUTH = {"authorization": "Bearer " + KEY}


def test_hosted_tls_and_secret_free_error() -> None:
    config = Settings(_env_file=None, hosted=True, pg_password="fixture")
    assert config.database_url.query == {"sslmode": "verify-full", "sslrootcert": "system"}
    with pytest.raises(ValueError) as error:
        Settings(_env_file=None, hosted=True, pg_password="fixture", pg_host="/tmp")
    assert "fixture" not in str(error.value)
    with pytest.raises(ValueError):
        Settings(_env_file=None, hosted=True, pg_password="mycoradar-local-only")


def test_only_health_is_open_and_logs_omit_parameters(capsys: pytest.CaptureFixture[str]) -> None:
    with TestClient(Gateway(app, KEY)) as client:
        assert client.get("/health").headers["cache-control"] == "no-store"
        for path in ["/ready", "/docs", "/v1/regions", "/private"]:
            assert client.get(path).status_code == 403
        assert client.get("/ready", headers={"authorization": "Bearer bad"}).status_code == 403
        assert client.post("/health", headers=AUTH).status_code == 403
        assert client.get("/v1/regions?secret", headers=AUTH).status_code == 422
        response = client.get("/v1/regions", headers=AUTH | {"origin": "https://other.invalid"})
        assert response.status_code == 200
        assert "access-control-allow-origin" not in response.headers
        logs = capsys.readouterr().out
        assert KEY not in logs and "private" not in logs and "secret" not in logs
        assert json.loads(logs.splitlines()[-1])["route"] == "/v1/regions"


def test_internal_errors_are_private(capsys: pytest.CaptureFixture[str]) -> None:
    failing = FastAPI()

    @failing.get("/data/{identifier}")
    def data(identifier: str) -> None:
        raise RuntimeError("sensitive")

    response = TestClient(Gateway(failing, KEY)).get("/data/hidden", headers=AUTH)
    assert response.status_code == 500
    assert response.headers["cache-control"] == "no-store"
    logs = capsys.readouterr()
    combined = response.text + logs.out + logs.err
    assert "sensitive" not in combined and "hidden" not in combined


def test_server_requires_real_configuration_and_current_schema(monkeypatch: pytest.MonkeyPatch):
    hosted = Settings(_env_file=None, hosted=True, pg_password="fixture")
    with (
        patch("mycoradar.hosted.get_settings", return_value=hosted),
        patch("mycoradar.hosted.get_engine"),
        patch("mycoradar.hosted.database_is_ready", return_value=False) as ready,
        patch("mycoradar.hosted.uvicorn.run") as run,
    ):
        monkeypatch.setenv("MYCORADAR_ORIGIN_KEY", "short")
        with pytest.raises(SystemExit, match="configuration rejected"):
            serve()
        monkeypatch.setenv("MYCORADAR_ORIGIN_KEY", KEY)
        monkeypatch.setenv("PORT", "18043")
        with pytest.raises(SystemExit, match="migrations pending"):
            serve()
        run.assert_not_called()
        ready.return_value = True
        serve()
        assert run.call_args.kwargs["port"] == 18043
        assert run.call_args.kwargs["access_log"] is False
