# DocFiller

A local web app for filling PDF, DOCX and DOC documents: it highlights form fields, blank lines, empty table cells, tick boxes and signature lines, lets you click anywhere to add text, a date, a tick or your signature, and saves a new PDF in a `saved` folder.

Everything runs on your computer. No external services are contacted and documents are never uploaded anywhere else.

## Requirements

- Python 3.10 or newer
- Windows: Microsoft Word (recommended) or LibreOffice for DOC/DOCX conversion
- macOS: LibreOffice for DOC/DOCX conversion (`brew install --cask libreoffice`)
- PDFs work without Word or LibreOffice

Macros are disabled during conversion: Word runs with `AutomationSecurity = 3` (force disable) and LibreOffice is started with a fresh profile that never executes macros.

## Windows setup

```powershell
cd C:\path\to\DocFiller
py -3 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe app.py
```

Open <http://127.0.0.1:5000> in your browser.

## macOS setup

```bash
cd /path/to/DocFiller
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python app.py
```

Open <http://127.0.0.1:5000> in your browser.

To convert Word files on macOS, install LibreOffice:

```bash
brew install --cask libreoffice
```

## Using the app

1. Drag a PDF, DOCX or DOC onto the upload area, or use **Choose a file**.
2. Every page is shown. Detected fillable areas are highlighted:
   - green: text, date and empty table cells
   - blue: tick boxes
   - orange: signature areas
3. Click a highlighted area to type, pick a date, toggle a tick or sign.
4. Use **Add text**, **Add date**, **Add tick** or **Add signature**, then click anywhere on a page.
5. Drag fields to move them, drag the dark corner handle to resize, and use the round `x` button to delete.
6. For a signature, draw it, type it or upload a PNG/JPEG. It is remembered in `data/signature.json` for next time. Use **Forget saved signature** to remove it.
7. Click **Save PDF**. The filled document is written to `saved/` as `<name>_filled.pdf`, then `_filled_2.pdf`, and so on, so earlier files are never overwritten. A download link is shown.
8. Use **Open the next document** to clear the editor and start again.

## Security and privacy

- The server binds to `127.0.0.1` only.
- Allowed uploads: PDF, DOCX and DOC, with matching file signatures checked.
- Upload size limit: 25 MB.
- Files are stored under `uploads/` with random names and removed when you open the next document.
- Downloads are restricted to the `saved/` folder; path traversal is rejected.
- No external services, fonts, scripts or analytics are used.

## Project files

| File | Purpose |
| --- | --- |
| `app.py` | Flask server, upload validation, page rendering, save/download, signature storage |
| `convert.py` | Word to PDF via Microsoft Word or LibreOffice, macros disabled |
| `detect.py` | Detection of form fields, blank lines, table cells, tick boxes and signature lines |
| `save.py` | Writes text, dates, ticks and signatures into a new PDF without overwriting |
| `templates/index.html` | Page layout |
| `static/app.js` | Editor: drag, resize, click-to-add, signature capture |
| `static/style.css` | Styling |

## Build a Windows app (.exe)

The project is set up so this exact command works:

```powershell
.venv\Scripts\python.exe -m pip install pyinstaller pywebview
.venv\Scripts\python.exe build_assets.py
.venv\Scripts\pyinstaller.exe --onefile --windowed main.py
```

The app will be at `dist\DocFiller.exe` (named `main.exe` if you use the raw
command above). Double-click it: a desktop window opens and the local server
starts on 127.0.0.1:5000. `uploads`, `saved` and `data` folders are created
next to the executable.

`build_assets.py` embeds the HTML/CSS/JS into the exe. Re-run it whenever you
change files in `templates/` or `static/`, then rebuild.

If Windows SmartScreen warns about an unsigned app, choose **More info →
Run anyway**.

## Troubleshooting

- **"No Word converter found"**: install Microsoft Word (Windows) or LibreOffice. PDFs still work.
- **Word conversion fails on Windows**: make sure Word opens normally and is activated. The app uses Word's PDF export.
- **A field was missed**: use the Add buttons to place one manually; you can move and resize it.
- **Port 5000 is busy**: stop the other process, or change the port in `app.py` (`app.run`).
