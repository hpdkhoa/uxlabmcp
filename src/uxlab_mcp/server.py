"""UX Lab MCP server: measured readability walls for pages and results.

Tools give numbers and marked pictures, never taste: contrast, cut text, font size, page width, tap size.
"""
import pathlib
import time
from typing import Annotated

from mcp.server.mcpserver import MCPServer
from pydantic import Field

from . import __version__, gate

mcp = MCPServer("uxlab", title="UX Lab", version=__version__, instructions=(
    "UX Lab measures a web page against readability walls: text contrast at least 4.5:1, no cut text, font at least "
    "13 px with body 30 px desktop and 17 px phone, no sideways page scroll at 390 px. Walls are never scored: a page "
    "passes only with 0 wall fails. Call rules first; measure_page or measure_tabs for a baseline; measure again with "
    "css to see a proposed fix before it is built; compare two results to prove a fix and catch a broken wall."))

Out = Annotated[str, Field(description="folder for pictures and results.json; empty: a new folder under the scratch root")]


def _out(out: str, tag: str) -> str:
    return out or str(pathlib.Path(gate.tmp_root()) / "uxlab" / f"{tag}-{time.strftime('%Y%m%d-%H%M%S')}")


@mcp.tool()
def rules() -> str:
    """The approved rule set (walls W1 to W4, scored S1 to S12) with sources and measures."""
    return gate.RULES.read_text(encoding="utf-8")


@mcp.tool()
def measure_page(base: Annotated[str, Field(description="site root, e.g. https://agent.500kv.co or http://localhost:4790")],
                 paths: Annotated[list[str], Field(description="paths to open, e.g. ['/', '/guest']; full file:// or http URLs work too")],
                 out: Out = "", profile: Annotated[str, Field(description="Chrome profile folder for a signed-in page")] = "",
                 css: Annotated[str, Field(description="css put on the page before measuring: a proposed fix, shown before it is built")] = "",
                 phone_only: bool = False, dist: Annotated[str, Field(description="a built bundle folder (vite dist) served in place of the site's files on its own origin: measures a code change before it is deployed")] = "") -> dict:
    """Measure pages at 1920x1080 and 390x844 (iPhone 13 Pro); returns pass, wall fails per page and the marked pictures."""
    pages = [[(p.strip("/").replace("/", "-").replace("?", "-").replace("=", "-") or "root")[:40], p] for p in paths]
    return gate.run(_out(out, "page"), base=base, pages=pages, profile=profile or None, css=css,
                    sizes=[gate.PHONE] if phone_only else None, dist=dist)


@mcp.tool()
def measure_tabs(base: str, profile: Annotated[str, Field(description="Chrome profile folder the owner signed in once")],
                 out: Out = "", only: Annotated[list[str], Field(description="tab names in lower case; empty: every tab")] = [],
                 css: str = "", pair: Annotated[bool, Field(description="with css: measure each tab without and then with the css on the same load (a fair before/after)")] = True,
                 dist: Annotated[str, Field(description="a built bundle folder (vite dist) served in place of the site's files on its own origin: measures a code change before it is deployed")] = "",
                 open_all: Annotated[bool, Field(description="open every folded section and closed details first, so all text is measured")] = False,
                 open_first: Annotated[list[str], Field(description="css selectors; on the phone size the first match is clicked after the plain rows and measured again as a '~open' row (a card opened on a phone, e.g. ['li.row[data-kind=result]'])")] = []) -> dict:
    """Open each tab from the page's tab menu (signed-in profile), measure both sizes, return pass and fails per tab.
    With css and pair, also returns the before/after rows of the same load (pair_rows)."""
    out = _out(out, "tabs")
    s = gate.run(out, base=base, tabs=True, only=only or None, profile=profile, css=css, pair=bool(css) and pair, timeout=2400, dist=dist, open_all=open_all, open_first=open_first)
    if css and pair:
        s["pair_rows"] = gate.pair_compare(s["results"])
    return s


@mcp.tool()
def measure_file(path: Annotated[str, Field(description="an .html file on disk (a generated page or report)")], out: Out = "") -> dict:
    """Measure one html file at both sizes."""
    uri = pathlib.Path(path).resolve().as_uri()
    return gate.run(_out(out, "file"), pages=[[pathlib.Path(path).stem[:40], uri]], settle_ms=1500)


@mcp.tool()
def compare(before: Annotated[str, Field(description="results.json of the earlier run")],
            after: Annotated[str, Field(description="results.json of the later run")]) -> dict:
    """Before and after per page and rule; broken_walls lists any wall that grew (the step that caused it is undone)."""
    return gate.compare(before, after)


@mcp.tool()
def measure_flows(flows: Annotated[list[dict], Field(description=(
                      "flows: [{name, start: path or URL, steps: [{name, do: 'tab'|'click'|'wait', tab, text, sel, within, nth, "
                      "expect: {sel, text}, view: 'same'|'new', announce: bool, truth: {shown: js returning {id: state}, "
                      "stored: js returning {id: state} or 'planSteps:<planId>'}}]}]"))],
                  base: str = "", profile: Annotated[str, Field(description="Chrome profile folder the owner signed in once")] = "",
                  out: Out = "", phone: bool = True, reduced_motion: bool = True,
                  dist: Annotated[str, Field(description="a built bundle folder served in place of the site's files")] = "") -> dict:
    """Step and flow transitions (plan s8b, scored, never walls): drive each flow with real clicks and measure every move:
    answer within 100 ms, progress shown on a wait over 1 s, shown state equal to the stored one within 5 s, place and
    focus kept, layout shift at most 0.1, change announced, no animation with reduced motion. Every write is held: it
    gets a stub answer and is listed, never sent. Returns fails per measure and one marked strip picture per flow."""
    return gate.run_flows(_out(out, "flows"), flows, base=base, profile=profile or None,
                          sizes=[gate.DESK, gate.PHONE] if phone else [gate.DESK], reduced_motion=reduced_motion, dist=dist)


def main() -> None:
    mcp.run()
