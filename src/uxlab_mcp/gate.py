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
FLOWS = pathlib.Path(__file__).parent / "engine" / "flows.mjs"
RULES = pathlib.Path(__file__).parent / "data" / "UX_RULES.md"
# W2 grew word-split and text-spill (the owner, 2026-12-12: "Both walls")
WALLS = ("contrast", "font-floor", "font-body", "cut-text", "cut-dots", "text-overlap", "word-split", "text-spill", "past-screen", "fits-width")
SCORED = ("tap-score",)
# measured and reported, not yet walls (empty: word-split and text-spill became walls 2026-12-12)
PROPOSED: tuple = ()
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
        timeout: int = 900, dist: str = "", open_all: bool = False, open_first: list | None = None) -> dict:
    node = shutil.which("node")
    if not node:
        raise RuntimeError("node is not on PATH; the engine needs Node 22+ (built-in WebSocket)")
    os.makedirs(out, exist_ok=True)
    job = {"base": base.rstrip("/"), "pages": pages or [], "tabs": tabs, "only": only, "profile": profile,
           "tmp": tmp_root(), "out": out, "sizes": sizes or [DESK, PHONE], "css": css, "pair": pair, "mark": mark, "settle_ms": settle_ms, "dist": dist.replace("\\", "/").rstrip("/"), "open_all": open_all, "open_first": open_first or []}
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
                      "scored": {k: n for k, n in by.items() if k in SCORED},
                      "proposed": {k: n for k, n in by.items() if k in PROPOSED}, "texts": v["texts"], "body_px": v["body"],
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
        for wall in WALLS + SCORED + PROPOSED:
            x = sum(b.get(key, {}).get(g, {}).get(wall, 0) for g in ("walls", "scored", "proposed"))
            y = sum(a.get(key, {}).get(g, {}).get(wall, 0) for g in ("walls", "scored", "proposed"))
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


# ---- s8b: step and flow transitions (scored, never walls; dec:705 keeps walls to readability) ----------------------
# The owner's words (2026-12-12): "I see no steps and flow transition check, is it count as UI UX?"
MEASURES = ("feedback", "progress", "truth", "place", "jump", "status", "motion")


def _measure_of(fail: str) -> str:
    for k, m in (("answer", "feedback"), ("expected result", "feedback"), ("no progress", "progress"), ("stale", "truth"),
                 ("place lost", "place"), ("focus dropped", "place"), ("layout shift", "jump"), ("not announced", "status"),
                 ("reduced motion", "motion")):
        if k in fail:
            return m
    return "other"


def run_flows(out: str, flows: list, *, base: str = "", profile: str | None = None, sizes: list | None = None,
              dist: str = "", reduced_motion: bool = True, settle_ms: int = 4000, timeout: int = 1800,
              allow_writes: list | None = None, css: str = "") -> dict:
    """Drive each flow, every write held (stub answer, listed, never sent), and score each transition."""
    node = shutil.which("node")
    if not node:
        raise RuntimeError("node is not on PATH; the engine needs Node 22+ (built-in WebSocket)")
    os.makedirs(out, exist_ok=True)
    job = {"base": base.rstrip("/"), "profile": profile, "tmp": tmp_root(), "out": out.replace("\\", "/"), "sizes": sizes or [DESK, PHONE],
           "dist": dist.replace("\\", "/").rstrip("/"), "reduced_motion": reduced_motion, "settle_ms": settle_ms, "flows": flows,
           "allow_writes": allow_writes or [], "css": css}
    jf = pathlib.Path(out) / "flows-job.json"
    jf.write_text(json.dumps(job, indent=1), encoding="utf-8")
    p = subprocess.run([node, str(FLOWS), str(jf)], capture_output=True, text=True, timeout=timeout)
    if p.returncode != 0:
        raise RuntimeError(f"flow engine failed ({p.returncode}): {p.stderr[-800:]}")
    return summarize_flows(json.loads((pathlib.Path(out) / "flows.json").read_text(encoding="utf-8")), out, warn=p.stderr)


def summarize_flows(r: dict, out: str = "", warn: str = "") -> dict:
    flows, by = {}, {m: 0 for m in MEASURES}
    for key, v in r["flows"].items():
        rows = []
        for s in v["steps"]:
            if s.get("skipped"):
                continue
            fails = s.get("fails", []) + ([s["error"]] if s.get("error") else [])
            for f in fails:
                m = _measure_of(f)
                by[m] = by.get(m, 0) + 1
            rows.append({"step": s["step"], "fails": fails, "answer_ms": s.get("feedback_ms"), "result_ms": s.get("result_ms"),
                         "shift": s.get("shift"), "shift_vitals": s.get("shift_vitals"), "held_writes": s.get("held", 0)})
        flows[key] = {"transitions": len(rows), "failing": sum(1 for x in rows if x["fails"]), "steps": rows,
                      "strip": str(pathlib.Path(out) / f"{key}-strip.png") if out else ""}
    n = sum(f["transitions"] for f in flows.values())
    bad = sum(f["failing"] for f in flows.values())
    return {"transitions": n, "passing": n - bad, "fails_by_measure": by, "flows": flows, "held_writes": len(r["held"]),
            "held": r["held"][:40], "sent": r.get("sent", []), "dialogs": r["dialogs"], "results": str(pathlib.Path(out) / "flows.json") if out else "",
            "warnings": warn.strip()[-400:]}
