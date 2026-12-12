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

## Needs

- Python 3.10+, `mcp>=2.0`; Node 22+ (built-in WebSocket); Google Chrome.
- `UXLAB_TMP`: scratch folder (default K:/tmp when present).

## Run

```
claude mcp add --scope user uxlab -e PYTHONPATH=<repo>/src -- python -m uxlab_mcp
PYTHONPATH=src python -m pytest tests
```
