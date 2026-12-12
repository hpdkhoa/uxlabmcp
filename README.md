# UX Lab (uxlab-mcp)

An MCP server that measures web pages against readability walls and gives numbers and marked pictures, never taste.

- Walls: text contrast at least 4.5:1 (large text 3:1), no cut text, font at least 13 px with body 30 px desktop and
  17 px phone, no sideways page scroll at 390 px. A line clamp with a visible Show more passes.
- Scored: tap size (24 px, aim 44).
- Sizes: 1920 x 1080 and 390 x 844 (iPhone 13 Pro).

## Tools

| Tool | What it does |
|---|---|
| rules | the rule set with sources and measures |
| measure_page | open paths of a site, measure both sizes; `css` shows a proposed fix before it is built |
| measure_tabs | open each tab from a signed-in page's tab menu (a Chrome profile signed in once) |
| measure_file | one html file |
| compare | before vs after per page and rule; `broken_walls` lists any wall that grew |
| measure_flows | step and flow transitions (scored, never walls): drives each flow with real clicks, every write held |

## Transitions (measure_flows)

Each click in a flow is one transition, measured at both sizes and once more with reduced motion:

| Measure | Pass when | Source |
|---|---|---|
| feedback | something on screen answers within 100 ms | NN/g response-time limits |
| progress | a wait over 1 s shows progress (aria-busy, progressbar, spinner, "Loading…") within 1 s | NN/g |
| truth | each shown state equals the stored state within 5 s | the owner's board rules (no stale state) |
| place | the used item stays within 24 px on screen; focus never drops to the body | WCAG 2.4.3 |
| jump | layout shift during the move at most 0.1 (every shift counts) | Web Vitals CLS |
| status | a change the step names is announced in a live region | WCAG 4.1.3 |
| motion | no animation runs with reduced motion on | WCAG 2.3.3 |

Writes are held: a POST that is not a known read (bridge `/data` ops seq, find, get, count, changes; `/health`,
`/ticket`, `/text`, `/usage`, `/list`; the Firestore Listen channel; sign-in) gets a stub `{"ok":true}` and is listed,
never sent. One marked strip picture per flow and size: each state with its numbers, time and shift on each arrow.

## Needs

- Python 3.10+, `mcp>=2.0`; Node 22+ (built-in WebSocket); Google Chrome.
- `UXLAB_TMP`: scratch folder (default K:/tmp when present).

## Run

```
claude mcp add --scope user uxlab -e PYTHONPATH=<repo>/src -- python -m uxlab_mcp
PYTHONPATH=src python -m pytest tests
```
