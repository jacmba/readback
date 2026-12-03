#!/usr/bin/env python3
"""Builds the Readback user manual (docs/manual/manual.html) as a PDF.

Standard library only. The HTML is printed by a headless Chromium-based browser (Microsoft Edge or Google Chrome):

    python docs\\manual\\build_manual.py [--output build\\manual\\Readback-Manual.pdf]
                                        [--version 0.1.0] [--browser <path to msedge.exe or chrome.exe>]

What it does:

1. reads the version from the EFB package (``efb/PackageSources/Readback/package.json``, field "version") unless --version is given;
2. copies manual.html, manual.css and images/ to a temporary folder, replacing {{VERSION}} and adding ids to the
   headings;
3. generates the table of contents from the chapters (``<section class="chapter">``) and finds the page where each chapter
   starts (a first print gives the page of each chapter, read from the named destinations of the PDF);
4. prints the final document to PDF. The page numbers in the footer come from CSS page margin boxes.

The browser runs with a temporary profile (--user-data-dir), so it does not touch your own profile and it works while
your browser is open. Exit code 0 on success, non-zero with a message on stderr on failure.
"""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
DEFAULT_OUTPUT = ROOT / "build" / "manual" / "Readback-Manual.pdf"
BROWSER_ENV = "READBACK_MANUAL_BROWSER"
PRINT_TIMEOUT_S = 180

CHAPTER_RE = re.compile(r'<section class="chapter"[^>]*>.*?</section>', re.DOTALL)
FRONT_RE = re.compile(r"<!--FRONT-->.*?<!--/FRONT-->", re.DOTALL)
H1_RE = re.compile(r"<h1[^>]*>(.*?)</h1>", re.DOTALL)
H2_RE = re.compile(r"<h2(?P<attrs>[^>]*)>(?P<text>.*?)</h2>", re.DOTALL)
ID_RE = re.compile(r'\bid="([^"]+)"')


class BuildError(Exception):
    pass


# --------------------------------------------------------------------------------------------------------- browser

def candidate_browsers() -> list[str]:
    names = []
    for var in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
        base = os.environ.get(var)
        if not base:
            continue
        names.append(os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"))
        names.append(os.path.join(base, "Google", "Chrome", "Application", "chrome.exe"))
        names.append(os.path.join(base, "Chromium", "Application", "chrome.exe"))
    for name in ("msedge", "chrome", "google-chrome", "google-chrome-stable", "chromium", "chromium-browser"):
        found = shutil.which(name)
        if found:
            names.append(found)
    names += [
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ]
    return names


def find_browser(explicit: str | None) -> str:
    choice = explicit or os.environ.get(BROWSER_ENV)
    if choice:
        path = shutil.which(choice) or choice
        if not os.path.isfile(path):
            raise BuildError(f"The browser '{choice}' was not found.")
        return path
    for path in candidate_browsers():
        if os.path.isfile(path):
            return path
    raise BuildError(
        "No Microsoft Edge or Google Chrome found. Install one of them, or pass --browser <path> "
        f"(or set {BROWSER_ENV})."
    )


def print_pdf(browser: str, source: Path, target: Path) -> None:
    """Prints source (an HTML file) to target (a PDF) with a headless browser and a throw-away profile."""
    profile = Path(tempfile.mkdtemp(prefix="readback-manual-profile-"))
    try:
        command = [
            browser,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--disable-background-networking",
            "--disable-component-update",
            "--allow-file-access-from-files",
            f"--user-data-dir={profile}",
            "--no-pdf-header-footer",
            "--print-to-pdf-no-header",
            "--run-all-compositor-stages-before-draw",
            f"--print-to-pdf={target}",
            source.as_uri(),
        ]
        if target.exists():
            target.unlink()
        try:
            result = subprocess.run(command, capture_output=True, text=True, timeout=PRINT_TIMEOUT_S)
        except subprocess.TimeoutExpired as error:
            raise BuildError(f"The browser did not finish in {PRINT_TIMEOUT_S} s.") from error
        except OSError as error:
            raise BuildError(f"The browser could not be started: {error}") from error
        # Some browsers (Edge) return before the PDF is complete: wait until the file exists and stops growing
        deadline = time.monotonic() + PRINT_TIMEOUT_S
        last_size = -1
        while time.monotonic() < deadline:
            size = target.stat().st_size if target.is_file() else 0
            if size > 0 and size == last_size:
                return
            last_size = size
            time.sleep(0.5)
        detail = (result.stderr or result.stdout or "").strip()[-600:]
        raise BuildError(f"The browser did not write a PDF (exit code {result.returncode}). {detail}".strip())
    finally:
        # the browser may still be shutting down: retry while it holds files of the profile
        for _ in range(10):
            shutil.rmtree(profile, ignore_errors=True)
            if not profile.exists():
                break
            time.sleep(0.5)


def count_pages(pdf: Path) -> int:
    data = pdf.read_bytes()
    pages = len(re.findall(rb"/Type\s*/Page(?![A-Za-z])", data))
    if pages:
        return pages
    counts = [int(n) for n in re.findall(rb"/Count\s+(\d+)", data)]
    if counts:
        return max(counts)
    raise BuildError(f"Could not count the pages of {pdf.name}.")


# ------------------------------------------------------------------------------------------------------ document

def read_version(root: Path) -> str:
    package = root / "efb" / "PackageSources" / "Readback" / "package.json"
    try:
        data = json.loads(package.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise BuildError(f"Cannot read {package}: {error}. Use --version.") from error
    version = data.get("version") if isinstance(data, dict) else None
    if not isinstance(version, str) or not version.strip():
        raise BuildError(f"No \"version\" in {package}. Use --version.")
    return version.strip()


def strip_tags(text: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", text)).strip()


def slug(text: str, used: set[str]) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "section"
    candidate, n = base, 2
    while candidate in used:
        candidate, n = f"{base}-{n}", n + 1
    used.add(candidate)
    return candidate


def add_heading_ids(document: str) -> str:
    """Gives an id to every <h2> that has none (used by the table of contents)."""
    used = set(ID_RE.findall(document))

    def repl(match: re.Match) -> str:
        if ID_RE.search(match.group("attrs")):
            return match.group(0)
        ident = slug(strip_tags(match.group("text")), used)
        return f'<h2 id="{ident}"{match.group("attrs")}>{match.group("text")}</h2>'

    return H2_RE.sub(repl, document)


FIGURE_RE = re.compile(r'<figure\b(?P<attrs>[^>]*)>(?P<body>.*?)</figure>', re.DOTALL)


def number_figures(document: str) -> str:
    """Numbers the figures in order of appearance.

    The caption of ``<figure id="fig-x">`` starts with ``Figure #.``: the # becomes the number. ``{{fig:x}}`` in the text
    becomes a link "Figure N" to the figure with the id fig-x.
    """
    numbers: dict[str, int] = {}
    counter = 0

    def number(match: re.Match) -> str:
        nonlocal counter
        counter += 1
        ident = ID_RE.search(match.group("attrs"))
        if ident:
            numbers[ident.group(1)] = counter
        body = match.group("body").replace("Figure #", f"Figure {counter}", 1)
        return f'<figure{match.group("attrs")}>{body}</figure>'

    document = FIGURE_RE.sub(number, document)

    def reference(match: re.Match) -> str:
        ident = match.group(1)
        if ident not in numbers:
            raise BuildError(f"{{{{fig:{ident}}}}} refers to a figure that does not exist.")
        return f'<a href="#{ident}">Figure {numbers[ident]}</a>'

    return re.sub(r"\{\{fig:([A-Za-z0-9_-]+)\}\}", reference, document)


def parse_chapters(document: str) -> list[dict]:
    chapters = []
    for block in CHAPTER_RE.findall(document):
        ident = ID_RE.search(block.split(">", 1)[0])
        title = H1_RE.search(block)
        if not ident or not title:
            raise BuildError('Every <section class="chapter"> needs an id and an <h1>.')
        sections = []
        for h2 in H2_RE.finditer(block):
            sid = ID_RE.search(h2.group("attrs"))
            sections.append((sid.group(1) if sid else "", strip_tags(h2.group("text"))))
        chapters.append({"id": ident.group(1), "title": strip_tags(title.group(1)), "sections": sections})
    return chapters


def build_toc(chapters: list[dict], pages: dict[str, int] | None) -> str:
    items = []
    for number, chapter in enumerate(chapters, start=1):
        page = str(pages[chapter["id"]]) if pages else "00"
        sections = '<span class="sep">&middot;</span>'.join(
            f'<a href="#{sid}">{html.escape(text)}</a>' for sid, text in chapter["sections"]
        )
        items.append(
            "<li>"
            f'<div class="chap"><span class="num">{number}</span>'
            f'<a href="#{chapter["id"]}">{html.escape(chapter["title"])}</a>'
            f'<span class="dots"></span><span class="pg">{page}</span></div>'
            + (f'<div class="sections">{sections}</div>' if sections else "")
            + "</li>"
        )
    return "<ol>" + "".join(items) + "</ol>"


def write_site(folder: Path, document: str) -> Path:
    """Writes document as manual.html in folder, next to a copy of the stylesheet and the images."""
    folder.mkdir(parents=True, exist_ok=True)
    shutil.copy2(HERE / "manual.css", folder / "manual.css")
    images = HERE / "images"
    if images.is_dir():
        shutil.copytree(images, folder / "images", dirs_exist_ok=True)
    page = folder / "manual.html"
    page.write_text(document, encoding="utf-8")
    return page


def pdf_destination_pages(pdf: Path) -> dict[str, int]:
    """Page number (1-based) of every named destination (element with an id) of a PDF written by Chromium.

    The page objects and the destinations dictionary of these PDFs are not compressed, so a few regular expressions are
    enough (standard library only).
    """
    data = pdf.read_bytes()
    objects = {int(m.group(1)): m.group(2)
               for m in re.finditer(rb"(?s)(\d+) 0 obj\r?\n(.*?)\r?\nendobj", data)}

    def pages_of(number: int) -> list[int]:
        body = objects.get(number, b"")
        kids = re.search(rb"/Kids\s*\[([^\]]*)\]", body)
        if not kids or b"/Type /Pages" not in body and b"/Type/Pages" not in body:
            return [number]
        result: list[int] = []
        for kid in re.findall(rb"(\d+) 0 R", kids.group(1)):
            result += pages_of(int(kid))
        return result

    catalog = next((body for body in objects.values() if re.search(rb"/Type\s*/Catalog", body)), None)
    if catalog is None:
        raise BuildError("Could not read the PDF structure (no catalog).")
    root = re.search(rb"/Pages\s+(\d+) 0 R", catalog)
    dests = re.search(rb"/Dests\s+(\d+) 0 R", catalog)
    if not root or not dests:
        raise BuildError("Could not read the PDF structure (no pages or destinations).")
    order = {number: index + 1 for index, number in enumerate(pages_of(int(root.group(1))))}
    result: dict[str, int] = {}
    for name, page in re.findall(rb"/([^\s\[/]+)\s*\[(\d+) 0 R", objects.get(int(dests.group(1)), b"")):
        key = re.sub(rb"#([0-9A-Fa-f]{2})", lambda m: bytes([int(m.group(1), 16)]), name).decode("utf-8", "replace")
        if int(page) in order:
            result[key] = order[int(page)]
    return result


def chapter_pages(browser: str, document: str, chapters: list[dict], workdir: Path) -> dict[str, int]:
    """Prints the document and reads the page where each chapter starts."""
    page = write_site(workdir / "draft", document)
    pdf = workdir / "draft" / "manual.pdf"
    print_pdf(browser, page, pdf)
    destinations = pdf_destination_pages(pdf)
    missing = [c["id"] for c in chapters if c["id"] not in destinations]
    if missing:
        raise BuildError(f"Could not find the page of: {', '.join(missing)}")
    return {c["id"]: destinations[c["id"]] for c in chapters}


def build(browser: str, version: str, output: Path, save_html: Path | None = None) -> int:
    source = (HERE / "manual.html").read_text(encoding="utf-8")
    if "<!--TOC-->" not in source:
        raise BuildError("manual.html has no <!--TOC--> placeholder.")
    document = add_heading_ids(number_figures(source.replace("{{VERSION}}", html.escape(version))))
    chapters = parse_chapters(document)
    if not chapters:
        raise BuildError('manual.html has no <section class="chapter">.')

    workdir = Path(tempfile.mkdtemp(prefix="readback-manual-"))
    try:
        # first pass with placeholder page numbers (same layout), to find where each chapter starts
        draft = document.replace("<!--TOC-->", build_toc(chapters, None))
        pages = chapter_pages(browser, draft, chapters, workdir)

        final = document.replace("<!--TOC-->", build_toc(chapters, pages))
        page = write_site(workdir / "final", final)
        if save_html:
            write_site(save_html, final)
        pdf = workdir / "final" / "manual.pdf"
        print_pdf(browser, page, pdf)
        total = count_pages(pdf)

        output.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(pdf, output)
        return total
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Builds the Readback user manual as a PDF.")
    parser.add_argument("--output", "-o", type=Path, default=DEFAULT_OUTPUT,
                        help=f"PDF to write (default: {DEFAULT_OUTPUT.relative_to(ROOT)})")
    parser.add_argument("--version", help="Version shown on the cover (default: from efb/PackageSources/Readback/package.json)")
    parser.add_argument("--save-html", type=Path, metavar="DIR",
                        help="Also write the final HTML site (manual.html, css, images) to DIR, to inspect it in a browser")
    parser.add_argument("--browser", help=f"Path of msedge.exe or chrome.exe (or set {BROWSER_ENV})")
    args = parser.parse_args(argv)

    try:
        browser = find_browser(args.browser)
        version = args.version or read_version(ROOT)
        output = args.output if args.output.is_absolute() else Path.cwd() / args.output
        print(f"Browser: {browser}")
        print(f"Version: {version}")
        pages = build(browser, version, output, args.save_html)
    except BuildError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    print(f"Written {output} ({pages} pages)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
