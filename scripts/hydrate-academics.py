#!/usr/bin/env python3
"""
Idempotent, resumable Google Drive academic hydration script for Triage CRM.

Usage:
  TRIAGE_PASSWORD="..." python3 scripts/hydrate-academics.py [--dry-run] [--limit N] [--index-limit M]

Security:
  - Never hardcodes or prints credentials or cookies.
  - Uploads strictly through Triage's authenticated /api/drive/files/upload endpoint.
  - Skips files already present by exact filename inside the target Drive folder.
  - Keeps 4 GB RAM machines happy: strictly sequential uploads, zero local heavy transforms.
"""

import argparse
import json
import mimetypes
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from http.cookiejar import CookieJar
from pathlib import Path

BASE_URL = os.environ.get("TRIAGE_URL", "https://triage-crm.tanmayjain.workers.dev").rstrip("/")
COLLEGE_ROOT = Path("/home/tanmay/Desktop/Workspaces/Academics/College")
CERTS_ROOT = Path("/home/tanmay/Downloads/Career & Personal/Certificates")
RECORDS_FILES = [
    (Path("/home/tanmay/Downloads/Academic/Records/08414802725_Complete_Result.pdf"), "Triage/Academics/Past Results"),
    (Path("/home/tanmay/Downloads/Academic/MAIT/FINAL SYLLABUS OF 3RD,4TH AND 5TH SEM.pdf"), "Triage/Academics/Sem 3/Templates & Guidelines/Syllabus"),
]

ALLOWED_EXTS = {".pdf", ".docx", ".pptx", ".xlsx", ".csv", ".md", ".txt", ".png", ".jpg", ".jpeg"}
DOC_ONLY_EXTS = {".pdf", ".docx", ".pptx", ".xlsx", ".csv", ".md", ".txt"}
SKIP_DIRS = {"figures", "assets", "Output SS", "build_tests", ".vercel", "__pycache__", "node_modules"}
MAX_BYTES = 24 * 1024 * 1024


def map_category(rel_parts: tuple[str, ...]) -> str:
    joined = "/".join(p.lower() for p in rel_parts)
    if "syllabus" in joined:
        return "Syllabus"
    if "pyq" in joined:
        return "PYQs"
    if "lab" in joined and "assignment" not in joined:
        return "Labs"
    if "assignment" in joined:
        return "Assignments"
    if "theory" in joined or "note" in joined:
        return "Notes"
    if "video" in joined:
        return "Videos"
    return "Misc"


def collect_manifest() -> tuple[list[tuple[Path, str]], list[tuple[Path, float]]]:
    manifest: list[tuple[Path, str]] = []
    skipped_large: list[tuple[Path, float]] = []

    if COLLEGE_ROOT.exists():
        for dp, dns, fns in os.walk(COLLEGE_ROOT):
            dns[:] = sorted(d for d in dns if d not in SKIP_DIRS and not d.startswith("."))
            for fn in sorted(fns):
                if fn.startswith("."):
                    continue
                full = Path(dp) / fn
                ext = full.suffix.lower()
                if ext not in DOC_ONLY_EXTS:
                    continue
                sz = full.stat().st_size
                if sz == 0:
                    continue
                if sz > MAX_BYTES:
                    skipped_large.append((full, sz / (1024 * 1024)))
                    continue
                rel = full.relative_to(COLLEGE_ROOT).parts
                sem_dir = rel[0]  # e.g. "Semester 1"
                if not sem_dir.startswith("Semester "):
                    continue
                sem_short = sem_dir.replace("Semester ", "Sem ")
                if len(rel) == 2:
                    drive_path = f"Triage/Academics/{sem_short}/Templates & Guidelines/Misc"
                elif len(rel) == 3:
                    subj = rel[1]
                    drive_path = f"Triage/Academics/{sem_short}/{subj}/Misc"
                else:
                    subj = rel[1]
                    cat = map_category(rel[2:-1])
                    drive_path = f"Triage/Academics/{sem_short}/{subj}/{cat}"
                manifest.append((full, drive_path))

    if CERTS_ROOT.exists():
        for f in sorted(CERTS_ROOT.iterdir()):
            if f.is_file() and f.suffix.lower() in ALLOWED_EXTS and 0 < f.stat().st_size <= MAX_BYTES:
                manifest.append((f, "Triage/Academics/Certificates"))

    for path, drive_path in RECORDS_FILES:
        if path.exists() and path.is_file() and 0 < path.stat().st_size <= MAX_BYTES:
            manifest.append((path, drive_path))

    return manifest, skipped_large


def build_opener():
    jar = CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    op.addheaders = [
        ("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"),
    ]
    return op


def login(opener, password: str) -> None:
    req = urllib.request.Request(
        f"{BASE_URL}/api/auth/login/password",
        data=json.dumps({"password": password}).encode(),
        headers={"Content-Type": "application/json", "Origin": BASE_URL},
        method="POST",
    )
    with opener.open(req, timeout=20) as resp:
        if resp.status != 200:
            raise RuntimeError(f"Login failed HTTP {resp.status}")


def ensure_folder(opener, path: str) -> str:
    req = urllib.request.Request(
        f"{BASE_URL}/api/academics/folders/ensure",
        data=json.dumps({"path": path}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with opener.open(req, timeout=25) as resp:
        data = json.loads(resp.read().decode())
        return data["folderId"]


def list_existing_names(opener, folder_id: str) -> set[str]:
    url = f"{BASE_URL}/api/drive/files?folderId={urllib.parse.quote(folder_id)}&pageSize=50"
    with opener.open(url, timeout=25) as resp:
        data = json.loads(resp.read().decode())
        return {f["name"] for f in data.get("files", []) if f.get("mimeType") != "application/vnd.google-apps.folder"}


def upload_multipart(opener, file_path: Path, folder_id: str, drive_path: str) -> dict:
    boundary = f"triage_hydrate_{int(time.time()*1000)}_{os.getpid()}"
    mime = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
    file_bytes = file_path.read_bytes()

    parts = [
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"folderId\"\r\n\r\n{folder_id}\r\n".encode(),
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"folderPath\"\r\n\r\n{drive_path}\r\n".encode(),
        (
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{file_path.name}\"\r\n"
            f"Content-Type: {mime}\r\n\r\n"
        ).encode(),
        file_bytes,
        f"\r\n--{boundary}--\r\n".encode(),
    ]
    body = b"".join(parts)
    req = urllib.request.Request(
        f"{BASE_URL}/api/drive/files/upload",
        data=body,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    with opener.open(req, timeout=120) as resp:
        return json.loads(resp.read().decode())


def index_file(opener, meta: dict, drive_path: str) -> dict:
    payload = {
        "fileId": meta["id"],
        "name": meta["name"],
        "folderPath": drive_path,
        "mimeType": meta.get("mimeType", "application/octet-stream"),
        "sizeBytes": int(meta.get("size", 0) or 0),
        "modifiedTime": meta.get("modifiedTime"),
    }
    req = urllib.request.Request(
        f"{BASE_URL}/api/academics/index-file",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with opener.open(req, timeout=45) as resp:
        return json.loads(resp.read().decode())


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--index-limit", type=int, default=20, help="Max Gemini OCR calls in this run")
    args = parser.parse_args()

    manifest, skipped_large = collect_manifest()
    if args.limit > 0:
        manifest = manifest[: args.limit]

    total_mb = sum(p.stat().st_size for p, _ in manifest) / (1024 * 1024)
    folders = sorted({dp for _, dp in manifest})
    print(f"Manifest: {len(manifest)} files ({total_mb:.1f} MB) across {len(folders)} Drive folders")
    for p, mb in skipped_large:
        print(f"SKIPPED (>24MB): {mb:.1f} MB {p}")
    if args.dry_run:
        for dp in folders:
            cnt = sum(1 for _, d in manifest if d == dp)
            print(f"  {cnt:3d} -> {dp}")
        return 0

    password = os.environ.get("TRIAGE_PASSWORD", "")
    if not password:
        print("ERROR: Set TRIAGE_PASSWORD in env (never hardcode).", file=sys.stderr)
        return 1

    opener = build_opener()
    login(opener, password)
    print("Authenticated OK.")

    folder_cache: dict[str, tuple[str, set[str]]] = {}
    uploaded = 0
    skipped = 0
    failed = 0
    ocr_calls = 0

    for idx, (path, drive_path) in enumerate(manifest, 1):
        try:
            if drive_path not in folder_cache:
                fid = ensure_folder(opener, drive_path)
                existing = list_existing_names(opener, fid)
                folder_cache[drive_path] = (fid, existing)
            fid, existing = folder_cache[drive_path]
            if path.name in existing:
                skipped += 1
                continue

            meta = upload_multipart(opener, path, fid, drive_path)
            existing.add(path.name)
            uploaded += 1
            sz_mb = path.stat().st_size / (1024 * 1024)
            print(f"[{idx}/{len(manifest)}] UP ({sz_mb:.2f} MB) {drive_path}/{path.name}", flush=True)

            # Index text files freely; pace Gemini OCR calls gently within free-tier RPM limits
            is_text = path.suffix.lower() in {".md", ".txt", ".csv"}
            if is_text or (ocr_calls < args.index_limit and path.stat().st_size <= 5 * 1024 * 1024):
                try:
                    ix = index_file(opener, meta, drive_path)
                    if not is_text and ix.get("summary"):
                        ocr_calls += 1
                        time.sleep(1.5)
                except Exception:
                    pass
        except urllib.error.HTTPError as e:
            failed += 1
            print(f"[{idx}/{len(manifest)}] FAIL HTTP {e.code} {path.name}", flush=True)
            if e.code == 429:
                time.sleep(10)
        except Exception as e:
            failed += 1
            print(f"[{idx}/{len(manifest)}] FAIL {type(e).__name__} {path.name}", flush=True)

    print(f"DONE: uploaded={uploaded} skipped={skipped} failed={failed} ocr_indexed={ocr_calls}")
    return 0 if failed == 0 else 2


if __name__ == "__main__":
    raise SystemExit(main())
