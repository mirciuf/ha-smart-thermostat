/**
 * Smart Thermostat Card v6.0
 * - Look & feel of the standard Home Assistant thermostat card
 * - Thin arc with current-temperature marker, draggable target thumb
 * - Round -/+ buttons inside the arc gap, icon-only mode bar
 * - Detail tiles: window, outdoor temperature, outdoor threshold, hysteresis
 * - Presets row (only when presets exist)
 */

const ARC_START = -216;   // degrees, arc runs clockwise to ARC_END (252° sweep)
const ARC_END = 36;
const VB_W = 200;
const VB_H = 170;
const CX = 100;
const CY = 100;
const R = 80;

const COLOR_HEAT = "var(--state-climate-heat-color, #ff8100)";
const COLOR_COOL = "var(--state-climate-cool-color, #2b9af9)";
const COLOR_IDLE = "var(--state-climate-idle-color, var(--disabled-color, #9e9e9e))";
const COLOR_WARN = "var(--warning-color, #ff9800)";
const COLOR_ERROR = "var(--error-color, #db4437)";

class SmartThermostatCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._hass = null;
    this._dragging = false;
    this._lastKey = null;
    this._pending = false;
  }

  static getStubConfig(hass) {
    const first = hass
      ? Object.keys(hass.states).find(
          (id) => id.startsWith("climate.") && "heat_switch" in (hass.states[id].attributes || {})
        )
      : null;
    return { entity: first || "" };
  }

  setConfig(config) {
    if (!config.entity) throw new Error("Trebuie să specificați o entitate");
    this._config = config;
    this._lastKey = null;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    const state = hass.states[this._config.entity];
    const attrs = state ? state.attributes : {};
    // Re-render only when the thermostat or one of its radiator switches changed
    const key = [
      state,
      hass.states[attrs.heat_switch],
      hass.states[attrs.heat_switch_2],
    ];
    const changed = !this._lastKey || key.some((v, i) => v !== this._lastKey[i]);
    if (!changed) return;
    this._lastKey = key;
    if (this._dragging) {
      this._pending = true; // apply after the drag ends
      return;
    }
    this._render();
  }

  getCardSize() { return 6; }

  getGridOptions() { return { columns: 6, rows: "auto", min_columns: 4 }; }

  _call(domain, service, data) {
    this._hass.callService(domain, service, data);
  }

  // ---- geometry helpers ------------------------------------------------

  _point(deg) {
    const rad = (deg * Math.PI) / 180;
    return { x: CX + R * Math.cos(rad), y: CY + R * Math.sin(rad) };
  }

  _arc(startDeg, endDeg) {
    const a = this._point(startDeg);
    const b = this._point(endDeg);
    const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
    return `M ${a.x} ${a.y} A ${R} ${R} 0 ${large} 1 ${b.x} ${b.y}`;
  }

  _pct(temp, minTemp, maxTemp) {
    if (temp == null || isNaN(temp)) return 0;
    return Math.min(Math.max((temp - minTemp) / (maxTemp - minTemp), 0), 1);
  }

  _pctToDeg(pct) {
    return ARC_START + pct * (ARC_END - ARC_START);
  }

  _snap(value, step, minTemp, maxTemp) {
    const snapped = Math.round(value / step) * step;
    const clamped = Math.min(Math.max(snapped, minTemp), maxTemp);
    return Math.round(clamped * 100) / 100;
  }

  _targetParts(temp) {
    if (temp == null || isNaN(temp)) return { int: "—", dec: "" };
    const fixed = Number(temp).toFixed(1);
    const [i, d] = fixed.split(".");
    return { int: i, dec: d === "0" ? "" : `.${d}` };
  }

  // ---- dragging --------------------------------------------------------

  _setupDrag(svg, ctx) {
    const thumb = svg.querySelector("#thumb");
    if (!thumb) return;

    const angleOf = (e) => {
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const local = pt.matrixTransform(svg.getScreenCTM().inverse());
      const x = local.x - CX;
      const y = local.y - CY;
      let deg = (Math.atan2(y, x) * 180) / Math.PI; // -180..180
      if (deg > ARC_END && deg < 144) {
        deg = deg < 90 ? ARC_END : ARC_START;      // inside the bottom gap
      } else if (deg >= 144) {
        deg -= 360;                                // 144..180 -> -216..-180
      }
      return Math.min(Math.max(deg, ARC_START), ARC_END);
    };

    thumb.addEventListener("pointerdown", (e) => {
      this._dragging = true;
      svg.setPointerCapture(e.pointerId);
      e.preventDefault();
    });

    svg.addEventListener("pointermove", (e) => {
      if (!this._dragging) return;
      const pct = (angleOf(e) - ARC_START) / (ARC_END - ARC_START);
      const temp = this._snap(ctx.minTemp + pct * (ctx.maxTemp - ctx.minTemp), ctx.step, ctx.minTemp, ctx.maxTemp);
      this._dragTemp = temp;
      this._previewTarget(temp, ctx);
    });

    const finish = () => {
      if (!this._dragging) return;
      this._dragging = false;
      if (this._dragTemp != null && this._dragTemp !== ctx.target) {
        this._call("climate", "set_temperature", { entity_id: ctx.entityId, temperature: this._dragTemp });
      }
      this._dragTemp = null;
      if (this._pending) {
        this._pending = false;
        this._render();
      }
    };
    svg.addEventListener("pointerup", finish);
    svg.addEventListener("pointercancel", finish);
  }

  _previewTarget(temp, ctx) {
    const root = this.shadowRoot;
    const deg = this._pctToDeg(this._pct(temp, ctx.minTemp, ctx.maxTemp));
    const p = this._point(deg);
    root.querySelector("#arc-active")?.setAttribute("d", this._arc(ARC_START, Math.max(deg, ARC_START + 0.01)));
    const thumb = root.querySelector("#thumb");
    thumb?.setAttribute("transform", `translate(${p.x} ${p.y})`);
    const parts = this._targetParts(temp);
    const intEl = root.querySelector("#t-int");
    const decEl = root.querySelector("#t-dec");
    if (intEl) intEl.textContent = parts.int;
    if (decEl) decEl.textContent = parts.dec;
  }

  // ---- rendering -------------------------------------------------------

  _render() {
    if (!this._config.entity || !this._hass) return;

    const entityId = this._config.entity;
    const state = this._hass.states[entityId];
    if (!state) {
      this.shadowRoot.innerHTML = `<ha-card><div style="padding:16px;color:var(--error-color)">Entitatea „${entityId}” nu a fost găsită.</div></ha-card>`;
      return;
    }

    const attrs = state.attributes;
    const hvacMode = state.state;
    const currentTemp = attrs.current_temperature;
    const targetTemp = attrs.temperature;
    const presetMode = attrs.preset_mode || "none";
    const windowOpen = !!attrs.window_open;
    const hasWindowSensor = attrs.has_window_sensor !== false;
    const outdoorTemp = attrs.outdoor_temperature;
    const outdoorThr = attrs.outdoor_temp_threshold != null ? attrs.outdoor_temp_threshold : 20;
    const hysteresis = attrs.hysteresis != null ? attrs.hysteresis : 0.5;
    const name = attrs.friendly_name || entityId;
    const hvacModes = attrs.hvac_modes || ["off", "heat"];
    const presetModes = attrs.preset_modes || ["none"];
    const minTemp = attrs.min_temp != null ? attrs.min_temp : 5;
    const maxTemp = attrs.max_temp != null ? attrs.max_temp : 35;
    const step = attrs.target_temperature_step || 0.5;

    const heatOn = [attrs.heat_switch, attrs.heat_switch_2].some(
      (id) => id && this._hass.states[id]?.state === "on"
    );
    const hasOutdoor = outdoorTemp != null && !isNaN(outdoorTemp);
    const outdoorBlocking = hasOutdoor && outdoorTemp > outdoorThr && hvacMode === "heat";
    const action = attrs.hvac_action;
    const isOff = hvacMode === "off";
    const isBlocked = !isOff && (windowOpen || outdoorBlocking);
    const isHeating = !isBlocked && (action === "heating" || (action == null && heatOn && hvacMode === "heat"));
    const isCooling = !isBlocked && hvacMode === "cool" && action !== "idle" && action !== "off";

    let color = COLOR_IDLE;
    let statusColor = null;
    let statusLabel = "Inactiv";
    if (isOff) { statusLabel = "Oprit"; }
    else if (windowOpen) { statusLabel = "Geam deschis"; color = COLOR_IDLE; statusColor = COLOR_ERROR; }
    else if (outdoorBlocking) { statusLabel = "Exterior cald"; color = COLOR_WARN; }
    else if (isHeating) { statusLabel = "Încălzire"; color = COLOR_HEAT; }
    else if (isCooling) { statusLabel = "Răcire"; color = COLOR_COOL; }
    else if (hvacMode === "heat") { color = COLOR_HEAT; }
    else if (hvacMode === "cool") { color = COLOR_COOL; }
    const arcOpacity = isOff ? 0.35 : isBlocked ? 0.6 : 1;

    const targetDeg = this._pctToDeg(this._pct(targetTemp, minTemp, maxTemp));
    const thumb = this._point(targetDeg);
    const hasCurrent = currentTemp != null && !isNaN(currentTemp);
    const dot = this._point(this._pctToDeg(this._pct(currentTemp, minTemp, maxTemp)));
    const parts = this._targetParts(targetTemp);

    const modes = [
      { mode: "off", icon: "mdi:power", label: "Oprit", active: "var(--secondary-text-color)" },
      { mode: "heat", icon: "mdi:fire", label: "Căldură", active: COLOR_HEAT },
      ...(hvacModes.includes("cool")
        ? [{ mode: "cool", icon: "mdi:snowflake", label: "Răcire", active: COLOR_COOL }]
        : []),
    ];

    // Corner badges: red window icon when an open window stopped the thermostat,
    // amber sun icon when a warm outside stopped heating
    const windowActive = windowOpen && !isOff;
    const sunActive = outdoorBlocking;

    const tiles = [
      ...(hasWindowSensor
        ? [
            {
              icon: windowOpen ? "mdi:window-open-variant" : "mdi:window-closed-variant",
              label: "Geam",
              value: windowOpen ? "Deschis" : "Închis",
              color: windowOpen ? COLOR_ERROR : "",
            },
          ]
        : []),
      ...(hasOutdoor
        ? [
            {
              icon: "mdi:thermometer",
              label: "Exterior",
              value: `${outdoorTemp}°C`,
              color: outdoorBlocking ? COLOR_WARN : "",
            },
            { icon: "mdi:thermometer-lines", label: "Prag ext.", value: `${outdoorThr}°C`, color: "" },
          ]
        : []),
      { icon: "mdi:plus-minus-variant", label: "Histereză", value: `${hysteresis}°C`, color: "" },
    ];

    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        ha-card {
          display: block;
          container-type: inline-size;
          overflow: hidden;
        }
        .wrap { padding: 12px 16px 16px; }
        .name {
          text-align: center;
          font-size: clamp(14px, 4.5cqi, 18px);
          font-weight: 500;
          color: var(--primary-text-color);
          margin-bottom: 4px;
        }
        .dial-area { position: relative; width: 100%; max-width: 360px; margin: 0 auto; }
        .dial {
          position: relative;
          width: 100%;
          aspect-ratio: ${VB_W} / ${VB_H};
          min-height: 0;
        }
        svg { width: 100%; height: 100%; display: block; touch-action: none; overflow: visible; }
        #thumb { cursor: grab; }
        #thumb:active { cursor: grabbing; }
        .center {
          position: absolute;
          left: 50%;
          top: ${(CY / VB_H) * 100 - 2}%;
          transform: translate(-50%, -50%);
          text-align: center;
          pointer-events: none;
          width: 60%;
        }
        .status {
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          font-size: clamp(11px, 3.6cqi, 14px);
          font-weight: 600;
          color: ${statusColor || color};
          margin-bottom: 2px;
        }
        .target {
          display: inline-flex;
          align-items: flex-start;
          line-height: 1;
          color: var(--primary-text-color);
        }
        .target .int { font-size: clamp(30px, 17cqi, 68px); font-weight: 400; }
        .target .side {
          display: flex; flex-direction: column; align-items: flex-start;
          margin: clamp(4px, 1.6cqi, 8px) 0 0 2px;
        }
        .target .unit { font-size: clamp(12px, 4cqi, 18px); color: var(--secondary-text-color); }
        .target .dec { font-size: clamp(14px, 5cqi, 22px); }
        .current {
          display: inline-flex; align-items: center; gap: 2px;
          margin-top: 6px;
          font-size: clamp(12px, 4cqi, 16px);
          color: var(--secondary-text-color);
        }
        .current ha-icon { --mdc-icon-size: clamp(14px, 4.4cqi, 18px); }
        .badge {
          position: absolute;
          top: 0;
          z-index: 1;
          width: clamp(30px, 10cqi, 44px);
          height: clamp(30px, 10cqi, 44px);
          border-radius: 50%;
          display: flex; align-items: center; justify-content: center;
          background: var(--secondary-background-color);
          color: var(--secondary-text-color);
          transition: color 0.2s, background 0.2s;
        }
        .badge.left { left: 0; }
        .badge.right { right: 0; }
        .badge::before {
          content: "";
          position: absolute; inset: 0;
          border-radius: 50%;
          background: currentColor;
          opacity: 0;
        }
        .badge.active { background: transparent; }
        .badge.active::before { opacity: 0.2; }
        .badge.window.active { color: ${COLOR_ERROR}; }
        .badge.sun.active { color: ${COLOR_WARN}; }
        .badge ha-icon {
          position: relative;
          --mdc-icon-size: clamp(16px, 5.2cqi, 24px);
        }
        .adjust {
          /* spans the gap between the two arc ends; space-evenly gives three equal spaces */
          position: absolute;
          left: 50%;
          top: ${(147 / VB_H) * 100}%;
          transform: translate(-50%, -50%);
          width: 59%;
          display: flex;
          align-items: center;
          justify-content: space-evenly;
        }
        .round-btn {
          width: clamp(36px, 11cqi, 44px);
          height: clamp(36px, 11cqi, 44px);
          border-radius: 50%;
          border: 1px solid var(--secondary-text-color);
          background: transparent;
          color: var(--primary-text-color);
          cursor: pointer;
          display: flex; align-items: center; justify-content: center;
          padding: 0;
          transition: background 0.15s;
        }
        .round-btn:hover { background: var(--secondary-background-color); }
        .round-btn ha-icon { --mdc-icon-size: 22px; }
        .modes {
          display: flex;
          margin-top: 6px;
          background: var(--secondary-background-color);
          border-radius: 14px;
          overflow: hidden;
        }
        .mode {
          flex: 1;
          height: 48px;
          border: none;
          background: transparent;
          color: var(--primary-text-color);
          cursor: pointer;
          display: flex; align-items: center; justify-content: center;
          border-radius: 14px;
          transition: background 0.15s, color 0.15s;
        }
        .mode ha-icon { --mdc-icon-size: 22px; }
        .mode.active { color: #fff; }
        .presets {
          display: ${presetModes.length > 1 ? "flex" : "none"};
          flex-wrap: wrap; gap: 6px; justify-content: center;
          margin-top: 12px;
        }
        .preset {
          padding: 6px 14px;
          border-radius: 16px;
          border: 1px solid var(--divider-color);
          background: transparent;
          color: var(--secondary-text-color);
          font-size: 13px; font-weight: 500;
          cursor: pointer;
        }
        .preset.active { border-color: ${color}; color: ${color}; }
        .tiles {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(68px, 1fr));
          gap: 8px;
          margin-top: 14px;
        }
        .tile {
          background: var(--secondary-background-color);
          border-radius: 12px;
          padding: 8px 10px;
          min-width: 0;
        }
        .tile .lbl {
          display: flex; align-items: center; gap: 4px;
          font-size: 12px;
          color: var(--secondary-text-color);
          white-space: nowrap;
        }
        .tile .lbl ha-icon { --mdc-icon-size: 16px; flex-shrink: 0; }
        @container (max-width: 300px) {
          .wrap { padding: 10px 10px 12px; }
          .name {
            font-size: 13px;
            line-height: 1.25;
            min-height: 2.5em;
            display: flex; align-items: center; justify-content: center;
          }
          .status { font-size: 11px; }
          .current { font-size: 12px; margin-top: 4px; }
          .round-btn { width: 38px; height: 38px; }
          .mode { height: 42px; }
          .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin-top: 12px; }
          .tile .val { font-size: 14px; }
        }
        @container (max-width: 239px) {
          .badge { display: none; }
          .dial { aspect-ratio: ${VB_W} / 160; }
          svg { height: auto; }
          .center { top: 58%; width: 66%; }
          .adjust {
            position: static;
            transform: none;
            width: auto;
            justify-content: center;
            gap: 18px;
            margin-top: 8px;
          }
        }
        @container (max-width: 345px) {
          .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        }
        @container (max-width: 400px) {
          .tile { padding: 8px; }
          .tile .lbl { font-size: 11.5px; gap: 3px; }
          .tile .lbl ha-icon { display: none; }
        }
        .tile .val {
          margin-top: 3px;
          font-size: 15px; font-weight: 500;
          color: var(--primary-text-color);
          white-space: nowrap;
        }
      </style>

      <ha-card>
       <div class="wrap">
        <div class="name">${name}</div>
        <div class="dial-area">
          ${hasWindowSensor ? `<div class="badge left window ${windowActive ? "active" : ""}"
            title="${windowOpen ? (windowActive ? "Geam deschis — termostat oprit" : "Geam deschis") : "Geam închis"}">
            <ha-icon icon="${windowOpen ? "mdi:window-open-variant" : "mdi:window-closed-variant"}"></ha-icon>
          </div>` : ""}
          ${hasOutdoor ? `<div class="badge right sun ${sunActive ? "active" : ""}"
            title="${sunActive ? "Exterior cald — încălzire oprită" : "Exterior"}">
            <ha-icon icon="mdi:white-balance-sunny"></ha-icon>
          </div>` : ""}
        <div class="dial">
          <svg id="dial" viewBox="0 0 ${VB_W} ${VB_H}">
            <path d="${this._arc(ARC_START, ARC_END)}" fill="none"
              stroke="var(--divider-color, #e0e0e0)" stroke-width="10" stroke-linecap="round" opacity="0.7"/>
            <path id="arc-active" d="${this._arc(ARC_START, Math.max(targetDeg, ARC_START + 0.01))}" fill="none"
              stroke="${color}" stroke-width="10" stroke-linecap="round" opacity="${arcOpacity}"/>
            ${hasCurrent ? `<circle cx="${dot.x}" cy="${dot.y}" r="3" fill="var(--secondary-text-color)"/>` : ""}
            <g id="thumb" transform="translate(${thumb.x} ${thumb.y})" opacity="${isOff ? 0.5 : 1}">
              <circle r="20" fill="transparent"/>
              <circle r="9" fill="#fff" stroke="${color}" stroke-width="3"/>
            </g>
          </svg>

          <div class="center">
            <div class="status">${statusLabel}</div>
            <div class="target">
              <span class="int" id="t-int">${parts.int}</span>
              <span class="side"><span class="unit">°C</span><span class="dec" id="t-dec">${parts.dec}</span></span>
            </div>
            <div class="current">
              <ha-icon icon="mdi:thermometer"></ha-icon>
              <span>${hasCurrent ? Number(currentTemp).toFixed(1) : "—"} °C</span>
            </div>
          </div>
        </div>

          <div class="adjust">
            <button class="round-btn" id="btn-minus" aria-label="Scade temperatura"><ha-icon icon="mdi:minus"></ha-icon></button>
            <button class="round-btn" id="btn-plus" aria-label="Crește temperatura"><ha-icon icon="mdi:plus"></ha-icon></button>
          </div>
        </div>

        <div class="modes">
          ${modes
            .map(
              (m) => `<button class="mode ${hvacMode === m.mode ? "active" : ""}" data-mode="${m.mode}"
                title="${m.label}" aria-label="${m.label}"
                style="${hvacMode === m.mode ? `background:${m.active}` : ""}">
                <ha-icon icon="${m.icon}"></ha-icon></button>`
            )
            .join("")}
        </div>

        <div class="presets">
          ${presetModes
            .map(
              (p) => `<button class="preset ${presetMode === p ? "active" : ""}" data-preset="${p}">${
                p === "none" ? "Manual" : p
              }</button>`
            )
            .join("")}
        </div>

        <div class="tiles">
          ${tiles
            .map(
              (t) => `<div class="tile">
                <div class="lbl"><ha-icon icon="${t.icon}" ${t.color ? `style="color:${t.color}"` : ""}></ha-icon>${t.label}</div>
                <div class="val" ${t.color ? `style="color:${t.color}"` : ""}>${t.value}</div>
              </div>`
            )
            .join("")}
        </div>
       </div>
      </ha-card>
    `;

    const root = this.shadowRoot;
    const nudge = (delta) => {
      const base = targetTemp != null ? targetTemp : 21;
      const next = this._snap(base + delta, step, minTemp, maxTemp);
      this._call("climate", "set_temperature", { entity_id: entityId, temperature: next });
    };
    root.querySelector("#btn-minus")?.addEventListener("click", () => nudge(-step));
    root.querySelector("#btn-plus")?.addEventListener("click", () => nudge(step));
    root.querySelectorAll(".mode").forEach((b) =>
      b.addEventListener("click", () =>
        this._call("climate", "set_hvac_mode", { entity_id: entityId, hvac_mode: b.dataset.mode })
      )
    );
    root.querySelectorAll(".preset").forEach((b) =>
      b.addEventListener("click", () =>
        this._call("climate", "set_preset_mode", { entity_id: entityId, preset_mode: b.dataset.preset })
      )
    );

    const svg = root.querySelector("#dial");
    if (svg) {
      this._setupDrag(svg, { entityId, minTemp, maxTemp, step, target: targetTemp });
    }
  }
}

customElements.define("smart-thermostat-card", SmartThermostatCard);

window.customCards = window.customCards || [];
window.customCards.push({
  type: "smart-thermostat-card",
  name: "Smart Thermostat Card",
  description: "Card în stilul termostatului standard, cu detalii despre geam, exterior și histereză",
  preview: false,
});

console.info(
  "%c SMART-THERMOSTAT-CARD %c v6.5.0 ",
  "color:white;background:#ff8100;font-weight:700;border-radius:3px 0 0 3px;padding:2px 4px",
  "color:#ff8100;background:#333;font-weight:700;border-radius:0 3px 3px 0;padding:2px 4px"
);
