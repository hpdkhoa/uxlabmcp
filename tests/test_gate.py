"""The gate on two shipped pages: every planted fail is caught, the clean page passes, compare flags a grown wall."""
import json
import pathlib

import pytest

from uxlab_mcp import gate

FIX = pathlib.Path(__file__).parent / "fixtures"


@pytest.fixture(scope="module")
def planted(tmp_path_factory):
    out = tmp_path_factory.mktemp("planted")
    return gate.run(str(out), pages=[["planted", (FIX / "planted.html").resolve().as_uri()]], settle_ms=800), out


def test_every_planted_fail_is_caught(planted):
    s, _ = planted
    for size in ("desk", "phone"):
        w = s["pages"][f"planted-{size}"]["walls"]
        assert w.get("contrast", 0) >= 1, w
        assert w.get("font-floor", 0) >= 1, w
        assert w.get("cut-text", 0) >= 1, w
        assert w.get("cut-dots", 0) >= 1, w
        assert w.get("font-body", 0) == 1, w
    assert s["pages"]["planted-phone"]["walls"].get("past-screen", 0) >= 1
    assert s["pages"]["planted-phone"]["walls"].get("fits-width", 0) == 1
    assert s["pages"]["planted-phone"]["scored"].get("tap-score", 0) >= 1
    assert not s["pass"]


def test_clamp_with_show_more_passes(planted):
    _, out = planted
    r = json.loads((out / "results.json").read_text(encoding="utf-8"))
    cuts = [f["text"] for f in r["planted-desk"]["fails"] if f["wall"] == "cut-text"]
    assert not any(t.startswith("clamped with a show more") for t in cuts), cuts


def test_clean_page_passes(tmp_path):
    s = gate.run(str(tmp_path), pages=[["clean", (FIX / "clean.html").resolve().as_uri()]], settle_ms=800)
    assert s["pass"], s["pages"]


def test_compare_flags_a_grown_wall(planted, tmp_path):
    _, out = planted
    s = gate.run(str(tmp_path), pages=[["planted", (FIX / "clean.html").resolve().as_uri()]], settle_ms=800)
    better = gate.compare(str(out / "results.json"), str(tmp_path / "results.json"))
    assert better["ok"], better["broken_walls"]
    worse = gate.compare(str(tmp_path / "results.json"), str(out / "results.json"))
    assert not worse["ok"] and worse["broken_walls"]


def test_pair_run_measures_before_and_after_on_one_load(tmp_path):
    css = ".low{color:#ddd} .tiny{font-size:14px}"
    s = gate.run(str(tmp_path), pages=[["planted", (FIX / "planted.html").resolve().as_uri()]], css=css, pair=True, settle_ms=800)
    c = gate.pair_compare(s["results"])
    rows = {(r["page"], r["rule"]): r for r in c["rows"]}
    assert rows[("planted-desk", "contrast")]["after"] < rows[("planted-desk", "contrast")]["before"]
    assert rows[("planted-desk", "font-floor")]["after"] < rows[("planted-desk", "font-floor")]["before"]
    assert (tmp_path / "planted-desk-after.png").exists() and c["ok"]
