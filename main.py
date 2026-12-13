"""DocFiller desktop entry point.

Run from source:        python main.py
Build a Windows app:    pyinstaller --onefile --windowed main.py

Serves on http://127.0.0.1:5000 and opens a native window. Documents are
stored next to the executable (or the project folder when run from source).
"""
from __future__ import annotations

import os
import socket
import sys
import threading
import time
from pathlib import Path

HOST = "127.0.0.1"
PORT = 5000
APP_TITLE = "DocFiller"


def resource_dir() -> Path:
    """Folder containing bundled templates/static (read-only when frozen)."""
    if getattr(sys, "frozen", False):
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    return Path(__file__).resolve().parent


def user_dir() -> Path:
    """Writable folder for uploads, saved PDFs and signature."""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def _silence_console_streams() -> None:
    """--windowed builds have no stdout/stderr; Flask logging needs them."""
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")


def _port_open(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.3)
        return sock.connect_ex((HOST, port)) == 0


def _wait_for_server(port: int, timeout: float = 30.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if _port_open(port):
            return True
        time.sleep(0.15)
    return False


def _configure_app() -> None:
    import app as app_module

    app_module.BASE_DIR = user_dir()
    app_module.UPLOAD_DIR = app_module.BASE_DIR / "uploads"
    app_module.SAVED_DIR = app_module.BASE_DIR / "saved"
    app_module.DATA_DIR = app_module.BASE_DIR / "data"
    app_module.SIGNATURE_FILE = app_module.DATA_DIR / "signature.json"
    if not getattr(sys, "frozen", False):
        resources = resource_dir()
        app_module.app.template_folder = str(resources / "templates")
        app_module.app.static_folder = str(resources / "static")
    app_module._ensure_dirs()


def _start_server() -> None:
    import app as app_module

    app_module.app.run(host=HOST, port=PORT, debug=False, use_reloader=False)


def _open_native_window(url: str) -> bool:
    try:
        import webview
    except ImportError:
        return False
    try:
        webview.create_window(
            APP_TITLE, url, width=1200, height=900, min_size=(820, 640)
        )
        webview.start()
        return True
    except Exception:
        return False


def _open_browser_fallback(url: str) -> None:
    import webbrowser

    webbrowser.open(url)
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass


def main() -> None:
    _silence_console_streams()
    _configure_app()
    if not _port_open(PORT):
        threading.Thread(target=_start_server, daemon=True).start()
    if not _wait_for_server(PORT):
        raise SystemExit("DocFiller could not start its local server.")
    url = f"http://{HOST}:{PORT}"
    if not _open_native_window(url):
        _open_browser_fallback(url)


if __name__ == "__main__":
    main()
