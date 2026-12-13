"""Word -> PDF conversion using Microsoft Word (Windows) or LibreOffice.

Macros are disabled for every conversion:
- Word: AutomationSecurity = msoAutomationSecurityForceDisable (3)
- LibreOffice: macro execution mode 0 (never execute)
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

WORD_EXTENSIONS = {".doc", ".docx"}
CONVERSION_TIMEOUT_SECONDS = 120


class ConversionError(RuntimeError):
    """Raised when a document cannot be converted to PDF."""


def _find_libreoffice() -> str | None:
    for name in ("soffice", "libreoffice"):
        path = shutil.which(name)
        if path:
            return path
    candidates = [
        r"C:\Program Files\LibreOffice\program\soffice.exe",
        r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
        "/usr/bin/libreoffice",
        "/usr/bin/soffice",
    ]
    for candidate in candidates:
        if Path(candidate).is_file():
            return candidate
    return None


def _word_available() -> bool:
    if sys.platform != "win32":
        return False
    try:
        import win32com.client  # noqa: F401
    except ImportError:
        return False
    return True


def _convert_with_word(source: Path, target: Path) -> None:
    import pythoncom
    import win32com.client

    pythoncom.CoInitialize()
    word = None
    try:
        word = win32com.client.DispatchEx("Word.Application")
        word.Visible = False
        word.DisplayAlerts = 0
        # msoAutomationSecurityForceDisable = 3: macros never run.
        word.AutomationSecurity = 3
        doc = word.Documents.Open(
            str(source),
            ConfirmConversions=False,
            ReadOnly=True,
            AddToRecentFiles=False,
            NoEncodingDialog=True,
        )
        try:
            # 17 = wdExportFormatPDF
            doc.ExportAsFixedFormat(str(target), 17)
        finally:
            doc.Close(False)
    finally:
        if word is not None:
            word.Quit()
        pythoncom.CoUninitialize()


def _convert_with_libreoffice(source: Path, target: Path) -> None:
    soffice = _find_libreoffice()
    if not soffice:
        raise ConversionError("LibreOffice is not installed.")
    profile_dir = Path(tempfile.mkdtemp(prefix="docfiller_lo_"))
    try:
        # MacroExecutionMode 0 = never execute macros.
        result = subprocess.run(
            [
                soffice,
                f"-env:UserInstallation={profile_dir.as_uri()}",
                "--headless",
                "--convert-to",
                "pdf",
                "--outdir",
                str(target.parent),
                str(source),
            ],
            capture_output=True,
            text=True,
            timeout=CONVERSION_TIMEOUT_SECONDS,
            env={**os.environ, "SAL_DISABLE_OPENCL": "1"},
        )
        produced = target.parent / f"{source.stem}.pdf"
        if produced != target and produced.exists():
            produced.replace(target)
        if not target.exists():
            raise ConversionError(
                f"LibreOffice failed: {result.stderr.strip() or result.stdout.strip()}"
            )
    finally:
        shutil.rmtree(profile_dir, ignore_errors=True)


def converter_available() -> str | None:
    """Return 'word', 'libreoffice', or None."""
    if _word_available():
        return "word"
    if _find_libreoffice():
        return "libreoffice"
    return None


def convert_to_pdf(source: Path, target: Path) -> str:
    """Convert a .doc/.docx file to PDF. Returns the backend used."""
    suffix = source.suffix.lower()
    if suffix not in WORD_EXTENSIONS:
        raise ConversionError(f"Unsupported Word file type: {suffix}")

    target.parent.mkdir(parents=True, exist_ok=True)
    backend = converter_available()
    if backend == "word":
        _convert_with_word(source, target)
    elif backend == "libreoffice":
        _convert_with_libreoffice(source, target)
    else:
        raise ConversionError(
            "No Word converter found. Install Microsoft Word (Windows) or "
            "LibreOffice to open .doc/.docx files."
        )

    if not target.exists() or target.stat().st_size == 0:
        raise ConversionError("Conversion produced an empty PDF.")
    return backend
