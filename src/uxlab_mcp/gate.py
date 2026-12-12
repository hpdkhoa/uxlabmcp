"""The gate: runs the engine on a job, then sums the fails per page and per wall.

Walls (UX_RULES.md, approved by the owner 2026-12-12) are never scored: a page passes only with 0 wall fails.
tap-score is a scored rule, listed but never part of pass.
"""
import json
import os
import pathlib
import shutil
import subprocess
import tempfile

ENGINE = pathlib.Path(__file__).parent / "engine" / "engine.mjs"
RULES = pathlib.Path(__file__).parent / "data" / "UX_RULES.md"
WALLS = ("contrast", "font-floor", "font-body", "cut-text", "cut-dots", "text-overlap", "past-screen", "fits-width")
SCORED = ("tap-score",)
DESK = ["desk", 1920, 1080, False]
PHONE = ["phone", 390, 844, True]


def tmp_root() -> str:
    """Scratch space: UXLAB_TMP, else K:/tmp when it exists (the owner keeps nothing on C:), else the system temp."""
    for p in (os.environ.get("UXLAB_TMP"), "K:/tmp"):
        if p and os.path.isdir(p):
            return p
    return tempfile.gettempdir()


def run(out: str, *, base: str = "", pages: list | None = None, tabs: bool = False, only: list | None = None,
        profile: str | None = None, sizes: list | None = None, css: str = "", pair: bool = False, mark: list | None = None, settle_ms: int = 3500,
        timeout: int = 900, dist: str = "") -> dict:
    node = shutil.which("node")
    if not node:
        raise RuntimeError("node is not on PATH; the engine needs Node 22+ (built-in WebSocket)")
    os.makedirs(out, exist_ok=True)
    job = {"base": base.rstrip("/"), "pages": pages or [], "tabs": tabs, "only": only, "profile": profile,
           "tmp": tmp_root(), "out": out, "sizes": sizes or [DESK, PHONE], "css": css, "pair": pair, "mark": mark, "settle_ms": settle_ms, "dist": dist.replace("\\", "/").rstrip("/")}
    jf = pathlib.Path(out) / "job.json"
    jf.write_text(json.dumps(job, indent=1), encoding="utf-8")
    p = subprocess.run([node, str(ENGINE), str(jf)], capture_output=True, text=True, timeout=timeout)
    if p.returncode != 0:
        raise RuntimeError(f"engine failed ({p.returncode}): {p.stderr[-800:]}")
    results = json.loads((pathlib.Path(out) / "results.json").read_text(encoding="utf-8"))
    return summarize(results, out, log=p.stdout, warn=p.stderr)


def summarize(results: dict, out: str = "", log: str = "", warn: str = "") -> dict:
    pages = {}
    for key, v in results.items():
        by: dict[str, int] = {}
        for f in v["fails"]:
            by[f["wall"]] = by.get(f["wall"], 0) + 1
        walls = {k: n for k, n in by.items() if k in WALLS}
        pages[key] = {"pass": not walls, "wall_fails": sum(walls.values()), "walls": walls,
                      "scored": {k: n for k, n in by.items() if k in SCORED}, "texts": v["texts"], "body_px": v["body"],
                      "picture": str(pathlib.Path(out) / f"{key}.png") if out else ""}
    total = sum(p["wall_fails"] for p in pages.values())
    return {"pass": total == 0, "wall_fails": total, "pages": pages, "results": str(pathlib.Path(out) / "results.json") if out else "",
            "warnings": warn.strip()[-400:]}


def compare(before: str, after: str) -> dict:
    """Per page and wall: before, after, change. Any wall that grows on any page is a broken wall (undo the step)."""
    b = summarize(json.loads(pathlib.Path(before).read_text(encoding="utf-8")))["pages"]
    a = summarize(json.loads(pathlib.Path(after).read_text(encoding="utf-8")))["pages"]
    rows, broken = [], []
    for key in sorted(set(b) | set(a)):
        for wall in WALLS + SCORED:
            x = b.get(key, {}).get("walls", {}).get(wall, 0) + b.get(key, {}).get("scored", {}).get(wall, 0)
            y = a.get(key, {}).get("walls", {}).get(wall, 0) + a.get(key, {}).get("scored", {}).get(wall, 0)
            if x or y:
                rows.append({"page": key, "rule": wall, "before": x, "after": y, "change": y - x})
                if wall in WALLS and y > x:
                    broken.append(f"{key} {wall} {x} -> {y}")
    new = new_fails(json.loads(pathlib.Path(before).read_text(encoding="utf-8")), json.loads(pathlib.Path(after).read_text(encoding="utf-8")))
    return {"rows": rows, "broken_walls": broken, "new_fails": new, "ok": not broken and not new}


def new_fails(before: dict, after: dict) -> list:
    """Per element: a wall fail in after that was not in before (found 2026-12-12: a dark-text rule fixed 3 green
    chips and broke 1 blue chip while the count went down)."""
    key = lambda f: (f["wall"], f["el"], f.get("path", ""), f["text"])
    new = []
    for page, v in after.items():
        old = {key(f) for f in before.get(page, {}).get("fails", [])}
        new += [f"{page} {f['wall']} {f['el']} '{f['text'][:30]}' {f['value']}" for f in v["fails"] if f["wall"] in WALLS and key(f) not in old]
    return new


def pair_compare(results_path: str) -> dict:
    """A pair run (pair=True): each page measured without and with the css on the same load. Same rows as compare."""
    r = json.loads(pathlib.Path(results_path).read_text(encoding="utf-8"))
    before = {k: v for k, v in r.items() if not k.endswith("~after")}
    after = {k[:-6]: v for k, v in r.items() if k.endswith("~after")}
    d = pathlib.Path(results_path).parent
    (d / "before.json").write_text(json.dumps(before), encoding="utf-8")
    (d / "after.json").write_text(json.dumps(after), encoding="utf-8")
    return compare(str(d / "before.json"), str(d / "after.json"))
