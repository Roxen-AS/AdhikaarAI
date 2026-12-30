#!/usr/bin/env python3
"""Extract text from a staged official Act PDF while retaining page boundaries."""

import argparse
import hashlib
import json
import re
from pathlib import Path

from pypdf import PdfReader


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


parser = argparse.ArgumentParser()
parser.add_argument("pdf", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("--title", required=True, help="Expected Act title to verify near the start of the PDF")
parser.add_argument("--expected-pages", type=int, required=True)
args = parser.parse_args()

pdf_bytes = args.pdf.read_bytes()
if not pdf_bytes.startswith(b"%PDF-"):
    raise SystemExit("Input does not have a PDF signature")

reader = PdfReader(str(args.pdf), strict=True)
if len(reader.pages) != args.expected_pages:
    raise SystemExit(f"Page count mismatch: expected {args.expected_pages}, found {len(reader.pages)}")

pages = [(page.extract_text() or "").replace("\r\n", "\n").replace("\r", "\n").strip() for page in reader.pages]
normalized_start = "\n".join(pages[:4]).casefold()
if re.sub(r"\s+", " ", args.title.casefold()) not in re.sub(r"\s+", " ", normalized_start):
    raise SystemExit("Expected Act title was not found in the first four extracted pages")

empty_pages = [index + 1 for index, text in enumerate(pages) if not text]
short_pages = [index + 1 for index, text in enumerate(pages) if len(text) < 80]
if len(empty_pages) > max(1, len(pages) // 100):
    raise SystemExit(f"Too many pages have no extractable text: {empty_pages}")

text = "\n\n".join(f"[PAGE {index + 1}]\n{page}" for index, page in enumerate(pages) if page)
args.output.write_text(text + "\n", encoding="utf-8", newline="\n")
text_bytes = args.output.read_bytes()

print(json.dumps({
    "pdf": str(args.pdf),
    "pdfSha256": sha256(pdf_bytes),
    "pageCount": len(pages),
    "emptyPages": empty_pages,
    "shortPages": short_pages,
    "characters": len(text),
    "textSha256": sha256(text_bytes),
    "output": str(args.output),
}, ensure_ascii=False))
