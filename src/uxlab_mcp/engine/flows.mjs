// UX Lab flow engine: node flows.mjs <job.json>
// Plan 5061060a s8b. The owner's words (2026-12-12): "I see no steps and flow transition check, is it count as UI UX?"
// Drives each flow in headless Chrome with real mouse input and measures every move between states:
//   1 feedback   something on screen answers a click within 100 ms; a wait over 1 s shows progress (NN/g response-time limits)
//   2 truth      a state the page shows matches the stored state within 5 s (ATTENTION rules: no stale or idle state)
//   3 place      scroll and focus stay on what was used (WCAG 2.4.3); focus never drops to the page body
//   4 jump       layout shift during the move at most 0.1 (Web Vitals CLS; every shift counts, also after the click)
//   5 status     a state change is announced in a live region (WCAG 4.1.3); reduced motion runs no animation
// Scored, never walls (dec:705 keeps walls to readability).
// Writes are held: every request that could change data gets a stub answer {"ok":true} and is listed, never sent.
// Reads pass: GET, the bridge /data ops seq, find, get, count, changes, and the Firestore Listen channel and sign-in.
//
// job: {base, profile, tmp, out, sizes: [[name, w, h, mobile]], dist, reduced_motion: bool, settle_ms,
//       flows: [{name, start: path, steps: [{name, do: "tab"|"click"|"wait", tab, text, sel, within, nth,
//                                            expect: {sel, text}, view: "same"|"new", announce: bool,
//                                            truth: {shown: js -> {id: state}, stored: js -> {id: state} | "planSteps:<planId>"}}]}]}
import { spawn } from "node:child_process";
import fs from "node:fs";
const job = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const OUT = job.out; fs.mkdirSync(OUT, { recursive: true });
const SIZES = job.sizes || [["desk", 1920, 1080, false], ["phone", 390, 844, true]];
const LIMIT = { feedback: 100, progress: 1000, truth: 5000, shift: 0.1, place: 24 };
const port = 9500 + Math.floor(Math.random() * 400);
const ch = spawn(job.chrome || "C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--remote-debugging-port=" + port, "--user-data-dir=" + (job.profile || job.tmp + "/uxlab-chrome-" + port), "about:blank"]);
let t; for (let i = 0; i < 80 && !t; i++) { await new Promise((r) => setTimeout(r, 250)); try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === "page"); } catch {} }
if (!t) { console.error("chrome did not start"); process.exit(2); }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let id = 0; const wait = {};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }); if (r.result?.exceptionDetails) console.error("ERR", JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result?.result?.value; };
// s11 (the owner, 2026-12-14): wider than 900 px the tab menu has no button; Ctrl + Space opens it as a popup
async function ctrlSpace() {
  const base = { key: " ", code: "Space", windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32, modifiers: 2 };
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base }); await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}
async function openMenu() {
  if (await ev(FIND({ sel: ".tab-menu-btn" }))) await click({ sel: ".tab-menu-btn" });
  else { await ev("document.querySelector('main.main')?.focus()"); await ctrlSpace(); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- writes held -------------------------------------------------------------------------------------------------
// "many" is the bridge's batch of reads (dataapi.py lets only reads into it), so it passes like a read
const READ_OPS = new Set(["seq", "find", "get", "count", "changes", "many", "projectStatus"]); // projectStatus: the project report panel (dashboard b6b41a3)
const held = []; let where = ""; const bridges = new Map(); // each bridge url -> its auth, seen on a /data read; the truth reads ask them all
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2" };
// allow_writes (the owner, 2026-12-12: "create new test plan to try and remove after done"): a /data write is sent only
// when every record it touches is a test record: its path names an allowed id, or a new record carries an allowed planId.
// Everything else stays held. Sent writes are listed in "sent".
const ALLOW = new Set(job.allow_writes || []); const sent = [];
function sendable(body) {
  const ws = body.op === "batch" ? body.writes || [] : [body];
  const ok = (w) => typeof w.path === "string" && ([...ALLOW].some((x) => w.path.split("/").includes(x)) || (w.op === "set" && w.data && ALLOW.has(w.data.planId)));
  return ws.length > 0 && ws.every(ok);
}
function verdict(req) {
  const m = req.method.toUpperCase(); const u = new URL(req.url);
  if (m === "GET" || m === "HEAD" || m === "OPTIONS") return "pass";
  if (u.pathname.endsWith("/packs")) { // the avatar packs (bridge avatarpacks.py): list, pictures and get read; the rest write
    let op = null; try { op = JSON.parse(req.postData || "").op; } catch {}
    return ["list", "pictures", "get"].includes(op) ? "pass" : "hold:packs " + (op || "unread body");
  }
  if (u.pathname.endsWith("/data")) {
    let op = null; try { op = JSON.parse(req.postData || "").op; } catch {} // no body seen: held (fail closed)
    if (READ_OPS.has(op)) { const a = Object.entries(req.headers).find(([k]) => k.toLowerCase() === "authorization"); if (a) bridges.set(u.origin + u.pathname.slice(0, -5), a[1]); return "pass"; }
    if (op && ALLOW.size && sendable(JSON.parse(req.postData))) return "send:" + op;
    return "hold:" + (op || "unread body");
  }
  // the bridge's read-only paths (bridge files.py): health answer, file ticket, text, usage, folder list; /restart, /host,
  // /cleanup and /send change things and are held
  if (/^\/(health|ticket|text|usage|list)$/.test(u.pathname)) return "pass";
  if (u.pathname === "/hooks") { // the sub agent hook of a box (bridge agentcap.py, dashboard 1412e77): "state" reads; "install" writes the box's Claude settings and is held
    let action = null; try { action = JSON.parse(req.postData || "").action; } catch {}
    return action === "state" ? "pass" : "hold:hooks " + (action || "unread body");
  }
  if (/firestore\.googleapis\.com/.test(u.host) && /\/Listen\//.test(u.pathname)) return "pass";
  if (/(identitytoolkit|securetoken)\.googleapis\.com/.test(u.host)) return "pass";
  return "hold:" + m + " " + u.pathname.slice(0, 60);
}
function onPaused(p) {
  const v = verdict(p.request);
  if (v.startsWith("send:")) { let paths = []; try { const b = JSON.parse(p.request.postData); paths = (b.op === "batch" ? b.writes : [b]).map((w) => w.op + " " + w.path); } catch {} sent.push({ at: where, what: paths.join(", ").slice(0, 160) }); return send("Fetch.continueRequest", { requestId: p.requestId }); }
  if (v !== "pass") { held.push({ at: where, what: v.slice(5), url: p.request.url.slice(0, 120) }); return send("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }, { name: "Access-Control-Allow-Origin", value: "*" }], body: Buffer.from('{"ok":true}').toString("base64") }); }
  if (job.dist && p.request.url.startsWith(job.base + "/") && p.request.method === "GET") {
    const u = new URL(p.request.url); let f = decodeURIComponent(u.pathname); if (p.resourceType === "Document" || f === "/") f = "/index.html";
    const file = job.dist + f; const ext = (f.match(/\.[a-z0-9]+$/i) || [""])[0].toLowerCase();
    if (!f.includes("..") && fs.existsSync(file) && fs.statSync(file).isFile())
      return send("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: TYPES[ext] || "application/octet-stream" }, { name: "Cache-Control", value: "no-store" }], body: fs.readFileSync(file).toString("base64") });
  }
  send("Fetch.continueRequest", { requestId: p.requestId });
}
const dialogs = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && wait[m.id]) wait[m.id](m);
  else if (m.method === "Fetch.requestPaused") onPaused(m.params);
  else if (m.method === "Page.javascriptDialogOpening") { dialogs.push({ at: where, text: m.params.message.slice(0, 120) }); send("Page.handleJavaScriptDialog", { accept: true }); } };
await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable"); await send("Network.setBypassServiceWorker", { bypass: true });
await send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] }); // every request is seen; writes are held

// ---- in-page probe: one transition window ------------------------------------------------------------------------
const ARM = (expect) => `(()=>{const X=${JSON.stringify(expect || null)};
const old=window.__ux;if(old){old.mo.disconnect();old.po&&old.po.disconnect();old.stop=1}
const u=window.__ux={t0:null,first:null,paint:null,last:null,busy:null,result:null,live:[],shift:0,shiftV:0,anims:0,stop:0,el:null,y0:scrollY,top0:null};
const inView=n=>{const e=n.nodeType===1?n:n.parentElement;if(!e||!e.isConnected||e.closest('#uxmark'))return false;if(e.checkVisibility&&!e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
  const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth};
// the expected result counts once it is drawn, also below the fold (the owner scrolls to it)
const drawn=e=>{if(!e.isConnected||e.closest('#uxmark'))return false;if(e.checkVisibility&&!e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0};
const BUSY='[aria-busy=true],[role=progressbar],progress,.spinner,.loading,[data-busy]';const BUSYTXT=/\\b(loading|working|starting|sending|saving|running|checking)\\b|…$/i;
const seenExpect=()=>{if(!X)return false;const L=X.sel?[...document.querySelectorAll(X.sel)]:[...document.querySelectorAll('body *')];return L.some(e=>drawn(e)&&(!X.text||(X.sel?(e.textContent||'').includes(X.text):[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.includes(X.text)))))};
u.mo=new MutationObserver(rs=>{if(u.t0===null||u.stop)return;const now=performance.now();let vis=false;
  for(const r of rs){const n=r.target;if(n.nodeType===1&&n.closest&&n.closest('#uxmark'))continue;
    const added=[...(r.addedNodes||[])];if(inView(n)||added.some(inView))vis=true;
    const e=n.nodeType===1?n:n.parentElement;if(e&&e.closest&&e.closest('[aria-live]:not([aria-live=off]),[role=status],[role=alert],[role=log],output'))u.live.push(Math.round(now-u.t0));
    if(u.busy===null){for(const a of [e,...added.filter(x=>x.nodeType===1)])if(a&&a.isConnected&&inView(a)&&(a.matches&&a.matches(BUSY)||a.querySelector&&a.querySelector(BUSY)||BUSYTXT.test((a.textContent||'').trim().slice(-40)))){u.busy=now;break}}}
  if(!vis)return;if(u.first===null){u.first=now;requestAnimationFrame(()=>{u.paint=performance.now()})}u.last=now;
  if(u.result===null&&seenExpect())u.result=now});
u.mo.observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
try{u.po=new PerformanceObserver(l=>{if(u.t0===null)return;for(const x of l.getEntries()){u.shift+=x.value;if(!x.hadRecentInput)u.shiftV+=x.value}});u.po.observe({type:'layout-shift',buffered:false})}catch{}
const tick=()=>{if(u.stop)return;if(u.t0!==null){const n=document.getAnimations().filter(a=>a.playState==='running'&&(a.effect?.getComputedTiming?.().duration||0)>50).length;if(n>u.anims)u.anims=n;
  if(u.result===null&&seenExpect())u.result=performance.now()}requestAnimationFrame(tick)};requestAnimationFrame(tick);
addEventListener('pointerdown',ev=>{if(u.t0===null){u.t0=performance.now();u.el=ev.target;const r=ev.target.getBoundingClientRect();u.top0=r.top;u.y0=scrollY;
  let c=ev.target.parentElement;while(c&&c!==document.body){const o=getComputedStyle(c).overflowY;if((o==='auto'||o==='scroll')&&c.scrollHeight>c.clientHeight)break;c=c.parentElement}u.sc=c&&c!==document.body?c:null;u.sc0=u.sc?u.sc.scrollTop:0}},{capture:true,once:true});
return 1})()`;
const READ = `(()=>{const u=window.__ux;const now=performance.now();const el=u.el;const a=document.activeElement;
const r=el&&el.isConnected?el.getBoundingClientRect():null;const rel=v=>v===null||u.t0===null?null:Math.round(v-u.t0);
return {t0:u.t0!==null,first:rel(u.first),paint:rel(u.paint),last:rel(u.last),busy:rel(u.busy),result:rel(u.result),live:u.live.length,shift:+u.shift.toFixed(3),shiftV:+u.shiftV.toFixed(3),anims:u.anims,
  since:u.last===null?null:Math.round(now-u.last),elapsed:rel(now),scroll:Math.round(scrollY-u.y0),moved:r&&u.top0!==null?Math.round(r.top-u.top0):null,
  kept:!!(el&&el.isConnected),cscroll:u.sc?Math.round(u.sc.scrollTop-u.sc0):0,cname:u.sc?u.sc.tagName.toLowerCase()+(typeof u.sc.className==='string'&&u.sc.className?'.'+u.sc.className.split(' ')[0]:''):'',focus:a&&a!==document.body&&a!==document.documentElement?a.tagName.toLowerCase()+(a.id?'#'+a.id:''):'body'}})()`;

// ---- actions -----------------------------------------------------------------------------------------------------
const FIND = (s) => `(()=>{const S=${JSON.stringify(s)};const root=S.within?document.querySelector(S.within):document;if(!root)return null;
const vis=e=>{if(e.checkVisibility&&!e.checkVisibility({checkVisibilityCSS:true}))return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0};
let L=S.sel?[...root.querySelectorAll(S.sel)]:[...root.querySelectorAll('button,a,[role=button],[role=menuitem],[role=tab],summary,label,input[type=radio],input[type=checkbox]')];
if(S.text)L=L.filter(e=>(e.textContent||e.value||'').trim().replace(/\\s+/g,' ').includes(S.text));L=L.filter(vis);const e=L[S.nth||0];if(!e)return null;
e.scrollIntoView({block:'center',inline:'nearest'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height,label:(e.textContent||e.value||'').trim().slice(0,40)}})()`;
async function click(s) {
  const p = await ev(FIND(s)); if (!p) return null; await sleep(250);
  const q = (await ev(FIND(s))) || p; // after the scroll
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: q.x, y: q.y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: q.x, y: q.y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: q.x, y: q.y, button: "left", clickCount: 1 });
  return q;
}
// truth: the shown states against the stored ones, read again until they match or 5 s pass
async function stored(spec) {
  if (typeof spec === "string" && spec.startsWith("planSteps:")) {
    if (!bridges.size) return { error: "no bridge read seen yet" };
    const o = {};
    for (const [url, auth] of bridges) {
      const r = await fetch(url + "/data", { method: "POST", headers: { Authorization: auth, "Content-Type": "application/json" }, body: JSON.stringify({ op: "find", coll: "planSteps", filters: [["planId", "==", spec.slice(10)]], order: "", desc: false, limit: 0 }) }).catch(() => null);
      const j = r ? await r.json().catch(() => ({})) : {}; const rows = j.rows || j.docs || [];
      for (const x of rows) { const d = x.data || x; if (d.stepId) o[d.stepId] = d.state; }
    }
    return o;
  }
  return await ev(spec);
}
async function truth(tr) {
  const t0 = Date.now(); let last = null;
  while (true) {
    const shown = (await ev(tr.shown)) || {}; const st = await stored(tr.stored);
    if (st && st.error) return { error: st.error };
    const diff = Object.keys(st || {}).filter((k) => k in shown && shown[k] !== st[k]).map((k) => `${k} shows ${shown[k]}, stored ${st[k]}`);
    const ms = Date.now() - t0; last = { compared: Object.keys(st || {}).filter((k) => k in shown).length, diff, ms };
    if (!diff.length || ms > LIMIT.truth) return last;
    await sleep(400);
  }
}

// ---- marks and pictures ------------------------------------------------------------------------------------------
const MARK = (box, lines, ok) => `(()=>{document.getElementById('uxmark')?.remove();const h=document.createElement('div');h.id='uxmark';h.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:2147483647';
const B=${JSON.stringify(box)};if(B){const d=document.createElement('div');d.style.cssText='position:absolute;border:3px solid ${ok ? "#30d158" : "#ff3b30"};left:'+(B.x-B.w/2-4)+'px;top:'+(B.y-B.h/2-4)+'px;width:'+(B.w+8)+'px;height:'+(B.h+8)+'px';h.appendChild(d)}
const t=document.createElement('div');t.textContent=${JSON.stringify(lines.join("\n"))};t.style.cssText='position:absolute;right:8px;bottom:8px;max-width:calc(100vw - 16px);box-sizing:border-box;white-space:pre-wrap;font:'+(innerWidth<600?13:16)+'px/1.5 Tahoma;background:#000c;color:#fff;padding:6px 10px;border-left:6px solid ${ok ? "#30d158" : "#ff3b30"}';h.appendChild(t);document.body.appendChild(h)})()`;
const shot = async (file) => { const s = await send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(file, Buffer.from(s.result.data, "base64")); await ev("document.getElementById('uxmark')?.remove()"); };

// ---- run ---------------------------------------------------------------------------------------------------------
const passes = SIZES.map((s) => [...s, false]); if (job.reduced_motion !== false) passes.push(["reduced", SIZES[0][1], SIZES[0][2], SIZES[0][3], true]);
const all = {};
for (const flow of job.flows) for (const [sname, w, h, mob, reduce] of passes) {
  const key = `${flow.name}-${sname}`; where = key; const rows = [];
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: mob ? 2 : 1, mobile: mob });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }] });
  await send("Page.navigate", { url: /^(file|https?):/.test(flow.start) ? flow.start : job.base + (flow.start || "/") });
  await sleep(job.settle_ms || 4000);
  if (job.css) { await ev(`(()=>{const s=document.createElement('style');s.id='uxlab-css';s.textContent=${JSON.stringify(job.css)};document.head.appendChild(s)})()`); await sleep(500); } // a proposed fix, shown before it is built
  for (const [i, st] of flow.steps.entries()) {
    where = `${key} ${i + 1} ${st.name}`;
    // setup: put the page in the start state the step needs, not measured (a fold the profile kept open is closed first)
    if (st.do === "setup") { if (await ev(FIND(st))) { await click(st); await sleep(st.after_ms || 1200); } continue; }
    // skip_if: a step that only opens what may be open already (a phone shows the list first, a desktop the card)
    if (st.skip_if && (await ev(FIND({ sel: st.skip_if, text: st.skip_if_text })))) { rows.push({ step: st.name, skipped: "already shown: " + st.skip_if, fails: [] }); console.log(`${where}: skipped`); continue; }
    await ev(ARM(st.expect)); await sleep(60);
    let box = null;
    if (st.do === "tab") { // the dashboard tab menu: open it (a transition of its own is not measured), then the tab
      await openMenu(); await sleep(500); await ev(ARM(st.expect)); await sleep(60);
      box = await click({ sel: ".tab-menu-list [role=menuitem], .tab-menu-list [role=option]:not([data-action])", text: st.tab });
      if (!box) { await sleep(1500); await openMenu(); await sleep(800); await ev(ARM(st.expect)); await sleep(60); box = await click({ sel: ".tab-menu-list [role=menuitem], .tab-menu-list [role=option]:not([data-action])", text: st.tab }); } // the menu was slow: once more
    } else if (st.do === "click") box = await click(st);
    if (st.do !== "wait" && !box) { rows.push({ step: st.name, error: "not found: " + JSON.stringify({ sel: st.sel, text: st.text || st.tab }) }); console.log(`${where}: not found`); break; }
    // settle: 1 s with no visible change after the expected result (or the first change), 12 s at most
    let m; const t0 = Date.now();
    while (true) { await sleep(150); m = await ev(READ); const done = (st.expect ? m.result !== null : m.first !== null) && m.since !== null && m.since > 1000;
      if (done || Date.now() - t0 > (st.timeout_ms || 12000)) break; }
    const resultMs = st.expect ? m.result : m.last;
    const r = { step: st.name, feedback_ms: m.paint ?? m.first, result_ms: resultMs, progress_ms: m.busy, live: m.live, shift: m.shift, shift_vitals: m.shiftV, anims: m.anims, scroll: m.scroll, box_scroll: m.cscroll, box: m.cname, moved: m.moved, focus: m.focus, kept: m.kept, held: held.filter((x) => x.at === where).length };
    const fail = [];
    if (r.feedback_ms === null) fail.push("no visible answer to the click");
    else if (r.feedback_ms > LIMIT.feedback) fail.push(`answer after ${r.feedback_ms} ms (limit 100)`);
    if (st.expect && resultMs === null) fail.push("expected result never showed");
    if ((resultMs ?? 0) > LIMIT.progress && (r.progress_ms === null || r.progress_ms > LIMIT.progress)) fail.push(`waited ${resultMs} ms with no progress shown within 1 s`);
    // jump counts as Web Vitals does: not the shift in the 0.5 s after a click (the owner, 2026-12-12: "Web Vitals count")
    if (r.shift_vitals > LIMIT.shift) fail.push(`layout shift ${r.shift_vitals} (limit 0.1, Web Vitals count; ${r.shift} with the shift right after the click)`);
    // place: in the same view the used item stays where the eye left it (at most 24 px on screen), or the page did not scroll
    if (st.view === "same" && (r.moved !== null ? Math.abs(r.moved) > LIMIT.place : Math.abs(r.scroll) > 2)) fail.push(`place lost: the used item moved ${r.moved ?? "away"} px on screen, page scroll ${r.scroll} px${r.box ? `, ${r.box} scrolled ${r.box_scroll} px` : ""}`);
    if (r.focus === "body" && !r.kept) fail.push("focus dropped to the page body (the used item is gone)");
    if (st.announce && !r.live) fail.push("change not announced (no live region)");
    if (reduce && r.anims > 0) fail.push(`${r.anims} animation(s) run with reduced motion on`);
    if (st.truth && !reduce) { const tr = await truth(st.truth); r.truth = tr; if (tr.error) r.truth_note = tr.error; else if (tr.diff.length) fail.push(`stale: ${tr.diff.slice(0, 3).join("; ")} after ${tr.ms} ms`); }
    r.fails = fail; rows.push(r);
    const lines = [`${i + 1} ${st.name}`, `answer ${r.feedback_ms ?? "none"} ms · result ${resultMs ?? "none"} ms · progress ${r.progress_ms ?? "none"}`, `shift ${r.shift} · scroll ${r.scroll} px · focus ${r.focus} · live ${r.live}${reduce ? " · anims " + r.anims : ""}${r.truth ? ` · truth ${r.truth.compared ?? 0} compared, ${r.truth.diff?.length ?? "?"} differ` : ""}`, ...(fail.length ? fail.map((f) => "FAIL " + f) : ["PASS"])];
    await ev(MARK(box, lines, !fail.length)); await shot(`${OUT}/${key}-${i + 1}.png`);
    console.log(`${where}: ${fail.length ? fail.join(" | ") : "pass"}`);
    await sleep(st.after_ms || 300);
  }
  all[key] = { flow: flow.name, size: sname, reduced_motion: reduce, steps: rows };
}

// ---- one strip per flow and size: the marked state pictures with the numbers on each arrow -----------------------
for (const [key, v] of Object.entries(all)) {
  const cells = v.steps.map((r, i) => r.skipped ? "" : `<div class=c><div class=a>${i ? "→" : ""} ${r.skipped ? "skipped" : r.error ? "not found" : `${r.feedback_ms ?? "–"} ms · ${r.result_ms ?? "–"} ms · shift ${r.shift}`}</div><img src="${key}-${i + 1}.png"><div class="n ${r.error || r.fails?.length ? "f" : "p"}">${i + 1} ${r.step}: ${r.error || (r.fails.length ? r.fails.join("; ") : "pass")}</div></div>`).join("");
  fs.writeFileSync(`${OUT}/${key}-strip.html`, `<!doctype html><meta charset=utf-8><style>body{margin:0;background:#1a1a1a;color:#f8f8f8;font:18px/1.6 Tahoma}h1{font-size:22px;margin:10px 16px}.s{display:flex;gap:16px;padding:0 16px 16px}.c{width:${v.size === "phone" ? 300 : 620}px;flex:none}.c img{width:100%;border:1px solid #555}.a{color:#9cf}.n.f{color:#ff6b60}.n.p{color:#5ee07a}</style><h1>${key}: time to answer · time to result · layout shift on each arrow</h1><div class=s>${cells}</div>`);
}
const stripW = Math.max(800, ...Object.values(all).map((v) => 40 + v.steps.length * ((v.size === "phone" ? 300 : 620) + 16)));
await send("Emulation.setEmulatedMedia", { features: [] });
for (const key of Object.keys(all)) {
  await send("Emulation.setDeviceMetricsOverride", { width: stripW, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: "file:///" + OUT.replace(/\\/g, "/").replace(/^\/+/, "") + `/${key}-strip.html` }); await sleep(800);
  const hgt = await ev("document.documentElement.scrollHeight");
  const s = await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: stripW, height: Math.min(hgt, 3000), scale: 1 }, captureBeyondViewport: true });
  fs.writeFileSync(`${OUT}/${key}-strip.png`, Buffer.from(s.result.data, "base64"));
}
fs.writeFileSync(`${OUT}/flows.json`, JSON.stringify({ limits: LIMIT, held, sent, allow_writes: [...ALLOW], dialogs, bridges_seen: bridges.size, flows: all }, null, 1));
ws.close(); ch.kill(); process.exit(0);
