"""s8b transitions on a planted page: the good move passes, each planted slow, jump, lost place, stale or moving
transition is caught with its numbers (the owner, 2026-12-12: "I see no steps and flow transition check")."""
import json
import pathlib

import pytest

from uxlab_mcp import gate

FIX = (pathlib.Path(__file__).parent / "fixtures" / "flows.html").resolve().as_uri()
SHOWN = "(()=>Object.fromEntries([...document.querySelectorAll('[data-st]')].map(e=>[e.dataset.st,e.textContent.trim()])))()"
STORED = "(()=>({...window.__store}))()"


def step(name, sel, expect, **kw):
    return {"name": name, "do": "click", "sel": sel, "expect": {"sel": "#out", "text": expect}, "view": "same", **kw}


FLOW = {"name": "planted", "start": FIX, "steps": [
    step("good", "#good", "Good done", announce=True, truth={"shown": SHOWN, "stored": STORED}),
    step("slow", "#slow", "Slow done"),
    step("jump", "#jump", "banner"),
    step("gone", "#gone", "Gone done"),
    step("stale", "#stale", "Stale done", truth={"shown": SHOWN, "stored": STORED}),
    step("anim", "#anim", "Anim done"),
]}
FLOW["steps"][2]["expect"] = {"sel": "#top div", "text": "banner"}


@pytest.fixture(scope="module")
def run(tmp_path_factory):
    out = tmp_path_factory.mktemp("flows")
    return gate.run_flows(str(out), [FLOW], sizes=[gate.DESK], settle_ms=800), out


def fails(s, size, name):
    return next(x for x in s["flows"][f"planted-{size}"]["steps"] if x["step"] == name)["fails"]


def test_good_move_passes(run):
    s, _ = run
    assert fails(s, "desk", "good") == []


def test_each_planted_transition_is_caught(run):
    s, _ = run
    assert any("no progress" in f for f in fails(s, "desk", "slow")), fails(s, "desk", "slow")
    assert any("layout shift" in f for f in fails(s, "desk", "jump")), fails(s, "desk", "jump")
    assert any("place lost" in f for f in fails(s, "desk", "jump")), fails(s, "desk", "jump")
    assert any("focus dropped" in f for f in fails(s, "desk", "gone")), fails(s, "desk", "gone")
    assert any("stale: s1 shows now, stored done" in f for f in fails(s, "desk", "stale")), fails(s, "desk", "stale")
    assert any("reduced motion" in f for f in fails(s, "reduced", "anim")), fails(s, "reduced", "anim")
    assert not any("reduced motion" in f for f in fails(s, "desk", "anim"))


def test_numbers_and_strips(run):
    s, out = run
    r = json.loads((out / "flows.json").read_text(encoding="utf-8"))
    good = r["flows"]["planted-desk"]["steps"][0]
    assert good["feedback_ms"] is not None and good["feedback_ms"] <= 100, good
    assert good["live"] >= 1 and good["truth"]["diff"] == []
    slow = r["flows"]["planted-desk"]["steps"][1]
    assert slow["result_ms"] >= 1500, slow
    for key in ("planted-desk", "planted-reduced"):
        assert (out / f"{key}-strip.png").stat().st_size > 5000
    assert s["held_writes"] == 0  # a file page makes no request to hold


def test_writes_are_held(tmp_path):
    """A click that writes (POST /data op set) gets a stub answer and never reaches the server; a read (op find, op many) does."""
    import http.server
    import threading
    got = []
    page = (b"<!doctype html><meta charset=utf-8><body style='font:30px Tahoma;background:#1a1a1a;color:#f8f8f8'>"
            b"<button id=w>Write</button><p id=o></p><script>"
            b"const P=(op)=>fetch('/data',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer t'},body:JSON.stringify({op})});"
            b"document.getElementById('w').onclick=async()=>{await P('find');await P('many');const r=await P('set');document.getElementById('o').textContent='Saved '+(await r.text())};"
            b"</script>")

    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200); self.send_header("Content-Type", "text/html"); self.end_headers(); self.wfile.write(page)

        def do_POST(self):
            got.append(json.loads(self.rfile.read(int(self.headers["Content-Length"])))["op"])
            self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(b'{"rows":[]}')

        def log_message(self, *a):
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        base = f"http://127.0.0.1:{srv.server_address[1]}"
        flow = {"name": "write", "start": "/", "steps": [{"name": "write", "do": "click", "sel": "#w", "expect": {"sel": "#o", "text": "Saved"}}]}
        s = gate.run_flows(str(tmp_path), [flow], base=base, sizes=[gate.DESK], reduced_motion=False, settle_ms=800)
    finally:
        srv.shutdown()
    assert got == ["find", "many"], got  # many: the bridge's batch of reads
    assert s["held_writes"] == 1 and s["held"][0]["what"] == "set", s["held"]


def test_allow_writes_sends_only_test_records(tmp_path):
    """allow_writes: a write on a test record is sent; a write on any other record stays held."""
    import http.server
    import threading
    got = []
    page = (b"<!doctype html><meta charset=utf-8><body style='font:30px Tahoma;background:#1a1a1a;color:#f8f8f8'>"
            b"<button id=w>Write</button><p id=o></p><script>"
            b"const P=(b)=>fetch('/data',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});"
            b"document.getElementById('w').onclick=async()=>{await P({op:'update',path:'inbox/TEST1',fields:{a:1}});"
            b"await P({op:'update',path:'inbox/REAL9',fields:{a:1}});await P({op:'set',path:'commands/c1',data:{planId:'PLANT'}});"
            b"await P({op:'batch',writes:[{op:'update',path:'inbox/TEST1'},{op:'update',path:'inbox/REAL9'}]});document.getElementById('o').textContent='Done'};"
            b"</script>")

    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200); self.send_header("Content-Type", "text/html"); self.end_headers(); self.wfile.write(page)

        def do_POST(self):
            b = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            got.append(b.get("path") or b["op"])
            self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(b'{"ok":true}')

        def log_message(self, *a):
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        flow = {"name": "w", "start": "/", "steps": [{"name": "w", "do": "click", "sel": "#w", "expect": {"sel": "#o", "text": "Done"}}]}
        s = gate.run_flows(str(tmp_path), [flow], base=f"http://127.0.0.1:{srv.server_address[1]}", sizes=[gate.DESK],
                           reduced_motion=False, settle_ms=800, allow_writes=["TEST1", "PLANT"])
    finally:
        srv.shutdown()
    assert got == ["inbox/TEST1", "commands/c1"], got
    assert s["held_writes"] == 2 and len(s["sent"]) == 2
