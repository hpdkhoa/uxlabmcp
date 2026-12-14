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


def test_overlap_and_select_text_are_walls(planted):
    # the owner, 2026-12-12: "Add both as walls" (text drawn over text; the text inside a select box)
    s, out = planted
    r = json.loads((out / "results.json").read_text(encoding="utf-8"))
    for size in ("desk", "phone"):
        assert s["pages"][f"planted-{size}"]["walls"].get("text-overlap", 0) == 1
        cuts = [f for f in r[f"planted-{size}"]["fails"] if f["wall"] == "cut-text" and f["el"].startswith("select")]
        assert cuts and "hidden in the select" in cuts[0]["value"], cuts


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


def test_pair_flags_a_new_fail_even_when_the_count_falls(tmp_path):
    # two low-contrast texts fixed, one good text made bad: the count falls 2 -> 1, the new fail still breaks the wall
    page = tmp_path / "p.html"
    page.write_text("<!doctype html><body style='background:#1a1a1a;color:#f8f8f8;font:20px Tahoma'>"
                    "<p class=a style='color:#444'>low one</p><p class=b style='color:#444'>low two</p><p class=c>good</p></body>", encoding="utf-8")
    css = ".a,.b{color:#eee!important} .c{color:#333!important}"
    s = gate.run(str(tmp_path / "o"), pages=[["p", page.resolve().as_uri()]], css=css, pair=True, settle_ms=600, sizes=[gate.DESK])
    c = gate.pair_compare(s["results"])
    assert any("good" in n for n in c["new_fails"]) and not c["ok"]


def test_dist_serves_a_built_bundle_on_the_same_origin(tmp_path):
    # a code change measured before it is deployed: the page's own files come from the dist folder
    import http.server, threading, functools
    site = tmp_path / "site"; site.mkdir(); (site / "index.html").write_text("<!doctype html><body style='font:12px Tahoma'><p>old live page</p></body>", encoding="utf-8")
    dist = tmp_path / "dist"; dist.mkdir(); (dist / "index.html").write_text((FIX / "clean.html").read_text(encoding="utf-8"), encoding="utf-8")
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(site)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        base = f"http://127.0.0.1:{srv.server_address[1]}"
        live = gate.run(str(tmp_path / "live"), base=base, pages=[["p", "/"]], settle_ms=600)
        built = gate.run(str(tmp_path / "built"), base=base, pages=[["p", "/"]], settle_ms=600, dist=str(dist))
    finally:
        srv.shutdown()
    assert not live["pass"] and built["pass"], (live["pages"], built["pages"])
    assert "/index.html" in json.loads((tmp_path / "built" / "dist.json").read_text(encoding="utf-8"))["served"]
    c = gate.compare(str(tmp_path / "built" / "results.json"), str(tmp_path / "live" / "results.json"))
    assert c["new_fails"] and not c["ok"]


def test_word_split_and_spill_are_measured(planted):
    # the owner, 2026-12-12: "the next section got overflow and word shreded on multiple lines which cannot read"
    s, out = planted
    r = json.loads((out / "results.json").read_text(encoding="utf-8"))
    for size in ("desk", "phone"):
        p = s["pages"][f"planted-{size}"]["walls"]  # walls since 2026-12-12 ("Both walls")
        assert p.get("word-split", 0) >= 1 and p.get("text-spill", 0) >= 1, p
        splits = [f["value"] for f in r[f"planted-{size}"]["fails"] if f["wall"] == "word-split"]
        assert any("collabora" in v for v in splits), splits


def test_a_path_wider_than_its_own_line_may_break_but_not_in_a_squeezed_box(tmp_path):
    # the owner, 2026-12-13: "G: own line, 11rem floor"
    s = gate.run(str(tmp_path), pages=[["paths", (FIX / "paths.html").resolve().as_uri()]], settle_ms=500)
    r = json.loads((tmp_path / "results.json").read_text(encoding="utf-8"))
    for size in ("desk", "phone"):
        splits = [f["text"] for f in r[f"paths-{size}"]["fails"] if f["wall"] == "word-split"]
        assert not any("CLAUDE" in t for t in splits), splits  # the list line path: allowed
        assert any("d.md" in t or "K:" in t for t in splits), splits  # the squeezed box: still a fail


def test_text_inside_a_box_is_held_to_the_font_floor(tmp_path):
    # s10 (2026-12-14): the left panel search box drew its text at 9.8 px and the gate missed it: a text box has no
    # text node, its words are its value or placeholder. A box under 13 px is a font-floor fail; one at 16 px passes.
    page = tmp_path / "boxes.html"
    page.write_text('<!doctype html><body style="font:30px Tahoma;background:#1a1a1a;color:#f8f8f8">'
                    '<input id="small" placeholder="Search all sessions" style="font-size:9.8px">'
                    '<textarea id="note" style="font-size:9px">a draft</textarea>'
                    '<input id="ok" placeholder="Search records" style="font-size:16px">'
                    '<input type="checkbox"></body>', encoding="utf-8")
    s = gate.run(str(tmp_path / "out"), pages=[["boxes", page.resolve().as_uri()]], settle_ms=300)
    r = json.loads((tmp_path / "out" / "results.json").read_text(encoding="utf-8"))
    for size in ("desk", "phone"):
        floor = [f for f in r[f"boxes-{size}"]["fails"] if f["wall"] == "font-floor"]
        assert sorted(f["text"] for f in floor) == ["Search all sessions", "a draft"], floor


def test_a_card_opened_on_a_phone_is_measured(tmp_path):
    # P18 (the owner, 2026-12-14: "Build P18"): a result card opened on a phone made the page 430 px wide on 390; the
    # gate never opened one and missed it. With open_first the phone size clicks the first match and measures again.
    page = tmp_path / "card.html"
    page.write_text('<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0;font:17px Tahoma;background:#1a1a1a;color:#f8f8f8">'
                    '<div style="display:grid;grid-template-columns:1fr"><main><ul><li class="row" '
                    'onclick="document.getElementById(\'c\').hidden=false">a result</li></ul>'
                    '<div id="c" hidden><span style="white-space:nowrap">Mark reviewed and keep this line whole</span>'
                    '<div style="min-width:430px">wide card</div></div></main></div></body>', encoding="utf-8")
    s = gate.run(str(tmp_path / "out"), pages=[["card", page.resolve().as_uri()]], settle_ms=300, open_first=["li.row"])
    assert s["pages"]["card-phone"]["pass"], s["pages"]["card-phone"]  # closed: nothing past the screen
    assert s["pages"]["card-phone~open"]["walls"].get("fits-width", 0) == 1, s["pages"]["card-phone~open"]
    assert "card-desk~open" not in s["pages"]
    assert (tmp_path / "out" / "card-phone-open.png").exists()


def test_a_line_half_under_a_popup_does_not_overlap_the_popup_text(tmp_path):
    # s11 (the owner, 2026-12-14: item popup in the middle of the screen; "Skip covered text"): a page line whose middle
    # is outside the popup but whose end runs under it is hidden there, so the popup's text over it is no overlap.
    # Two texts drawn over each other with no popup between them stay a fail.
    page = tmp_path / "pop.html"
    page.write_text('<!doctype html><body style="margin:0;font:30px Tahoma;background:#1a1a1a;color:#f8f8f8">'
                    '<h1 style="position:absolute;left:10px;top:100px;margin:0;font-size:30px;white-space:nowrap">A long page title that runs under the popup</h1>'
                    '<div style="position:fixed;left:400px;top:80px;width:600px;height:300px;background:#1a1a1a;border:1px solid #555">'
                    '<p style="margin:20px 0 0 10px">Popup row text here</p></div>'
                    '<p style="position:absolute;left:10px;top:600px;margin:0">Overlap one</p>'
                    '<p style="position:absolute;left:30px;top:605px;margin:0">Overlap two</p></body>', encoding="utf-8")
    gate.run(str(tmp_path / "out"), pages=[["pop", page.resolve().as_uri()]], settle_ms=300, sizes=[["desk", 1920, 1080, False]])
    r = json.loads((tmp_path / "out" / "results.json").read_text(encoding="utf-8"))
    over = [f["text"] for f in r["pop-desk"]["fails"] if f["wall"] == "text-overlap"]
    assert not any("popup" in t.lower() for t in over), over
    assert any("Overlap" in t for t in over), over
