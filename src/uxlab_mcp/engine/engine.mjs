// UX Lab engine: node engine.mjs <job.json>
// job: {base, pages: [[name, path]], tabs: bool, only, profile, tmp, out, sizes: [[name, w, h, mobile]], css, chrome, settle_ms}
// Opens each page (or each tab from the page's tab menu) in headless Chrome, measures the readability walls per element,
// writes a marked picture per page and size, and <out>/results.json. Reads only: the one click is the tab menu.
// Walls (UX_RULES.md, approved 2026-12-12): W1 contrast >= 4.5:1 (large text 3:1), W2 no cut text (also the text inside a select box, no text drawn over other text, no word broken over two lines), W3 font >= 13 px and
// body >= 30 px desktop / 17 px phone, W4 no sideways page scroll. Scored: tap size (24 px AA, 44 px AAA).
// W2 exception (the owner, 2026-12-12, "Allowed with Show more"): a line clamp with a Show more button beside it passes.
import { spawn } from "node:child_process";
import fs from "node:fs";
const job = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const OUT = job.out; fs.mkdirSync(OUT, { recursive: true });
const SIZES = job.sizes || [["desk", 1920, 1080, false], ["phone", 390, 844, true]];
const port = 9500 + Math.floor(Math.random() * 400);
const ch = spawn(job.chrome || "C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--remote-debugging-port=" + port, "--user-data-dir=" + (job.profile || job.tmp + "/uxlab-chrome-" + port), "about:blank"]);
let t; for (let i = 0; i < 80 && !t; i++) { await new Promise((r) => setTimeout(r, 250)); try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === "page"); } catch {} }
if (!t) { console.error("chrome did not start"); process.exit(2); }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let id = 0; const wait = {};
// dist: a built bundle served in place of the site's own files, on the site's own origin (so the signed-in profile
// still works): measures a code change before it is deployed. Every other request goes to the site as usual.
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2" };
const served = new Set();
function fromDist(m) {
  const u = new URL(m.params.request.url); let f = decodeURIComponent(u.pathname);
  if (m.params.resourceType === "Document" || f === "/") f = "/index.html";
  const file = job.dist + f; const ext = (f.match(/\.[a-z0-9]+$/i) || [""])[0].toLowerCase();
  if (!f.includes("..") && fs.existsSync(file) && fs.statSync(file).isFile()) {
    served.add(f);
    send("Fetch.fulfillRequest", { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: TYPES[ext] || "application/octet-stream" }, { name: "Cache-Control", value: "no-store" }], body: fs.readFileSync(file).toString("base64") });
  } else send("Fetch.continueRequest", { requestId: m.params.requestId });
}
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && wait[m.id]) wait[m.id](m); else if (m.method === "Fetch.requestPaused") fromDist(m); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) console.error("ERR", JSON.stringify(r.result.exceptionDetails).slice(0, 500)); return r.result.result?.value; };
// s11 (the owner, 2026-12-14: Ctrl + Space search popup; Ctrl + Backspace item popup): a real key press, as a person types it
const KEYS = { space: [" ", "Space", 32], backspace: ["Backspace", "Backspace", 8], escape: ["Escape", "Escape", 27] };
async function press(name, ctrl = false) {
  const [key, code, vk] = KEYS[name]; const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: ctrl ? 2 : 0 };
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base }); await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}
// the tab menu: its button where it is drawn (900 px and narrower), else Ctrl + Space opens it as a popup
const MENU_SEL = ".tab-menu-list [role=menuitem], .tab-menu-list [role=option]:not([data-action])";
async function openMenu() {
  if (await ev("!!document.querySelector('.tab-menu-btn')?.checkVisibility()")) await ev("document.querySelector('.tab-menu-btn').click()");
  else { await ev("document.querySelector('main.main')?.focus()"); await press("space", true); }
  await sleep(500);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await send("Page.enable"); await send("Runtime.enable");
if (job.dist) { await send("Network.enable"); await send("Network.setBypassServiceWorker", { bypass: true }); await send("Fetch.enable", { patterns: [{ urlPattern: job.base + "/*", requestStage: "Request" }] }); }

const MEASURE = (phone) => `(()=>{
const W=document.documentElement.clientWidth, H=innerHeight;
const parse=c=>{const m=c.match(/rgba?\\(([^)]+)\\)/);if(!m)return null;const p=m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number);return [p[0],p[1],p[2],p.length>3?p[3]:1]};
const lum=([r,g,b])=>{const f=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)};return 0.2126*f(r)+0.7152*f(g)+0.0722*f(b)};
const blend=(top,bot)=>{const a=top[3];return [top[0]*a+bot[0]*(1-a),top[1]*a+bot[1]*(1-a),top[2]*a+bot[2]*(1-a),1]};
const bgOf=e=>{const st=[];let p=e;while(p){const c=parse(getComputedStyle(p).backgroundColor);if(c&&c[3]>0){st.push(c);if(c[3]>=1)break}p=p.parentElement}let b=[255,255,255,1];for(let i=st.length-1;i>=0;i--)b=blend(st[i],b);return b};
const ratio=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)};
const name=e=>e.tagName.toLowerCase()+(typeof e.className==='string'&&e.className.trim()?'.'+e.className.trim().split(/\\s+/).slice(0,2).join('.'):'');
const vis=e=>{if(e.checkVisibility&&!e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false; // not drawn: inside a closed details, content-visibility hidden
  const s=getComputedStyle(e);if(s.visibility==='hidden'||s.display==='none'||+s.opacity===0)return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0};
const showMore=e=>{let p=e;for(let i=0;i<3&&p;i++){p=p.parentElement;if(p&&[...p.querySelectorAll('button,a,[role=button]')].some(b=>/show more|show all/i.test(b.textContent)))return true}return false};
const fails=[];const fonts={};let texts=0;const lines=[];
for(const e of document.body.querySelectorAll('*')){
  if(e.closest('#uxmark')||!vis(e))continue;const s=getComputedStyle(e);const r=e.getBoundingClientRect();const box=[r.x,r.y+scrollY,r.width,r.height];
  const own=[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim().length>0);
  if(own&&!['SCRIPT','STYLE','svg'].includes(e.tagName)){
    texts++;const px=+(parseFloat(s.fontSize)*(e.currentCSSZoom||1)).toFixed(2);fonts[px]=(fonts[px]||0)+1;
    const fg=parse(s.color);const bg=bgOf(e);const c=ratio(blend(fg,bg),bg);const bold=+s.fontWeight>=700;
    const large=px>=24||(bold&&px>=18.66);const need=large?3:4.5;const txt=e.textContent.trim().slice(0,40);
    const path=[];for(let q=e.parentElement,i=0;q&&q!==document.body&&i<3;q=q.parentElement,i++)path.push(name(q));
    const hex=c=>'#'+c.slice(0,3).map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');
    if(c<need-0.005)fails.push({wall:'contrast',el:name(e),path:path.join(' < '),fg:hex(blend(fg,bg)),bg:hex(bg),text:txt,value:+c.toFixed(2),need,box});
    if(px<13)fails.push({wall:'font-floor',el:name(e),text:txt,value:px,need:13,box});
    const cutX=(s.textOverflow==='ellipsis'||s.overflowX==='hidden')&&e.scrollWidth>e.clientWidth+1;
    const clamp=(s.webkitLineClamp&&s.webkitLineClamp!=='none');
    const cutY=(s.overflowY==='hidden'||clamp)&&e.scrollHeight>e.clientHeight+1&&!((clamp||s.maxHeight!=='none')&&showMore(e)); // a clamp (line-clamp or max-height) with Show more beside it passes
    if(cutX||cutY)fails.push({wall:'cut-text',el:name(e),text:txt,value:cutX?(e.scrollWidth-e.clientWidth)+' px hidden sideways':(e.scrollHeight-e.clientHeight)+' px hidden below',need:'0 px',box});
    const own2=[...e.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent.trim()).join(' ');
    // P13 (the owner, 2026-12-13: "A: gate reads ... as written"): three typed dots are written text (no code cuts with
    // them: a draft list ending "..."); a cut by code ends with "…" and stays a fail, as does a CSS ellipsis (cut-text)
    if(own2.length>1&&/…$/.test(own2))fails.push({wall:'cut-dots',el:name(e),text:txt,value:'ends with …',need:'whole text',box});
    // W2 text spill: a text line drawn past the box that holds it (the nearest box with a border or a background), with
    // nothing on the way clipping it: text running out of its card or chip
    {let box=null;for(let c=e;c&&c!==document.body;c=c.parentElement){const cs=getComputedStyle(c);
       if(c!==e&&(cs.overflowX!=='visible'||cs.overflowY!=='visible'))break; // clipped on the way: the cut-text check owns it
       const bg=parse(cs.backgroundColor);if((bg&&bg[3]>0.05)||parseFloat(cs.borderLeftWidth)>0||parseFloat(cs.borderRightWidth)>0){box=c;break}}
     if(box){const b=box.getBoundingClientRect();for(const n of e.childNodes){if(n.nodeType!==3||!n.textContent.trim())continue;const rg=document.createRange();rg.selectNodeContents(n);
       for(const q of rg.getClientRects()){const over=Math.max(q.right-b.right,b.left-q.left);
         if(q.width>0&&over>2){fails.push({wall:'text-spill',el:name(e),path:path.join(' < '),text:txt,value:Math.round(over)+' px past its box ('+name(box)+')',need:'0 px',box:[q.x,q.y+scrollY,q.width,q.height]});break}}}}}
    // W2 word split (the owner, 2026-12-12: "the next section got overflow and word shreded on multiple lines which cannot
    // read"): a line break inside a word, where no space, hyphen or slash allows one ("dashboa|rd", "accounts| :").
    for(const n of e.childNodes){if(n.nodeType!==3)continue;const T=n.textContent;if(T.trim().length<4)continue;
      const rg=document.createRange();rg.selectNodeContents(n);const rs=[...rg.getClientRects()].filter(q=>q.width>0);
      if(rs.length<2||new Set(rs.map(q=>Math.round(q.top))).size<2)continue; // one line: nothing can split
      let prevTop=null;for(let k=0;k<T.length;k++){if(/\\s/.test(T[k])){continue}
        rg.setStart(n,k);rg.setEnd(n,k+1);const q=rg.getClientRects()[0];if(!q||!q.width)continue;const top=Math.round(q.top);
        if(prevTop!==null&&top>prevTop+2&&k>0&&!/[\\s\\-\\u2010-\\u2014\\/\\u200b]/.test(T[k-1])){
          let a=T.slice(0,k).match(/\\S*$/)[0],b=T.slice(k).match(/^\\S*/)[0];
          // the token may run on in the text nodes before and after (an id inside code, a comma after a link): take the
          // whole run of non-space text in the block that holds it, so a long token made of several nodes is seen whole
          {const blk=e.closest('p,li,td,th,dd,dt,div,h1,h2,h3,h4,figcaption,summary,label,button')||e;const tw=document.createTreeWalker(blk,NodeFilter.SHOW_TEXT);let x,pre='',post='',seen=false;
           while(x=tw.nextNode()){if(x===n){seen=true;continue}if(!seen)pre+=x.textContent;else post+=x.textContent}
           if(a.length===k)a=pre.match(/\\S*$/)[0]+a;if(k+b.length===T.length)b=b+post.match(/^\\S*/)[0];}
          // a token wider than its section (or the screen line) can never fit whole: that break is allowed (a long path or id)
          const sec=e.closest('section,main,dialog')||document.body;let room=Math.min(sec.clientWidth||W,W)-32;
          // the owner, 2026-12-13 ("Card width counts", then "G: own line, 11rem floor"): a path, link or id (a \ / : . _ or digit
          // in it) wider than its own line (the block that holds it, less its padding: a list line, a picture caption) can not fit
          // whole there and may break; the room never goes under 11rem, so a box squeezed narrow still fails; a plain word
          // squeezed in a narrow card stays a fail (the bug of 2026-12-12)
          if(/[\\/:._\d]/.test(a+b)){let c=e;while(c&&c!==sec&&getComputedStyle(c).display.startsWith('inline'))c=c.parentElement;if(c){const cs=getComputedStyle(c);const own=c.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight);const floor=11*parseFloat(getComputedStyle(document.documentElement).fontSize);room=Math.min(room,Math.max(own,floor))}}
          const cv=(window.__uxcv||(window.__uxcv=document.createElement('canvas'))).getContext('2d');cv.font=s.fontWeight+' '+s.fontSize+' '+s.fontFamily;
          if(cv.measureText(a+b).width>room){prevTop=top;continue}
          fails.push({wall:'word-split',el:name(e),path:path.join(' < '),text:(a+'|'+b).slice(0,40),value:'"'+a.slice(-12)+'|'+b.slice(0,12)+'" broken over 2 lines',need:'whole words',box:[q.x,q.y+scrollY,Math.max(q.width,6),q.height]})}
        prevTop=top}}
    // the glyph boxes of its own text lines, for the overlap wall (the owner, 2026-12-12: "Add both as walls")
    for(const n of e.childNodes){if(n.nodeType!==3||!n.textContent.trim())continue;const rg=document.createRange();rg.selectNodeContents(n);
      for(const q of rg.getClientRects()){let L=q.left,T=q.top,R=q.right,B=q.bottom;
        // only the part that shows: cut by every box on the way up that hides its overflow (a clamp's hidden lines draw nothing)
        for(let c=e;c&&c!==document.body;c=c.parentElement){const cs=getComputedStyle(c);if(cs.overflowX!=='visible'||cs.overflowY!=='visible'){const b=c.getBoundingClientRect();L=Math.max(L,b.left);T=Math.max(T,b.top);R=Math.min(R,b.right);B=Math.min(B,b.bottom)}}
        // covered: a line on screen under a solid background drawn on top of it (a popup's card over the page) is not drawn;
        // text on top with no solid background behind it still counts as an overlap
        const mx=(L+R)/2,my=(T+B)/2;if(mx>=0&&my>=0&&mx<W&&my<H){const top=document.elementFromPoint(mx,my);if(top&&!e.contains(top)&&!top.contains(e)&&!(top.closest&&top.closest('#uxmark'))){let hid=false;for(let q=top;q&&!q.contains(e);q=q.parentElement){const bq=parse(getComputedStyle(q).backgroundColor);if(bq&&bq[3]>=0.95){hid=true;break}}if(hid)continue}}
        if(R-L>1&&B-T>1)lines.push({e,txt,x:L,y:T+scrollY,w:R-L,h:B-T})}}
  }
  // W3 text inside a box (s10, 2026-12-14: a 9.8 px search box was missed): a text box has no text node; its words are its
  // value, else its placeholder (a textarea typed in the page source has a text node, measured above). Held to the font floor at its drawn size.
  if(!own&&(e.tagName==='TEXTAREA'||(e.tagName==='INPUT'&&!/^(checkbox|radio|range|color|file|hidden|button|submit|reset|image)$/.test(e.type)))&&(e.value||e.placeholder)){
    texts++;const px=+(parseFloat(s.fontSize)*(e.currentCSSZoom||1)).toFixed(2);fonts[px]=(fonts[px]||0)+1;
    if(px<13)fails.push({wall:'font-floor',el:name(e),text:(e.value||e.placeholder).trim().slice(0,40),value:px,need:13,box})}
  // W2 select text: the picked option's text wider than the box can show (the arrow takes 20 px unless appearance is none)
  if(e.tagName==='SELECT'&&e.selectedIndex>=0){const o=e.options[e.selectedIndex];const t=(o?o.text:'').trim();
    if(t){const cv=(window.__uxcv||(window.__uxcv=document.createElement('canvas'))).getContext('2d');cv.font=s.fontWeight+' '+s.fontSize+' '+s.fontFamily;
      const need=cv.measureText(t).width,arrow=s.appearance==='none'||s.webkitAppearance==='none'?0:20;
      const room=e.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight)-arrow;
      if(need>room+1)fails.push({wall:'cut-text',el:name(e),text:t.slice(0,40),value:Math.round(need-room)+' px of the picked text hidden in the select',need:'0 px',box})}}
  let inScroll=false,p=e.parentElement;while(p&&p!==document.body){const o=getComputedStyle(p).overflowX;if(o==='auto'||o==='scroll'||o==='hidden'){inScroll=true;break}p=p.parentElement}
  if(!inScroll&&r.right>W+0.5&&s.position!=='fixed')fails.push({wall:'past-screen',el:name(e),text:(e.textContent||'').trim().slice(0,40),value:Math.round(r.right-W)+' px past '+W,need:'0 px',box:[r.x,r.y+scrollY,Math.min(r.width,W-r.x),r.height]});
  if(e.matches('button,a[href],input,select,textarea,[role=button],summary')){
    const m=Math.min(r.width,r.height);if(m<24)fails.push({wall:'tap-score',el:name(e),text:(e.textContent||e.value||'').trim().slice(0,40),value:Math.round(r.width)+' x '+Math.round(r.height),need:'24 (AA), 44 (AAA)',box});
  }
}
// W2 text overlap: two texts drawn on top of each other (neither holds the other), counted once per pair of elements.
// A pair counts when the glyph boxes cross by more than 4 px sideways and more than a third of the shorter line's height.
{const cell=200,grid=new Map(),seen=new Set();let uid=0;lines.forEach((l,i)=>{for(let gx=Math.floor(l.x/cell);gx<=Math.floor((l.x+l.w)/cell);gx++)for(let gy=Math.floor(l.y/cell);gy<=Math.floor((l.y+l.h)/cell);gy++){const k=gx+','+gy;if(!grid.has(k))grid.set(k,[]);grid.get(k).push(i)}});
for(const ids of grid.values())for(let a=0;a<ids.length;a++)for(let b=a+1;b<ids.length;b++){const A=lines[ids[a]],B=lines[ids[b]];if(A.e===B.e||A.e.contains(B.e)||B.e.contains(A.e))continue;
  const ox=Math.min(A.x+A.w,B.x+B.w)-Math.max(A.x,B.x),oy=Math.min(A.y+A.h,B.y+B.h)-Math.max(A.y,B.y);if(ox<=4||oy<=Math.min(A.h,B.h)/3)continue;
  // s11 ("Skip covered text", 2026-12-13): where the two cross, a line under a solid popup is not drawn there; a page
  // line half under a popup crosses the popup's own text only in its hidden part (the gate read its middle only)
  {const cx=Math.max(A.x,B.x)+ox/2,cy=Math.max(A.y,B.y)+oy/2-scrollY;if(cx>=0&&cy>=0&&cx<W&&cy<H){const top=document.elementFromPoint(cx,cy);
   const under=(e)=>{if(!top||e.contains(top)||top.contains(e)||(top.closest&&top.closest('#uxmark')))return false;for(let q=top;q&&!q.contains(e);q=q.parentElement){const bq=parse(getComputedStyle(q).backgroundColor);if(bq&&bq[3]>=0.95)return true}return false};
   if(under(A.e)||under(B.e))continue}}
  for(const x of [A.e,B.e])if(x.__uxid===undefined)x.__uxid=++uid;const key=Math.min(A.e.__uxid,B.e.__uxid)+'|'+Math.max(A.e.__uxid,B.e.__uxid);if(seen.has(key))continue;seen.add(key);
  fails.push({wall:'text-overlap',el:name(A.e)+' + '+name(B.e),text:(A.txt+' / '+B.txt).slice(0,60),value:Math.round(ox)+' x '+Math.round(oy)+' px drawn over each other',need:'0 px',box:[Math.max(A.x,B.x),Math.max(A.y,B.y),Math.max(ox,4),Math.max(oy,4)]})}}
const bodyPx=parseFloat(getComputedStyle(document.body).fontSize);const needBody=${phone ? 17 : 30};
if(bodyPx<needBody)fails.push({wall:'font-body',el:'body',text:'body text size',value:bodyPx,need:needBody,box:[0,0,0,0]});
const sw=document.documentElement.scrollWidth;if(sw>W+1)fails.push({wall:'fits-width',el:'page',text:'page scrolls sideways',value:sw+' px wide on '+W,need:W+' px',box:[0,0,0,0]});
return JSON.stringify({screen:W+' x '+H,root:getComputedStyle(document.documentElement).fontSize,body:bodyPx,texts,fonts,pageHeight:document.documentElement.scrollHeight,fails});
})()`;

const MARK = (list) => `(()=>{const L=${JSON.stringify(list)};const col={contrast:'#ff3b30','font-floor':'#ff9500','cut-text':'#ff2d55','cut-dots':'#ff2d55','text-overlap':'#ff2d55','word-split':'#ff2d55','text-spill':'#ff2d55','past-screen':'#af52de','tap-score':'#ffd60a'};
const host=document.createElement('div');host.id='uxmark';host.style.cssText='position:absolute;left:0;top:0;pointer-events:none;z-index:2147483647';document.body.appendChild(host);
L.forEach((f,i)=>{if(!f.box[2])return;const d=document.createElement('div');d.style.cssText='position:absolute;box-sizing:border-box;border:2px solid '+col[f.wall]+';left:'+f.box[0]+'px;top:'+f.box[1]+'px;width:'+f.box[2]+'px;height:'+f.box[3]+'px';
const t=document.createElement('span');t.textContent=(i+1)+' '+f.wall+' '+f.value;t.style.cssText='position:absolute;left:0;top:-15px;font:11px/14px Tahoma;background:'+col[f.wall]+';color:#000;padding:0 3px;white-space:nowrap';d.appendChild(t);host.appendChild(d)});})()`;
const INJECT = (css) => `(()=>{let s=document.getElementById('uxlab-css');if(!s){s=document.createElement('style');s.id='uxlab-css';document.head.appendChild(s)}s.textContent=${JSON.stringify(css)}})()`;

const all = {}; const SETTLE = job.settle_ms || 3500;
const jobs = [];
if (job.tabs) {
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: job.base + "/" }); await sleep(4000);
  // the menu also lists actions (Start a session, Start a plan) under the tabs, marked data-action: never opened as tabs
  for (let i = 0; i < 40 && !(await ev("!!document.querySelector('.tab-menu-btn, main.main')")); i++) await sleep(500); // a slow first load (dist) waits up to 20 s more
  await openMenu();
  const names = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll(${JSON.stringify(MENU_SEL)})].map(b=>b.childNodes[0].textContent.trim()))`) || "[]");
  if (!names.length) console.error("no tab menu: not signed in?");
  for (const n of names) if (!job.only || job.only.includes(n.toLowerCase())) jobs.push([n.toLowerCase(), "/", n]);
} else for (const [p, path] of job.pages) jobs.push([p, path, null]);
for (const [pname, path, tabName] of jobs) for (const [sname, w, h, mob] of SIZES) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: mob ? 2 : 1, mobile: mob });
  await send("Page.navigate", { url: /^(file|https?):/.test(path) ? path : job.base + path });
  await sleep(tabName ? 6000 : SETTLE);
  if (tabName) {
    await openMenu();
    await ev(`[...document.querySelectorAll(${JSON.stringify(MENU_SEL)})].find(b=>b.childNodes[0].textContent.trim()===${JSON.stringify(tabName)})?.click()`);
    await sleep(5000);
  }
  // open_all: every folded section and closed details opened first, so all the text the page can show is measured (the
  // owner, 2026-12-12: "validate all text display"); folds live in this profile's localStorage only
  if (job.open_all) for (let r = 0; r < 4; r++) {
    const n = await ev("(()=>{let n=0;for(const b of document.querySelectorAll('button.sec-head[aria-expanded=false]')){b.click();n++}for(const d of document.querySelectorAll('details:not([open])')){d.open=true;n++}return n})()");
    if (!n) break; await sleep(2000);
  }
  // pair: the same loaded page measured without and then with the css, so before and after share data and view
  // open_first (P18, the owner, 2026-12-14: "Build P18", with the check taught to open a card on phones): a card opened
  // on a phone made the page 430 px wide on 390 and the gate, which never opened one, missed it. On the phone size the
  // first element that matches is clicked after the plain rows and the page is measured again as its own "~open" row.
  const phases = job.pair && job.css ? ["", "~after"] : [""];
  // s11: a tab pick on a wide screen opens the tab's item popup; it is measured as its own "~items" row, then Escape
  // closes it and the body is measured
  if (tabName && (await ev("!!document.querySelector('aside.items-pop')?.checkVisibility()"))) phases.unshift("~items");
  if (mob && job.open_first && job.open_first.length) phases.push("~open");
  for (const phase of phases) {
    if (phase === "" && phases[0] === "~items") { await press("escape"); await sleep(800); }
    if (phase === "~open") {
      await ev("document.getElementById('uxmark')?.remove()");
      const hit = await ev(`(()=>{for(const q of ${JSON.stringify(job.open_first)}){const e=document.querySelector(q);if(e){e.scrollIntoView({block:'center'});e.click();return q}}return ''})()`);
      if (!hit) { console.log(`${pname}-${sname}~open: nothing to open`); continue; }
      await sleep(SETTLE);
    } else if (job.css && (phase || !job.pair)) { await ev(INJECT(job.css)); await sleep(800); }
    await ev("document.getElementById('uxmark')?.remove()");
    await ev("document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))"); // painted before it is read
    const res = JSON.parse(await ev(MEASURE(mob)));
    res.url = path; res.css = !!(job.css && (phase === "~after" || !job.pair)); all[`${pname}-${sname}${phase}`] = res;
    await ev(MARK(res.fails.filter((f) => f.box[2] && (!job.mark || job.mark.includes(f.wall))).slice(0, job.max_marks || 60)));
    const s = await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: w, height: Math.min(res.pageHeight, 4000), scale: 1 }, captureBeyondViewport: true });
    fs.writeFileSync(`${OUT}/${pname}-${sname}${phase ? "-" + phase.slice(1) : ""}.png`, Buffer.from(s.result.data, "base64"));
    const by = {}; for (const f of res.fails) by[f.wall] = (by[f.wall] || 0) + 1;
    console.log(`${pname}-${sname}${phase}: body ${res.body}px, ${res.texts} texts`, JSON.stringify(by));
  }
}
if (job.dist) { fs.writeFileSync(`${OUT}/dist.json`, JSON.stringify({ folder: job.dist, served: [...served].sort() }, null, 1)); if (!served.has("/index.html")) console.error("dist: index.html never served"); }
fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(all, null, 1));
ws.close(); ch.kill(); process.exit(0);
