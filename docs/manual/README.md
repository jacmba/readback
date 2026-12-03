# User manual

The user manual of Readback (English) is an HTML document printed to PDF by a headless Chromium-based browser. Same
pipeline as Virtual Crew's manual.

## Build

```powershell
python docs\manual\build_manual.py [--output build\manual\Readback-Manual.pdf] [--version 0.1.0] [--browser <path>]
```

- Python 3 standard library only; no packages to install.
- Needs Microsoft Edge or Google Chrome (found automatically; or `--browser <path>`, or the environment variable
  `READBACK_MANUAL_BROWSER`). The browser runs with a temporary profile, so it works while your browser is open.
- The version on the cover is read from `efb/PackageSources/Readback/package.json` (override with `--version`).
- Default output: `build\manual\Readback-Manual.pdf` (`build/` is not committed).
- `--save-html <dir>` also writes the final HTML site (with the table of contents filled in) to inspect it in a browser.
- `scripts\package.ps1` runs it and puts the PDF in the payload as `Readback\Readback-Manual.pdf`; the installer then
  copies it to the install folder and offers a Start menu shortcut on its finish page.

## Structure

| File | What |
| --- | --- |
| `manual.html` | The whole content: cover, `<!--TOC-->` placeholder, one `<section class="chapter" id="...">` per chapter, credits last |
| `manual.css` | A4 print style: `@page` margins and footer, cover, heading numbering (CSS counters), tables, call-outs, EFB mock-ups (`.efb`), credits page |
| `images/` | Logos (copies of `branding/out`) and the cover image (`branding/source/installer-source.png`) |
| `images/screens/` | Installer pages, from `build\installer\ReadbackSetup.exe /preview=<folder>` (the 150 % welcome and finish pages; not the options page, which shows the local user's paths) |
| `build_manual.py` | The generator |

The EFB screens are drawn in HTML with the colours of the app (`.efb` in `manual.css`), so they need no simulator and
show no logon code. Keep their labels in step with `src/Readback.tsx` and `src/components/*.tsx`.

The generator replaces `{{VERSION}}`, numbers the figures (`Figure #.` in a caption, `{{fig:id}}` in the text), gives
an id to every `<h2>`, builds the table of contents from the chapters, prints once to find the page of each chapter
and prints the final PDF.
