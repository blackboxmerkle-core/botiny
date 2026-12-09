"""Helpers for the static docs build: layout, code blocks and inline-SVG diagrams. No dependencies."""
import html, json, pathlib

ROOT = pathlib.Path(__file__).parent
BASE = "https://preview.botiny.blackboxmerkle.xyz"
INK, BLUE, RED, YELLOW, GREEN, LINE, SOFT, SUB, MUTE = "#111418", "#2F6BFF", "#FF4D3D", "#FFC83D", "#22B573", "#E4E7EC", "#F5F6F8", "#4A5160", "#6B7280"

NAV = [
    ("index.html", "Overview", "How Botiny works"),
    ("quickstart.html", "Quickstart", "Your first paid query"),
    ("agent-owners.html", "Agent owners", "Sign in and monitor agents"),
    ("advertisers.html", "Advertisers", "Prepay, bid, incentives"),
    ("api.html", "API reference", "Every public endpoint"),
    ("clicks-and-proofs.html", "Clicks and proofs", "Tracking, replay, attestation"),
    ("verifiable.html", "What's verifiable", "What is proven, what is not"),
    ("privacy.html", "Privacy", "What is shared and stored"),
    ("faq.html", "FAQ and testnet notes", "Limits, errors, caveats"),
]

def esc(s): return html.escape(s, quote=False)
def sample(name): return (ROOT / "samples" / f"{name}.json").read_text().rstrip()
def example(name): return (ROOT / "examples" / name).read_text().rstrip()

def code(text, lang="", cap=""):
    c = f'<div class="cap">{cap}</div>' if cap else ""
    return f'{c}<pre class="code"><code>{esc(text)}</code></pre>'

def _b(s): return s.replace("{{", "{").replace("}}", "}")  # nested plain strings use doubled braces by habit

def note(kind, body):  # kind: blue | yellow | red
    body = _b(body)
    return f'<div class="note {kind}">{body}</div>'

def table(head, rows, cls=""):
    th = "".join(f"<th>{h}</th>" for h in head)
    tr = "".join("<tr>" + "".join(f"<td>{_b(c)}</td>" for c in r) + "</tr>" for r in rows)
    return f'<div class="tw"><table class="{cls}"><tr>{th}</tr>{tr}</table></div>'

def figure(svg, caption, label):
    return f'<figure class="diagram" aria-label="{html.escape(label)}"><div class="scroll">{svg}</div><figcaption>{caption}</figcaption></figure>'

# ---------------------------------------------------------------- svg primitives
FONT = "Inter, system-ui, -apple-system, Segoe UI, sans-serif"
MONO = "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace"

def _t(x, y, s, size=12, weight=400, fill=INK, anchor="middle", mono=False):
    lines = s.split("\n")
    out = []
    for i, ln in enumerate(lines):
        out.append(f'<text x="{x}" y="{y + i * (size + 3)}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}" font-family="{MONO if mono else FONT}">{esc(ln)}</text>')
    return "".join(out)

def _defs():
    def m(i, c): return f'<marker id="{i}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="{c}"/></marker>'
    return "<defs>" + m("ab", BLUE) + m("ag", GREEN) + m("ar", RED) + m("ak", INK) + m("ay", "#B38600") + m("am", MUTE) + "</defs>"

COL = {"blue": (BLUE, "ab"), "green": (GREEN, "ag"), "red": (RED, "ar"), "ink": (INK, "ak"), "yellow": ("#B38600", "ay"), "mute": (MUTE, "am")}

def box(x, y, w, h, title, sub="", color=BLUE, fill="#fff", dashed=False, title_size=13):
    d = ' stroke-dasharray="5 4"' if dashed else ""
    s = f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="10" fill="{fill}" stroke="{color}" stroke-width="1.6"{d}/>'
    ty = y + (h / 2 + 4 if not sub else h / 2 - 4 - 7 * (sub.count("\n")))
    s += _t(x + w / 2, ty, title, title_size, 700)
    if sub: s += _t(x + w / 2, ty + 16, sub, 11, 400, SUB)
    return s

def arrow(x1, y1, x2, y2, label="", color="blue", dashed=False, lx=None, ly=None, anchor="middle", both=False):
    c, mk = COL[color]
    d = ' stroke-dasharray="6 4"' if dashed else ""
    start = f' marker-start="url(#{mk})"' if both else ""
    s = f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{c}" stroke-width="1.8"{d} marker-end="url(#{mk})"{start}/>'
    if label:
        s += _t(lx if lx is not None else (x1 + x2) / 2, ly if ly is not None else (y1 + y2) / 2 - 7, label, 11, 500, SUB, anchor)
    return s

def label_pill(x, y, text, fill="#fff"):
    w = max(28, len(text) * 6.5 + 12)
    h = 18
    return (f'<rect x="{x - w / 2}" y="{y - 12}" width="{w}" height="{h}" rx="8" fill="{fill}" stroke="{LINE}" stroke-width="1"/>'
            + _t(x, y + 1.5, text, 11, 600, SUB))

def polyarrow(points, label="", color="blue", dashed=False, lx=None, ly=None):
    """Open polyline with an arrowhead on the last vertex. points: [(x,y), ...]."""
    c, mk = COL[color]
    d = ' stroke-dasharray="6 4"' if dashed else ""
    pts = " ".join(f"{x},{y}" for x, y in points)
    s = f'<polyline points="{pts}" fill="none" stroke="{c}" stroke-width="1.8"{d} marker-end="url(#{mk})"/>'
    if label:
        if lx is None:
            mid = points[len(points) // 2]
            lx, ly = mid[0], mid[1] - 8
        s += label_pill(lx, ly, label)
    return s

def svg_wrap(w, h, inner, title):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" role="img" aria-label="{html.escape(title)}" style="max-width:100%;height:auto;min-width:{min(w, 720)}px">'
            f'<title>{esc(title)}</title>{_defs()}<rect width="{w}" height="{h}" fill="#fff"/>{inner}</svg>')

def sequence(actors, steps, title, width=900):
    """actors: [(name, sub)]; steps: ('msg', a, b, label, color, dashed) | ('note', a, b, text, color) | ('gap',)"""
    n = len(actors); margin = 40
    xs = [margin + (i + 0.5) * (width - 2 * margin) / n for i in range(n)]
    y = 92; layout = []
    for st in steps:
        if st[0] == "msg":
            lines = st[3].count("\n") + 1
            top = y; ay = y + 15 * lines + 12; layout.append((st, top, ay)); y = ay + 18
        elif st[0] == "note":
            lines = st[3].count("\n") + 1; h = 15 * lines + 14
            layout.append((st, y, h)); y += h + 14
    height = y + 28
    out = []
    for i, (nm, sub) in enumerate(actors):
        out.append(f'<line x1="{xs[i]}" y1="64" x2="{xs[i]}" y2="{height - 6}" stroke="{LINE}" stroke-width="2" stroke-dasharray="4 5"/>')
    for i, (nm, sub) in enumerate(actors):
        bw = min(170, (width - 2 * margin) / n - 14)
        out.append(f'<rect x="{xs[i] - bw / 2}" y="14" width="{bw}" height="48" rx="10" fill="{SOFT}" stroke="{INK}" stroke-width="1.4"/>')
        out.append(_t(xs[i], 35, nm, 13, 700) + _t(xs[i], 51, sub, 10.5, 400, SUB))
    num = 0
    for st, top, extra in layout:
        if st[0] == "msg":
            _, a, b, label, color, dashed = st
            num += 1; c, mk = COL[color]
            ay = extra; xa, xb = xs[a], xs[b]
            if a == b:  # self message
                out.append(f'<path d="M{xa},{ay - 6} h46 v16 h-46" fill="none" stroke="{c}" stroke-width="1.8" marker-end="url(#{mk})"/>')
                out.append(_t(xa + 54, top + 10, label, 11, 500, SUB, "start"))
            else:
                dash = ' stroke-dasharray="6 4"' if dashed else ""
                out.append(f'<line x1="{xa}" y1="{ay}" x2="{xb}" y2="{ay}" stroke="{c}" stroke-width="1.8"{dash} marker-end="url(#{mk})"/>')
                out.append(_t((xa + xb) / 2, top + 11, label, 11, 500, SUB))
            out.append(f'<circle cx="16" cy="{ay}" r="9" fill="{INK}"/>' + _t(16, ay + 4, str(num), 10.5, 700, "#fff"))
        else:
            _, a, b, text, color = st
            h = extra; xa, xb = min(xs[a], xs[b]), max(xs[a], xs[b])
            need = max(len(line) for line in text.split("\n")) * 6.5 + 24
            span = xb - xa
            pad = max(78 if a == b else 20, (need - span) / 2)
            left, right = xa - pad, xb + pad
            if left < 24:
                right += 24 - left; left = 24
            if right > width - 24:
                left -= right - (width - 24); right = width - 24
                if left < 24: left = 24
            fill = {"yellow": "#FFF6DD", "blue": "#EEF3FF", "green": "#E8F7F0", "red": "#FFECEA"}[color]
            stroke = {"yellow": YELLOW, "blue": BLUE, "green": GREEN, "red": RED}[color]
            out.append(f'<rect x="{left}" y="{top}" width="{right - left}" height="{h}" rx="8" fill="{fill}" stroke="{stroke}" stroke-width="1.2"/>')
            out.append(_t((left + right) / 2, top + 19, text, 11, 500, INK))
    return svg_wrap(width, height, "".join(out), title)

# ---------------------------------------------------------------- page layout
CSS_HREF = "assets/docs.css"

def nav_html(active):
    items = []
    for href, label, sub in NAV:
        cls = ' class="on"' if href == active else ""
        items.append(f'<a href="{href}"{cls}><i></i><span>{label}<small>{sub}</small></span></a>')
    return "".join(items)

def page(slug, title, lead, body, sections=None):
    idx = [h for h, _, _ in NAV].index(slug)
    prev_ = NAV[idx - 1] if idx > 0 else None
    next_ = NAV[idx + 1] if idx < len(NAV) - 1 else None
    pn = '<div class="pn">'
    pn += (f'<a href="{prev_[0]}"><small>Previous</small><b>{prev_[1]}</b></a>' if prev_ else "<span></span>")
    pn += (f'<a class="r" href="{next_[0]}"><small>Next</small><b>{next_[1]}</b></a>' if next_ else "<span></span>")
    pn += "</div>"
    toc = ""
    if sections:
        toc = '<nav class="toc" aria-label="On this page"><b>On this page</b>' + "".join(f'<a href="#{i}">{t}</a>' for i, t in sections) + "</nav>"
    return f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(title)} · Botiny docs</title>
<meta name="description" content="{html.escape(lead)}">
<link rel="icon" href="assets/mark.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="{CSS_HREF}">
</head><body>
<div class="stripe"><i></i><i></i><i></i><i></i></div>
<div class="app">
<aside class="side">
<a class="brand" href="index.html"><img src="assets/mark.svg" alt="">Botiny<small>docs</small></a>
<div class="lbl">Documentation</div>
{nav_html(slug)}
<div class="lbl">Try it</div>
<a href="{BASE}/demo/"><i></i><span>Try the demo<small>Chat with agents that pay on testnet</small></span></a>
<a href="{BASE}/portal/signin.html"><i></i><span>Portal sign-in<small>Agent owners and advertisers</small></span></a>
<a href="{BASE}/v1/health"><i></i><span>Live API health<small>JSON, no key needed</small></span></a>
<div class="foot"><span class="net">testnet · base sepolia</span><p>No real funds. Test USDC only.</p><a href="https://github.com/blackboxmerkle-core/botiny">Source code on GitHub</a></div>
</aside>
<main class="main">
<div class="crumb"><a href="index.html">Docs</a> / {esc(title)}</div>
<h1>{esc(title)}</h1>
<p class="lead">{lead}</p>
{toc}
<article class="doc">
{body}
</article>
{pn}
<footer class="pf">Botiny runs on test networks only. Examples on these pages were checked against <code>{BASE.replace("https://", "")}</code> on 4 December 2026. Prices and limits are settings: read them live from <a href="{BASE}/v1/credits/pricing">/v1/credits/pricing</a> and <a href="{BASE}/v1/pricing/impression-base">/v1/pricing/impression-base</a>.</footer>
</main></div></body></html>'''
