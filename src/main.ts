import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { SerializeAddon } from "@xterm/addon-serialize";
import "@xterm/xterm/css/xterm.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/700.css";
import { invoke, Channel } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { icon, type IconName } from "./icons";
import "./styles.css";

// =====================================================================
// Types & state
// =====================================================================

type Kind = "claude" | "codex" | "gemini" | "shell";

/**
 * Agent status. idle: nothing happening · running: agent is working ·
 * waiting: agent asks a question / needs approval (stays until the agent moves on) ·
 * done: turn finished and not looked at yet (cleared by looking at the tab).
 */
type Status = "idle" | "running" | "waiting" | "done";

interface Group {
  id: string;
  name: string;
  cwd: string;
  collapsed: boolean;
}

interface Tab {
  id: string;
  title: string;
  kind: Kind;
  memory: boolean;
  groupId: string | null; // null = free tab
  /** Agent's own conversation id (Claude session / Codex thread / Antigravity conversation); null until known. */
  conv: string | null;
  /** Start by continuing `conv` (reopened tab) instead of a new conversation. */
  resume: boolean;
  /** Folder the process starts in (group folder; for shells the last known folder). */
  cwd: string | null;
  /** Restored tabs start only when first shown, so a restart doesn't launch every agent at once. */
  started: boolean;
  /** Shells: saved screen content (scrollback) shown again after a restart. */
  screen: string;
  screenAt: number;
  ptyId: number | null;
  term: Terminal;
  serializer: SerializeAddon;
  fit: FitAddon;
  el: HTMLDivElement;
  row: HTMLDivElement; // persistent sidebar row (updated in place)
  status: Status;
  statusMsg: string;
  statusSince: number;
  lastOutput: number;
}

/** Split layouts. Pane count: single 1, cols/rows 2, three 3, grid 4. */
type Layout = "single" | "cols" | "rows" | "three" | "grid";

type PtyEvent = { type: "output"; data: string } | { type: "exit" };
type AgentEvent = { tab: string; event: string; message: string | null; conversation: string | null };

const KIND_LABEL: Record<Kind, string> = { claude: "Claude Code", codex: "Codex", gemini: "Gemini", shell: "Shell" };
const KIND_BADGE: Record<Kind, string> = { claude: "CC", codex: "CX", gemini: "GM", shell: "$" };
const KINDS: Kind[] = ["claude", "codex", "gemini", "shell"];
const STATUS_LABEL: Record<Status, string> = { idle: "Boşta", running: "Çalışıyor", waiting: "Girdi bekliyor", done: "Bitti" };

const LAYOUTS: Record<Layout, { panes: number; areas: string; label: string }> = {
  single: { panes: 1, areas: `"a"`, label: "Tek" },
  cols: { panes: 2, areas: `"a b"`, label: "İki dikey" },
  rows: { panes: 2, areas: `"a" "b"`, label: "İki yatay" },
  three: { panes: 3, areas: `"a b" "a c"`, label: "Üçlü" },
  grid: { panes: 4, areas: `"a b" "c d"`, label: "2×2" },
};
const LAYOUT_ORDER: Layout[] = ["single", "cols", "rows", "three", "grid"];
const GROW: Record<Layout, Layout> = { single: "cols", cols: "three", rows: "three", three: "grid", grid: "grid" };
const AREA = ["a", "b", "c", "d"];

/** Agents that report status through hooks; others use the output-silence fallback. */
const HOOKED: Kind[] = ["claude"];
const SILENCE_MS = 5000;
const GAP = 6; // px between panes (and padding of the split area)

const store = {
  get(key: string, fallback: string) {
    try {
      return localStorage.getItem(`agentry.${key}`) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(`agentry.${key}`, value);
    } catch {
      /* not critical */
    }
  },
};

const state = {
  groups: [] as Group[],
  tabs: [] as Tab[],
  activeId: null as string | null,
  layout: "single" as Layout,
  panes: [null] as (string | null)[],
  focusedPane: 0,
  zoomed: false,
  split: { col: 0.5, row: 0.5 },
  memDefault: store.get("memDefault", "1") === "1",
  sidebarRail: store.get("sidebarRail", "0") === "1",
  memoryDir: "",
  /** Recently closed agent conversations, newest first (reopenable from the palette). */
  closed: [] as ClosedTab[],
};

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const treeEl = $<HTMLDivElement>("#tree");
const sidebarEl = $<HTMLElement>("#sidebar");
const termsEl = $<HTMLElement>("#terminals");
const emptyEl = $<HTMLDivElement>("#empty");
const stashEl = $<HTMLDivElement>("#stash");
const menuEl = $<HTMLDivElement>("#menu");
const usageEl = $<HTMLDivElement>("#usage");
const usageMeterEl = $<HTMLButtonElement>("#usage-meter");
const attentionEl = $<HTMLDivElement>("#attention");
const layoutsEl = $<HTMLDivElement>("#layouts");
const paletteEl = $<HTMLDivElement>("#palette");
const helpEl = $<HTMLDivElement>("#help");

const uid = () =>
  typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Math.random().toString(36).slice(2);

const groupOf = (tab: Tab) => state.groups.find((g) => g.id === tab.groupId) ?? null;
const tabById = (id: string | null) => state.tabs.find((t) => t.id === id) ?? null;
const activeTab = () => tabById(state.activeId);
const paneOf = (tabId: string) => state.panes.indexOf(tabId);
const isVisible = (tab: Tab) => paneOf(tab.id) >= 0 && (!state.zoomed || paneOf(tab.id) === state.focusedPane);
const isAgent = (tab: Tab) => tab.kind !== "shell";

/** Tabs in the order they appear in the sidebar (groups first, then free tabs). */
function orderedTabs(): Tab[] {
  const out: Tab[] = [];
  for (const g of state.groups) out.push(...state.tabs.filter((t) => t.groupId === g.id));
  out.push(...state.tabs.filter((t) => t.groupId === null));
  return out;
}

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { dataset?: Record<string, string> } = {},
  ...children: (Node | string | null | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { dataset, ...rest } = props;
  Object.assign(el, rest);
  if (dataset) Object.assign(el.dataset, dataset);
  el.append(...(children.filter(Boolean) as (Node | string)[]));
  return el;
}

function iconButton(name: IconName, title: string, onClick: (e: MouseEvent) => void, cls = "icon-btn"): HTMLButtonElement {
  const b = h("button", { className: cls, title, type: "button" }, icon(name));
  b.setAttribute("aria-label", title);
  b.onclick = (e) => {
    e.stopPropagation();
    onClick(e);
  };
  return b;
}

const badge = (kind: Kind) => h("span", { className: `kind kind-${kind}`, textContent: KIND_BADGE[kind] });

function shortPath(p: string) {
  return p.replace(/^\/home\/[^/]+/, "~");
}

function ago(ts: number) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 45) return "az önce";
  if (s < 3600) return `${Math.round(s / 60)} dk`;
  if (s < 86400) return `${Math.floor(s / 3600)} sa`;
  return `${Math.floor(s / 86400)} g`;
}

// =====================================================================
// Persistence
// =====================================================================

async function loadGroups() {
  try {
    const raw = await invoke<Group[]>("load_groups");
    state.groups = Array.isArray(raw)
      ? raw.map((g) => ({ id: g.id ?? uid(), name: g.name, cwd: g.cwd, collapsed: !!g.collapsed }))
      : [];
  } catch (e) {
    console.error("load_groups failed", e);
  }
}

function saveGroups() {
  invoke("save_groups", { groups: state.groups }).catch((e) => console.error("save_groups failed", e));
}

// ---------------------------------------------------------------------
// Session: open tabs, layout and closed conversations survive a restart.
// Agents continue their own conversation (Claude --resume, codex resume,
// agy --conversation); shells reopen in their last folder with their old
// screen. Saved to ~/.config/agentry-0.2/session.json.
// ---------------------------------------------------------------------

interface SavedTab {
  id: string;
  title: string;
  kind: Kind;
  memory: boolean;
  groupId: string | null;
  conv: string | null;
  cwd: string | null;
  screen?: string;
}
interface ClosedTab extends SavedTab {
  closedAt: number;
}
interface SavedSession {
  version: 1;
  tabs: SavedTab[];
  layout: Layout;
  panes: (string | null)[];
  focusedPane: number;
  split: { col: number; row: number };
  closed: ClosedTab[];
}

const CLOSED_MAX = 30;
const SCREEN_LINES = 1000;
/** While shutting down, processes end one by one; don't save those closes as "the user closed them". */
const EXIT_GRACE_MS = 4000;
let lastExitClose = 0;
let restoring = true;
let saveTimer: number | undefined;
let lastSaved = "";

function savedTab(t: Tab): SavedTab {
  return { id: t.id, title: t.title, kind: t.kind, memory: t.memory, groupId: t.groupId, conv: t.conv, cwd: t.cwd };
}

function scheduleSave(delay = 800) {
  if (restoring) return;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveSession, delay);
}

function saveSession() {
  const wait = lastExitClose + EXIT_GRACE_MS - Date.now();
  if (wait > 0) return scheduleSave(wait + 50);
  const session: SavedSession = {
    version: 1,
    tabs: orderedTabs().map((t) => (t.kind === "shell" && t.screen ? { ...savedTab(t), screen: t.screen } : savedTab(t))),
    layout: state.layout,
    panes: state.panes,
    focusedPane: state.focusedPane,
    split: state.split,
    closed: state.closed,
  };
  const text = JSON.stringify(session);
  if (text === lastSaved) return;
  lastSaved = text;
  invoke("save_session", { session }).catch((e) => console.error("save_session failed", e));
}

/** Shells: remember the screen and current folder; agents: learn the conversation id. */
async function pollTabs() {
  for (const t of state.tabs) {
    if (t.ptyId === null) continue;
    if (t.kind === "shell") {
      if (t.lastOutput > t.screenAt) {
        t.screenAt = Date.now();
        t.screen = t.serializer.serialize({ scrollback: SCREEN_LINES });
        const cwd = await invoke<string | null>("pty_cwd", { id: t.ptyId }).catch(() => null);
        if (cwd) t.cwd = cwd;
        scheduleSave();
      }
    } else if (t.kind === "gemini" || (t.kind === "codex" && !t.conv)) {
      const conv = await invoke<string | null>("pty_conversation", { id: t.ptyId }).catch(() => null);
      if (conv && conv !== t.conv) {
        t.conv = conv;
        scheduleSave();
      }
    }
  }
}

async function restoreSession() {
  try {
    const s = await invoke<SavedSession | null>("load_session");
    if (!s || s.version !== 1) return;
    state.closed = Array.isArray(s.closed) ? s.closed.filter((c) => KINDS.includes(c.kind)).slice(0, CLOSED_MAX) : [];
    if (s.split) state.split = { col: s.split.col ?? 0.5, row: s.split.row ?? 0.5 };
    for (const t of s.tabs ?? []) {
      if (!KINDS.includes(t.kind)) continue;
      const groupId = state.groups.some((g) => g.id === t.groupId) ? t.groupId : null;
      await createTab(t.kind, groupId, { saved: { ...t, groupId }, dormant: true });
    }
    if (!state.tabs.length) return;
    const layout: Layout = s.layout in LAYOUTS ? s.layout : "single";
    const n = LAYOUTS[layout].panes;
    const panesIds = (s.panes ?? []).slice(0, n).map((id) => (tabById(id) ? id : null));
    while (panesIds.length < n) panesIds.push(null);
    if (!panesIds.some(Boolean)) panesIds[0] = orderedTabs()[0].id;
    state.layout = layout;
    state.panes = panesIds;
    state.focusedPane = Math.min(Math.max(0, s.focusedPane ?? 0), n - 1);
    layoutPanes(); // starts the tabs that are on screen
    focusPane(state.focusedPane);
  } catch (e) {
    console.error("restore failed", e);
  } finally {
    restoring = false;
    refresh();
  }
}

function reopenClosed(c: ClosedTab) {
  state.closed = state.closed.filter((x) => x !== c);
  const groupId = state.groups.some((g) => g.id === c.groupId) ? c.groupId : null;
  createTab(c.kind, groupId, { saved: { ...c, id: uid(), groupId } });
}

// =====================================================================
// Theme
// All colors are CSS custom properties in styles.css (:root). The terminal
// palette is read from the same tokens, so a future theme is one token set.
// =====================================================================

function termTheme() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(`--${name}`).trim();
  const names = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
  const theme: Record<string, string> = {
    background: v("term-bg"),
    foreground: v("term-fg"),
    cursor: v("term-cursor"),
    cursorAccent: v("term-bg"),
    selectionBackground: v("term-selection"),
    scrollbarSliderBackground: v("scroll-thumb"),
    scrollbarSliderHoverBackground: v("scroll-thumb-hover"),
    scrollbarSliderActiveBackground: v("scroll-thumb-hover"),
  };
  for (const n of names) {
    theme[n] = v(`ansi-${n}`);
    theme[`bright${n[0].toUpperCase()}${n.slice(1)}`] = v(`ansi-bright-${n}`);
  }
  return theme;
}

const TERM_FONT = '"JetBrains Mono", "MesloLGM Nerd Font Mono", "DejaVu Sans Mono", monospace';
// Terminals are opened only after the bundled fonts are ready, so the glyph
// atlas is never built with a fallback font.
const fontsReady = Promise.all([
  document.fonts.load('13px "JetBrains Mono"'),
  document.fonts.load('bold 13px "JetBrains Mono"'),
  document.fonts.load('13px "Inter"'),
]).catch(() => undefined);

let webglCount = 0;
const WEBGL_MAX = 12; // WebKit allows ~16 WebGL contexts per page

// =====================================================================
// Terminal tabs
// =====================================================================

function b64ToBytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function defaultTitle(kind: Kind, groupId: string | null) {
  const n = state.tabs.filter((t) => t.kind === kind && t.groupId === groupId).length;
  return n === 0 ? KIND_LABEL[kind] : `${KIND_LABEL[kind]} ${n + 1}`;
}

/**
 * Creates a tab. `saved` reopens a tab from the last session or the closed list
 * (same title, folder and conversation). `dormant` tabs are not shown and not
 * started; they start the first time they are put in a pane.
 */
async function createTab(
  kind: Kind,
  groupId: string | null,
  opts: { memory?: boolean; pane?: number; saved?: SavedTab; dormant?: boolean } = {},
) {
  await fontsReady;
  const group = state.groups.find((g) => g.id === groupId) ?? null;
  const saved = opts.saved;
  const el = h("div", { className: "term" });
  stashEl.appendChild(el);

  const term = new Terminal({
    fontFamily: TERM_FONT,
    fontSize: 13,
    lineHeight: 1.15,
    fontWeightBold: 700,
    drawBoldTextInBrightColors: false,
    cursorBlink: true,
    cursorInactiveStyle: "outline",
    customGlyphs: true,
    rescaleOverlappingGlyphs: true,
    scrollback: 10000,
    allowProposedApi: true,
    theme: termTheme(),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  const serializer = new SerializeAddon();
  term.loadAddon(serializer);

  const tab: Tab = {
    id: saved?.id ?? uid(),
    title: saved?.title ?? defaultTitle(kind, group ? group.id : null),
    kind,
    memory: kind !== "shell" && (saved?.memory ?? opts.memory ?? state.memDefault),
    groupId: group ? group.id : null,
    // Claude accepts an id chosen by us; Codex/Antigravity report theirs later.
    conv: saved?.conv ?? (kind === "claude" ? uid() : null),
    resume: !!saved?.conv,
    cwd: saved?.cwd ?? (group ? group.cwd : null),
    started: false,
    screen: saved?.screen ?? "",
    screenAt: 0,
    ptyId: null,
    term,
    serializer,
    fit,
    el,
    row: h("div", { className: "tab-row" }),
    status: "idle",
    statusMsg: "",
    statusSince: Date.now(),
    lastOutput: 0,
  };
  wireRow(tab);
  state.tabs.push(tab);
  if (group && group.collapsed && !opts.dormant) {
    group.collapsed = false;
    saveGroups();
  }

  term.open(el);
  if (webglCount < WEBGL_MAX) {
    try {
      const gl = new WebglAddon();
      gl.onContextLoss(() => {
        gl.dispose(); // falls back to the DOM renderer
        webglCount--;
      });
      term.loadAddon(gl);
      webglCount++;
    } catch {
      /* DOM renderer */
    }
  }
  term.textarea?.addEventListener("focus", () => {
    const p = paneOf(tab.id);
    if (p >= 0 && p !== state.focusedPane) focusPane(p, false);
  });
  term.onData((data) => {
    if (tab.ptyId !== null) invoke("pty_write", { id: tab.ptyId, data });
    if (tab.status === "done") setStatus(tab, "idle");
    // Agents without hooks: Enter means a new turn started.
    if (isAgent(tab) && !HOOKED.includes(tab.kind) && data.includes("\r")) setStatus(tab, "running");
  });
  term.onResize(({ cols, rows }) => {
    if (tab.ptyId !== null) invoke("pty_resize", { id: tab.ptyId, cols, rows });
  });
  // Fallback signals: OSC 9 / OSC 777 notifications and the terminal bell.
  term.parser.registerOscHandler(9, (data) => {
    if (!/^4;/.test(data)) onSignal(tab, data); // "9;4;…" is a progress bar, not a notification
    return true;
  });
  term.parser.registerOscHandler(777, (data) => {
    const [cmd, title = "", body = ""] = data.split(";");
    if (cmd === "notify") onSignal(tab, `${title} ${body}`.trim());
    return true;
  });
  term.onBell(() => {
    if (isAgent(tab) && !HOOKED.includes(tab.kind)) setStatus(tab, "waiting", "");
    flashPane(tab);
  });

  if (opts.dormant) {
    refresh();
    return tab;
  }
  const target = opts.pane ?? state.focusedPane;
  showInPane(tab.id, Math.min(target, state.panes.length - 1)); // starts the tab
  return tab;
}

/** Starts the process of a tab (once). Called when the tab is first shown in a pane. */
async function startTab(tab: Tab) {
  if (tab.started) return;
  tab.started = true;
  const term = tab.term;
  if (tab.el.isConnected && tab.el.offsetWidth > 0) tab.fit.fit();
  if (tab.screen) {
    // Shell screen from the last session, then a dim separator.
    term.write(tab.screen);
    term.write("\r\n\x1b[2m── önceki oturum ──\x1b[0m\r\n");
    tab.screen = "";
  }

  const channel = new Channel<PtyEvent>();
  channel.onmessage = (ev) => {
    if (ev.type === "output") {
      term.write(b64ToBytes(ev.data));
      tab.lastOutput = Date.now();
    } else {
      // The shell exited (e.g. user typed `exit`): close the tab like a normal terminal.
      tab.ptyId = null;
      closeTab(tab.id, true);
    }
  };

  try {
    tab.ptyId = await invoke<number>("pty_spawn", {
      kind: tab.kind,
      cwd: tab.cwd,
      cols: term.cols,
      rows: term.rows,
      tabId: tab.id,
      memory: tab.memory,
      conv: tab.conv,
      resume: tab.resume,
      onEvent: channel,
    });
  } catch (e) {
    term.write(`\r\n\x1b[31mBaşlatılamadı: ${e}\x1b[0m\r\n`);
  }
  refresh();
}

/** Shows a tab: if it is already in a pane, focus that pane; otherwise put it in the focused pane. */
function activate(id: string) {
  const p = paneOf(id);
  if (p >= 0) focusPane(p);
  else showInPane(id, state.focusedPane);
}

/** `byExit`: the process ended by itself (also happens while the computer shuts down). */
function closeTab(id: string, byExit = false) {
  const idx = orderedTabs().findIndex((t) => t.id === id);
  const tab = tabById(id);
  if (!tab) return;
  if (byExit) lastExitClose = Date.now();
  if (isAgent(tab) && tab.conv) {
    state.closed = [
      { ...savedTab(tab), closedAt: Date.now() },
      ...state.closed.filter((c) => c.conv !== tab.conv),
    ].slice(0, CLOSED_MAX);
  }
  if (tab.ptyId !== null) invoke("pty_kill", { id: tab.ptyId });
  tab.term.dispose();
  tab.el.remove();
  tab.row.remove();
  state.tabs = state.tabs.filter((t) => t.id !== id);

  if (!state.tabs.length) {
    // Nothing left: back to a single empty pane.
    state.layout = "single";
    state.panes = [null];
    state.focusedPane = 0;
    state.zoomed = false;
    state.activeId = null;
    layoutPanes();
    refresh();
    return;
  }
  const p = paneOf(id);
  if (p >= 0) {
    state.panes[p] = null;
    // Refill the pane with the next tab that is not on screen.
    const rest = orderedTabs().filter((t) => paneOf(t.id) < 0);
    const next = rest.length ? rest[Math.min(idx, rest.length - 1)] : null;
    if (next) showInPane(next.id, p, p === state.focusedPane);
    else {
      if (p === state.focusedPane) state.activeId = null;
      layoutPanes();
    }
  }
  refresh();
}

/** Changes only the sidebar group of a tab; the running process keeps its folder. */
function moveTab(tabId: string, groupId: string | null) {
  const tab = tabById(tabId);
  if (!tab || tab.groupId === groupId) return;
  tab.groupId = groupId;
  const g = state.groups.find((x) => x.id === groupId);
  if (g && g.collapsed) {
    g.collapsed = false;
    saveGroups();
  }
  refresh();
}

function cycleTab(dir: 1 | -1) {
  const list = orderedTabs();
  if (!list.length) return;
  const i = list.findIndex((t) => t.id === state.activeId);
  reveal(list[(i + dir + list.length) % list.length]);
}

/** Expands the tab's group if needed and shows the tab. */
function reveal(tab: Tab) {
  const g = groupOf(tab);
  if (g && g.collapsed) {
    g.collapsed = false;
    saveGroups();
  }
  activate(tab.id);
}

/** Jumps to the next tab that needs the user: waiting first, then done. */
function jumpAttention() {
  const list = orderedTabs();
  const start = Math.max(0, list.findIndex((t) => t.id === state.activeId));
  const rotated = [...list.slice(start + 1), ...list.slice(0, start + 1)];
  const next = rotated.find((t) => t.status === "waiting") ?? rotated.find((t) => t.status === "done");
  if (next) reveal(next);
}

// =====================================================================
// Split panes
// =====================================================================

interface PaneEls {
  root: HTMLDivElement;
  head: HTMLDivElement;
  body: HTMLDivElement;
}
const panes: PaneEls[] = [];
const splitV = h("div", { className: "splitter v" });
const splitH = h("div", { className: "splitter h" });

function buildPanes() {
  for (let i = 0; i < 4; i++) {
    const head = h("div", { className: "pane-head" });
    const body = h("div", { className: "pane-body" });
    const root = h("div", { className: "pane" }, head, body);
    root.addEventListener("mousedown", () => focusPane(i, false));
    head.ondblclick = () => toggleZoom();
    root.ondragover = (e) => {
      if (!e.dataTransfer?.types.includes("application/x-agentry-tab")) return;
      e.preventDefault();
      root.classList.add("drop-target");
    };
    root.ondragleave = (e) => {
      if (!root.contains(e.relatedTarget as Node)) root.classList.remove("drop-target");
    };
    root.ondrop = (e) => {
      root.classList.remove("drop-target");
      const id = e.dataTransfer?.getData("application/x-agentry-tab");
      if (!id) return;
      e.preventDefault();
      showInPane(id, i);
    };
    panes.push({ root, head, body });
    termsEl.append(root);
  }
  termsEl.append(splitV, splitH);
  dragSplitter(splitV, "col");
  dragSplitter(splitH, "row");
}

function dragSplitter(el: HTMLElement, axis: "col" | "row") {
  el.ondblclick = () => {
    state.split[axis] = 0.5;
    layoutPanes();
  };
  el.onpointerdown = (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    el.classList.add("dragging");
    document.body.classList.add(axis === "col" ? "resizing-col" : "resizing-row");
    const r = termsEl.getBoundingClientRect();
    el.onpointermove = (ev) => {
      const ratio =
        axis === "col" ? (ev.clientX - r.left - GAP) / (r.width - 2 * GAP) : (ev.clientY - r.top - GAP) / (r.height - 2 * GAP);
      state.split[axis] = Math.min(0.85, Math.max(0.15, ratio));
      layoutPanes();
    };
    el.onpointerup = () => {
      el.onpointermove = null;
      el.classList.remove("dragging");
      document.body.classList.remove("resizing-col", "resizing-row");
      fitVisible();
    };
  };
}

/** Puts a tab into pane `p`. A tab already shown elsewhere swaps places. */
function showInPane(tabId: string, p: number, focus = true) {
  const from = paneOf(tabId);
  const prev = state.panes[p];
  if (from === p) {
    if (focus) focusPane(p);
    return;
  }
  if (from >= 0) state.panes[from] = prev; // swap
  state.panes[p] = tabId;
  layoutPanes();
  if (focus) focusPane(p);
  else refresh();
}

function focusPane(p: number, focusTerm = true) {
  const changed = state.focusedPane !== p || state.activeId !== state.panes[p];
  state.focusedPane = p;
  state.activeId = state.panes[p];
  const tab = activeTab();
  if (tab && tab.status === "done" && document.hasFocus()) setStatus(tab, "idle");
  if (changed && state.zoomed) layoutPanes();
  panes.forEach((pe, i) => pe.root.classList.toggle("focused", i === p));
  if (changed) refresh();
  if (tab && focusTerm)
    requestAnimationFrame(() => {
      // Don't steal focus from a rename box or the palette opened meanwhile.
      if ((document.activeElement as HTMLElement | null)?.matches?.("input")) return;
      tab.term.focus();
    });
}

function setLayout(layout: Layout) {
  const n = LAYOUTS[layout].panes;
  const shown = state.panes.slice(0, n);
  // Panes that disappear give their tabs back to the stash; new panes get unseen tabs.
  const unseen = orderedTabs().filter((t) => !shown.includes(t.id));
  while (shown.length < n) shown.push(unseen.shift()?.id ?? null);
  state.layout = layout;
  state.panes = shown;
  state.zoomed = false;
  if (state.focusedPane >= n) state.focusedPane = n - 1;
  layoutPanes();
  focusPane(state.focusedPane);
  refresh();
}

function closePane(p: number) {
  const n = state.panes.length;
  if (n <= 1) return;
  const keep = state.panes.filter((_, i) => i !== p);
  state.layout = n === 4 ? "three" : n === 3 ? "cols" : "single";
  state.panes = keep;
  state.zoomed = false;
  state.focusedPane = Math.min(p, keep.length - 1);
  layoutPanes();
  focusPane(state.focusedPane);
  refresh();
}

function toggleZoom() {
  if (state.panes.length < 2 && !state.zoomed) return;
  state.zoomed = !state.zoomed;
  layoutPanes();
  refresh();
  activeTab()?.term.focus();
}

/** Moves focus to the nearest pane in a direction, by on-screen position. */
function focusNeighbor(dx: number, dy: number) {
  if (state.zoomed) return;
  const cur = panes[state.focusedPane].root.getBoundingClientRect();
  const cx = cur.left + cur.width / 2;
  const cy = cur.top + cur.height / 2;
  let best = -1;
  let bestDist = Infinity;
  state.panes.forEach((_, i) => {
    if (i === state.focusedPane) return;
    const r = panes[i].root.getBoundingClientRect();
    const x = r.left + r.width / 2 - cx;
    const y = r.top + r.height / 2 - cy;
    if (dx && (Math.abs(x) < 4 || Math.sign(x) !== dx)) return;
    if (dy && (Math.abs(y) < 4 || Math.sign(y) !== dy)) return;
    const d = Math.abs(x) + Math.abs(y);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  if (best >= 0) focusPane(best);
}

/** Applies the layout to the DOM: grid, tab elements in panes, splitters. */
function layoutPanes() {
  const { col, row } = state.split;
  const zoom = state.zoomed && state.panes.length > 1;
  const L = LAYOUTS[zoom ? "single" : state.layout];
  const split = L.panes > 1;
  const twoCols = split && state.layout !== "rows";
  const twoRows = split && (state.layout === "rows" || state.layout === "three" || state.layout === "grid");
  const pct = (r: number) => `calc((100% - ${GAP}px) * ${r})`;
  termsEl.style.gridTemplateAreas = L.areas;
  termsEl.style.gridTemplateColumns = twoCols ? `${pct(col)} ${pct(1 - col)}` : "100%";
  termsEl.style.gridTemplateRows = twoRows ? `${pct(row)} ${pct(1 - row)}` : "100%";
  termsEl.classList.toggle("split", split);
  termsEl.classList.toggle("zoomed", zoom);

  // Splitters sit in the gaps; the area has GAP px padding.
  splitV.hidden = !twoCols;
  splitV.style.left = `calc(${GAP}px + (100% - ${3 * GAP}px) * ${col})`;
  splitH.hidden = !twoRows;
  splitH.style.top = `calc(${GAP}px + (100% - ${3 * GAP}px) * ${row})`;
  splitH.style.left = state.layout === "three" ? `calc(${2 * GAP}px + (100% - ${3 * GAP}px) * ${col})` : `${GAP}px`;

  const shown = new Set(state.panes.filter(Boolean));
  for (const t of state.tabs) if (!shown.has(t.id) && t.el.parentElement !== stashEl) stashEl.append(t.el);
  panes.forEach((pe, i) => {
    const used = i < state.panes.length && (!zoom || i === state.focusedPane);
    pe.root.hidden = !used;
    pe.root.style.gridArea = zoom ? "a" : AREA[i];
    const tab = i < state.panes.length ? tabById(state.panes[i]) : null;
    if (tab && tab.el.parentElement !== pe.body) pe.body.replaceChildren(tab.el);
    if (tab && !tab.started && used) startTab(tab);
    if (!tab && i < state.panes.length) pe.body.replaceChildren(emptyPane(i));
    pe.root.classList.toggle("focused", i === state.focusedPane);
  });
  emptyEl.classList.toggle("hidden", state.tabs.length > 0);
  fitVisible();
}

function emptyPane(p: number): HTMLElement {
  const g = tabById(state.activeId) ? groupOf(tabById(state.activeId)!) : null;
  const buttons = KINDS.map((k) => {
    const b = h("button", { className: "kind-btn" }, badge(k), h("span", { textContent: KIND_LABEL[k] }));
    b.onclick = (e) => {
      e.stopPropagation();
      createTab(k, g ? g.id : null, { pane: p });
    };
    return b;
  });
  return h(
    "div",
    { className: "pane-empty" },
    h("div", { className: "pane-empty-title", textContent: "Boş pane" }),
    h("div", { className: "pane-empty-sub", textContent: `Soldan bir sekme sürükle ya da burada aç${g ? ` · ${g.name}` : ""}` }),
    h("div", { className: "kind-btns" }, ...buttons),
  );
}

let fitQueued = false;
function fitVisible() {
  if (fitQueued) return;
  fitQueued = true;
  requestAnimationFrame(() => {
    fitQueued = false;
    for (const id of state.panes) {
      const t = tabById(id);
      if (!t || !t.el.isConnected || t.el.offsetWidth === 0) continue;
      const dims = t.fit.proposeDimensions();
      if (dims && (dims.cols !== t.term.cols || dims.rows !== t.term.rows)) t.fit.fit();
    }
  });
}

function flashPane(tab: Tab) {
  const p = paneOf(tab.id);
  if (p < 0) return;
  const root = panes[p].root;
  root.classList.remove("bell");
  void root.offsetWidth;
  root.classList.add("bell");
}

// =====================================================================
// Agent status & notifications
// =====================================================================

function setStatus(tab: Tab, status: Status, msg?: string) {
  const prev = tab.status;
  if (msg !== undefined) tab.statusMsg = msg;
  if (status === "running") tab.statusMsg = "";
  if (prev === status) {
    refresh();
    return;
  }
  tab.status = status;
  tab.statusSince = Date.now();
  if (status === "waiting" || status === "done") maybeNotify(tab);
  // A finished turn on the tab you are looking at needs no "done" mark.
  if (status === "done" && tab.id === state.activeId && isVisible(tab) && document.hasFocus()) tab.status = "idle";
  refresh();
}

/** Desktop notification unless the user is already looking at that tab. */
function maybeNotify(tab: Tab) {
  if (document.hasFocus() && isVisible(tab)) return;
  const g = groupOf(tab);
  const what = tab.status === "waiting" ? "Girdi bekliyor" : "İş bitti";
  invoke("notify", {
    tab: tab.id,
    title: `${tab.title}${g ? ` · ${g.name}` : ""}: ${what}`,
    body: tab.statusMsg || (tab.status === "waiting" ? "Ajan senden bir yanıt ya da onay bekliyor." : "Ajan turunu tamamladı."),
  }).catch(() => {});
}

/** OSC 9/777 text from an agent: approval-like text = waiting, otherwise done. */
function onSignal(tab: Tab, text: string) {
  if (!isAgent(tab)) return;
  const waiting = /approv|permission|confirm|allow|onay|izin|input|question|waiting/i.test(text);
  setStatus(tab, waiting ? "waiting" : "done", text.slice(0, 160));
}

function onAgentEvent(ev: AgentEvent) {
  const tab = tabById(ev.tab);
  if (!tab) return;
  // The conversation can change inside the agent (/clear, /resume), so always follow the hook.
  if (ev.conversation && ev.conversation !== tab.conv) {
    tab.conv = ev.conversation;
    scheduleSave();
  }
  switch (ev.event) {
    case "prompt":
    case "tool":
      setStatus(tab, "running");
      break;
    case "notification":
      // Claude also sends an "idle" notification a while after a finished turn; Stop already covers that.
      if (ev.message && /waiting for your input/i.test(ev.message)) break;
      setStatus(tab, "waiting", ev.message ?? "");
      break;
    case "stop":
    case "codex-notify":
      setStatus(tab, "done", ev.message ?? "");
      break;
  }
}

// Silence fallback for agents without hooks: running + no output for a while = done.
setInterval(() => {
  const now = Date.now();
  for (const t of state.tabs) {
    if (t.status === "running" && !HOOKED.includes(t.kind) && t.lastOutput && now - t.lastOutput > SILENCE_MS) {
      setStatus(t, "done");
    }
  }
}, 1000);

window.addEventListener("focus", () => {
  const t = activeTab();
  if (t && t.status === "done") setStatus(t, "idle");
});

function statusIcon(tab: Tab): HTMLElement {
  if (!tab.started) return h("span", { className: "st st-dormant", title: "Açınca kaldığı yerden devam eder" });
  if (tab.ptyId === null) return h("span", { className: "st st-starting", title: "Başlatılıyor" });
  if (!isAgent(tab)) return h("span", { className: "st st-shell", title: "Shell" });
  const tip = STATUS_LABEL[tab.status] + (tab.statusMsg ? `: ${tab.statusMsg}` : "");
  const el = h("span", { className: `st st-${tab.status}`, title: tip });
  if (tab.status === "done") el.append(icon("check"));
  if (tab.status === "waiting") el.append(icon("alert"));
  return el;
}

/** Second line of a sidebar row. */
function statusLine(tab: Tab): string {
  if (!tab.started) return isAgent(tab) && tab.conv ? "Açınca kaldığı yerden devam eder" : "Açınca başlar";
  if (tab.ptyId === null) return "Başlatılıyor…";
  if (!isAgent(tab)) return shortPath(tab.cwd ?? groupOf(tab)?.cwd ?? "~");
  const since = ago(tab.statusSince);
  switch (tab.status) {
    case "running":
      return `Çalışıyor · ${since}`;
    case "waiting":
      return tab.statusMsg ? `Bekliyor: ${tab.statusMsg}` : `Girdi bekliyor · ${since}`;
    case "done":
      return tab.statusMsg ? `Bitti: ${tab.statusMsg}` : `Bitti · ${since}`;
    default:
      return tab.memory ? "Boşta · hafızalı" : "Boşta";
  }
}

function counts(tabs: Tab[]) {
  return {
    waiting: tabs.filter((t) => t.status === "waiting").length,
    done: tabs.filter((t) => t.status === "done").length,
    running: tabs.filter((t) => t.status === "running").length,
  };
}

function countChips(c: ReturnType<typeof counts>, cls = "cnt"): HTMLElement[] {
  const out: HTMLElement[] = [];
  if (c.waiting) out.push(h("span", { className: `${cls} c-waiting`, title: `${c.waiting} girdi bekliyor` }, icon("alert"), String(c.waiting)));
  if (c.done) out.push(h("span", { className: `${cls} c-done`, title: `${c.done} bitti` }, icon("check"), String(c.done)));
  if (c.running) out.push(h("span", { className: `${cls} c-running`, title: `${c.running} çalışıyor` }, h("span", { className: "mini-spin" }), String(c.running)));
  return out;
}

// =====================================================================
// Rendering (sidebar, pane headers, top bar)
// =====================================================================

let refreshQueued = false;
/** Re-renders everything that depends on tab state, at most once per frame. */
function refresh() {
  if (refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => {
    refreshQueued = false;
    renderTree();
    renderPaneHeads();
    renderTopbar();
    updateTitle();
  });
  scheduleSave();
}

function wireRow(tab: Tab) {
  const row = tab.row;
  row.draggable = true;
  row.onclick = (e) => {
    if ((e.target as HTMLElement).closest("input")) return;
    if (e.detail > 1) return; // second click of a double click: let rename take focus
    activate(tab.id);
  };
  row.ondblclick = (e) => {
    e.preventDefault();
    startRename(row.querySelector(".tab-title") as HTMLElement, tab.title, (v) => (tab.title = v));
  };
  row.oncontextmenu = (e) => {
    e.preventDefault();
    tabMenu(tab, e.clientX, e.clientY);
  };
  row.ondragstart = (e) => {
    e.dataTransfer?.setData("text/plain", tab.id);
    e.dataTransfer?.setData("application/x-agentry-tab", tab.id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    row.classList.add("dragging");
  };
  row.ondragend = () => row.classList.remove("dragging");
}

function updateRow(tab: Tab) {
  const row = tab.row;
  if (row.querySelector("input.rename")) return; // never interrupt a rename
  const pane = paneOf(tab.id);
  row.className =
    "tab-row" +
    (tab.id === state.activeId ? " active" : pane >= 0 ? " visible" : "") +
    ` s-${isAgent(tab) ? tab.status : "shell"}`;
  row.title = `${tab.title}\n${shortPath(groupOf(tab)?.cwd ?? "~")}${tab.statusMsg ? `\n${tab.statusMsg}` : ""}`;
  const meta = h("span", { className: "row-meta" });
  if (tab.memory) meta.append(h("span", { className: "mem-mark", title: "Hafızalı" }, icon("memory")));
  if (pane >= 0 && state.panes.length > 1) meta.append(h("span", { className: "pane-no", textContent: String(pane + 1), title: `Pane ${pane + 1}` }));
  const close = iconButton("close", "Sekmeyi kapat (Ctrl+Shift+W)", () => closeTab(tab.id), "icon-btn row-close");
  row.replaceChildren(
    h("span", { className: "row-status" }, statusIcon(tab)),
    h(
      "span",
      { className: "row-main" },
      h("span", { className: "row-top" }, badge(tab.kind), h("span", { className: "tab-title", textContent: tab.title })),
      h("span", { className: "row-sub", textContent: statusLine(tab) }),
    ),
    meta,
    close,
  );
}

/** Compact row used in the "needs you" section (a second view of the same tab). */
function attentionRow(tab: Tab): HTMLElement {
  const g = groupOf(tab);
  const row = h(
    "div",
    { className: `tab-row compact s-${tab.status}`, title: tab.statusMsg || STATUS_LABEL[tab.status] },
    h("span", { className: "row-status" }, statusIcon(tab)),
    h(
      "span",
      { className: "row-main" },
      h("span", { className: "row-top" }, badge(tab.kind), h("span", { className: "tab-title", textContent: tab.title }), g && h("span", { className: "row-group", textContent: g.name })),
      h("span", { className: "row-sub", textContent: statusLine(tab) }),
    ),
  );
  row.onclick = () => reveal(tab);
  return row;
}

const groupHeads = new Map<string, HTMLDivElement>();

function groupHeader(g: Group, tabs: Tab[]): HTMLDivElement {
  let head = groupHeads.get(g.id);
  if (!head) {
    head = h("div", { className: "group-header" });
    const hd = head;
    hd.onclick = (e) => {
      if ((e.target as HTMLElement).closest("input, button")) return;
      g.collapsed = !g.collapsed;
      saveGroups();
      refresh();
    };
    hd.ondblclick = (e) => {
      e.preventDefault();
      // The first click of the double click collapsed the group; undo that.
      g.collapsed = !g.collapsed;
      saveGroups();
      startRename(hd.querySelector(".group-name") as HTMLElement, g.name, (v) => {
        g.name = v;
        saveGroups();
      });
    };
    hd.oncontextmenu = (e) => {
      e.preventDefault();
      groupMenu(g, e.clientX, e.clientY);
    };
    groupHeads.set(g.id, hd);
  }
  if (head.querySelector("input.rename")) return head;
  head.title = g.cwd;
  head.classList.toggle("collapsed", g.collapsed);
  head.replaceChildren(
    icon(g.collapsed ? "chevronRight" : "chevronDown", "caret"),
    h("span", { className: "group-name", textContent: g.name }),
    h("span", { className: "group-counts" }, ...countChips(counts(tabs))),
    h("span", { className: "count", textContent: tabs.length ? String(tabs.length) : "" }),
    iconButton("plus", `Yeni sekme · ${g.name}`, (e) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      showKindMenu(r.left, r.bottom + 4, g.id);
    }),
  );
  return head;
}

function makeDropZone(el: HTMLElement, groupId: string | null) {
  el.ondragover = (e) => {
    if (!e.dataTransfer?.types.includes("application/x-agentry-tab")) return;
    e.preventDefault();
    el.classList.add("drop-target");
  };
  el.ondragleave = (e) => {
    if (!el.contains(e.relatedTarget as Node)) el.classList.remove("drop-target");
  };
  el.ondrop = (e) => {
    e.preventDefault();
    el.classList.remove("drop-target");
    const id = e.dataTransfer?.getData("application/x-agentry-tab");
    if (id) moveTab(id, groupId);
  };
}

function renderTree() {
  // Don't rebuild while a rename is open anywhere in the tree.
  if (treeEl.querySelector("input.rename")) {
    for (const t of state.tabs) updateRow(t);
    return;
  }
  for (const t of state.tabs) updateRow(t);
  const children: HTMLElement[] = [];

  // "Needs you": waiting and done-unread tabs, pulled out of their groups.
  const attention = orderedTabs()
    .filter((t) => t.status === "waiting" || t.status === "done")
    .sort((a, b) => (a.status === b.status ? a.statusSince - b.statusSince : a.status === "waiting" ? -1 : 1));
  if (attention.length) {
    children.push(
      h(
        "div",
        { className: "section attention-section" },
        h("div", { className: "section-head" }, h("span", { textContent: "Seni bekleyenler" }), h("kbd", { textContent: "Ctrl+Shift+A" })),
        ...attention.map(attentionRow),
      ),
    );
  }

  for (const g of state.groups) {
    const tabs = state.tabs.filter((t) => t.groupId === g.id);
    const section = h("div", { className: "group" }, groupHeader(g, tabs));
    if (!g.collapsed) {
      if (!tabs.length) section.append(h("div", { className: "hint", textContent: "Sekme yok · + ile aç" }));
      section.append(...tabs.map((t) => t.row));
    }
    makeDropZone(section, g.id);
    children.push(section);
  }

  const free = state.tabs.filter((t) => t.groupId === null);
  const freeHead = h(
    "div",
    { className: "group-header static" },
    h("span", { className: "caret-space" }),
    h("span", { className: "group-name", textContent: "Serbest" }),
    h("span", { className: "group-counts" }, ...countChips(counts(free))),
    h("span", { className: "count", textContent: free.length ? String(free.length) : "" }),
    iconButton("plus", "Yeni serbest sekme (home dizini)", (e) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      showKindMenu(r.left, r.bottom + 4, null);
    }),
  );
  const freeSection = h("div", { className: "group free" }, freeHead, ...free.map((t) => t.row));
  makeDropZone(freeSection, null);
  children.push(freeSection);
  treeEl.replaceChildren(...children);
}

function renderPaneHeads() {
  panes.forEach((pe, i) => {
    if (i >= state.panes.length) return;
    const tab = tabById(state.panes[i]);
    pe.root.classList.toggle("attention", !!tab && tab.status === "waiting");
    if (pe.head.querySelector("input.rename")) return;
    const actions = h("span", { className: "pane-actions" });
    if (state.panes.length < 4 && !state.zoomed) actions.append(iconButton("split", "Böl (Ctrl+Shift+\\)", () => setLayout(GROW[state.layout])));
    if (state.panes.length > 1) {
      actions.append(
        iconButton(state.zoomed ? "unzoom" : "zoom", state.zoomed ? "Küçült (Ctrl+Shift+Enter)" : "Büyüt (Ctrl+Shift+Enter)", () => {
          focusPane(i, false);
          toggleZoom();
        }),
      );
    }
    if (tab) actions.append(iconButton("close", "Sekmeyi kapat (Ctrl+Shift+W)", () => closeTab(tab.id)));
    if (state.panes.length > 1 && !state.zoomed) actions.append(iconButton("closePane", "Pane'i kapat (Ctrl+Shift+X)", () => closePane(i)));

    if (!tab) {
      pe.head.replaceChildren(h("span", { className: "pane-title muted", textContent: `Pane ${i + 1}` }), h("span", { className: "spacer" }), actions);
      return;
    }
    const g = groupOf(tab);
    const status = isAgent(tab) ? h("span", { className: `pane-status s-${tab.status}`, textContent: tab.ptyId === null ? "" : STATUS_LABEL[tab.status] }) : null;
    const title = h("span", { className: "pane-title", textContent: tab.title });
    const parts: (HTMLElement | null)[] = [
      statusIcon(tab),
      badge(tab.kind),
      title,
      h("span", { className: "pane-path", textContent: `${g ? g.name + " · " : ""}${shortPath(g?.cwd ?? "~")}` }),
      tab.memory ? h("span", { className: "chip mem", title: "Ortak hafızayla başlatıldı" }, icon("memory"), "hafıza") : null,
      h("span", { className: "spacer" }),
      status,
      actions,
    ];
    pe.head.replaceChildren(...(parts.filter(Boolean) as HTMLElement[]));
    title.ondblclick = (e) => {
      e.stopPropagation();
      startRename(title, tab.title, (v) => (tab.title = v));
    };
  });
}

function renderTopbar() {
  const c = counts(state.tabs);
  attentionEl.replaceChildren();
  if (c.waiting) {
    const b = h("button", { className: "att-chip c-waiting", title: "Sıradaki bekleyene git (Ctrl+Shift+A)" }, icon("alert"), `${c.waiting} bekliyor`);
    b.onclick = () => jumpAttention();
    attentionEl.append(b);
  }
  if (c.done) {
    const b = h("button", { className: "att-chip c-done", title: "Bitenlere bak (Ctrl+Shift+A)" }, icon("check"), `${c.done} bitti`);
    b.onclick = () => jumpAttention();
    attentionEl.append(b);
  }
  if (c.running) attentionEl.append(h("span", { className: "att-chip c-running" }, h("span", { className: "mini-spin" }), `${c.running} çalışıyor`));

  layoutsEl.replaceChildren(
    ...LAYOUT_ORDER.map((key) => {
      const b = iconButton(key as IconName, `${LAYOUTS[key].label} (${LAYOUTS[key].panes} terminal)`, () => setLayout(key), "seg-btn" + (state.layout === key ? " on" : ""));
      return b;
    }),
  );

  const mem = $<HTMLButtonElement>("#mem-default");
  mem.classList.toggle("on", state.memDefault);
  mem.replaceChildren(icon("memory"), h("span", { textContent: "Hafıza" }), h("span", { className: "switch" }));
  mem.setAttribute("aria-pressed", String(state.memDefault));

  const sb = $<HTMLButtonElement>("#sidebar-btn");
  sb.replaceChildren(icon("sidebar"));
  sidebarEl.classList.toggle("rail", state.sidebarRail);
  const pb = $<HTMLButtonElement>("#palette-btn");
  pb.replaceChildren(icon("command"), h("span", { textContent: "Komutlar" }), h("kbd", { textContent: "Ctrl+Shift+P" }));
  $<HTMLButtonElement>("#help-btn").replaceChildren(icon("help"));
  $<HTMLButtonElement>("#win-min").replaceChildren(icon("minimize"));
  $<HTMLButtonElement>("#win-close").replaceChildren(icon("close"));
  renderUsageMeter();
}

let lastTitle = "";
function updateTitle() {
  const c = counts(state.tabs);
  const parts = [c.waiting ? `${c.waiting} bekliyor` : "", c.done ? `${c.done} bitti` : ""].filter(Boolean);
  const title = parts.length ? `${parts.join(" · ")} — agentry` : "agentry 0.2";
  if (title === lastTitle) return;
  lastTitle = title;
  document.title = title;
  getCurrentWindow()
    .setTitle(title)
    .catch(() => {});
}

function renderEmpty() {
  const kindButtons = KINDS.map((k) => {
    const b = h("button", { className: "kind-btn big" }, badge(k), h("span", { textContent: KIND_LABEL[k] }));
    b.onclick = () => createTab(k, null);
    return b;
  });
  const groupButtons = state.groups.map((g) => {
    const b = h("button", { className: "group-btn", title: g.cwd }, icon("folder"), h("span", { textContent: g.name }));
    b.onclick = (e) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      showKindMenu(r.left, r.bottom + 4, g.id);
    };
    return b;
  });
  const add = h("button", { className: "group-btn dashed" }, icon("plus"), h("span", { textContent: "Proje klasörü ekle" }));
  add.onclick = () => addGroup();
  const keys: [string, string][] = [
    ["Ctrl+Shift+T", "Yeni sekme"],
    ["Ctrl+Shift+P", "Komut paleti"],
    ["Ctrl+Shift+\\", "Ekranı böl"],
    ["Ctrl+Shift+A", "Sıradaki bekleyen ajan"],
  ];
  emptyEl.replaceChildren(
    h(
      "div",
      { className: "empty-inner" },
      h("div", { className: "empty-logo", textContent: "agentry" }),
      h("p", { className: "empty-sub", textContent: "Ajanlarını bir projede başlat. Kim seni bekliyor, solda görünür." }),
      h("div", { className: "empty-label", textContent: "Projeler" }),
      h("div", { className: "group-btns" }, ...groupButtons, add),
      h("div", { className: "empty-label", textContent: "Serbest sekme (home dizini)" }),
      h("div", { className: "kind-btns" }, ...kindButtons),
      h("div", { className: "empty-keys" }, ...keys.map(([k, v]) => h("span", {}, h("kbd", { textContent: k }), ` ${v}`))),
    ),
  );
}

// =====================================================================
// Rename
// =====================================================================

function startRename(el: HTMLElement | null, current: string, commit: (v: string) => void) {
  if (!el) return;
  const input = h("input", { className: "rename", value: current });
  el.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save: boolean) => {
    if (done) return;
    done = true;
    const v = input.value.trim();
    if (save && v) commit(v);
    input.remove();
    refresh();
    renderEmpty();
    activeTab()?.term.focus();
  };
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Enter") finish(true);
    if (e.key === "Escape") finish(false);
  };
  input.onblur = () => finish(true);
  input.onclick = (e) => e.stopPropagation();
  input.ondblclick = (e) => e.stopPropagation();
  input.onmousedown = (e) => e.stopPropagation();
}

// =====================================================================
// Groups
// =====================================================================

async function addGroup() {
  const dir = await open({ directory: true, multiple: false, title: "Grup için proje klasörü seç" });
  if (typeof dir !== "string") return;
  const name = dir.replace(/\/+$/, "").split("/").pop() || dir;
  state.groups.push({ id: uid(), name, cwd: dir, collapsed: false });
  saveGroups();
  refresh();
  renderEmpty();
}

function deleteGroup(id: string) {
  // Tabs of a deleted group become free tabs; nothing is killed.
  for (const t of state.tabs) if (t.groupId === id) t.groupId = null;
  state.groups = state.groups.filter((g) => g.id !== id);
  groupHeads.delete(id);
  saveGroups();
  refresh();
  renderEmpty();
}

// =====================================================================
// Popup menus
// =====================================================================

type MenuItem =
  | {
      label: string;
      action: () => void;
      danger?: boolean;
      hint?: string;
      keep?: boolean;
      checked?: boolean;
      lead?: HTMLElement;
      disabled?: boolean;
    }
  | { header: string }
  | "sep";

let lastMenu: { x: number; y: number; items: () => MenuItem[] } | null = null;

function showMenu(x: number, y: number, items: MenuItem[] | (() => MenuItem[])) {
  const build = typeof items === "function" ? items : () => items;
  lastMenu = { x, y, items: build };
  menuEl.replaceChildren();
  // Drop leading/trailing/double separators.
  const list = build();
  const clean = list.filter((it, i, arr) => it !== "sep" || (i > 0 && i < arr.length - 1 && arr[i - 1] !== "sep"));
  for (const it of clean) {
    if (it === "sep") {
      menuEl.append(h("div", { className: "sep" }));
      continue;
    }
    if ("header" in it) {
      menuEl.append(h("div", { className: "menu-header", textContent: it.header }));
      continue;
    }
    const b = h("button", { className: "menu-item" + (it.danger ? " danger" : ""), disabled: !!it.disabled, type: "button" });
    b.setAttribute("role", "menuitem");
    if (it.lead) b.append(h("span", { className: "menu-lead" }, it.lead));
    b.append(h("span", { className: "menu-label", textContent: it.label }));
    if (it.checked !== undefined) b.append(h("span", { className: "switch" + (it.checked ? " on" : "") }));
    if (it.hint) b.append(h("kbd", { textContent: it.hint }));
    b.dataset.hint = it.hint ?? "";
    b.onclick = () => {
      if (it.keep) {
        it.action();
        if (lastMenu) showMenu(lastMenu.x, lastMenu.y, lastMenu.items);
        return;
      }
      hideMenu();
      it.action();
    };
    menuEl.append(b);
  }
  menuEl.classList.remove("hidden");
  const r = menuEl.getBoundingClientRect();
  menuEl.style.left = `${Math.max(8, Math.min(x, window.innerWidth - r.width - 8))}px`;
  menuEl.style.top = `${Math.max(8, Math.min(y, window.innerHeight - r.height - 8))}px`;
  (menuEl.querySelector("button.menu-item:not([disabled])") as HTMLButtonElement | null)?.focus();
}

function hideMenu() {
  if (menuEl.classList.contains("hidden")) return;
  menuEl.classList.add("hidden");
  lastMenu = null;
  activeTab()?.term.focus();
}

let launchMemory = state.memDefault;

function showKindMenu(x: number, y: number, groupId: string | null, pane?: number) {
  const g = state.groups.find((gr) => gr.id === groupId);
  launchMemory = state.memDefault;
  showMenu(x, y, () => [
    { header: `Yeni sekme → ${g ? g.name : "Serbest (home)"}` },
    ...KINDS.map((k, i) => ({
      label: KIND_LABEL[k],
      lead: badge(k),
      hint: String(i + 1),
      action: () => createTab(k, groupId, { memory: launchMemory, pane }),
    })),
    "sep",
    {
      label: "Ortak hafızayla",
      hint: "M",
      checked: launchMemory,
      keep: true,
      lead: icon("memory"),
      action: () => (launchMemory = !launchMemory),
    },
  ]);
}

function tabMenu(tab: Tab, x: number, y: number) {
  const pane = paneOf(tab.id);
  const others = state.groups.filter((g) => g.id !== tab.groupId);
  showMenu(x, y, [
    { header: tab.title },
    { label: "Yeniden adlandır", lead: icon("edit"), action: () => startRename(tab.row.querySelector(".tab-title") as HTMLElement, tab.title, (v) => (tab.title = v)) },
    ...(state.panes.length > 1
      ? state.panes.map((_, i) => ({
          label: `Pane ${i + 1}'de göster`,
          lead: icon("split"),
          disabled: pane === i,
          action: () => showInPane(tab.id, i),
        }))
      : []),
    { label: "Klasör yolunu kopyala", lead: icon("copy"), action: () => writeText(groupOf(tab)?.cwd ?? "~") },
    ...(others.length || tab.groupId !== null ? (["sep", { header: "Grup etiketi (klasör değişmez)" }] as MenuItem[]) : []),
    ...others.map((g) => ({ label: g.name, lead: icon("folder"), action: () => moveTab(tab.id, g.id) })),
    ...(tab.groupId !== null ? [{ label: "Serbest", lead: icon("folder"), action: () => moveTab(tab.id, null) }] : []),
    "sep",
    { label: "Sekmeyi kapat", lead: icon("close"), hint: "Ctrl+Shift+W", action: () => closeTab(tab.id), danger: true },
  ]);
}

function groupMenu(g: Group, x: number, y: number) {
  const headEl = groupHeads.get(g.id);
  showMenu(x, y, [
    { header: `${g.name} · ${shortPath(g.cwd)}` },
    ...KINDS.map((k, i) => ({ label: `Yeni ${KIND_LABEL[k]}`, lead: badge(k), hint: String(i + 1), action: () => createTab(k, g.id) })),
    "sep",
    {
      label: "Yeniden adlandır",
      lead: icon("edit"),
      action: () =>
        startRename(headEl?.querySelector(".group-name") as HTMLElement, g.name, (v) => {
          g.name = v;
          saveGroups();
        }),
    },
    { label: "Klasör yolunu kopyala", lead: icon("copy"), action: () => writeText(g.cwd) },
    {
      label: "Grubu kaldır…",
      lead: icon("trash"),
      danger: true,
      action: () =>
        showMenu(x, y, [
          { header: `"${g.name}" grubu kaldırılsın mı?` },
          { label: "Sekmeler serbest kalır, klasöre dokunulmaz", action: () => {}, disabled: true },
          { label: "Evet, kaldır", lead: icon("trash"), danger: true, action: () => deleteGroup(g.id) },
          { label: "Vazgeç", action: () => {} },
        ]),
    },
  ]);
}

// Window capture: Tauri's drag region swallows mousedown on the top bar at document level.
window.addEventListener("mousedown", (e) => {
  const t = e.target as Node;
  if (!menuEl.contains(t)) hideMenu();
  if (!usageEl.contains(t) && !usageMeterEl.contains(t)) usageEl.classList.add("hidden");
}, true);

// =====================================================================
// Shared memory
// =====================================================================

function toggleMemDefault() {
  state.memDefault = !state.memDefault;
  store.set("memDefault", state.memDefault ? "1" : "0");
  refresh();
}

async function showMemoryMenu(x: number, y: number) {
  try {
    state.memoryDir = await invoke<string>("get_memory_dir");
  } catch {
    /* keep last */
  }
  showMenu(x, y, () => [
    { header: "Ortak hafıza" },
    { label: shortPath(state.memoryDir || "(bilinmiyor)"), lead: icon("folder"), hint: "kopyala", action: () => writeText(state.memoryDir) },
    {
      label: "Klasörü değiştir…",
      lead: icon("edit"),
      action: async () => {
        const dir = await open({ directory: true, multiple: false, title: "Ortak hafıza klasörü" });
        if (typeof dir === "string") state.memoryDir = await invoke<string>("set_memory_dir", { dir });
      },
    },
    { label: "Varsayılan klasöre dön", lead: icon("refresh"), action: async () => (state.memoryDir = await invoke<string>("set_memory_dir", { dir: "" })) },
    "sep",
    { label: "Yeni sekmeler hafızalı açılsın", checked: state.memDefault, keep: true, lead: icon("memory"), action: toggleMemDefault },
  ]);
}

// =====================================================================
// Usage
// =====================================================================

type UsageWindow = { label: string; usedPercent: number; resetsAt: number | null };
type UsageProvider = { id: string; name: string; plan: string | null; windows: UsageWindow[]; error: string | null };

let usage: UsageProvider[] = [];
let usageAt = 0;
let usageLoading = false;

function fmtReset(ts: number | null) {
  if (!ts) return "";
  const s = Math.max(0, ts - Date.now() / 1000);
  const d = Math.floor(s / 86400);
  const hh = Math.floor((s % 86400) / 3600);
  const mm = Math.floor((s % 3600) / 60);
  return d ? `${d}g ${hh}sa` : hh ? `${hh}sa ${mm}dk` : `${mm}dk`;
}

async function refreshUsage() {
  if (usageLoading) return;
  usageLoading = true;
  renderUsage();
  try {
    usage = await invoke<UsageProvider[]>("usage_read");
    usageAt = Date.now();
  } catch (e) {
    console.error("usage_read failed", e);
  }
  usageLoading = false;
  renderUsage();
  renderUsageMeter();
}

const level = (p: number) => (p >= 90 ? "crit" : p >= 70 ? "warn" : "ok");
const badgeFor = (id: string) => KIND_BADGE[id as Kind] ?? "?";

/** Always-visible compact meter in the top bar: the most-used window per provider. */
function renderUsageMeter() {
  const items = usage
    .filter((p) => p.windows.length)
    .map((p) => {
      const top = p.windows.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a));
      const pct = Math.max(0, Math.min(100, top.usedPercent));
      const fill = h("span", { className: `mfill ${level(pct)}` });
      fill.style.width = `${pct}%`;
      return h(
        "span",
        { className: `meter ${level(pct)}`, title: `${p.name} · ${top.label}: %${Math.round(pct)} kullanıldı` },
        h("span", { className: `kind kind-${p.id}`, textContent: badgeFor(p.id) }),
        h("span", { className: "mbar" }, fill),
        h("span", { className: "mpct", textContent: `${Math.round(pct)}%` }),
      );
    });
  usageMeterEl.replaceChildren(icon("gauge"), ...(items.length ? items : [h("span", { className: "muted", textContent: usageLoading ? "…" : "Kullanım" })]));
}

function renderUsage() {
  usageEl.replaceChildren();
  const again = iconButton("refresh", "Yenile", () => refreshUsage());
  usageEl.append(
    h(
      "div",
      { className: "usage-head" },
      h("span", { className: "usage-title", textContent: "Kullanılan limit" }),
      h("span", {
        className: "muted small",
        textContent: usageLoading
          ? "yenileniyor…"
          : usageAt
            ? `güncellendi ${new Date(usageAt).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })}`
            : "",
      }),
      again,
    ),
  );
  if (!usage.length && !usageLoading) usageEl.append(h("div", { className: "muted", textContent: "Veri yok" }));
  for (const p of usage) {
    const box = h(
      "div",
      { className: "usage-provider" },
      h(
        "div",
        { className: "usage-name" },
        h("span", { className: `kind kind-${p.id}`, textContent: badgeFor(p.id) }),
        h("span", { textContent: p.name }),
        h("span", { className: "plan", textContent: p.plan ?? "" }),
      ),
    );
    if (p.error) box.append(h("div", { className: "usage-error", textContent: p.error }));
    for (const w of p.windows) {
      const pct = Math.max(0, Math.min(100, w.usedPercent));
      const fill = h("div", { className: `fill ${level(pct)}` });
      fill.style.width = `${pct}%`;
      box.append(
        h(
          "div",
          { className: "usage-row" },
          h("span", { className: "usage-label", textContent: w.label }),
          h("div", { className: "bar" }, fill),
          h("span", { className: `usage-pct ${level(pct)}`, textContent: `%${Math.round(pct)}` }),
          h("span", { className: "usage-reset", textContent: w.resetsAt ? `${fmtReset(w.resetsAt)} sonra sıfırlanır` : "" }),
        ),
      );
    }
    usageEl.append(box);
  }
}

function toggleUsage() {
  const hidden = usageEl.classList.toggle("hidden");
  if (hidden) return;
  const r = usageMeterEl.getBoundingClientRect();
  usageEl.style.top = `${r.bottom + 6}px`;
  usageEl.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 340))}px`;
  if (Date.now() - usageAt > 60_000) refreshUsage();
  else renderUsage();
}

// =====================================================================
// Command palette
// =====================================================================

type Cmd = { label: string; sub?: string; hint?: string; lead?: () => HTMLElement; run: () => void };

function commands(): Cmd[] {
  const t = activeTab();
  const g = t ? groupOf(t) : null;
  const cmds: Cmd[] = [];
  for (const tab of orderedTabs()) {
    const gr = groupOf(tab);
    cmds.push({
      label: tab.title,
      sub: `${gr ? gr.name : "Serbest"} · ${isAgent(tab) ? STATUS_LABEL[tab.status] : "Shell"}`,
      lead: () => badge(tab.kind),
      run: () => reveal(tab),
    });
  }
  for (const k of KINDS) {
    cmds.push({ label: `Yeni ${KIND_LABEL[k]}${g ? ` · ${g.name}` : " · Serbest"}`, lead: () => badge(k), run: () => createTab(k, g ? g.id : null) });
    for (const gr of state.groups) {
      if (gr.id === g?.id) continue;
      cmds.push({ label: `Yeni ${KIND_LABEL[k]} · ${gr.name}`, lead: () => badge(k), run: () => createTab(k, gr.id) });
    }
  }
  for (const c of state.closed) {
    const gr = state.groups.find((x) => x.id === c.groupId);
    cmds.push({
      label: `Kapatılan sohbeti aç: ${c.title}`,
      sub: `${gr ? gr.name : "Serbest"} · ${ago(c.closedAt)}`,
      lead: () => badge(c.kind),
      run: () => reopenClosed(c),
    });
  }
  const act = (label: string, ic: IconName, run: () => void, hint?: string) => cmds.push({ label, hint, lead: () => icon(ic), run });
  act("Sıradaki bekleyen ajana git", "alert", jumpAttention, "Ctrl+Shift+A");
  act("Ekranı böl", "split", () => setLayout(GROW[state.layout]), "Ctrl+Shift+\\");
  for (const key of LAYOUT_ORDER) act(`Düzen: ${LAYOUTS[key].label}`, key as IconName, () => setLayout(key));
  act("Pane'i büyüt / küçült", "zoom", toggleZoom, "Ctrl+Shift+Enter");
  act("Pane'i kapat", "closePane", () => closePane(state.focusedPane), "Ctrl+Shift+X");
  if (t) act("Sekmeyi kapat", "close", () => closeTab(t.id), "Ctrl+Shift+W");
  if (t) act("Sekmeyi yeniden adlandır", "edit", () => startRename(t.row.querySelector(".tab-title") as HTMLElement, t.title, (v) => (t.title = v)));
  act("Yeni grup (proje klasörü)", "folder", addGroup, "Ctrl+Shift+G");
  act("Sol barı daralt / genişlet", "sidebar", toggleSidebar, "Ctrl+Shift+B");
  act("Kullanım limitleri", "gauge", toggleUsage, "Ctrl+Shift+U");
  act("Kullanımı yenile", "refresh", refreshUsage);
  act(state.memDefault ? "Yeni sekmeler hafızasız açılsın" : "Yeni sekmeler hafızalı açılsın", "memory", toggleMemDefault);
  act("Ortak hafıza klasörü…", "memory", () => showMemoryMenu(window.innerWidth / 2 - 150, window.innerHeight / 4));
  act("Kısayollar", "help", toggleHelp, "Ctrl+Shift+/");
  return cmds;
}

/** Subsequence fuzzy score; higher is better, -1 = no match. */
function fuzzy(q: string, text: string): number {
  if (!q) return 0;
  const s = text.toLocaleLowerCase("tr");
  const query = q.toLocaleLowerCase("tr");
  const direct = s.indexOf(query);
  if (direct >= 0) return 1000 - direct;
  let i = 0;
  let score = 0;
  let last = -2;
  for (const ch of query) {
    if (ch === " ") continue;
    const j = s.indexOf(ch, i);
    if (j < 0) return -1;
    score += j === last + 1 ? 5 : 1;
    last = j;
    i = j + 1;
  }
  return score;
}

let paletteSel = 0;
let paletteItems: Cmd[] = [];

function openPalette() {
  hideMenu();
  paletteEl.classList.remove("hidden");
  const input = h("input", { className: "palette-input", placeholder: "Sekme ya da komut ara…", spellcheck: false });
  const list = h("div", { className: "palette-list" });
  const box = h("div", { className: "palette-box" }, h("div", { className: "palette-search" }, icon("command"), input), list);
  paletteEl.replaceChildren(box);
  const all = commands();
  const draw = () => {
    const q = input.value.trim();
    paletteItems = all
      .map((c) => ({ c, s: fuzzy(q, `${c.label} ${c.sub ?? ""}`) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 50)
      .map((x) => x.c);
    paletteSel = Math.min(paletteSel, Math.max(0, paletteItems.length - 1));
    list.replaceChildren(
      ...(paletteItems.length
        ? paletteItems.map((c, i) => {
            const row = h(
              "div",
              { className: "palette-item" + (i === paletteSel ? " sel" : "") },
              h("span", { className: "menu-lead" }, c.lead ? c.lead() : ""),
              h("span", { className: "palette-label", textContent: c.label }),
              c.sub ? h("span", { className: "palette-sub", textContent: c.sub }) : null,
              c.hint ? h("kbd", { textContent: c.hint }) : null,
            );
            row.onmousemove = () => {
              if (paletteSel !== i) {
                paletteSel = i;
                draw();
              }
            };
            row.onclick = () => runPalette(i);
            return row;
          })
        : [h("div", { className: "palette-none", textContent: "Sonuç yok" })]),
    );
    list.querySelector(".sel")?.scrollIntoView({ block: "nearest" });
  };
  input.oninput = () => {
    paletteSel = 0;
    draw();
  };
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "ArrowDown") {
      paletteSel = Math.min(paletteItems.length - 1, paletteSel + 1);
      draw();
      e.preventDefault();
    } else if (e.key === "ArrowUp") {
      paletteSel = Math.max(0, paletteSel - 1);
      draw();
      e.preventDefault();
    } else if (e.key === "Enter") {
      runPalette(paletteSel);
      e.preventDefault();
    } else if (e.key === "Escape") {
      closePalette();
      e.preventDefault();
    }
  };
  paletteSel = 0;
  draw();
  input.focus();
}

function runPalette(i: number) {
  const c = paletteItems[i];
  closePalette();
  c?.run();
}

function closePalette() {
  if (paletteEl.classList.contains("hidden")) return;
  paletteEl.classList.add("hidden");
  paletteEl.replaceChildren();
  activeTab()?.term.focus();
}

paletteEl.addEventListener("mousedown", (e) => {
  if (e.target === paletteEl) closePalette();
});

// =====================================================================
// Shortcut sheet
// =====================================================================

const SHORTCUTS: [string, [string, string][]][] = [
  [
    "Sekmeler",
    [
      ["Ctrl+Shift+T", "Yeni sekme (menüde 1–4 tür, M hafıza)"],
      ["Ctrl+Shift+W", "Sekmeyi kapat"],
      ["Ctrl+Tab / Ctrl+Shift+Tab", "Sonraki / önceki sekme"],
      ["Ctrl+Shift+1…9", "Sol bardaki n. sekmeye git"],
      ["Ctrl+Shift+A", "Sıradaki bekleyen ajana git"],
      ["Ctrl+Shift+G", "Yeni grup (proje klasörü)"],
    ],
  ],
  [
    "Bölme",
    [
      ["Ctrl+Shift+\\", "Böl (1 → 2 → 3 → 4)"],
      ["Ctrl+Shift+X", "Odaktaki pane'i kapat"],
      ["Ctrl+Shift+Enter", "Pane'i büyüt / küçült"],
      ["Ctrl+Shift+Ok", "Pane'ler arası geçiş"],
      ["Ayraca çift tık", "Eşit böl"],
    ],
  ],
  [
    "Genel",
    [
      ["Ctrl+Shift+P", "Komut paleti"],
      ["Ctrl+Shift+B", "Sol barı daralt / genişlet"],
      ["Ctrl+Shift+U", "Kullanım limitleri"],
      ["Ctrl+Shift+C / V", "Kopyala / yapıştır"],
      ["Ctrl+Shift+/", "Bu liste"],
    ],
  ],
];

function toggleHelp() {
  if (!helpEl.classList.contains("hidden")) {
    helpEl.classList.add("hidden");
    activeTab()?.term.focus();
    return;
  }
  helpEl.replaceChildren(
    h(
      "div",
      { className: "help-box" },
      h("div", { className: "help-head" }, h("span", { textContent: "Kısayollar" }), iconButton("close", "Kapat (Esc)", toggleHelp)),
      h(
        "div",
        { className: "help-cols" },
        ...SHORTCUTS.map(([title, rows]) =>
          h(
            "div",
            { className: "help-col" },
            h("div", { className: "help-title", textContent: title }),
            ...rows.map(([k, v]) => h("div", { className: "help-row" }, h("kbd", { textContent: k }), h("span", { textContent: v }))),
          ),
        ),
      ),
      h("div", { className: "help-foot", textContent: "Durumlar: mavi dönen = çalışıyor · amber ! = girdi bekliyor · yeşil ✓ = bitti, bakılmadı · boş halka = boşta" }),
    ),
  );
  helpEl.classList.remove("hidden");
}
helpEl.addEventListener("mousedown", (e) => {
  if (e.target === helpEl) toggleHelp();
});

// =====================================================================
// Sidebar rail
// =====================================================================

function toggleSidebar() {
  state.sidebarRail = !state.sidebarRail;
  store.set("sidebarRail", state.sidebarRail ? "1" : "0");
  refresh();
  setTimeout(fitVisible, 200);
}

// =====================================================================
// Keyboard shortcuts
// Captured at window level before xterm sees them. All use Shift so plain
// Ctrl+<key> combos still reach the agents running inside the terminal.
// =====================================================================

window.addEventListener(
  "keydown",
  (e) => {
    if (!paletteEl.classList.contains("hidden")) return; // the palette input handles its keys
    if (!helpEl.classList.contains("hidden")) {
      if (e.key === "Escape" || (e.ctrlKey && e.shiftKey && e.code === "Slash")) {
        e.preventDefault();
        toggleHelp();
      }
      return;
    }
    // Popup menus: hint keys, arrows, Escape.
    if (!menuEl.classList.contains("hidden")) {
      const items = [...menuEl.querySelectorAll<HTMLButtonElement>("button.menu-item:not([disabled])")];
      if (e.key === "Escape") {
        hideMenu();
        e.preventDefault();
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
        items[next]?.focus();
        e.preventDefault();
        return;
      }
      const hit = items.find((b) => b.dataset.hint && b.dataset.hint.toLowerCase() === e.key.toLowerCase());
      if (hit) {
        e.preventDefault();
        hit.click();
      }
      return;
    }
    if (e.key === "Escape" && !usageEl.classList.contains("hidden")) {
      usageEl.classList.add("hidden");
      return;
    }
    if ((e.target as HTMLElement).closest?.("input.rename")) return;

    const ctrl = e.ctrlKey && !e.altKey && !e.metaKey;
    if (!ctrl) return;
    let handled = true;
    const digit = /^Digit([1-9])$/.exec(e.code);

    if (e.code === "Tab") cycleTab(e.shiftKey ? -1 : 1);
    else if (!e.shiftKey) handled = false;
    else if (e.code === "KeyT") {
      const t = activeTab();
      showKindMenu(window.innerWidth / 2 - 120, window.innerHeight / 4, t ? t.groupId : null);
    } else if (e.code === "KeyW") {
      const t = activeTab();
      if (t) closeTab(t.id);
    } else if (e.code === "KeyG") addGroup();
    else if (e.code === "KeyC") {
      const sel = activeTab()?.term.getSelection();
      if (sel) writeText(sel);
    } else if (e.code === "KeyV") {
      const t = activeTab();
      if (t) readText().then((txt) => txt && t.term.paste(txt)).catch(() => {});
    } else if (e.code === "Backslash") setLayout(GROW[state.layout]);
    else if (e.code === "KeyX") closePane(state.focusedPane);
    else if (e.code === "Enter") toggleZoom();
    else if (e.code === "ArrowLeft") focusNeighbor(-1, 0);
    else if (e.code === "ArrowRight") focusNeighbor(1, 0);
    else if (e.code === "ArrowUp") focusNeighbor(0, -1);
    else if (e.code === "ArrowDown") focusNeighbor(0, 1);
    else if (e.code === "KeyU") toggleUsage();
    else if (e.code === "KeyP") openPalette();
    else if (e.code === "KeyA") jumpAttention();
    else if (e.code === "KeyB") toggleSidebar();
    else if (e.code === "Slash") toggleHelp();
    else if (digit) {
      const t = orderedTabs()[Number(digit[1]) - 1];
      if (t) reveal(t);
    } else handled = false;

    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  },
  true,
);

// =====================================================================
// Boot
// =====================================================================

buildPanes();
layoutPanes();
renderEmpty();
renderTopbar();
new ResizeObserver(() => fitVisible()).observe(termsEl);

$<HTMLButtonElement>("#add-group").onclick = () => addGroup();
usageMeterEl.onclick = () => toggleUsage();
$<HTMLButtonElement>("#mem-default").onclick = () => toggleMemDefault();
$<HTMLButtonElement>("#mem-default").oncontextmenu = (e) => {
  e.preventDefault();
  showMemoryMenu(e.clientX, e.clientY + 8);
};
$<HTMLButtonElement>("#palette-btn").onclick = () => openPalette();
$<HTMLButtonElement>("#help-btn").onclick = () => toggleHelp();
$<HTMLButtonElement>("#sidebar-btn").onclick = () => toggleSidebar();
$<HTMLButtonElement>("#win-min").onclick = () => getCurrentWindow().minimize();
$<HTMLButtonElement>("#win-close").onclick = () => getCurrentWindow().close();

listen<AgentEvent>("agent-event", (e) => onAgentEvent(e.payload));
listen<string>("notification-click", (e) => {
  const t = tabById(e.payload);
  if (t) reveal(t);
});

loadGroups()
  .then(restoreSession)
  .then(() => {
    refresh();
    renderEmpty();
  });
setInterval(pollTabs, 5000);
refreshUsage();
setInterval(refreshUsage, 5 * 60_000);
setInterval(() => {
  refresh(); // elapsed times
  if (!usageEl.classList.contains("hidden")) renderUsage();
}, 30_000);
