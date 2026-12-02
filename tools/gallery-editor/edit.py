#!/usr/bin/env python3
"""Edit the photo globe in a local Git checkout using Python's standard library."""

import argparse
from contextlib import contextmanager
from email import policy
from email.parser import BytesParser
import fcntl
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import tempfile
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[2]
GALLERY = ROOT / "gallery"
MANIFEST = GALLERY / "places.json"
CATALOG = ROOT / "data" / "geography" / "index.json"
MAX_UPLOAD = 48 * 1024 * 1024


def locations(manifest):
    countries_by_region = {}
    for country in json.loads(CATALOG.read_text(encoding="utf-8"))["countries"]:
        for region in country["regions"]:
            countries_by_region[region["id"]] = country["name"]
            yield region["id"], region["name"], country["name"]
    for place in manifest["places"]:
        country_name = countries_by_region.get(place.get("regionId"))
        if country_name:
            yield place["id"], place["name"], country_name


def read_manifest():
    data = json.loads(MANIFEST.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("places"), list):
        raise ValueError("Invalid gallery/places.json: expected a places array.")
    return data


@contextmanager
def gallery_lock():
    # Lock the directory: atomic replacement changes the manifest's inode.
    fd = os.open(GALLERY, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def atomic_write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
            os.chmod(temporary, 0o644)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def image_path(data):
    if data.startswith(b"\xff\xd8\xff"):
        extension = "jpg"
    elif data.startswith(b"\x89PNG\r\n\x1a\n") and data[12:16] == b"IHDR":
        extension = "png"
    elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        extension = "webp"
    else:
        raise ValueError("Choose a JPEG, PNG or WebP image.")
    digest = hashlib.sha256(data).hexdigest()
    return GALLERY / "photos" / f"{digest[:24]}.{extension}"


def change_visit(region_id, photos=(), caption="", remove=False):
    if caption and not photos:
        raise ValueError("Add a photo to save a caption.")
    if len(caption) > 2000:
        raise ValueError("Please use a caption of 2,000 characters or fewer.")
    # Check all uploads before changing any files.
    assets = [(image_path(data), data) for data in photos]
    with gallery_lock():
        manifest = read_manifest()
        if not any(key == region_id for key, _, _ in locations(manifest)):
            raise ValueError("Unknown place. Use the globe or the find command to select a place.")
        places = manifest["places"]
        place = next((item for item in places if item["id"] == region_id), None)
        if remove:
            if place:
                places.remove(place)
        else:
            if place is None:
                place = {"id": region_id, "photos": []}
                places.append(place)
            for path, data in assets:
                path.parent.mkdir(exist_ok=True)
                if not path.exists():
                    atomic_write(path, data)
                src = path.relative_to(ROOT).as_posix()
                entry = next((item for item in place["photos"] if item["src"] == src), None)
                if entry is None:
                    entry = {"src": src}
                    place["photos"].append(entry)
                if caption:
                    entry["caption"] = caption
        atomic_write(MANIFEST, (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode())
    return manifest


class EditorHTTP(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    @property
    def expected_host(self):
        return f"127.0.0.1:{self.server.server_port}"

    def json_response(self, status, value):
        body = json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def allowed_static_file(self):
        if self.headers.get("Host") != self.expected_host:
            return False
        request_path = unquote(urlsplit(self.path).path).lstrip("/")
        if not request_path:
            request_path = "index.html"
        asset = (ROOT / request_path).resolve()
        if not asset.is_relative_to(ROOT) or not asset.is_file():
            return False
        rel = asset.relative_to(ROOT)
        return (str(rel) in {"index.html", "favicon.ico", "gallery/places.json"}
                or rel.parts[0] in {"styles", "scripts", "images", "fonts", "pages"}
                or rel.parts[:2] in {("gallery", "photos"), ("data", "geography")})

    def do_GET(self):
        if self.path == "/__gallery/session" and self.headers.get("Host") == self.expected_host:
            self.json_response(200, {"editable": True})
        elif self.allowed_static_file():
            super().do_GET()
        else:
            self.send_error(404)

    def do_HEAD(self):
        if self.allowed_static_file():
            super().do_HEAD()
        else:
            self.send_error(404)

    def do_POST(self):
        if self.headers.get("Host") != self.expected_host or self.headers.get("Origin") != f"http://{self.expected_host}":
            self.json_response(403, {"error": "Open the editor using its local address."})
            return
        if self.path not in {"/__gallery/visit", "/__gallery/unvisit"}:
            self.json_response(404, {"error": "Unknown action."})
            return
        if self.headers.get_content_type() != "multipart/form-data":
            self.json_response(415, {"error": "Submit a multipart form."})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= MAX_UPLOAD:
                self.json_response(413, {"error": "Please keep each upload below 48 MiB."})
                return
            body = self.rfile.read(size)
            envelope = ("Content-Type: " + self.headers["Content-Type"] + "\r\n\r\n").encode("ascii")
            form = BytesParser(policy=policy.default).parsebytes(envelope + body)
            fields = {}
            photos = []
            for part in form.iter_parts():
                name = part.get_param("name", header="Content-Disposition")
                content = part.get_payload(decode=True)
                if name == "photos" and part.get_filename():
                    photos.append(content)
                elif name in {"id", "caption"}:
                    fields[name] = content.decode("utf-8").strip()
            result = change_visit(fields.get("id", ""), photos, fields.get("caption", ""),
                                  remove=self.path.endswith("/unvisit"))
            self.json_response(200, result)
        except (ValueError, UnicodeError) as error:
            self.json_response(400, {"error": str(error)})
        except OSError as error:
            self.json_response(500, {"error": f"Could not save the gallery: {error.strerror}"})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    serve = commands.add_parser("serve", help="start the local gallery editor")
    serve.add_argument("--port", type=int, default=4174)
    find = commands.add_parser("find", help="search for a region or city album by name, country or ID")
    find.add_argument("query")
    add = commands.add_parser("add", help="mark a visit and optionally copy photos into the gallery")
    add.add_argument("id", help="region ID printed by find")
    add.add_argument("photos", nargs="*", type=Path)
    add.add_argument("--caption", default="", help="caption to use for the photos in this command")
    remove = commands.add_parser("remove", help="unmark a region; image files stay on disk")
    remove.add_argument("id")
    args = parser.parse_args()
    if args.command == "serve":
        with ThreadingHTTPServer(("127.0.0.1", args.port), EditorHTTP) as server:
            print(f"Open http://127.0.0.1:{server.server_port}/?edit=1#gallery", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
    elif args.command == "find":
        for key, name, country in locations(read_manifest()):
            if args.query.casefold() in f"{key} {name} {country}".casefold():
                print(f"{key}\t{name}\t{country}")
    elif args.command == "add":
        if sum(path.stat().st_size for path in args.photos) > MAX_UPLOAD:
            raise ValueError("Please keep each upload below 48 MiB.")
        change_visit(args.id, [path.read_bytes() for path in args.photos], args.caption.strip())
        print(f"Saved {args.id} in gallery/places.json")
    elif args.command == "remove":
        change_visit(args.id, remove=True)
        print(f"Unmarked {args.id} in gallery/places.json")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError) as error:
        sys.exit(str(error))
