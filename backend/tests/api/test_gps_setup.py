import importlib
from pathlib import Path


def test_gps_wizard_is_public_download_and_not_installed_on_turtles(
    client, monkeypatch
):
    module = importlib.import_module("app.main")
    root = Path(__file__).resolve().parents[3] / "computers"
    monkeypatch.setattr(module, "get_computers_folder", lambda: root)
    client.cookies.clear()
    response = client.get("/gps-setup.lua")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/plain")
    assert response.content == (root / "installer/gps-setup.lua").read_bytes()
    manifest = client.get("/manifest").json()
    assert not any("gps-setup.lua" in item["url"] for item in manifest["files"])
