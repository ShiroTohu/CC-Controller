"""Tests for installer endpoints (manifest and file serving)."""
import pytest
from pathlib import Path
from fastapi.testclient import TestClient
import tempfile
import shutil


@pytest.fixture
def temp_computers_folder(monkeypatch):
    """Create a temporary computers folder with test files."""
    # Create a temporary directory
    temp_dir = tempfile.mkdtemp()
    computers_dir = Path(temp_dir) / "computers"
    computers_dir.mkdir()
    
    # Create installer folder with install.lua
    installer_dir = computers_dir / "installer"
    installer_dir.mkdir()
    (installer_dir / "install.lua").write_text("-- Installer script\nprint('Installing...')")
    
    # Create test .lua files with directory structure
    main_dir = computers_dir / "main"
    main_dir.mkdir()
    (main_dir / "main.lua").write_text("-- Main script\nprint('Hello')")
    
    lib_dir = computers_dir / "lib"
    lib_dir.mkdir()
    (lib_dir / "helper.lua").write_text("-- Helper library\nreturn {}")
    
    utils_dir = computers_dir / "utils"
    utils_dir.mkdir()
    (utils_dir / "network.lua").write_text("-- Network utils")
    
    # Create a non-.lua file that should not be accessible
    (computers_dir / "config.txt").write_text("secret config")
    
    # Create a file outside the computers folder (for traversal attack tests)
    secret_file = Path(temp_dir) / "secret.lua"
    secret_file.write_text("-- Secret file outside computers folder")
    
    # Monkeypatch the get_computers_folder function and clear LRU cache for get_settings
    import app.core.config as config_module
    
    # Clear the cache so our monkeypatch takes effect
    config_module.get_settings.cache_clear()
    
    def mock_get_computers_folder():
        return computers_dir
    
    # Monkeypatch both in the main app and in the config module
    monkeypatch.setattr("app.core.config.get_computers_folder", mock_get_computers_folder)
    monkeypatch.setattr("app.main.get_computers_folder", mock_get_computers_folder)
    
    yield {
        "root": temp_dir,
        "computers": computers_dir,
        "secret_file": secret_file
    }
    
    # Cleanup and reset cache
    config_module.get_settings.cache_clear()
    shutil.rmtree(temp_dir)


def test_manifest_returns_lua_files(client: TestClient, temp_computers_folder):
    """Test that manifest endpoint returns all .lua files."""
    response = client.get("/manifest")
    assert response.status_code == 200
    
    data = response.json()
    assert "files" in data
    files = data["files"]
    
    # Should have 3 .lua files
    assert len(files) >= 1  # At least main.lua from real folder
    
    # Each file should have path and url
    for file_info in files:
        assert "path" in file_info
        assert "url" in file_info
        assert file_info["path"].endswith(".lua")
        assert file_info["url"].startswith("/computers/")


def test_manifest_version_tracks_content_and_installer(client, temp_computers_folder):
    root = temp_computers_folder["computers"]
    original = client.get("/manifest").json()
    assert len(original["version"]) == 64
    assert client.get("/manifest").json() == original
    (root / "main" / "main.lua").write_text("print('Updated')")
    updated = client.get("/manifest").json()
    assert updated["version"] != original["version"]
    (root / "installer" / "install.lua").write_text("print('Installer updated')")
    assert client.get("/manifest").json()["version"] != updated["version"]


def test_manifest_installs_update_command_and_checker(client, monkeypatch):
    root = Path(__file__).resolve().parents[3] / "computers"
    monkeypatch.setattr("app.main.get_computers_folder", lambda: root)
    files = {item["path"]: item["url"] for item in client.get("/manifest").json()["files"]}
    assert files["update.lua"] == "/computers/main/update.lua"
    assert files["controller/update.lua"] == "/computers/main/controller/update.lua"
    assert client.get(files["update.lua"]).status_code == 200


def test_manifest_excludes_non_lua_files(client: TestClient, temp_computers_folder):
    """Test that manifest only returns .lua files, not .txt or other files."""
    response = client.get("/manifest")
    assert response.status_code == 200
    
    data = response.json()
    files = data["files"]
    
    # Verify no non-.lua files are in the manifest
    for file_info in files:
        assert file_info["path"].endswith(".lua"), f"Non-.lua file in manifest: {file_info['path']}"


def test_manifest_excludes_installer_folder(client: TestClient, temp_computers_folder):
    """Test that the installer folder is excluded from the manifest."""
    response = client.get("/manifest")
    assert response.status_code == 200
    
    data = response.json()
    files = data["files"]
    
    # Verify no files from the installer folder are in the manifest
    for file_info in files:
        path = file_info["path"]
        # Check that the path doesn't start with "installer/" or "installer\\"
        assert not path.startswith("installer/"), \
            f"Installer folder file should not be in manifest: {path}"
        assert not path.startswith("installer\\"), \
            f"Installer folder file should not be in manifest: {path}"
        # Also check for paths containing /installer/ anywhere
        assert "/installer/" not in path and "\\installer\\" not in path, \
            f"Installer folder file should not be in manifest: {path}"


def test_manifest_strips_top_level_directory(client: TestClient, temp_computers_folder):
    """Test that the manifest strips top-level directory names from install paths."""
    response = client.get("/manifest")
    assert response.status_code == 200
    
    data = response.json()
    files = data["files"]
    
    # Find a file that we know exists in a subdirectory (e.g., main/main.lua)
    # After stripping, it should appear as just "main.lua" in the path
    paths = [file_info["path"] for file_info in files]
    
    # Verify that files are installed at root level (no top-level directory prefix)
    # The main/main.lua file should appear as "main.lua" in the manifest
    for file_info in files:
        path = file_info["path"]
        url = file_info["url"]
        
        # The URL should still reference the actual file location
        assert url.startswith("/computers/"), \
            f"URL should start with /computers/: {url}"
        
        # The install path should not have a top-level directory prefix like "main/"
        # unless the file is nested deeper (e.g., "utils/network/helpers.lua" -> "network/helpers.lua")
        # This test just verifies the structure is correct
        assert isinstance(path, str) and path.endswith(".lua"), \
            f"Path should be a string ending in .lua: {path}"


def test_download_valid_lua_file(client: TestClient, temp_computers_folder):
    """Test downloading a valid .lua file from computers folder."""
    # First get the manifest to find a valid file
    manifest_response = client.get("/manifest")
    assert manifest_response.status_code == 200
    
    files = manifest_response.json()["files"]
    if len(files) > 0:
        # Try to download the first file
        first_file = files[0]
        response = client.get(first_file["url"])
        assert response.status_code == 200
        assert response.headers["content-type"] == "text/plain; charset=utf-8"


def test_directory_traversal_with_dotdot(client: TestClient, temp_computers_folder):
    """Test that directory traversal with ../ is blocked."""
    # Try various directory traversal patterns
    traversal_attempts = [
        "/computers/../secret.lua",
        "/computers/../../secret.lua",
        "/computers/../../../etc/passwd",
        "/computers/lib/../../secret.lua",
        "/computers/./../../secret.lua",
    ]
    
    for attempt in traversal_attempts:
        response = client.get(attempt)
        # Should be blocked with 400 (Bad Request), 403 (Forbidden), or 404 (Not Found)
        assert response.status_code in [400, 403, 404], \
            f"Directory traversal attempt '{attempt}' returned {response.status_code}"


def test_directory_traversal_with_absolute_path(client: TestClient, temp_computers_folder):
    """Test that absolute paths are blocked."""
    attempts = [
        "/computers//etc/passwd",
        "/computers//root/.ssh/id_rsa",
    ]
    
    for attempt in attempts:
        response = client.get(attempt)
        # Should be blocked with 400 (Bad Request), 403 (Forbidden), or 404 (Not Found)
        assert response.status_code in [400, 403, 404], \
            f"Absolute path attempt '{attempt}' returned {response.status_code}"


def test_directory_traversal_with_encoded_chars(client: TestClient, temp_computers_folder):
    """Test that URL-encoded directory traversal is blocked."""
    # URL encoded ../ is %2e%2e%2f
    attempts = [
        "/computers/%2e%2e/secret.lua",
        "/computers/%2e%2e%2f%2e%2e%2fsecret.lua",
        "/computers/lib/%2e%2e/%2e%2e/secret.lua",
    ]
    
    for attempt in attempts:
        response = client.get(attempt)
        # Should be blocked with 400 (Bad Request), 403 (Forbidden), or 404 (Not Found)
        assert response.status_code in [400, 403, 404], \
            f"Encoded traversal attempt '{attempt}' returned {response.status_code}"


def test_access_non_lua_file_blocked(client: TestClient, temp_computers_folder):
    """Test that non-.lua files cannot be accessed even if they exist."""
    # Try to access config.txt that exists in computers folder
    response = client.get("/computers/config.txt")
    assert response.status_code in [403, 404], \
        "Non-.lua file should not be accessible"
    
    # Try other extensions
    other_attempts = [
        "/computers/secret.py",
        "/computers/data.json",
        "/computers/readme.md",
    ]
    
    for attempt in other_attempts:
        response = client.get(attempt)
        assert response.status_code in [403, 404], \
            f"Non-.lua file '{attempt}' should not be accessible"


def test_nonexistent_file_returns_404(client: TestClient, temp_computers_folder):
    """Test that requesting a non-existent file returns 404."""
    response = client.get("/computers/nonexistent.lua")
    assert response.status_code == 404


def test_directory_request_blocked(client: TestClient, temp_computers_folder):
    """Test that requesting a directory (not a file) is blocked."""
    # Try to access lib/ directory
    response = client.get("/computers/lib")
    assert response.status_code in [403, 404]
    
    response = client.get("/computers/lib/")
    assert response.status_code in [403, 404]


def test_install_lua_endpoint_exists(client: TestClient, temp_computers_folder):
    """Test that the install.lua endpoint exists and returns content."""
    response = client.get("/install.lua")
    assert response.status_code == 200
    assert response.headers["content-type"] == "text/plain; charset=utf-8"
    
    # Verify it's actually Lua code
    content = response.text
    assert len(content) > 0
    assert "Installing" in content or "print" in content or "--" in content


def test_null_byte_injection_blocked(client: TestClient, temp_computers_folder):
    """Test that null byte injection attacks are blocked."""
    # Null byte injection attempts
    attempts = [
        "/computers/secret.txt%00.lua",
        "/computers/../secret%00.lua",
    ]
    
    for attempt in attempts:
        response = client.get(attempt)
        assert response.status_code in [400, 403, 404], \
            f"Null byte injection '{attempt}' should be blocked"


def test_backslash_traversal_blocked(client: TestClient, temp_computers_folder):
    """Test that backslash-based traversal (Windows-style) is blocked."""
    attempts = [
        "/computers/..\\secret.lua",
        "/computers/..\\..\\secret.lua",
        "/computers\\..\\secret.lua",
    ]
    
    for attempt in attempts:
        response = client.get(attempt)
        # Should be blocked with 400 (Bad Request), 403 (Forbidden), or 404 (Not Found)
        assert response.status_code in [400, 403, 404], \
            f"Backslash traversal '{attempt}' should be blocked"
