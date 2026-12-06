"""Builds the animated SVG art for README.md. Run from the repo folder: python .github/readme/make_art.py ."""
import base64, pathlib, sys

WEB = pathlib.Path(sys.argv[1])
OUT = WEB / ".github" / "readme"
OUT.mkdir(parents=True, exist_ok=True)

def b64(name):
    return base64.b64encode((WEB / "brand" / name).read_bytes()).decode()

FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif"
GOLD = "#F4C542"
REDUCE = "@media (prefers-reduced-motion: reduce) { * { animation: none !important; } }"

THEMES = {
    "dark": dict(bg1="#1d1d21", bg2="#121214", text="#F5F3EE", sub="#A9A7A1", chip="#26262b",
                 chipline="#3a3a40", glow=0.30, art="dark", accent="#F4C542"),
    "light": dict(bg1="#FFFFFF", bg2="#EFEFF3", text="#1B1B1F", sub="#5D5C66", chip="#FFFFFF",
                  chipline="#E2E1E8", glow=0.42, art="light", accent="#B07D0C"),
}

def hero(t):
    sym, word = b64(f"flowly-symbol-{t['art']}.png"), b64(f"flowly-wordmark-{t['art']}.png")
    chips = ["Goals", "Habits", "Calendar", "Orion AI"]
    chip_svg, x = [], 92
    for i, c in enumerate(chips):
        w = 26 + len(c) * 9.6
        chip_svg.append(
            f'<g class="chip" style="animation-delay:{0.9 + i * 0.12:.2f}s">'
            f'<rect x="{x}" y="336" width="{w:.0f}" height="34" rx="17" fill="{t["chip"]}" stroke="{t["chipline"]}"/>'
            f'<circle cx="{x + 15}" cy="353" r="4" fill="{GOLD}"/>'
            f'<text x="{x + 26}" y="358" font-size="15" font-weight="600" fill="{t["text"]}">{c}</text></g>')
        x += w + 10
    sparkles = "".join(
        f'<path class="spark" style="animation-delay:{d}s" transform="translate({sx} {sy})" '
        f'd="M0 -9 L2 -2 L9 0 L2 2 L0 9 L-2 2 L-9 0 L-2 -2 Z" fill="{GOLD}"/>'
        for sx, sy, d in [(1050, 110, 0), (815, 330, 1.1), (1085, 318, 2.0), (790, 120, 2.8)])
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 440" width="1200" height="440" role="img" aria-label="Flowly: plan your goals, build your habits, with Orion, your AI planning partner">
<style>
  text {{ font-family: {FONT}; }}
  .blob {{ animation: drift 14s ease-in-out infinite alternate; transform-box: fill-box; transform-origin: center; }}
  .b2 {{ animation-duration: 18s; animation-delay: -6s; }}
  .b3 {{ animation-duration: 22s; animation-delay: -11s; }}
  @keyframes drift {{ 0% {{ transform: translate(0,0) scale(1); }} 50% {{ transform: translate(40px,-25px) scale(1.15); }} 100% {{ transform: translate(-30px,20px) scale(0.92); }} }}
  .rise {{ animation: rise .9s cubic-bezier(.2,.8,.2,1) both; }}
  .chip {{ animation: rise .7s cubic-bezier(.2,.8,.2,1) both; }}
  @keyframes rise {{ from {{ opacity: 0; transform: translateY(14px); }} to {{ opacity: 1; transform: none; }} }}
  .core {{ animation: breathe 3.2s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }}
  @keyframes breathe {{ 0%,100% {{ transform: scale(1); }} 50% {{ transform: scale(1.08); }} }}
  .ring {{ animation: ripple 3.6s cubic-bezier(.2,.6,.3,1) infinite; transform-box: fill-box; transform-origin: center; opacity: 0; }}
  .r2 {{ animation-delay: 1.2s; }} .r3 {{ animation-delay: 2.4s; }}
  @keyframes ripple {{ 0% {{ transform: scale(.55); opacity: .7; }} 100% {{ transform: scale(2.3); opacity: 0; }} }}
  .orbit {{ animation: spin 9s linear infinite; transform-origin: 930px 214px; }}
  .orbit2 {{ animation: spin 14s linear infinite reverse; transform-origin: 930px 214px; }}
  @keyframes spin {{ to {{ transform: rotate(360deg); }} }}
  .spark {{ opacity: 0; animation: twinkle 3.6s ease-in-out infinite; }}
  @keyframes twinkle {{ 0%,100% {{ opacity: 0; }} 45%,55% {{ opacity: .9; }} }}
  .flow {{ stroke-dasharray: 14 18; animation: flow 2.4s linear infinite; }}
  @keyframes flow {{ to {{ stroke-dashoffset: -64; }} }}
  .dot {{ animation: blink 1.6s ease-in-out infinite; }}
  @keyframes blink {{ 0%,100% {{ opacity: .25; }} 50% {{ opacity: 1; }} }}
  {REDUCE}
</style>
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{t['bg1']}"/><stop offset="1" stop-color="{t['bg2']}"/></linearGradient>
  <radialGradient id="glow"><stop offset="0" stop-color="{GOLD}" stop-opacity="{t['glow']}"/><stop offset="1" stop-color="{GOLD}" stop-opacity="0"/></radialGradient>
  <radialGradient id="orb" cx="38%" cy="32%" r="75%"><stop offset="0" stop-color="#FFF3C4"/><stop offset=".45" stop-color="{GOLD}"/><stop offset="1" stop-color="#C9921A"/></radialGradient>
  <linearGradient id="wave" x1="0" x2="1"><stop offset="0" stop-color="{GOLD}" stop-opacity="0"/><stop offset=".5" stop-color="{GOLD}"/><stop offset="1" stop-color="{GOLD}" stop-opacity="0"/></linearGradient>
  <clipPath id="card"><rect width="1200" height="440" rx="28"/></clipPath>
</defs>
<g clip-path="url(#card)">
  <rect width="1200" height="440" fill="url(#bg)"/>
  <circle class="blob" cx="930" cy="210" r="260" fill="url(#glow)"/>
  <circle class="blob b2" cx="180" cy="420" r="220" fill="url(#glow)"/>
  <circle class="blob b3" cx="620" cy="-20" r="200" fill="url(#glow)"/>
  <path class="flow" d="M-20 404 C 220 360, 420 450, 640 400 S 1020 350, 1220 396" fill="none" stroke="url(#wave)" stroke-width="3" stroke-linecap="round"/>
  <path class="flow" style="animation-duration:3.4s" d="M-20 424 C 260 392, 470 470, 700 420 S 1050 380, 1220 418" fill="none" stroke="url(#wave)" stroke-width="2" stroke-linecap="round" opacity=".55"/>

  <g class="rise" style="animation-delay:.05s">
    <image href="data:image/png;base64,{sym}" x="92" y="64" width="92" height="94"/>
    <image href="data:image/png;base64,{word}" x="198" y="82" width="180" height="64"/>
  </g>
  <text class="rise" style="animation-delay:.3s" x="92" y="222" font-size="46" font-weight="800" fill="{t['text']}" letter-spacing="-1">Plan your goals.</text>
  <text class="rise" style="animation-delay:.45s" x="92" y="274" font-size="46" font-weight="800" fill="{t['accent']}" letter-spacing="-1">Build your habits.</text>
  <text class="rise" style="animation-delay:.6s" x="94" y="316" font-size="19" fill="{t['sub']}">With <tspan font-weight="700" fill="{t['text']}">Orion</tspan>, your AI planning partner. Type to it or just talk.</text>
  {''.join(chip_svg)}

  <g>
    <circle class="ring" cx="930" cy="214" r="70" fill="none" stroke="{GOLD}" stroke-width="2"/>
    <circle class="ring r2" cx="930" cy="214" r="70" fill="none" stroke="{GOLD}" stroke-width="2"/>
    <circle class="ring r3" cx="930" cy="214" r="70" fill="none" stroke="{GOLD}" stroke-width="2"/>
    <ellipse cx="930" cy="214" rx="132" ry="132" fill="none" stroke="{GOLD}" stroke-opacity=".22" stroke-dasharray="3 7"/>
    <g class="orbit"><circle cx="1062" cy="214" r="7" fill="{GOLD}"/></g>
    <ellipse cx="930" cy="214" rx="96" ry="96" fill="none" stroke="{GOLD}" stroke-opacity=".14"/>
    <g class="orbit2"><circle cx="930" cy="118" r="4.5" fill="{t['text']}" opacity=".7"/></g>
    <g class="core"><circle cx="930" cy="214" r="58" fill="url(#orb)"/>
      <circle cx="910" cy="194" r="14" fill="#FFFFFF" opacity=".35"/></g>
    <g fill="#201B0B"><circle class="dot" cx="912" cy="216" r="5"/><circle class="dot" style="animation-delay:.2s" cx="930" cy="216" r="5"/><circle class="dot" style="animation-delay:.4s" cx="948" cy="216" r="5"/></g>
  </g>
  {sparkles}
</g>
</svg>
'''

def button(name, label, primary):
    w, h = 280, 60
    fill = GOLD if primary else "#1d1d21"
    stroke = "none" if primary else GOLD
    color = "#201B0B" if primary else "#F5F3EE"
    arrow = "&#8594;"
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="{label}">
<style>
  text {{ font-family: {FONT}; }}
  .shine {{ animation: shine 3.2s ease-in-out infinite; }}
  @keyframes shine {{ 0% {{ transform: translateX(-20px); }} 60%,100% {{ transform: translateX({w + 160}px); }} }}
  .arrow {{ animation: nudge 1.6s ease-in-out infinite; }}
  @keyframes nudge {{ 0%,100% {{ transform: translateX(0); }} 50% {{ transform: translateX(4px); }} }}
  {REDUCE}
</style>
<defs><clipPath id="p"><rect x="2" y="2" width="{w - 4}" height="{h - 4}" rx="{(h - 4) / 2}"/></clipPath>
<linearGradient id="s" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity="{.55 if primary else .18}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
<rect x="2" y="2" width="{w - 4}" height="{h - 4}" rx="{(h - 4) / 2}" fill="{fill}" stroke="{stroke}" stroke-width="2"/>
<g clip-path="url(#p)"><rect class="shine" x="-100" y="-10" width="60" height="{h + 20}" fill="url(#s)" transform="skewX(-20)"/></g>
<text x="{w / 2 - 8}" y="{h / 2 + 7}" text-anchor="middle" font-size="19" font-weight="700" fill="{color}">{label}</text>
<text class="arrow" x="{w - 40}" y="{h / 2 + 7}" font-size="20" font-weight="700" fill="{color}">{arrow}</text>
</svg>
'''

def divider():
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 24" width="1200" height="24" aria-hidden="true">
<style>
  .run {{ animation: run 4s ease-in-out infinite; }}
  @keyframes run {{ 0% {{ transform: translateX(0); }} 50% {{ transform: translateX(1080px); }} 100% {{ transform: translateX(0); }} }}
  {REDUCE}
</style>
<defs><linearGradient id="l" x1="0" x2="1"><stop offset="0" stop-color="{GOLD}" stop-opacity="0"/><stop offset=".5" stop-color="{GOLD}" stop-opacity=".7"/><stop offset="1" stop-color="{GOLD}" stop-opacity="0"/></linearGradient>
<radialGradient id="g"><stop offset="0" stop-color="{GOLD}"/><stop offset="1" stop-color="{GOLD}" stop-opacity="0"/></radialGradient></defs>
<rect x="0" y="11" width="1200" height="2" fill="url(#l)"/>
<g class="run"><circle cx="60" cy="12" r="12" fill="url(#g)"/><circle cx="60" cy="12" r="4" fill="{GOLD}"/></g>
</svg>
'''

for name, t in THEMES.items():
    (OUT / f"hero-{name}.svg").write_text(hero(t), encoding="utf-8")
(OUT / "btn-open.svg").write_text(button("open", "Open Flowly", True), encoding="utf-8")
(OUT / "btn-windows.svg").write_text(button("windows", "Windows app", False), encoding="utf-8")
(OUT / "btn-mac.svg").write_text(button("mac", "Mac app", False), encoding="utf-8")
(OUT / "divider.svg").write_text(divider(), encoding="utf-8")
print("\n".join(f"{p.name} {p.stat().st_size}" for p in sorted(OUT.iterdir())))
