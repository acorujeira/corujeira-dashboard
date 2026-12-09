/* A Corujeira lamps: one row per lamp, colours one tap away.
   - Top strip: tap the round icon to switch the lamp; drag or tap across the strip to set brightness.
   - Under it, a line of colour swatches from the shared palette: one tap sets that lamp's colour
     (and switches it on). The swatch matching the lamp's current colour gets a ring.
   - Optional effect pills (for WLED lamps with huge effect lists): a short, hand-picked set.
   Options:
     title: optional heading inside the card
     colors: palette names shown on every lamp, in order (default: all of PALETTE)
     palette: override or extend PALETTE, e.g. { Amber: { hs_color: [34, 100] } }
     presets: [names]                 (buttons on top; each runs preset_script with { preset: name })
     preset_script: script.x          (required with presets)
     preset_colors: { name: css }     (button tint per preset)
     plan:                            (optional floor plan; tapping a lamp opens a radial menu over it:
                                       centre switches it, the arc dims it, the outer ring sets its colour)
       viewbox: "x y w h"             (in the same units as the shapes and lamp x/y)
       shapes: [{ d, fill, stroke, label, lx, ly }]   (SVG paths, e.g. building outlines)
       lines: "d"                     (thin dashed detail, e.g. rafters)
       dot: 0.3                       (lamp dot radius)
       label_font: "Lora, serif"      (font for shape labels; default the card's)
       label_caps: true               (shape labels uppercase and widely spaced)
     lamps: list of
       entity: light.x                  (required)
       x, y                             (position on the plan)
       name, icon                       (defaults from the entity)
       colors: false | [names]          (hide swatches, or a different set for this lamp)
       effects: [names]                 (effect pills; names as the light's effect_list spells them)
       effect_labels: { name: label }   (shorter pill text)
   PALETTE matches script.apply_zone_colour in Home Assistant (the zone colour dropdowns); keep them in step. */
(() => {
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const DRAG_PX = 6;
const PALETTE = {
  "Candle": { color_temp_kelvin: 2200 },
  "Warm White": { color_temp_kelvin: 2700 },
  "Gold": { hs_color: [42, 90] },
  "Amber": { hs_color: [34, 100] },
  "Ember": { hs_color: [12, 100] },
  "Coral": { hs_color: [6, 72] },
  "Purple": { hs_color: [275, 100] },
  "Green": { hs_color: [130, 100] },
  "Teal": { hs_color: [175, 90] },
  "Cool White": { color_temp_kelvin: 5000 },
};
// rough on-screen colour for a colour temperature
const kelvinCss = k => k <= 2300 ? "#FFB264" : k <= 3000 ? "#FFCB8E" : k <= 4000 ? "#FFE2C0" : "#EEF2FF";
const swatchCss = v => v.color_temp_kelvin ? kelvinCss(v.color_temp_kelvin) : `hsl(${v.hs_color[0]} ${Math.round(v.hs_color[1] * 0.82)}% ${58 - v.hs_color[1] * 0.1}%)`;
const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

class CorujeiraLampsCard extends HTMLElement {
  setConfig(c) {
    if (!c || !Array.isArray(c.lamps) || !c.lamps.length) throw new Error("lamps: list at least one light");
    const palette = { ...PALETTE, ...(c.palette || {}) };
    this._c = { ...c, palette, colors: c.colors || Object.keys(palette) };
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this._built = false;
    if (this._hass) this._render();
  }
  getCardSize() { return 1 + this._c.lamps.length * 2; }
  getGridOptions() { return { columns: 12, rows: "auto" }; }
  set hass(h) {
    const prev = this._hass;
    this._hass = h;
    const ids = this._c ? this._c.lamps.map(l => l.entity) : [];
    if (!prev || !this._built || ids.some(id => prev.states[id] !== h.states[id])) this._render();
  }

  _build() {
    const c = this._c;
    this.shadowRoot.innerHTML = `
      <style>
        ha-card { padding:6px 12px 8px; }
        .title { font-size:14px; font-weight:700; padding:6px 2px 2px; color:var(--primary-text-color); }
        .lamp { position:relative; padding:4px 0 8px; }
        .lamp + .lamp { border-top:1px solid rgba(52,58,64,.10); }
        .strip { position:relative; display:flex; align-items:center; gap:10px; padding:6px; margin:0 -6px; border-radius:14px; overflow:hidden;
          touch-action:pan-y; user-select:none; -webkit-user-select:none; cursor:ew-resize; -webkit-tap-highlight-color:transparent; }
        .fill { position:absolute; inset:0 auto 0 0; width:0; border-radius:14px; pointer-events:none;
          background:color-mix(in srgb, var(--lc) 26%, transparent); transition:width .25s ease; }
        .strip.drag .fill { transition:none; }
        .ic { position:relative; flex:none; width:38px; height:38px; border-radius:50%; display:flex; align-items:center; justify-content:center;
          border:1.5px solid rgba(52,58,64,.28); color:var(--primary-text-color); cursor:pointer; background:var(--card-background-color, #fff); }
        .ic ha-icon { --mdc-icon-size:22px; }
        .lamp.on .ic { background:var(--lc); border-color:transparent; color:#fff; }
        .txt { position:relative; flex:1; min-width:0; pointer-events:none; display:flex; align-items:baseline; gap:8px; }
        .name { font-size:14.5px; font-weight:700; color:var(--primary-text-color); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
        .state { font-size:12.5px; color:var(--secondary-text-color); white-space:nowrap; }
        .lamp.off .sw, .lamp.off .pill { opacity:.75; }
        .swatches { display:flex; flex-wrap:wrap; gap:7px; padding:4px 0 0 48px; }
        .sw { width:26px; height:26px; border-radius:50%; background:var(--sc); cursor:pointer; padding:0; border:none;
          box-shadow:inset 0 0 0 1px rgba(52,58,64,.18); -webkit-tap-highlight-color:transparent; }
        .sw.sel { box-shadow:0 0 0 2px var(--card-background-color, #fff), 0 0 0 4px var(--primary-text-color, #343A40); }
        .pills { display:flex; flex-wrap:wrap; gap:6px; padding:8px 0 0 48px; }
        .pill { height:28px; padding:0 11px; border-radius:999px; border:1.5px solid var(--ha-card-border-color, rgba(52,58,64,.22)); background:transparent;
          color:var(--primary-text-color); font:inherit; font-size:12.5px; font-weight:400; letter-spacing:.03em; cursor:pointer; -webkit-tap-highlight-color:transparent; }
        .pill.sel { background:var(--lc); border-color:transparent; color:#fff; }
        .presets { display:grid; grid-template-columns:repeat(4, minmax(0,1fr)); gap:6px; padding:8px 0 4px; }
        .preset { height:38px; border-radius:999px; border:1.5px solid var(--ha-card-border-color, rgba(84,98,108,.45)); font:inherit;
          font-size:13.5px; font-weight:400; letter-spacing:.04em; cursor:pointer; color:var(--primary-text-color);
          background:var(--pc, rgba(168,102,47,.14)); -webkit-tap-highlight-color:transparent; }
        .preset:active { transform:scale(.97); }
        .plan { display:block; width:100%; margin:4px 0 2px; touch-action:manipulation; }
        .plan .dot { cursor:pointer; }
        .plan text { font-family:inherit; pointer-events:none; }
        .planwrap { position:relative; }
        .radial { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:6px;
          background:color-mix(in srgb, var(--card-background-color, #fff) 88%, transparent); border-radius:14px; }
        .radial svg { width:min(280px, 92%); height:auto; touch-action:none; user-select:none; -webkit-user-select:none; }
        .radial svg text { font-family:inherit; pointer-events:none; }
        .radial .petal, .radial .hub { cursor:pointer; }
        .radial .pills { padding:0; justify-content:center; max-width:92%; }
      </style>
      <ha-card>${c.title ? `<div class="title">${esc(c.title)}</div>` : ""}<div class="lamps"></div></ha-card>`;
    this._built = true;
  }

  _current(name, a) {
    const v = this._c.palette[name];
    if (!v) return false;
    if (v.color_temp_kelvin) return a.color_mode === "color_temp" && Math.abs((a.color_temp_kelvin || 0) - v.color_temp_kelvin) <= 150;
    if (a.color_mode === "color_temp" || !Array.isArray(a.hs_color)) return false;
    return hueGap(a.hs_color[0], v.hs_color[0]) <= 5 && Math.abs(a.hs_color[1] - v.hs_color[1]) <= 12;
  }

  _render() {
    if (!this._hass || !this._c) return;
    if (!this._built) this._build();
    if (this._dragging) return; // don't rebuild under a finger
    const h = this._hass, wrap = this.shadowRoot.querySelector(".lamps");
    wrap.innerHTML = "";
    const c = this._c;
    if (c.presets && c.preset_script) {
      const row = document.createElement("div");
      row.className = "presets";
      row.innerHTML = c.presets.map(n => `<button class="preset" data-p="${esc(n)}"${(c.preset_colors || {})[n] ? ` style="--pc:${esc(c.preset_colors[n])}"` : ""}>${esc(n)}</button>`).join("");
      row.querySelectorAll(".preset").forEach(b => b.addEventListener("click", () =>
        h.callService("script", c.preset_script.replace(/^script\./, ""), { preset: b.dataset.p })));
      wrap.appendChild(row);
    }
    let lamps = c.lamps;
    if (c.plan) {
      if (this._open && !lamps.find(l => l.entity === this._open)) this._open = null;
      wrap.appendChild(this._plan());
      lamps = [];
    }
    lamps.forEach(l => {
      const st = h.states[l.entity];
      const on = st && st.state === "on";
      const a = (st && st.attributes) || {};
      const pct = on ? (a.brightness != null ? Math.round(a.brightness / 2.55) : 100) : 0;
      const lc = on && Array.isArray(a.rgb_color) ? `rgb(${a.rgb_color.join(",")})` : "#A8662F";
      const name = l.name || a.friendly_name || l.entity;
      const state = !st || st.state === "unavailable" ? "Unavailable" : on ? `${pct}%` : "Off";
      const names = l.colors === false ? [] : (Array.isArray(l.colors) ? l.colors : this._c.colors);
      const sw = names.filter(n => this._c.palette[n]).map(n =>
        `<button class="sw${on && this._current(n, a) ? " sel" : ""}" data-c="${esc(n)}" title="${esc(n)}" aria-label="${esc(name)} ${esc(n)}" style="--sc:${swatchCss(this._c.palette[n])}"></button>`).join("");
      const fx = (l.effects || []).map(e =>
        `<button class="pill${on && a.effect === e ? " sel" : ""}" data-e="${esc(e)}">${esc((l.effect_labels || {})[e] || e)}</button>`).join("");
      const box = document.createElement("div");
      box.className = `lamp ${on ? "on" : "off"}`;
      box.style.setProperty("--lc", lc);
      box.innerHTML = `
        <div class="strip"><div class="fill" style="width:${pct}%"></div>
          <div class="ic" role="button" aria-label="Switch ${esc(name)} ${on ? "off" : "on"}"><ha-icon icon="${esc(l.icon || a.icon || "mdi:lightbulb")}"></ha-icon></div>
          <div class="txt"><span class="name">${esc(name)}</span><span class="state">${esc(state)}</span></div></div>
        ${sw ? `<div class="swatches">${sw}</div>` : ""}${fx ? `<div class="pills">${fx}</div>` : ""}`;
      this._wire(box, l, on, pct);
      wrap.appendChild(box);
    });
  }

  _plan() {
    const p = this._c.plan, h = this._hass, r = p.dot || 0.3;
    const [, , vw] = String(p.viewbox).split(/\s+/).map(Number);
    const fs = (vw || 10) / 30;
    const shapes = (p.shapes || []).map(sh => `<path d="${esc(sh.d)}" fill="${esc(sh.fill || "rgba(52,58,64,.05)")}" stroke="${esc(sh.stroke || "rgba(52,58,64,.45)")}" stroke-width="${fs / 6}"/>` +
      (sh.label ? `<text x="${sh.lx}" y="${sh.ly}" font-size="${fs * (p.label_caps ? 0.85 : 1.1)}" text-anchor="middle" fill="var(--secondary-text-color)"${p.label_font ? ` font-family="${esc(p.label_font)}"` : ""}${p.label_caps ? ` letter-spacing="${fs * 0.3}"` : ""}>${esc(p.label_caps ? String(sh.label).toUpperCase() : sh.label)}</text>` : "")).join("");
    const lines = p.lines ? `<path d="${esc(p.lines)}" fill="none" stroke="rgba(52,58,64,.25)" stroke-width="${fs / 12}" stroke-dasharray="${fs / 3} ${fs / 4}"/>` : "";
    const dots = this._c.lamps.filter(l => l.x != null && l.y != null).map(l => {
      const st = h.states[l.entity], a = (st && st.attributes) || {}, on = st && st.state === "on";
      const fill = on && Array.isArray(a.rgb_color) ? `rgb(${a.rgb_color.join(",")})` : "var(--card-background-color, #fff)";
      const glow = on ? `<circle cx="${l.x}" cy="${l.y}" r="${r * (1.6 + (a.brightness || 255) / 255)}" fill="${fill}" opacity=".28"/>` : "";
      const sel = l.entity === this._open;
      const name = l.short || l.name || a.friendly_name || l.entity;
      return `<g class="dot" data-e="${esc(l.entity)}">${glow}<circle cx="${l.x}" cy="${l.y}" r="${r * 2.2}" fill="transparent"/>
        <circle cx="${l.x}" cy="${l.y}" r="${r}" fill="${fill}" stroke="${sel ? "var(--primary-text-color, #343A40)" : "rgba(52,58,64,.55)"}" stroke-width="${sel ? fs / 3.5 : fs / 8}"${!st || st.state === "unavailable" ? ' stroke-dasharray="0.08 0.08"' : ""}/>
        <text x="${l.x}" y="${+l.y + r + fs * 1.15}" font-size="${fs}" text-anchor="middle" fill="var(--primary-text-color)" font-weight="${sel ? 700 : 400}">${esc(name)}</text></g>`;
    }).join("");
    const box = document.createElement("div");
    box.className = "planwrap";
    box.innerHTML = `<svg class="plan" viewBox="${esc(p.viewbox)}" role="img" aria-label="Lamp plan">${shapes}${lines}${dots}</svg>`;
    box.querySelectorAll(".dot").forEach(g => g.addEventListener("click", () => { this._open = g.dataset.e; this._render(); }));
    const open = this._c.lamps.find(l => l.entity === this._open);
    if (open) box.appendChild(this._radial(open));
    return box;
  }

  // Radial menu for one lamp: hub = switch, 270-degree arc = brightness (drag round it), outer ring = colours.
  _radial(l) {
    const h = this._hass, st = h.states[l.entity], a = (st && st.attributes) || {}, on = st && st.state === "on";
    const pct = on ? (a.brightness != null ? Math.round(a.brightness / 2.55) : 100) : 0;
    const lc = on && Array.isArray(a.rgb_color) ? `rgb(${a.rgb_color.join(",")})` : "#A8662F";
    const name = l.name || a.friendly_name || l.entity;
    const C = 130, RA = 76, RP = 112, SW = 18, A0 = -135, SPAN = 270;
    const pt = (deg, r) => { const t = deg * Math.PI / 180; return [C + r * Math.sin(t), C - r * Math.cos(t)]; };
    const arc = (d0, d1, r) => { const [x0, y0] = pt(d0, r), [x1, y1] = pt(d1, r); return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 ${d1 - d0 > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`; };
    const names = (l.colors === false ? [] : (Array.isArray(l.colors) ? l.colors : this._c.colors)).filter(n => this._c.palette[n]);
    const petals = names.map((n, i) => {
      const [x, y] = pt(i * 360 / names.length, RP), cur = on && this._current(n, a);
      return `<g class="petal" data-c="${esc(n)}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="21" fill="transparent"/>
        <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="15" fill="${swatchCss(this._c.palette[n])}" stroke="${cur ? "var(--primary-text-color, #343A40)" : "rgba(52,58,64,.2)"}" stroke-width="${cur ? 3 : 1}"><title>${esc(n)}</title></circle></g>`;
    }).join("");
    const fx = (l.effects || []).map(e =>
      `<button class="pill${on && a.effect === e ? " sel" : ""}" data-e="${esc(e)}">${esc((l.effect_labels || {})[e] || e)}</button>`).join("");
    const box = document.createElement("div");
    box.className = "radial";
    box.style.setProperty("--lc", lc);
    box.innerHTML = `<svg viewBox="0 0 260 260" role="group" aria-label="${esc(name)} controls">
        <path d="${arc(A0, A0 + SPAN, RA)}" fill="none" stroke="rgba(52,58,64,.12)" stroke-width="${SW}" stroke-linecap="round"/>
        <path class="lvl" d="${pct > 0 ? arc(A0, A0 + SPAN * pct / 100, RA) : ""}" fill="none" stroke="${lc}" stroke-width="${SW}" stroke-linecap="round"/>
        <circle class="knob" cx="${pt(A0 + SPAN * pct / 100, RA)[0].toFixed(1)}" cy="${pt(A0 + SPAN * pct / 100, RA)[1].toFixed(1)}" r="${SW / 2 + 3}" fill="var(--card-background-color, #fff)" stroke="${lc}" stroke-width="3"/>
        ${petals}
        <g class="hub"><circle cx="${C}" cy="${C}" r="50" fill="${on ? lc : "var(--card-background-color, #fff)"}" stroke="rgba(52,58,64,.3)" stroke-width="1.5"/>
          <text x="${C}" y="${C - 4}" font-size="15" font-weight="700" text-anchor="middle" fill="${on ? "#fff" : "var(--primary-text-color)"}">${esc(l.short || name)}</text>
          <text class="pct" x="${C}" y="${C + 16}" font-size="13" text-anchor="middle" fill="${on ? "#fff" : "var(--secondary-text-color)"}">${!st || st.state === "unavailable" ? "Unavailable" : on ? pct + "%" : "Off"}</text></g>
      </svg>${fx ? `<div class="pills">${fx}</div>` : ""}`;
    const svg = box.querySelector("svg"), lvl = box.querySelector(".lvl"), knob = box.querySelector(".knob"), pctEl = box.querySelector(".pct");
    // tap outside the controls closes the menu
    box.addEventListener("click", e => { if (e.target === box) { this._open = null; this._render(); } });
    box.querySelector(".hub").addEventListener("click", () => h.callService("light", on ? "turn_off" : "turn_on", { entity_id: l.entity }));
    box.querySelectorAll(".petal").forEach(g => g.addEventListener("click", () =>
      h.callService("light", "turn_on", { entity_id: l.entity, ...this._c.palette[g.dataset.c] })));
    box.querySelectorAll(".pill").forEach(b => b.addEventListener("click", () =>
      h.callService("light", "turn_on", { entity_id: l.entity, effect: b.dataset.e })));
    // dimming: press on the arc band and drag around it
    const local = e => { const r = svg.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 260 - C, (e.clientY - r.top) / r.height * 260 - C]; };
    const toPct = (dx, dy) => { let d = Math.atan2(dx, -dy) * 180 / Math.PI; if (d > 135 + 22) d = A0; else if (d > 135) d = 135; return Math.max(1, Math.min(100, Math.round((d - A0) / SPAN * 100))); };
    let drag = null, val = pct;
    const show = v => { lvl.setAttribute("d", arc(A0, A0 + SPAN * v / 100, RA)); const [x, y] = pt(A0 + SPAN * v / 100, RA); knob.setAttribute("cx", x.toFixed(1)); knob.setAttribute("cy", y.toFixed(1)); pctEl.textContent = v + "%"; };
    svg.addEventListener("pointerdown", e => {
      const [dx, dy] = local(e), dist = Math.hypot(dx, dy);
      if (dist < RA - SW - 4 || dist > RA + SW + 4) return;
      drag = e.pointerId; this._dragging = true; try { svg.setPointerCapture(e.pointerId); } catch (_) {}
      val = toPct(dx, dy); show(val); e.preventDefault();
    });
    svg.addEventListener("pointermove", e => { if (drag !== e.pointerId) return; const [dx, dy] = local(e); val = toPct(dx, dy); show(val); });
    const end = e => {
      if (drag !== e.pointerId) return;
      drag = null; this._dragging = false;
      if (e.type === "pointercancel") { this._render(); return; }
      h.callService("light", "turn_on", { entity_id: l.entity, brightness_pct: val });
    };
    svg.addEventListener("pointerup", end);
    svg.addEventListener("pointercancel", end);
    return box;
  }

  _wire(box, l, on, pct) {
    const h = () => this._hass;
    box.querySelector(".ic").addEventListener("click", e => {
      e.stopPropagation();
      h().callService("light", on ? "turn_off" : "turn_on", { entity_id: l.entity });
    });
    box.querySelectorAll(".sw").forEach(b => b.addEventListener("click", () =>
      h().callService("light", "turn_on", { entity_id: l.entity, ...this._c.palette[b.dataset.c] })));
    box.querySelectorAll(".pill").forEach(b => b.addEventListener("click", () =>
      h().callService("light", "turn_on", { entity_id: l.entity, effect: b.dataset.e })));
    // the strip is the dimmer: pointer x maps to 1-100%
    const strip = box.querySelector(".strip"), fill = box.querySelector(".fill"), stateEl = box.querySelector(".state");
    let start = null, moved = false, val = pct;
    const at = x => { const r = strip.getBoundingClientRect(); return Math.max(1, Math.min(100, Math.round((x - r.left) / r.width * 100))); };
    strip.addEventListener("pointerdown", e => {
      if (e.target.closest(".ic")) return;
      start = { x: e.clientX, id: e.pointerId }; moved = false;
    });
    strip.addEventListener("pointermove", e => {
      if (!start || e.pointerId !== start.id) return;
      if (!moved && Math.abs(e.clientX - start.x) < DRAG_PX) return;
      if (!moved) { moved = true; this._dragging = true; strip.classList.add("drag"); try { strip.setPointerCapture(e.pointerId); } catch (_) {} }
      val = at(e.clientX);
      fill.style.width = `${val}%`; stateEl.textContent = `${val}%`;
    });
    const end = e => {
      if (!start || e.pointerId !== start.id) return;
      start = null; this._dragging = false; strip.classList.remove("drag");
      if (e.type === "pointercancel") { this._render(); return; }
      if (!moved) { val = at(e.clientX); fill.style.width = `${val}%`; }
      h().callService("light", "turn_on", { entity_id: l.entity, brightness_pct: val });
    };
    strip.addEventListener("pointerup", end);
    strip.addEventListener("pointercancel", end);
  }
}
if (!customElements.get("corujeira-lamps-card")) customElements.define("corujeira-lamps-card", CorujeiraLampsCard);
window.customCards = window.customCards || [];
if (!window.customCards.find(c => c.type === "corujeira-lamps-card"))
  window.customCards.push({ type: "corujeira-lamps-card", name: "A Corujeira lamps", description: "One row per lamp: drag to dim, one-tap colour swatches, a short list of effects." });
})();
