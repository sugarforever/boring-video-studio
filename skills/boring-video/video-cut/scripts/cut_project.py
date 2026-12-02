#!/usr/bin/env python3
"""Create, sync and check a cut's ``cut-project.json`` (see references/cut-project.md).

Standard library only. ``check`` applies the same rules as Boring Video Studio's
剪辑仔 mode, so a project that passes here previews cleanly in the app.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path

SCHEMA = "boring-video/cut-project@1"
MANIFEST = "cut-project.json"
STAGES = ("intake", "sources", "plan", "build", "review", "export", "delivered")
STATUSES = ("planned", "built", "revising", "approved")
EXPORT_KINDS = ("review", "final")
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")


def now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


class _Hosts(HTMLParser):
    """Collect every element that declares a composition id in an entry file."""

    def __init__(self) -> None:
        super().__init__()
        self.elements: list[dict] = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if "data-composition-id" in a:
            self.elements.append(
                {
                    "id": a.get("data-composition-id") or "",
                    "element": a.get("id") or "",
                    "src": a.get("data-composition-src"),
                    "start": a.get("data-start"),
                    "duration": a.get("data-duration"),
                }
            )


def number(value):
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if result == result and result not in (float("inf"), float("-inf")) else None


REFERENCE = re.compile(r"^\s*([A-Za-z][\w-]*)\s*(?:([+-])\s*(\d+(?:\.\d+)?))?\s*$")


def resolve_starts(hosts: list[dict]) -> None:
    """Resolve numeric and ``"<id>"`` / ``"<id> + n"`` starts, as HyperFrames does.

    A reference means "when that element ends". Unknown ids and cycles resolve
    to 0 (HyperFrames' behaviour) and are flagged with ``startUnresolved``.
    """
    by_ref = {}
    for host in hosts:
        for key in (host["id"], host["element"]):
            if key:
                by_ref.setdefault(key, host)

    def start_of(host, seen):
        if "startValue" in host:
            return host["startValue"]
        raw = host["start"]
        value = number(raw)
        if value is None and raw is not None:
            match = REFERENCE.match(raw)
            target = by_ref.get(match.group(1)) if match else None
            if target is None or id(target) in seen:
                host["startUnresolved"] = raw
                value = 0.0
            else:
                end = start_of(target, seen | {id(host)}) + (number(target["duration"]) or 0)
                offset = float(match.group(3) or 0)
                value = end + offset if match.group(2) != "-" else end - offset
        host["startValue"] = value if value is not None else 0.0
        return host["startValue"]

    for host in hosts:
        start_of(host, set())


def read_entry(project: Path, entry: str):
    """Return (root, hosts) from the entry HTML, or (None, []) when unreadable."""
    path = project / entry
    if not path.is_file():
        return None, []
    parser = _Hosts()
    parser.feed(path.read_text(encoding="utf-8", errors="replace"))
    if not parser.elements:
        return None, []
    root = parser.elements[0]
    hosts = [e for e in parser.elements[1:] if e["src"]]
    resolve_starts(hosts)
    return root, hosts


def inside(project: Path, relative: str) -> bool:
    if not isinstance(relative, str) or not relative or relative.startswith("/") or "\\" in relative:
        return False
    if any(part == ".." for part in relative.split("/")):
        return False
    try:
        (project / relative).resolve().relative_to(project.resolve())
    except ValueError:
        return False
    return True


def load(project: Path) -> dict:
    return json.loads((project / MANIFEST).read_text(encoding="utf-8"))


def save(project: Path, data: dict) -> None:
    data["updatedAt"] = now()
    target = project / MANIFEST
    temporary = target.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(target)


def init(project: Path, title: str, width: int, height: int, fps: float) -> dict:
    project.mkdir(parents=True, exist_ok=True)
    if (project / MANIFEST).exists():
        return load(project)
    data = {
        "schema": SCHEMA,
        "title": title,
        "stage": "intake",
        "format": {"width": width, "height": height, "fps": fps},
        "theme": {"summary": ""},
        "sources": [],
        "scenes": [],
        "exports": [],
    }
    save(project, data)
    return data


def sync(project: Path) -> list[str]:
    """Copy root duration and host timing from the entry into the manifest."""
    data = load(project)
    entry = (data.get("composition") or {}).get("entry") or "index.html"
    root, hosts = read_entry(project, entry)
    if root is None:
        raise SystemExit(f"{entry} not found or has no data-composition-id root")
    changes: list[str] = []
    duration = number(root["duration"])
    composition = data.setdefault("composition", {"entry": entry})
    composition["entry"] = entry
    if duration is not None and composition.get("durationSeconds") != duration:
        composition["durationSeconds"] = duration
        changes.append(f"composition duration -> {duration:g}s")
    by_id = {host["id"]: host for host in hosts}
    scenes = data.setdefault("scenes", [])
    known = {scene.get("id") for scene in scenes}
    for scene in scenes:
        host = by_id.get(scene.get("id"))
        if not host:
            continue
        for key, value in (("startSeconds", host["startValue"]), ("durationSeconds", number(host["duration"]))):
            if value is not None and scene.get(key) != value:
                scene[key] = value
                changes.append(f"{scene['id']} {key} -> {value:g}")
        if scene.get("status") == "planned":
            scene["status"] = "built"
            changes.append(f"{scene['id']} status -> built")
    for host in hosts:
        if host["id"] not in known:
            scene = {"id": host["id"], "title": host["id"], "status": "built"}
            for key, value in (("startSeconds", host["startValue"]), ("durationSeconds", number(host["duration"]))):
                if value is not None:
                    scene[key] = value
            scenes.append(scene)
            changes.append(f"added scene {host['id']} from {entry}")
    scenes.sort(key=lambda s: (s.get("startSeconds") is None, s.get("startSeconds") or 0))
    save(project, data)
    return changes


def check(project: Path) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    try:
        data = load(project)
    except FileNotFoundError:
        return [f"{MANIFEST} is missing"], []
    except json.JSONDecodeError as error:
        return [f"{MANIFEST} is not valid JSON: {error}"], []
    if not isinstance(data, dict):
        return [f"{MANIFEST} must be a JSON object"], []

    def need(condition, message, *, warn=False):
        if not condition:
            (warnings if warn else errors).append(message)

    need(data.get("schema") == SCHEMA, f'schema must be "{SCHEMA}"')
    need(isinstance(data.get("title"), str) and data["title"].strip(), "title is required")
    need(data.get("stage") in STAGES, f"stage must be one of {', '.join(STAGES)}")
    fmt = data.get("format") or {}
    need(isinstance(fmt.get("width"), int) and fmt["width"] > 0, "format.width must be a positive integer")
    need(isinstance(fmt.get("height"), int) and fmt["height"] > 0, "format.height must be a positive integer")
    need(isinstance(fmt.get("fps"), (int, float)) and 0 < fmt["fps"] <= 120, "format.fps must be between 0 and 120")
    fps = fmt.get("fps") if isinstance(fmt.get("fps"), (int, float)) and fmt["fps"] > 0 else 30
    frame = 1 / fps + 1e-6

    theme = data.get("theme") or {}
    need(isinstance(theme.get("summary"), str), "theme.summary is required (may be empty at intake)")
    for colour in theme.get("palette") or []:
        need(isinstance(colour, dict) and HEX.match(str(colour.get("hex", ""))), f"palette colour {colour!r} needs a #rrggbb hex")
    for still in theme.get("styleFrames") or []:
        if not inside(project, still):
            errors.append(f"style frame {still!r} must be a path inside the project")
        elif not (project / still).is_file():
            warnings.append(f"style frame {still} does not exist")

    source_ids = set()
    for source in data.get("sources") or []:
        sid = source.get("id") if isinstance(source, dict) else None
        need(isinstance(sid, str) and ID.match(sid), f"source id {sid!r} must be a short identifier")
        need(sid not in source_ids, f"source id {sid!r} is duplicated")
        source_ids.add(sid)
        need(isinstance(source.get("location"), str) and source["location"], f"source {sid} needs a location")

    composition = data.get("composition")
    hosts: dict = {}
    total = None
    if composition:
        entry = composition.get("entry")
        if not inside(project, entry or ""):
            errors.append("composition.entry must be a path inside the project")
        else:
            root, found = read_entry(project, entry)
            if root is None:
                errors.append(f"{entry} is missing or has no data-composition-id root")
            else:
                hosts = {host["id"]: host for host in found}
                total = number(root["duration"])
                declared = composition.get("durationSeconds")
                if total is not None and isinstance(declared, (int, float)) and abs(declared - total) > frame:
                    errors.append(f"composition.durationSeconds {declared:g} disagrees with {entry} data-duration {total:g}; run sync")

    scene_ids = set()
    previous_end = None
    for scene in data.get("scenes") or []:
        if not isinstance(scene, dict):
            errors.append("every scene must be an object")
            continue
        sid = scene.get("id")
        need(isinstance(sid, str) and ID.match(sid), f"scene id {sid!r} must be a short identifier")
        need(sid not in scene_ids, f"scene id {sid!r} is duplicated")
        scene_ids.add(sid)
        need(isinstance(scene.get("title"), str) and scene["title"].strip(), f"scene {sid} needs a title")
        need(scene.get("status") in STATUSES, f"scene {sid} status must be one of {', '.join(STATUSES)}")
        start, duration = scene.get("startSeconds"), scene.get("durationSeconds")
        if (start is None) != (duration is None):
            errors.append(f"scene {sid} needs both startSeconds and durationSeconds, or neither")
        if isinstance(start, (int, float)) and isinstance(duration, (int, float)):
            need(start >= 0 and duration > 0, f"scene {sid} timing must be non-negative with a positive duration")
            if previous_end is not None and start < previous_end - frame:
                warnings.append(f"scene {sid} starts before the previous scene ends")
            previous_end = start + duration
            if total is not None and start + duration > total + frame:
                warnings.append(f"scene {sid} ends after the composition ends")
        host = hosts.get(sid)
        if scene.get("status") in ("built", "revising", "approved") and composition and not host:
            errors.append(f"scene {sid} is {scene.get('status')} but {composition.get('entry')} has no host with that id")
        if host:
            if host.get("startUnresolved"):
                warnings.append(f"host {sid} data-start {host['startUnresolved']!r} names no earlier element; it resolves to 0")
            for key, attr, value in (("startSeconds", "start", host["startValue"]), ("durationSeconds", "duration", number(host["duration"]))):
                if value is not None and isinstance(scene.get(key), (int, float)) and abs(scene[key] - value) > frame:
                    errors.append(f"scene {sid} {key} {scene[key]:g} disagrees with host data-{attr} {value:g}; run sync")
        for extract in scene.get("extracts") or []:
            need(extract.get("sourceId") in source_ids, f"scene {sid} extract names unknown source {extract.get('sourceId')!r}")
            a, b = extract.get("inSeconds"), extract.get("outSeconds")
            need(isinstance(a, (int, float)) and isinstance(b, (int, float)) and 0 <= a < b, f"scene {sid} extract needs 0 <= inSeconds < outSeconds")
        for proof in scene.get("proofs") or []:
            if not inside(project, proof):
                errors.append(f"scene {sid} proof {proof!r} must be a path inside the project")
            elif not (project / proof).is_file():
                warnings.append(f"scene {sid} proof {proof} does not exist")
    for sid in hosts:
        if sid not in scene_ids:
            warnings.append(f"{(composition or {}).get('entry')} hosts scene {sid}, which the manifest does not list; run sync")

    for export in data.get("exports") or []:
        path = export.get("path") if isinstance(export, dict) else None
        if not inside(project, path or ""):
            errors.append(f"export {path!r} must be a path inside the project")
        elif not (project / path).is_file():
            errors.append(f"export {path} does not exist")
        need(export.get("kind", "review") in EXPORT_KINDS, f"export {path} kind must be review or final")
    return errors, warnings


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    start = commands.add_parser("init", help="create cut-project.json if it does not exist")
    start.add_argument("project", type=Path)
    start.add_argument("--title", required=True)
    start.add_argument("--width", type=int, default=1920)
    start.add_argument("--height", type=int, default=1080)
    start.add_argument("--fps", type=float, default=30)
    commands.add_parser("sync", help="copy timing from the entry HTML").add_argument("project", type=Path)
    commands.add_parser("check", help="validate against the contract").add_argument("project", type=Path)
    args = parser.parse_args(argv)
    if args.command == "init":
        fps = int(args.fps) if float(args.fps).is_integer() else args.fps
        init(args.project, args.title, args.width, args.height, fps)
        print(f"{args.project / MANIFEST} ready")
        return 0
    if args.command == "sync":
        changes = sync(args.project)
        print("\n".join(changes) if changes else "already in sync")
        return 0
    errors, warnings = check(args.project)
    for message in errors:
        print(f"error: {message}")
    for message in warnings:
        print(f"warning: {message}")
    if not errors and not warnings:
        print("cut-project.json conforms")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
