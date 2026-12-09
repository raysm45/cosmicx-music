import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Palette, LayoutPanelLeft, Speaker, UserRound, Disc3,
  RotateCcw, Check, FileUp, FileDown, Cookie, LogOut, ChevronDown, Info,
} from "lucide-react";
import { useUI, usePlayer, EQ_BANDS_HZ, EQ_PRESETS, TEMPO_MIN, TEMPO_MAX, PITCH_MIN, PITCH_MAX, pitchSupported } from "../context.jsx";
import { Api } from "../lib/api.js";
import { CustomSelect } from "../components.jsx";
import { useCookieConsent, openCookieSettings } from "../lib/cookieConsent.js";
import {
  checkFontUrl, useLocalFont, setFontFile, setInstalledFont, clearLocalFont, isFontInstalled,
  FONT_FILE_ACCEPT, FONT_URL_PLACEHOLDER, FREE_FONT_SOURCES, MAX_FONT_FILE_BYTES,
} from "../lib/fonts.js";

/* ------------------------------------------------------------------ */
/* Data                                                                */
/* ------------------------------------------------------------------ */

const TAB_IDS = ["appearance", "player", "interface", "audio", "system"];

// Warna pratinjau tema (diambil dari token tema di global.css).
const THEME_PREVIEW = {
  black:     { bg: "#000000", panel: "#151515", ink: "#F2F2F2", accent: "#E6E6E6" },
  ocean:     { bg: "#0B1220", panel: "#16233A", ink: "#DFE9F5", accent: "#DFE9F5" },
  purple:    { bg: "#13101E", panel: "#211A33", ink: "#EAE4F6", accent: "#EAE4F6" },
  mocha:     { bg: "#1E1E2E", panel: "#313244", ink: "#CDD6F4", accent: "#CDD6F4" },
  macchiato: { bg: "#24273A", panel: "#363A4F", ink: "#CAD3F5", accent: "#CAD3F5" },
  frappe:    { bg: "#303446", panel: "#414559", ink: "#C6D0F5", accent: "#C6D0F5" },
  halloween: { bg: "#0D0714", panel: "#1D1129", ink: "#F7ECDD", accent: "#FF7A18" },
  white:     { bg: "#FAFAFA", panel: "#F1F1F1", ink: "#121212", accent: "#1F1F1F" },
  latte:     { bg: "#EFF1F5", panel: "#E6E9EF", ink: "#4C4F69", accent: "#4C4F69" },
  salmon:    { bg: "#FDEBE7", panel: "#FADCD5", ink: "#4A2B2B", accent: "#E8736A" },
  premium:   { bg: "#F6F2EC", panel: "#ECE5DA", ink: "#1C1814", accent: "#C9B48F" },
};

const THEME_NAMES = {
  black: "Black", ocean: "Ocean", purple: "Purple", mocha: "Mocha", macchiato: "Macchiato",
  frappe: "Frappé", halloween: "Halloween", white: "White", latte: "Latte", salmon: "Salmon", premium: "Premium",
};

const DARK_THEMES = ["black", "ocean", "purple", "mocha", "macchiato", "frappe", "halloween"];
const LIGHT_THEMES = ["white", "latte", "salmon", "premium"];

const COMMUNITY_THEMES = [
  {
    id: "nord", name: "Nordic",
    preview: { bg: "#2E3440", panel: "#3B4252", ink: "#ECEFF4", accent: "#88C0D0" },
    css: ":root{--bg:#2E3440;--bg-elev:#3B4252;--bg-elev-2:#434C5E;--bg-elev-3:#4C566A;--line:#4C566A;--line-soft:#3B4252;--ink:#ECEFF4;--ink-dim:#D8DEE9;--ink-faint:#7B88A1;--accent:#88C0D0;--accent-strong:#8FBCBB;--accent-ink:#2E3440;}",
  },
  {
    id: "rosepine", name: "Rosé Pine",
    preview: { bg: "#191724", panel: "#26233A", ink: "#E0DEF4", accent: "#C4A7E7" },
    css: ":root{--bg:#191724;--bg-elev:#1F1D2E;--bg-elev-2:#26233A;--bg-elev-3:#302C46;--line:#403D52;--line-soft:#26233A;--ink:#E0DEF4;--ink-dim:#908CAA;--ink-faint:#6E6A86;--accent:#C4A7E7;--accent-strong:#DFCCF3;--accent-ink:#191724;}",
  },
  {
    id: "gruvbox", name: "Gruvbox",
    preview: { bg: "#282828", panel: "#3C3836", ink: "#FBF1C7", accent: "#D8A657" },
    css: ":root{--bg:#282828;--bg-elev:#32302F;--bg-elev-2:#3C3836;--bg-elev-3:#504945;--line:#504945;--line-soft:#3C3836;--ink:#FBF1C7;--ink-dim:#BDAE93;--ink-faint:#7C6F64;--accent:#D8A657;--accent-strong:#E3B76E;--accent-ink:#282828;}",
  },
];

const FONT_OPTIONS = [
  { value: "default", label: null }, // label diisi di komponen (perlu terjemahan)
  { value: "inter", label: "Inter" },
  { value: "applemusic", label: "Apple Music" },
  { value: "roboto", label: "Roboto" },
  { value: "opensans", label: "Open Sans" },
  { value: "lato", label: "Lato" },
  { value: "montserrat", label: "Montserrat" },
  { value: "poppins", label: "Poppins" },
  { value: "systemui", label: "System UI" },
];

const LYRIC_SIZES = ["sm", "md", "lg", "xl", "max"];

const cx = (...parts) => parts.filter(Boolean).join(" ");

function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 400);
}

/* ------------------------------------------------------------------ */
/* Building blocks                                                     */
/* ------------------------------------------------------------------ */

function Group({ title, desc, note, children }) {
  return (
    <section className="st-group">
      {title ? <h2 className="st-group-title">{title}</h2> : null}
      {desc ? <p className="st-group-desc">{desc}</p> : null}
      <div className="st-card">{children}</div>
      {note ? (
        <p className="st-note"><Info size={16} aria-hidden="true" /><span>{note}</span></p>
      ) : null}
    </section>
  );
}

function SubLabel({ children }) {
  return <div className="st-sublabel">{children}</div>;
}

function Row({ id, label, hint, hintError, children, inline, stack, indent, disabled, onClick, className }) {
  return (
    <div
      className={cx("st-row", inline && "is-inline", stack && "is-stack", indent && "is-indent", disabled && "is-disabled", onClick && "is-click", className)}
      onClick={onClick}
    >
      <div className="st-row-text">
        <div className="st-label" id={id ? `${id}-l` : undefined}>{label}</div>
        {hint ? <div className="st-hint" id={id ? `${id}-h` : undefined}>{hint}</div> : null}
        {hintError ? <div className="st-hint is-error" role="alert">{hintError}</div> : null}
      </div>
      {children != null ? <div className="st-control">{children}</div> : null}
    </div>
  );
}

function ToggleRow({ label, hint, checked, onChange, indent, disabled }) {
  const id = useId();
  const flip = () => { if (!disabled) onChange(!checked); };
  return (
    <Row id={id} label={label} hint={hint} inline indent={indent} disabled={disabled} onClick={flip}>
      <button
        type="button"
        role="switch"
        aria-checked={!!checked}
        aria-labelledby={`${id}-l`}
        aria-describedby={hint ? `${id}-h` : undefined}
        disabled={disabled}
        className={cx("st-switch", checked && "is-on")}
        onClick={(e) => { e.stopPropagation(); flip(); }}
      >
        <span className="st-knob" />
      </button>
    </Row>
  );
}

function SliderRow({ label, hint, value, min, max, step, onChange, format, indent, disabled }) {
  const id = useId();
  const v = Number.isFinite(value) ? value : min;
  const pct = max > min ? Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100)) : 0;
  const shown = format ? format(v) : v;
  return (
    <Row id={id} label={label} hint={hint} indent={indent} disabled={disabled}>
      <div className="st-slider">
        <input
          type="range"
          className="st-range"
          min={min} max={max} step={step} value={v}
          disabled={disabled}
          style={{ "--p": `${pct}%` }}
          aria-labelledby={`${id}-l`}
          aria-describedby={hint ? `${id}-h` : undefined}
          aria-valuetext={String(shown)}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <output className="st-value">{shown}</output>
      </div>
    </Row>
  );
}

function Segmented({ value, options, onChange, labelledBy, describedBy }) {
  const refs = useRef([]);
  const found = options.findIndex((o) => o.value === value);
  const current = found < 0 ? 0 : found;
  const move = (dir) => {
    const next = (current + dir + options.length) % options.length;
    onChange(options[next].value);
    refs.current[next]?.focus();
  };
  return (
    <div
      className="st-seg"
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); move(1); }
        else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); move(-1); }
      }}
    >
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => { refs.current[i] = el; }}
          type="button"
          role="radio"
          aria-checked={found === i}
          tabIndex={i === current ? 0 : -1}
          className={cx("st-seg-btn", found === i && "is-on")}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function SegRow({ label, hint, value, options, onChange, indent }) {
  const id = useId();
  return (
    <Row id={id} label={label} hint={hint} indent={indent}>
      <Segmented value={value} options={options} onChange={onChange} labelledBy={`${id}-l`} describedBy={hint ? `${id}-h` : undefined} />
    </Row>
  );
}

function SelectRow({ label, hint, value, options, onChange, indent }) {
  const id = useId();
  return (
    <Row id={id} label={label} hint={hint} indent={indent}>
      <CustomSelect className="st-select" value={value} options={options} onChange={onChange} />
    </Row>
  );
}

const Btn = React.forwardRef(function Btn({ tone, icon: Icon, className, children, ...rest }, ref) {
  return (
    <button ref={ref} type="button" {...rest} className={cx("st-btn", tone && `is-${tone}`, className)}>
      {Icon ? <Icon size={15} aria-hidden="true" /> : null}
      {children}
    </button>
  );
});

function ActionRow({ label, hint, actions }) {
  const id = useId();
  return (
    <Row id={id} label={label} hint={hint} inline className="is-actions">
      <div className="st-actions">
        {actions.map((a, i) => (
          <Btn key={i} tone={a.tone} icon={a.icon} disabled={a.disabled} onClick={a.onClick}>{a.text}</Btn>
        ))}
      </div>
    </Row>
  );
}

// Tombol berbahaya: klik pertama minta konfirmasi, supaya tidak terhapus karena salah pencet.
function DangerRow({ label, hint, buttonText, confirmText, cancelText, onConfirm }) {
  const id = useId();
  const [armed, setArmed] = useState(false);
  const cancelRef = useRef(null);
  useEffect(() => {
    if (!armed) return undefined;
    cancelRef.current?.focus();
    const timer = setTimeout(() => setArmed(false), 8000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <Row id={id} label={label} hint={hint} inline className="is-actions">
      <div className="st-actions">
        {armed ? (
          <>
            <Btn ref={cancelRef} onClick={() => setArmed(false)}>{cancelText}</Btn>
            <Btn tone="danger-solid" onClick={() => { setArmed(false); onConfirm(); }}>{confirmText}</Btn>
          </>
        ) : (
          <Btn tone="danger" onClick={() => setArmed(true)}>{buttonText}</Btn>
        )}
      </div>
    </Row>
  );
}

// Bagian "Lanjutan": disembunyikan dulu supaya halaman tidak terasa penuh.
function Disclosure({ title, hint, defaultOpen = false, children }) {
  const id = useId();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={cx("st-disc", open && "is-open")}>
      <button type="button" className="st-disc-head" aria-expanded={open} aria-controls={`${id}-p`} onClick={() => setOpen((o) => !o)}>
        <span className="st-row-text">
          <span className="st-label">{title}</span>
          {hint ? <span className="st-hint">{hint}</span> : null}
        </span>
        <ChevronDown size={18} className="st-chev" aria-hidden="true" />
      </button>
      {open ? <div className="st-disc-body" id={`${id}-p`}>{children}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Theme picker                                                        */
/* ------------------------------------------------------------------ */

function ThemeArt({ p }) {
  return (
    <span className="st-art" style={{ "--a-bg": p.bg, "--a-panel": p.panel, "--a-ink": p.ink, "--a-accent": p.accent }}>
      <i className="st-art-side" />
      <i className="st-art-title" />
      <i className="st-art-line" />
      <i className="st-art-line is-short" />
      <i className="st-art-pill" />
    </span>
  );
}

function ThemeTile({ name, active, onClick, children, dashed }) {
  return (
    <button type="button" className={cx("st-theme", active && "is-active", dashed && "is-dashed")} aria-pressed={active} onClick={onClick}>
      <span className="st-theme-art">{children}</span>
      <span className="st-theme-name">
        <span>{name}</span>
        {active ? <Check size={14} aria-hidden="true" /> : null}
      </span>
    </button>
  );
}

function ThemeGrid({ title, action, children }) {
  return (
    <div className="st-theme-block">
      <div className="st-theme-head">
        <span className="st-sublabel is-plain">{title}</span>
        {action}
      </div>
      <div className="st-theme-grid">{children}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Font (lanjutan)                                                     */
/* ------------------------------------------------------------------ */

function FontUrlRow({ value, onCommit, tt }) {
  const id = useId();
  const [draft, setDraft] = useState(value || "");
  const [error, setError] = useState("");
  useEffect(() => { setDraft(value || ""); setError(""); }, [value]);

  const reasons = {
    invalid: tt("Link tidak valid.", "That link isn't valid."),
    insecure: tt("Link harus diawali https://", "The link must start with https://"),
    paid: tt(
      "Situs font berbayar (mis. MyFonts, Fonts.com, Adobe Fonts) belum didukung. Pakai sumber gratis.",
      "Paid font sites (e.g. MyFonts, Fonts.com, Adobe Fonts) aren't supported. Use a free source."
    ),
  };
  const commit = () => {
    const v = draft.trim();
    if (v === (value || "")) return;
    if (!v) { setError(""); onCommit(""); return; }
    const res = checkFontUrl(v);
    if (!res.ok) { setError(reasons[res.reason] || reasons.invalid); return; }
    setError("");
    onCommit(v);
  };

  return (
    <Row
      id={id}
      label={tt("Font dari link", "Font from a link")}
      hint={tt(
        `Tempel link font gratis, misalnya dari ${FREE_FONT_SOURCES}. Font berbayar tidak didukung.`,
        `Paste a link to a free font, for example from ${FREE_FONT_SOURCES}. Paid fonts aren't supported.`
      )}
      hintError={error}
    >
      <input
        className="st-input is-mono"
        type="url"
        value={draft}
        placeholder={FONT_URL_PLACEHOLDER}
        autoComplete="off"
        spellCheck={false}
        aria-labelledby={`${id}-l`}
        aria-describedby={`${id}-h`}
        onChange={(e) => { setDraft(e.target.value); if (error) setError(""); }}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      />
    </Row>
  );
}

function LocalFontRows({ localFont, onActivate, tt, pushToast }) {
  const idFile = useId();
  const idName = useId();
  const fileRef = useRef(null);
  const [draft, setDraft] = useState(localFont?.kind === "installed" ? localFont.name : "");
  const [warn, setWarn] = useState(false);
  useEffect(() => {
    setDraft(localFont?.kind === "installed" ? localFont.name : "");
    setWarn(false);
  }, [localFont]);

  const onPickFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const name = await setFontFile(file);
      onActivate();
      pushToast(tt(`Font "${name}" dipakai`, `Font "${name}" applied`));
    } catch (err) {
      const msgs = {
        type: tt("Format harus .woff2, .woff, .ttf, atau .otf.", "File must be .woff2, .woff, .ttf or .otf."),
        size: tt(`Ukuran file maksimal ${Math.round(MAX_FONT_FILE_BYTES / 1048576)} MB.`, `Max file size is ${Math.round(MAX_FONT_FILE_BYTES / 1048576)} MB.`),
        storage: tt("Font gagal disimpan di perangkat ini.", "Couldn't store the font on this device."),
      };
      pushToast(msgs[err?.message] || tt("File font tidak valid.", "Invalid font file."));
    }
  };

  const commitInstalled = () => {
    const v = draft.trim();
    if (!v) { if (localFont?.kind === "installed") clearLocalFont(); setWarn(false); return; }
    if (localFont?.kind === "installed" && localFont.name === v) return;
    const name = setInstalledFont(v);
    if (name) { onActivate(); setWarn(!isFontInstalled(name)); }
  };

  return (
    <>
      <Row
        id={idFile}
        label={tt("Font dari file", "Font from a file")}
        hint={localFont?.kind === "file"
          ? tt(`Sedang dipakai: ${localFont.name}. Hanya tersimpan di perangkat ini.`, `In use: ${localFont.name}. Stored on this device only.`)
          : tt("Pilih file font (.ttf, .otf, .woff, .woff2) dari perangkatmu. Hanya tersimpan di perangkat ini.", "Choose a font file (.ttf, .otf, .woff, .woff2) from your device. Stored on this device only.")}
        inline
        className="is-actions"
      >
        <div className="st-actions">
          <input ref={fileRef} type="file" accept={FONT_FILE_ACCEPT} onChange={onPickFile} hidden />
          <Btn icon={FileUp} onClick={() => fileRef.current?.click()}>{tt("Pilih file", "Choose file")}</Btn>
          {localFont?.kind === "file" ? <Btn tone="danger" onClick={clearLocalFont}>{tt("Lepas", "Remove")}</Btn> : null}
        </div>
      </Row>
      <Row
        id={idName}
        label={tt("Font yang sudah ada di perangkat", "Font already on your device")}
        hint={tt("Ketik nama font yang terpasang di komputer atau HP-mu, misalnya Segoe UI atau Helvetica Neue.", "Type the name of a font installed on your computer or phone, for example Segoe UI or Helvetica Neue.")}
        hintError={warn ? tt("Font ini sepertinya belum terpasang di perangkat ini, jadi dipakai font cadangan.", "This font doesn't seem to be installed on this device, so a fallback font is used.") : null}
      >
        <input
          className="st-input"
          type="text"
          value={draft}
          placeholder="Segoe UI"
          autoComplete="off"
          spellCheck={false}
          aria-labelledby={`${idName}-l`}
          aria-describedby={`${idName}-h`}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitInstalled}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
        />
      </Row>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Equalizer                                                           */
/* ------------------------------------------------------------------ */

function matchPreset(bands) {
  for (const [key, vals] of Object.entries(EQ_PRESETS)) {
    if (vals.every((v, i) => v === (bands?.[i] ?? 0))) return key;
  }
  return "custom";
}

function EqualizerPanel({ eq, onChange, tt }) {
  const bands = eq.bands || EQ_PRESETS.flat;
  const setBand = (i, v) => {
    const next = [...bands];
    next[i] = v;
    onChange({ ...eq, bands: next, preset: matchPreset(next) });
  };
  const setPreset = (key) => {
    if (key === "custom") { onChange({ ...eq, preset: "custom" }); return; }
    onChange({ ...eq, preset: key, bands: [...(EQ_PRESETS[key] || EQ_PRESETS.flat)] });
  };
  const presetOptions = [
    { value: "flat", label: tt("Normal (Flat)", "Flat") },
    { value: "bass", label: tt("Penguat bass", "Bass boost") },
    { value: "treble", label: tt("Penguat treble", "Treble boost") },
    { value: "vocal", label: tt("Vokal", "Vocal") },
    { value: "electronic", label: tt("Elektronik", "Electronic") },
    { value: "custom", label: tt("Atur sendiri", "Custom") },
  ];
  const freqLabel = (hz) => (hz >= 1000 ? `${hz / 1000}k` : `${hz}`);
  const sign = (n) => (n > 0 ? "+" : "");

  return (
    <>
      <ToggleRow
        label={tt("Aktifkan equalizer", "Turn on equalizer")}
        hint={tt("Atur karakter suara: bass, vokal, dan treble.", "Shape the sound: bass, vocals and treble.")}
        checked={!!eq.enabled}
        onChange={(v) => onChange({ ...eq, enabled: v })}
      />
      {eq.enabled ? (
        <>
          <SelectRow label={tt("Gaya suara", "Sound preset")} value={eq.preset || matchPreset(bands)} onChange={setPreset} options={presetOptions} />
          <SliderRow
            label={tt("Volume dasar (preamp)", "Base volume (preamp)")}
            hint={tt("Turunkan kalau suara pecah setelah menaikkan bass atau treble.", "Lower this if the sound distorts after boosting bass or treble.")}
            value={eq.preamp || 0} min={-12} max={12} step={1}
            onChange={(v) => onChange({ ...eq, preamp: v })}
            format={(v) => `${sign(v)}${v} dB`}
          />
          <div className="st-row is-stack">
            <div className="st-row-text"><div className="st-label">{tt("Atur per frekuensi", "Adjust by frequency")}</div></div>
            <div className="st-eq" role="group" aria-label={tt("Band frekuensi", "Frequency bands")}>
              <div className="st-eq-bands">
                {EQ_BANDS_HZ.map((hz, i) => (
                  <div className="st-eq-band" key={hz}>
                    <span className="st-eq-val">{sign(bands[i] ?? 0)}{bands[i] ?? 0}</span>
                    <input
                      type="range" className="st-eq-slider" min={-12} max={12} step={1}
                      value={bands[i] ?? 0}
                      onChange={(e) => setBand(i, Number(e.target.value))}
                      aria-label={`${freqLabel(hz)} Hz`}
                      orient="vertical"
                    />
                    <span className="st-eq-freq">{freqLabel(hz)}</span>
                  </div>
                ))}
              </div>
              <div className="st-eq-scale" aria-hidden="true">
                <span>{tt("Bass", "Bass")}</span><span>{tt("Vokal", "Mid")}</span><span>{tt("Treble", "Treble")}</span>
              </div>
            </div>
          </div>
          <ActionRow
            label={tt("Kembalikan equalizer ke normal", "Reset equalizer")}
            actions={[{ text: tt("Reset", "Reset"), icon: RotateCcw, onClick: () => onChange({ enabled: eq.enabled, preset: "flat", preamp: 0, bands: [...EQ_PRESETS.flat] }) }]}
          />
        </>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export function SettingsPage() {
  const { settings, updateSettings, resetSettings, authUser, logout, loggingOut, pushToast, t } = useUI();
  const localFont = useLocalFont();
  const player = usePlayer();
  const cookieConsent = useCookieConsent();
  const [tab, setTab] = useState(() => {
    try {
      const want = window.sessionStorage.getItem("cosmicx.settingsTab");
      if (want) {
        window.sessionStorage.removeItem("cosmicx.settingsTab");
        if (TAB_IDS.includes(want)) return want;
      }
    } catch {}
    return "appearance";
  });
  const fileInputRef = useRef(null);
  const importModeRef = useRef("backup");
  const tabRefs = useRef({});

  const tt = useMemo(() => {
    const en = settings.language === "en";
    return (idText, enText) => (en ? enText : idText);
  }, [settings.language]);

  const set = (key) => (val) => updateSettings({ [key]: val });

  const tabs = [
    { id: "appearance", label: tt("Tampilan", "Appearance"), icon: Palette },
    { id: "player", label: tt("Pemutar", "Player"), icon: Disc3 },
    { id: "interface", label: tt("Beranda & Menu", "Home & Menus"), icon: LayoutPanelLeft },
    { id: "audio", label: "Audio", icon: Speaker },
    { id: "system", label: tt("Akun & Data", "Account & Data"), icon: UserRound },
  ];

  if (!authUser) {
    return <div className="cosmicx-empty" style={{ paddingTop: 80 }}><div className="title">{t("loginForSettings")}</div></div>;
  }

  const eq = settings.equalizer || { enabled: false, preset: "flat", preamp: 0, bands: [...EQ_PRESETS.flat] };

  /* ---------- data actions ---------- */

  const openImport = (mode) => {
    importModeRef.current = mode;
    fileInputRef.current?.click();
  };

  const onImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      if (importModeRef.current === "settings") {
        if (!json || typeof json !== "object") throw new Error("bad");
        updateSettings(json);
        pushToast(tt("Pengaturan dipulihkan", "Settings restored"));
      } else {
        const patch = {};
        if (json.settings && typeof json.settings === "object") Object.assign(patch, json.settings);
        if (json.theme) patch.theme = json.theme;
        updateSettings(patch);
        pushToast(tt("Cadangan dipulihkan (bagian pengaturan)", "Backup restored (settings part)"));
      }
    } catch {
      pushToast(tt("File cadangan tidak valid", "Invalid backup file"));
    }
  };

  const exportBackup = () => {
    // `liked` di player berupa Set; Set tidak ikut tersimpan oleh JSON.stringify, jadi diubah ke array dulu.
    const likedList = player?.liked instanceof Set ? Array.from(player.liked) : (Array.isArray(player?.liked) ? player.liked : []);
    downloadJson(`cosmicx-backup-${new Date().toISOString().slice(0, 10)}.json`, {
      app: "cosmicx",
      version: 1,
      exportedAt: new Date().toISOString(),
      settings,
      playlists: player?.playlists || [],
      liked: likedList,
      history: Array.isArray(player?.history) ? player.history.slice(0, 200) : [],
    });
    pushToast(tt("Cadangan disimpan", "Backup saved"));
  };
  const exportAllSettings = () => {
    downloadJson(`cosmicx-settings-${new Date().toISOString().slice(0, 10)}.json`, settings);
    pushToast(tt("Pengaturan disimpan", "Settings saved"));
  };

  const clearCache = () => {
    let n = 0;
    try {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith("cosmicx_cache")) keys.push(k);
      }
      keys.forEach((k) => { localStorage.removeItem(k); n++; });
    } catch {}
    pushToast(n ? tt(`Data sementara dibersihkan (${n})`, `Temporary data cleared (${n})`) : tt("Tidak ada data sementara", "No temporary data to clear"));
  };

  const resetLocalData = () => {
    try {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith("cosmicx_")) keys.push(k);
      }
      keys.forEach((k) => localStorage.removeItem(k));
    } catch {}
    pushToast(tt("Data di perangkat dihapus, memuat ulang…", "Device data cleared, reloading…"));
    setTimeout(() => window.location.reload(), 900);
  };

  const clearCloudData = async () => {
    try { await Api.resetSettings(); pushToast(tt("Pengaturan di akun dihapus", "Account settings deleted")); }
    catch { pushToast(tt("Gagal menghapus pengaturan di akun", "Couldn't delete account settings")); }
  };

  /* ---------- theme ---------- */

  const activeCommunity = settings.theme === "custom" ? COMMUNITY_THEMES.find((c) => c.css === settings.customThemeCss) : null;
  const applyCommunityTheme = (css) => updateSettings({ theme: "custom", customThemeCss: css });
  const unapplyCommunityTheme = () => updateSettings({ theme: "black", customThemeCss: "" });

  const fontOptions = FONT_OPTIONS.map((o) => (o.value === "default" ? { ...o, label: tt("Outfit + Inter (bawaan)", "Outfit + Inter (default)") } : o));
  const fontIsDefault = (settings.fontFamily || "default") === "default" && !settings.fontUrl && !localFont && (Number(settings.fontScale) || 100) === 100;
  const customFontActive = !!settings.fontUrl || !!localFont;

  const formatOptions = [
    { value: "flac", label: "FLAC" },
    { value: "opus", label: "Opus" },
    { value: "aac", label: "AAC" },
  ];
  const formatHints = {
    flac: tt("FLAC: kualitas terbaik tanpa kompresi yang menghilangkan detail (lossless). Ukurannya besar, jadi paling banyak memakai kuota.", "FLAC: the best quality, with no detail lost (lossless). Files are large, so it uses the most data."),
    opus: tt("Opus: hemat kuota dengan kualitas yang tetap bagus.", "Opus: saves data while still sounding good."),
    aac: tt("AAC: seimbang antara kualitas dan ukuran, didukung hampir semua perangkat.", "AAC: a balance of quality and size, supported on almost every device."),
  };

  const tiltSpeedLabel = (v) => (v < 150 ? tt("Cepat", "Fast") : v < 350 ? tt("Sedang", "Medium") : tt("Lambat", "Slow"));
  const lyricLabels = [tt("Kecil", "Small"), tt("Sedang", "Medium"), tt("Besar", "Large"), tt("Sangat besar", "Extra large"), tt("Maksimal (±3 baris)", "Max (~3 lines)")];
  const pitchOk = pitchSupported();
  const sec = (v) => tt(`${v} dtk`, `${v}s`);

  /* ---------- tabs ---------- */

  const renderAppearance = () => (
    <>
      <Group title={tt("Bahasa", "Language")}>
        <SegRow
          label={tt("Bahasa aplikasi", "App language")}
          hint={tt("Mengubah semua teks di aplikasi.", "Changes all the text in the app.")}
          value={settings.language || "en"}
          onChange={set("language")}
          options={[{ value: "id", label: "Bahasa Indonesia" }, { value: "en", label: "English" }]}
        />
      </Group>

      <Group
        title={tt("Tema", "Theme")}
        desc={tt(
          "Pilih warna aplikasi. Kalau layar gelap terasa menyilaukan, coba Mocha atau Frappé yang lebih lembut. Tema terang cocok di ruangan yang terang.",
          "Choose the app's colors. If dark mode feels harsh, try Mocha or Frappé, which are softer. Light themes work well in bright rooms."
        )}
      >
        <div className="st-theme-wrap">
          <ThemeGrid title={tt("Gelap", "Dark")}>
            {DARK_THEMES.map((id) => (
              <ThemeTile key={id} name={THEME_NAMES[id]} active={settings.theme === id} onClick={() => set("theme")(id)}>
                <ThemeArt p={THEME_PREVIEW[id]} />
              </ThemeTile>
            ))}
          </ThemeGrid>
          <ThemeGrid title={tt("Terang", "Light")}>
            {LIGHT_THEMES.map((id) => (
              <ThemeTile key={id} name={THEME_NAMES[id]} active={settings.theme === id} onClick={() => set("theme")(id)}>
                <ThemeArt p={THEME_PREVIEW[id]} />
              </ThemeTile>
            ))}
          </ThemeGrid>
          <ThemeGrid
            title={tt("Tema komunitas", "Community themes")}
            action={activeCommunity ? <Btn className="is-small" onClick={unapplyCommunityTheme}>{tt("Lepas tema", "Remove theme")}</Btn> : null}
          >
            {COMMUNITY_THEMES.map((th) => (
              <ThemeTile key={th.id} name={th.name} active={activeCommunity?.id === th.id} onClick={() => applyCommunityTheme(th.css)}>
                <ThemeArt p={th.preview} />
              </ThemeTile>
            ))}
          </ThemeGrid>
          <ThemeGrid title={tt("Lainnya", "More")}>
            <ThemeTile name={tt("Ikuti perangkat", "Match device")} active={settings.theme === "system"} onClick={() => set("theme")("system")}>
              <span className="st-art-split">
                <ThemeArt p={THEME_PREVIEW.black} />
                <span className="st-art-half"><ThemeArt p={THEME_PREVIEW.white} /></span>
              </span>
            </ThemeTile>
            <ThemeTile
              name={tt("Buat sendiri", "Your own")}
              dashed
              active={settings.theme === "custom" && !activeCommunity}
              onClick={() => set("theme")("custom")}
            >
              <ThemeArt p={{ bg: "var(--bg)", panel: "var(--bg-elev-2)", ink: "var(--ink)", accent: "var(--accent)" }} />
            </ThemeTile>
          </ThemeGrid>
        </div>
        {settings.theme === "custom" ? (
          <Row
            stack
            id="st-css"
            label={tt("Kode warna sendiri", "Your own color code")}
            hint={tt(
              "Untuk kamu yang paham CSS. Ubah warna lewat variabel: --bg (latar), --ink (teks), --accent (warna tombol aktif). Hasilnya langsung terlihat.",
              "For those who know CSS. Change colors with variables: --bg (background), --ink (text), --accent (active buttons). Changes show right away."
            )}
          >
            <textarea
              className="st-textarea"
              value={settings.customThemeCss || ""}
              placeholder={":root {\n  --bg: #1b1b22;\n  --ink: #e8e8ee;\n  --accent: #8ab4f8;\n}"}
              aria-labelledby="st-css-l"
              aria-describedby="st-css-h"
              onChange={(e) => set("customThemeCss")(e.target.value)}
              spellCheck={false}
            />
          </Row>
        ) : null}
      </Group>

      <Group title={tt("Teks", "Text")}>
        <SelectRow label={tt("Jenis font", "Font")} value={settings.fontFamily || "default"} onChange={set("fontFamily")} options={fontOptions} />
        <SliderRow
          label={tt("Ukuran teks", "Text size")}
          hint={tt("Memperbesar atau memperkecil semua teks di aplikasi.", "Makes all text in the app bigger or smaller.")}
          value={Number(settings.fontScale) || 100} min={50} max={200} step={5}
          onChange={set("fontScale")} format={(v) => `${v}%`}
        />
        <Disclosure
          title={tt("Pakai font sendiri", "Use your own font")}
          hint={tt("Lanjutan: dari link, file, atau font di perangkatmu", "Advanced: from a link, a file, or a font on your device")}
          defaultOpen={customFontActive}
        >
          <FontUrlRow
            value={settings.fontUrl || ""}
            tt={tt}
            onCommit={(v) => { if (v) clearLocalFont(); set("fontUrl")(v); }}
          />
          <LocalFontRows
            localFont={localFont}
            tt={tt}
            pushToast={pushToast}
            onActivate={() => { if (settings.fontUrl) set("fontUrl")(""); }}
          />
        </Disclosure>
        <ActionRow
          label={tt("Kembalikan teks ke bawaan", "Reset text to default")}
          hint={tt("Font dan ukuran teks kembali seperti awal.", "Font and text size go back to the original.")}
          actions={[{ text: tt("Reset", "Reset"), icon: RotateCcw, disabled: fontIsDefault, onClick: () => { clearLocalFont(); updateSettings({ fontFamily: "default", fontUrl: "", fontScale: 100 }); } }]}
        />
      </Group>

      <Group title={tt("Efek transparan", "Glass effect")}>
        <ToggleRow
          label="Liquid Glass"
          hint={tt("Panel dan pemutar tampil seperti kaca bening. Efek terbaik ada di Chrome dan Edge. Matikan kalau aplikasi terasa berat.", "Panels and the player look like clear glass. Works best in Chrome and Edge. Turn it off if the app feels slow.")}
          checked={settings.liquidGlass === true}
          onChange={set("liquidGlass")}
        />
      </Group>
    </>
  );

  const renderPlayer = () => (
    <>
      <Group title={tt("Sampul album", "Album cover")}>
        <ToggleRow label={tt("Latar dari sampul album", "Cover as background")} hint={tt("Sampul diburamkan jadi latar di layar penuh.", "The cover is blurred into the background in fullscreen.")} checked={settings.coverBackground !== false} onChange={set("coverBackground")} />
        <ToggleRow label={tt("Sampul bersudut kotak", "Square cover corners")} hint={tt("Matikan lengkungan di sudut sampul.", "Turns off the rounded corners on covers.")} checked={!!settings.noRoundCover} onChange={set("noRoundCover")} />
        <ToggleRow label={tt("Sampul berputar seperti CD", "Spinning CD cover")} hint={tt("Sampul berputar pelan saat lagu diputar.", "The cover slowly spins while a song plays.")} checked={!!settings.cdCoverSpin} onChange={set("cdCoverSpin")} />
        <ToggleRow label={tt("Sampul bergerak", "Moving cover art")} hint={tt("Putar sampul animasi kalau lagunya punya.", "Play animated cover art when a song has it.")} checked={!!settings.animatedArtwork} onChange={set("animatedArtwork")} />
        <ToggleRow label={tt("Sampul miring 3D", "3D tilting cover")} hint={tt("Di layar penuh, sampul ikut miring saat kursor digerakkan.", "In fullscreen, the cover tilts as you move the cursor.")} checked={!!settings.tiltCover} onChange={set("tiltCover")} />
        {settings.tiltCover ? (
          <>
            <SliderRow indent label={tt("Seberapa miring", "Tilt amount")} hint={tt("Sudut kemiringan maksimal.", "The maximum tilt angle.")} value={Number(settings.tiltDistance) || 10} min={1} max={30} step={1} onChange={set("tiltDistance")} format={(v) => `${v}°`} />
            <SliderRow indent label={tt("Kehalusan gerak", "Motion smoothness")} hint={tt("Makin ke kanan, gerakannya makin pelan dan halus.", "Further right means slower, smoother movement.")} value={Number(settings.tiltSpeed) || 240} min={50} max={600} step={10} onChange={set("tiltSpeed")} format={tiltSpeedLabel} />
          </>
        ) : null}
      </Group>

      <Group title={tt("Warna", "Colors")}>
        <ToggleRow label={tt("Warna aksen mengikuti lagu", "Accent follows the song")} hint={tt("Tombol aktif, bar progres, dan lirik ikut warna sampul.", "Active buttons, the progress bar and lyrics take the cover's color.")} checked={settings.coverTheme !== false} onChange={set("coverTheme")} />
        <ToggleRow label={tt("Seluruh aplikasi mengikuti warna lagu", "Whole app follows the song")} hint={tt("Latar, kartu, dan teks ikut berubah warna, dan sidebar jadi seperti kaca. Di HP, cahaya di layar penuh juga ikut berwarna.", "Background, cards and text change color too, and the sidebar turns glassy. On phones, the fullscreen glow follows as well.")} checked={!!settings.dynamicColors} onChange={set("dynamicColors")} />
      </Group>

      <Group title={tt("Lirik & bar durasi", "Lyrics & progress bar")}>
        <SliderRow
          label={tt("Ukuran teks lirik", "Lyrics size")}
          hint={tt("Di ukuran terbesar, hanya sekitar 3 baris lirik yang muat di layar.", "At the largest size, only about 3 lines of lyrics fit on screen.")}
          value={Math.max(0, LYRIC_SIZES.indexOf(settings.lyricsFontSize || "md"))} min={0} max={4} step={1}
          onChange={(v) => set("lyricsFontSize")(LYRIC_SIZES[v] || "md")}
          format={(v) => lyricLabels[v]}
        />
        <ToggleRow
          label={tt("Bar durasi bergelombang", "Wavy progress bar")}
          hint={tt("Bar progres tampil seperti gelombang suara. Ini hanya hiasan: bentuknya tetap untuk tiap lagu, bukan gelombang suara yang sebenarnya.", "The progress bar looks like a sound wave. It's decorative: the shape is fixed for each song, not the real waveform.")}
          checked={!!settings.waveformSeekbar}
          onChange={set("waveformSeekbar")}
        />
      </Group>

      <Group title={tt("Layar penuh & sampul kecil", "Fullscreen & mini cover")}>
        <SelectRow
          label={tt("Saat sampul kecil di pemutar diklik", "When the small cover in the player is clicked")}
          value={settings.nowPlayingView || "album"} onChange={set("nowPlayingView")}
          options={[
            { value: "album", label: tt("Buka halaman album", "Open the album page") },
            { value: "fullscreen", label: tt("Buka layar penuh", "Open fullscreen") },
            { value: "lyrics", label: tt("Buka panel lirik", "Open the lyrics panel") },
          ]}
        />
        <SelectRow
          label={tt("Saat sampul di layar penuh diklik", "When the cover in fullscreen is clicked")}
          value={settings.fullscreenCoverClick || "exit"} onChange={set("fullscreenCoverClick")}
          options={[
            { value: "exit", label: tt("Keluar dari layar penuh", "Exit fullscreen") },
            { value: "hide", label: tt("Sembunyikan tombol dan teks", "Hide buttons and text") },
            { value: "pause", label: tt("Jeda atau lanjutkan lagu", "Pause or resume") },
            { value: "next", label: tt("Lagu berikutnya", "Next song") },
            { value: "prev", label: tt("Lagu sebelumnya", "Previous song") },
            { value: "none", label: tt("Tidak melakukan apa-apa", "Do nothing") },
          ]}
        />
      </Group>

      <Group
        title="Visualizer"
        desc={tt("Animasi yang bergerak mengikuti musik di layar penuh.", "Animations that move with the music in fullscreen.")}
      >
        <ToggleRow label={tt("Tampilkan visualizer di layar penuh", "Show the visualizer in fullscreen")} checked={!!settings.visualizerEnabled} onChange={set("visualizerEnabled")} />
        {settings.visualizerEnabled ? (
          <>
            <SelectRow
              label={tt("Gaya", "Style")}
              value={settings.visualizerStyle || "butterchurn"} onChange={set("visualizerStyle")}
              options={[
                { value: "lcd", label: "LCD" },
                { value: "pixels", label: "Pixels" },
                { value: "particles", label: "Particles" },
                { value: "unknown", label: "Unknown Pleasures" },
                { value: "butterchurn", label: tt("Butterchurn (terinspirasi Milkdrop)", "Butterchurn (Milkdrop-inspired)") },
                { value: "kawarp", label: "Kawarp" },
              ]}
            />
            <SegRow
              label={tt("Latar", "Background")}
              value={settings.visualizerMode || "solid"} onChange={set("visualizerMode")}
              options={[{ value: "solid", label: tt("Polos", "Solid") }, { value: "blended", label: tt("Menyatu dengan sampul", "Blend with cover") }]}
            />
            <SelectRow
              label={tt("Suasana visual", "Visual mood")}
              value={["auto", "ocean", "martian", "sunset", "kaleido"].includes(settings.visualizerPreset) ? settings.visualizerPreset : "auto"}
              onChange={set("visualizerPreset")}
              options={[
                { value: "auto", label: tt("Otomatis", "Automatic") },
                { value: "ocean", label: "Ocean Surface" },
                { value: "martian", label: "Martian" },
                { value: "sunset", label: "Sunset" },
                { value: "kaleido", label: "Kaleidoscope" },
              ]}
            />
            <ToggleRow label={tt("Ganti suasana otomatis", "Change mood automatically")} checked={!!settings.cyclePresets} onChange={set("cyclePresets")} />
            {settings.cyclePresets ? (
              <>
                <SliderRow indent label={tt("Ganti setiap", "Change every")} value={Number(settings.cycleDuration) || 30} min={5} max={120} step={5} onChange={set("cycleDuration")} format={sec} />
                <ToggleRow indent label={tt("Urutan acak", "Random order")} checked={!!settings.randomizePresets} onChange={set("randomizePresets")} />
              </>
            ) : null}
            <SliderRow
              label={tt("Kepekaan terhadap musik", "Reaction to music")}
              hint={tt("Nilai tinggi bisa membuat layar berkedip cepat. Hati-hati kalau kamu sensitif terhadap cahaya berkedip.", "High values can make the screen flash quickly. Be careful if you're sensitive to flashing lights.")}
              value={Number(settings.visualizerSensitivity) || 60} min={10} max={200} step={5}
              onChange={set("visualizerSensitivity")} format={(v) => `${v}%`}
            />
            <SliderRow label={tt("Kecerahan", "Brightness")} value={Number(settings.visualizerBrightness) || 100} min={20} max={200} step={5} onChange={set("visualizerBrightness")} format={(v) => `${v}%`} />
          </>
        ) : null}
      </Group>
    </>
  );

  const renderInterface = () => (
    <>
      <Group title={tt("Beranda", "Home")} desc={tt("Pilih bagian yang mau ditampilkan di halaman Beranda.", "Choose which sections show on the Home page.")}>
        <ToggleRow label={tt("Lanjutkan dengerin", "Jump back in")} checked={settings.showJumpBackIn !== false} onChange={set("showJumpBackIn")} />
        <ToggleRow label={tt("Lagu rekomendasi", "Recommended songs")} checked={settings.showRecommendedSongs !== false} onChange={set("showRecommendedSongs")} />
        <ToggleRow label={tt("Album rekomendasi", "Recommended albums")} checked={settings.showRecommendedAlbums !== false} onChange={set("showRecommendedAlbums")} />
        <ToggleRow label={tt("Artis rekomendasi", "Recommended artists")} checked={settings.showRecommendedArtists !== false} onChange={set("showRecommendedArtists")} />
        <ToggleRow label={tt("Pilihan Editor", "Editor's picks")} hint={tt("Daftar lagu pilihan yang diperbarui tiap hari.", "A list of picked songs that refreshes every day.")} checked={!!settings.showEditorsPicks} onChange={set("showEditorsPicks")} />
        {settings.showEditorsPicks ? (
          <>
            <SegRow
              indent
              label={tt("Pilihan dari", "Picks from")}
              hint={tt("Seluruh dunia atau khusus Indonesia.", "Worldwide or Indonesia only.")}
              value={settings.editorsPicksSource === "alt" ? "alt" : "current"} onChange={set("editorsPicksSource")}
              options={[{ value: "current", label: "Global" }, { value: "alt", label: "Indonesia" }]}
            />
            <ToggleRow indent label={tt("Acak urutan", "Shuffle order")} checked={!!settings.shuffleEditorsPicks} onChange={set("shuffleEditorsPicks")} />
          </>
        ) : null}
      </Group>

      <Group title={tt("Tampilan daftar", "Lists & cards")}>
        <ToggleRow label={tt("Daftar lagu lebih rapat", "Denser song lists")} hint={tt("Baris lagu dibuat lebih pendek supaya muat lebih banyak.", "Song rows are shorter so more fit on screen.")} checked={!!settings.compactRows} onChange={set("compactRows")} />
        <ToggleRow label={tt("Kartu album lebih ringkas", "Compact album cards")} checked={!!settings.compactAlbums} onChange={set("compactAlbums")} />
        <ToggleRow label={tt("Kartu artis lebih ringkas", "Compact artist cards")} hint={tt("Kartu artis dibuat lebih padat dan memanjang ke samping.", "Artist cards are tighter and laid out horizontally.")} checked={!!settings.compactArtists} onChange={set("compactArtists")} />
        <ToggleRow label={tt("Banner di halaman artis", "Artist page banners")} hint={tt("Tampilkan gambar besar di bagian atas halaman artis.", "Show the large image at the top of artist pages.")} checked={settings.artistBanners !== false} onChange={set("artistBanners")} />
      </Group>

      <Group title={tt("Menu samping", "Sidebar")} desc={tt("Pilih menu yang tampil di sidebar.", "Choose which items appear in the sidebar.")}>
        <SubLabel>{tt("Menu utama", "Main menu")}</SubLabel>
        <ToggleRow label={t("navHome")} checked={settings.showNavHome !== false} onChange={set("showNavHome")} />
        <ToggleRow label={t("navSearch")} checked={settings.showNavSearch !== false} onChange={set("showNavSearch")} />
        <ToggleRow label={t("navLibrary")} checked={settings.showNavLibrary !== false} onChange={set("showNavLibrary")} />
        <ToggleRow label={t("navRooms")} checked={settings.showNavRooms !== false} onChange={set("showNavRooms")} />
        <ToggleRow label={t("navShorts")} checked={settings.showNavShorts !== false} onChange={set("showNavShorts")} />
        <SubLabel>{tt("Tautan tambahan", "Extra links")}</SubLabel>
        <ToggleRow label={tt("Tentang", "About")} checked={!!settings.showSideAbout} onChange={set("showSideAbout")} />
        <ToggleRow label="Discord" checked={!!settings.showSideDiscord} onChange={set("showSideDiscord")} />
        <ToggleRow label="GitHub" checked={!!settings.showSideGithub} onChange={set("showSideGithub")} />
      </Group>

      <Group title={tt("Panel & tombol Kembali", "Panels & the Back button")}>
        <ToggleRow label={tt("Tutup panel saat pindah halaman", "Close panels when changing page")} hint={tt("Panel yang terbuka (lirik, antrean) ikut tertutup saat kamu membuka halaman lain.", "Open panels (lyrics, queue) close when you go to another page.")} checked={!!settings.closeModalsOnNavigation} onChange={set("closeModalsOnNavigation")} />
        <ToggleRow label={tt("Tombol Kembali menutup panel dulu", "Back button closes panels first")} hint={tt("Saat ada panel terbuka, tombol Kembali menutup panelnya dulu, baru pindah halaman di penekanan berikutnya.", "When a panel is open, Back closes it first, then goes back on the next press.")} checked={!!settings.interceptBackToCloseModals} onChange={set("interceptBackToCloseModals")} />
      </Group>

      <Group title={tt("Dukungan", "Support")}>
        <ToggleRow label={tt("Pengingat dukungan", "Support reminders")} hint={tt("Sesekali muncul ajakan untuk mendukung Cosmicx lewat donasi.", "Now and then, a note invites you to support Cosmicx with a donation.")} checked={!!settings.donationReminders} onChange={set("donationReminders")} />
      </Group>
    </>
  );

  const renderAudio = () => (
    <>
      <Group title={tt("Kualitas suara", "Sound quality")}>
        <SegRow
          label={tt("Kualitas audio", "Audio quality")}
          hint={tt("Pratinjau memutar cuplikan resmi 30 detik. Penuh memutar lagu utuh, tapi masih tahap percobaan, jadi sesekali ada lagu yang gagal diputar.", "Preview plays the official 30-second clip. Full plays the whole song, but it's still experimental, so some songs may occasionally fail to play.")}
          value={settings.audioQuality || "full"} onChange={set("audioQuality")}
          options={[{ value: "preview", label: tt("Pratinjau 30 dtk", "30s preview") }, { value: "full", label: tt("Penuh", "Full") }]}
        />
        <SegRow
          label={tt("Format audio", "Audio format")}
          hint={formatHints[settings.audioFormat || "flac"] || formatHints.flac}
          value={settings.audioFormat || "flac"} onChange={set("audioFormat")}
          options={formatOptions}
        />
      </Group>

      <Group title={tt("Pemutaran", "Playback")}>
        <ToggleRow label={tt("Putar lagu berikutnya otomatis", "Play the next song automatically")} hint={tt("Setelah satu lagu selesai, lagu berikutnya langsung diputar.", "When a song ends, the next one starts right away.")} checked={settings.autoplay !== false} onChange={set("autoplay")} />
        <SliderRow
          label={tt("Transisi antar lagu (crossfade)", "Fade between songs (crossfade)")}
          hint={settings.mixEnabled
            ? tt("Tidak dipakai selama Mix lagu aktif.", "Not used while Song mix is on.")
            : tt("Lagu berikutnya mulai pelan-pelan sebelum lagu sekarang selesai. 0 berarti tanpa transisi.", "The next song fades in before the current one ends. 0 means no fade.")}
          value={Number(settings.crossfadeSeconds) || 0} min={0} max={12} step={1} onChange={set("crossfadeSeconds")} format={sec}
        />
        <ToggleRow
          label={tt("Mix lagu", "Song mix")}
          hint={tt("Lagu menyatu ke lagu berikutnya tanpa jeda. Penanda di bar durasi menunjukkan di mana mix dimulai. Ini menggantikan crossfade.", "Songs blend into the next one with no gap. A marker on the progress bar shows where the mix starts. This replaces crossfade.")}
          checked={!!settings.mixEnabled} onChange={set("mixEnabled")}
        />
        {settings.mixEnabled ? (
          <SliderRow indent label={tt("Lama mix", "Mix length")} hint={tt("Berapa detik akhir lagu yang tumpang tindih dengan lagu berikutnya.", "How many seconds at the end of a song overlap with the next one.")} value={Number(settings.mixSeconds) || 8} min={2} max={15} step={1} onChange={set("mixSeconds")} format={sec} />
        ) : null}
        <ToggleRow label={tt("Samakan volume antar lagu", "Even out volume between songs")} hint={tt("Lagu yang terlalu keras atau terlalu pelan disesuaikan supaya terdengar sama (ReplayGain).", "Songs that are too loud or too quiet are adjusted to sound alike (ReplayGain).")} checked={!!settings.normalizeVolume} onChange={set("normalizeVolume")} />
        <SliderRow label={tt("Volume awal", "Starting volume")} value={Number(settings.volumeDefault ?? 0.7)} min={0} max={1} step={0.05} onChange={set("volumeDefault")} format={(v) => `${Math.round(v * 100)}%`} />
        <ToggleRow label={tt("Tampilkan lagu eksplisit", "Show explicit songs")} hint={tt("Lagu yang berlabel eksplisit (mengandung kata kasar atau tema dewasa) ikut ditampilkan.", "Songs labeled explicit (strong language or mature themes) are shown.")} checked={settings.explicitContent !== false} onChange={set("explicitContent")} />
      </Group>

      <Group title="Equalizer">
        <EqualizerPanel eq={eq} onChange={(next) => updateSettings({ equalizer: next })} tt={tt} />
      </Group>

      <Group title={tt("Kecepatan & nada", "Speed & pitch")}>
        <SliderRow
          label={tt("Kecepatan lagu", "Song speed")}
          hint={tt("Lagu jadi lebih cepat atau lambat, nadanya tetap.", "Songs play faster or slower, the pitch stays the same.")}
          value={Number(settings.tempo) || 1} min={TEMPO_MIN} max={TEMPO_MAX} step={0.05} onChange={set("tempo")} format={(v) => `${v.toFixed(2)}\u00d7`}
        />
        <SliderRow
          label={tt("Nada", "Pitch")}
          hint={pitchOk ? tt("Naikkan atau turunkan nada, kecepatannya tetap.", "Raise or lower the pitch, the speed stays the same.") : tt("Belum tersedia di browser atau perangkat ini.", "Not available on this browser or device.")}
          disabled={!pitchOk}
          value={Math.round(Number(settings.pitch) || 0)} min={PITCH_MIN} max={PITCH_MAX} step={1} onChange={set("pitch")}
          format={(v) => `${v > 0 ? "+" : ""}${v} ${tt("nada", v === 1 || v === -1 ? "semitone" : "semitones")}`}
        />
        <ActionRow
          label={tt("Kembalikan ke normal", "Back to normal")}
          actions={[{ text: tt("Reset", "Reset"), icon: RotateCcw, disabled: !((Number(settings.tempo) || 1) !== 1 || Math.round(Number(settings.pitch) || 0) !== 0), onClick: () => updateSettings({ tempo: 1, pitch: 0 }) }]}
        />
      </Group>
    </>
  );

  const cookieHint = !cookieConsent ? tt("Belum dipilih", "Not chosen yet")
    : cookieConsent.preferences && cookieConsent.analytics ? tt("Semua cookie diterima", "All cookies accepted")
    : !cookieConsent.preferences && !cookieConsent.analytics ? tt("Hanya cookie yang wajib", "Essential cookies only")
    : tt("Pilihan kustom", "Custom selection");

  const renderSystem = () => (
    <>
      <Group title={t("sectionAccount")}>
        <div className="st-row is-inline">
          <div className="st-avatar" aria-hidden="true">{String(authUser.username || "?").trim().charAt(0).toUpperCase() || "?"}</div>
          <div className="st-row-text">
            <div className="st-hint st-hint-top">{t("settingLoggedInAs")}</div>
            <div className="st-label">{authUser.username}</div>
          </div>
          <div className="st-control">
            <Btn icon={LogOut} disabled={loggingOut} onClick={logout}>{loggingOut ? t("loading") : t("settingLogout")}</Btn>
          </div>
        </div>
      </Group>

      <Group title={t("sectionNotif")}>
        <ToggleRow label={t("settingNotifyInvite")} hint={t("settingNotifyInviteHint")} checked={settings.notifyRoomInvite !== false} onChange={set("notifyRoomInvite")} />
      </Group>

      <Group
        title="Discord"
        desc={tt("Tampilkan lagu yang sedang kamu dengarkan di profil Discord, seperti di Spotify.", "Show the song you're listening to on your Discord profile, like Spotify does.")}
        note={tt(
          "Butuh aplikasi pendamping Cosmicx (Presence Bridge) yang berjalan di komputermu, dan aplikasi Discord desktop yang sedang terbuka.",
          "Needs the Cosmicx companion app (Presence Bridge) running on your computer, and the Discord desktop app open."
        )}
      >
        <ToggleRow label={tt("Tampilkan status “Listening to”", "Show “Listening to” status")} hint={tt("Judul, artis, sampul, dan progres lagu.", "Song title, artist, cover and progress.")} checked={!!settings.discordPresence} onChange={set("discordPresence")} />
        <ToggleRow label={tt("Tampilkan lirik di status", "Show lyrics in the status")} hint={tt("Baris lirik yang sedang dinyanyikan, berganti mengikuti lagu.", "The line being sung, changing along with the song.")} checked={settings.discordPresenceLyrics !== false} onChange={set("discordPresenceLyrics")} />
      </Group>

      <Group title={tt("Privasi", "Privacy")}>
        <ActionRow
          label={tt("Preferensi cookie", "Cookie preferences")}
          hint={cookieHint}
          actions={[{ text: tt("Atur", "Manage"), icon: Cookie, onClick: openCookieSettings }]}
        />
        <ToggleRow
          label={tt("Bantu laporkan lagu yang gagal diputar", "Help report songs that fail to play")}
          hint={tt("Saat lagu gagal diputar, info teknis tentang kesalahannya dikirim otomatis supaya bisa segera diperbaiki. Tidak ada data pribadi yang dikirim.", "When a song fails to play, technical info about the error is sent automatically so it can be fixed sooner. No personal data is sent.")}
          checked={settings.reportPlaybackErrors !== false}
          onChange={set("reportPlaybackErrors")}
        />
      </Group>

      <Group title={tt("Penyimpanan", "Storage")}>
        <ActionRow
          label={tt("Bersihkan data sementara", "Clear temporary data")}
          hint={tt("Menghapus data yang disimpan sementara agar halaman cepat dimuat, seperti gambar sampul. Coba ini kalau tampilan terasa aneh atau tidak ikut terbarui. Aman: playlist dan akunmu tidak terhapus.", "Removes data saved temporarily to make pages load faster, like cover images. Try it if something looks off or isn't updating. Safe: your playlists and account are untouched.")}
          actions={[{ text: tt("Bersihkan", "Clear"), onClick: clearCache }]}
        />
      </Group>

      <Group title={tt("Cadangan", "Backup")} desc={tt("Simpan datamu ke satu file di perangkat, atau pulihkan dari file yang pernah kamu simpan.", "Save your data to a file on your device, or restore from a file you saved earlier.")}>
        <ActionRow
          label={tt("Cadangan lengkap", "Full backup")}
          hint={tt("Playlist, lagu disukai, riwayat putar, dan pengaturan.", "Playlists, liked songs, listening history and settings.")}
          actions={[{ text: tt("Simpan", "Save"), icon: FileDown, onClick: exportBackup }]}
        />
        <ActionRow
          label={tt("Pulihkan dari cadangan", "Restore from a backup")}
          hint={tt("Hanya bagian pengaturan yang dipulihkan. Playlist dan lagu disukai tetap seperti sekarang.", "Only the settings part is restored. Playlists and liked songs stay as they are.")}
          actions={[{ text: tt("Pilih file", "Choose file"), icon: FileUp, onClick: () => openImport("backup") }]}
        />
        <ActionRow
          label={tt("Pengaturan saja", "Settings only")}
          hint={tt("Simpan atau pulihkan pengaturan (tema, audio, dan lainnya) tanpa data lain.", "Save or restore just your settings (theme, audio and more), nothing else.")}
          actions={[
            { text: tt("Simpan", "Save"), icon: FileDown, onClick: exportAllSettings },
            { text: tt("Pulihkan", "Restore"), icon: FileUp, onClick: () => openImport("settings") },
          ]}
        />
      </Group>

      <Group title={tt("Reset & hapus data", "Reset & delete data")} desc={tt("Tindakan di bawah ini meminta konfirmasi dulu.", "These actions ask you to confirm first.")}>
        <DangerRow
          label={t("settingResetAll")}
          hint={tt("Semua pengaturan kembali ke bawaan, termasuk yang tersimpan di akunmu. Playlist dan lagu disukai tidak terhapus.", "All settings go back to default, including the ones saved to your account. Playlists and liked songs aren't deleted.")}
          buttonText={tt("Kembalikan", "Reset")} confirmText={tt("Ya, kembalikan", "Yes, reset")} cancelText={tt("Batal", "Cancel")}
          onConfirm={resetSettings}
        />
        <DangerRow
          label={tt("Hapus data di perangkat ini", "Delete data on this device")}
          hint={tt("Menghapus semua data Cosmicx yang tersimpan di browser ini, lalu memuat ulang halaman. Data di akunmu tetap aman.", "Deletes all Cosmicx data saved in this browser, then reloads the page. Your account data stays safe.")}
          buttonText={tt("Hapus", "Delete")} confirmText={tt("Ya, hapus", "Yes, delete")} cancelText={tt("Batal", "Cancel")}
          onConfirm={resetLocalData}
        />
        <DangerRow
          label={tt("Hapus pengaturan di akun", "Delete settings saved to your account")}
          hint={tt("Menghapus pengaturan yang tersimpan di server. Tidak bisa dibatalkan.", "Deletes the settings saved on the server. This can't be undone.")}
          buttonText={tt("Hapus", "Delete")} confirmText={tt("Ya, hapus", "Yes, delete")} cancelText={tt("Batal", "Cancel")}
          onConfirm={clearCloudData}
        />
      </Group>
    </>
  );

  const contentByTab = {
    appearance: renderAppearance,
    player: renderPlayer,
    interface: renderInterface,
    audio: renderAudio,
    system: renderSystem,
  };

  const onTabKeyDown = (e) => {
    const i = tabs.findIndex((x) => x.id === tab);
    let next = -1;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") next = (i + 1) % tabs.length;
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    setTab(tabs[next].id);
    tabRefs.current[tabs[next].id]?.focus();
  };

  return (
    <div className="cosmicx-view-enter st-page">
      <header className="st-head">
        <h1 className="st-title">{t("settingsTitle")}</h1>
        <p className="st-subtitle">{tt("Atur tampilan, suara, dan akunmu. Perubahan tersimpan otomatis.", "Adjust how Cosmicx looks and sounds. Changes are saved automatically.")}</p>
      </header>

      <div className="st-layout">
        <nav className="st-nav" role="tablist" aria-label={t("settingsTitle")} onKeyDown={onTabKeyDown}>
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              ref={(el) => { tabRefs.current[id] = el; }}
              id={`st-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={tab === id}
              aria-controls="st-panel"
              tabIndex={tab === id ? 0 : -1}
              className={cx("st-tab", tab === id && "is-active")}
              onClick={() => setTab(id)}
            >
              <Icon size={18} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="st-panel" id="st-panel" role="tabpanel" aria-labelledby={`st-tab-${tab}`}>
          {contentByTab[tab]?.()}
        </div>
      </div>

      <input ref={fileInputRef} type="file" accept="application/json,.json" style={{ display: "none" }} onChange={onImportFile} />
    </div>
  );
}
