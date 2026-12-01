import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { invoke, Channel } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import "./styles.css";

// ---------- Types & state ----------

type Kind = "claude" | "codex" | "gemini" | "shell";

/**
 * Agent status shown in the sidebar.
 * idle: nothing happening · running: agent is working · waiting: agent asks a
 * question / needs approval · done: turn finished and not looked at yet.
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
  ptyId: number | null;
  term: Terminal;
  fit: FitAddon;
  el: HTMLDivElement;
  status: Status;
  statusMsg: string;
  lastOutput: number;
}

/** Split layouts. Pane count: single 1, cols/rows 2, three 3, grid 4. */
type Layout = "single" | "cols" | "rows" | "three" | "grid";

type PtyEvent = { type: "output"; data: string } | { type: "exit" };
type AgentEvent = { tab: string; event: string; message: string | null };

const KIND_LABEL: Record<Kind, string> = { claude: "Claude Code", codex: "Codex", gemini: "Gemini", shell: "Shell" };
const KIND_BADGE: Record<Kind, string> = { claude: "CC", codex: "CX", gemini: "GM", shell: "$" };
const KINDS: Kind[] = ["claude", "codex", "gemini", "shell"];
const STATUS_LABEL: Record<Status, string> = { idle: "Boşta", running: "Çalışıyor", waiting: "Girdi bekliyor", done: "Bitti" };

const LAYOUTS: Record<Layout, { panes: number; areas: string; label: string; icon: string }> = {
  single: { panes: 1, areas: `"a"`, label: "Tek", icon: "▢" },
  cols: { panes: 2, areas: `"a b"`, label: "İki dikey", icon: "◫" },
  rows: { panes: 2, areas: `"a" "b"`, label: "İki yatay", icon: "⊟" },
  three: { panes: 3, areas: `"a b" "a c"`, label: "Üçlü", icon: "◧" },
  grid: { panes: 4, areas: `"a b" "c d"`, label: "2×2", icon: "⊞" },
};
const GROW: Record<Layout, Layout> = { single: "cols", cols: "three", rows: "three", three: "grid", grid: "grid" };
const AREA = ["a", "b", "c", "d"];

/** Agents that report status through hooks; others use the output-silence fallback. */
const HOOKED: Kind[] = ["claude"];
const SILENCE_MS = 5000;

const state = {
  groups: [] as Group[],
  tabs: [] as Tab[],
  activeId: null as string | null,
  layout: "single" as Layout,
  panes: [null] as (string | null)[],
  focusedPane: 0,
  split: { col: 0.5, row: 0.5 },
  newTabMemory: true,
  memoryDir: "",
};

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const treeEl = $<HTMLDivElement>("#tree");
const termsEl = $<HTMLElement>("#terminals");
const emptyEl = $<HTMLDivElement>("#empty");
const stashEl = $<HTMLDivElement>("#stash");
const menuEl = $<HTMLDivElement>("#menu");
const usageEl = $<HTMLDivElement>("#usage");
const usageSummaryEl = $<HTMLDivElement>("#usage-summary");
const layoutsEl = $<HTMLDivElement>("#layouts");

const uid = () =>
  typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Math.random().toString(36).slice(2);

const groupOf = (tab: Tab) => state.groups.find((g) => g.id === tab.groupId) ?? null;
const tabById = (id: string | null) => state.tabs.find((t) => t.id === id) ?? null;
const activeTab = () => tabById(state.activeId);
const paneOf = (tabId: string) => state.panes.indexOf(tabId);
const isVisible = (tab: Tab) => paneOf(tab.id) >= 0;

/** Tabs in the order they appear in the sidebar (groups first, then free tabs). */
function orderedTabs(): Tab[] {
  const out: Tab[] = [];
  for (const g of state.groups) out.push(...state.tabs.filter((t) => t.groupId === g.id));
  out.push(...state.tabs.filter((t) => t.groupId === null));
  return out;
}

// ---------- Persistence ----------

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

// ---------- Theme ----------
// All colors live as CSS custom properties in styles.css (:root). The terminal
// palette is read from the same tokens, so a future theme is one token set.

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
  };
  for (const n of names) {
    theme[n] = v(`ansi-${n}`);
    theme[`bright${n[0].toUpperCase()}${n.slice(1)}`] = v(`ansi-bright-${n}`);
  }
  return theme;
}

// ---------- Terminal tabs ----------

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

async function createTab(kind: Kind, groupId: string | null, memory = state.newTabMemory) {
  const group = state.groups.find((g) => g.id === groupId) ?? null;
  const el = document.createElement("div");
  el.className = "term";
  stashEl.appendChild(el);

  const term = new Terminal({
    fontFamily: '"MesloLGM Nerd Font Mono", "MesloLGL Nerd Font Mono", "JetBrains Mono", "DejaVu Sans Mono", monospace',
    fontSize: 13,
    lineHeight: 1.1,
    cursorBlink: true,
    scrollback: 10000,
    allowProposedApi: true,
    theme: termTheme(),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);

  const tab: Tab = {
    id: uid(),
    title: defaultTitle(kind, group ? group.id : null),
    kind,
    memory: kind !== "shell" && memory,
    groupId: group ? group.id : null,
    ptyId: null,
    term,
    fit,
    el,
    status: "idle",
    statusMsg: "",
    lastOutput: 0,
  };
  state.tabs.push(tab);
  if (group) group.collapsed = false;

  term.open(el);
  showInPane(tab.id, state.focusedPane);
  fit.fit();

  term.textarea?.addEventListener("focus", () => {
    const p = paneOf(tab.id);
    if (p >= 0 && p !== state.focusedPane) focusPane(p, false);
  });
  term.onData((data) => {
    if (tab.ptyId !== null) invoke("pty_write", { id: tab.ptyId, data });
    if (tab.status === "done") setStatus(tab, "idle");
    // Agents without hooks: Enter means a new turn started.
    if (tab.kind !== "shell" && !HOOKED.includes(tab.kind) && data.includes("\r")) setStatus(tab, "running");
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
    if (tab.kind !== "shell" && !HOOKED.includes(tab.kind)) setStatus(tab, "waiting", "");
  });

  const channel = new Channel<PtyEvent>();
  channel.onmessage = (ev) => {
    if (ev.type === "output") {
      term.write(b64ToBytes(ev.data));
      tab.lastOutput = Date.now();
    } else {
      // The shell exited (e.g. user typed `exit`): close the tab like a normal terminal.
      tab.ptyId = null;
      closeTab(tab.id);
    }
  };

  try {
    tab.ptyId = await invoke<number>("pty_spawn", {
      kind,
      cwd: group ? group.cwd : null,
      cols: term.cols,
      rows: term.rows,
      tabId: tab.id,
      memory: tab.memory,
      onEvent: channel,
    });
  } catch (e) {
    term.write(`\r\n\x1b[31mBaşlatılamadı: ${e}\x1b[0m\r\n`);
  }
  render();
}

/** Shows a tab: if it is already in a pane, focus that pane; otherwise put it in the focused pane. */
function activate(id: string | null) {
  if (id === null) {
    state.activeId = null;
    render();
    return;
  }
  const p = paneOf(id);
  if (p >= 0) focusPane(p);
  else showInPane(id, state.focusedPane);
}

function closeTab(id: string) {
  const idx = orderedTabs().findIndex((t) => t.id === id);
  const tab = tabById(id);
  if (!tab) return;
  if (tab.ptyId !== null) invoke("pty_kill", { id: tab.ptyId });
  tab.term.dispose();
  tab.el.remove();
  state.tabs = state.tabs.filter((t) => t.id !== id);
  const p = paneOf(id);
  if (p >= 0) {
    state.panes[p] = null;
    // Refill the pane with the next tab that is not on screen.
    const rest = orderedTabs().filter((t) => !isVisible(t));
    const next = rest.length ? rest[Math.min(idx, rest.length - 1)] : null;
    if (next) showInPane(next.id, p, p === state.focusedPane);
    else {
      if (p === state.focusedPane) state.activeId = null;
      layoutPanes();
    }
  }
  render();
}

function moveTab(tabId: string, groupId: string | null) {
  const tab = tabById(tabId);
  if (!tab || tab.groupId === groupId) return;
  tab.groupId = groupId;
  const g = state.groups.find((x) => x.id === groupId);
  if (g && g.collapsed) {
    g.collapsed = false;
    saveGroups();
  }
  render();
}

function cycleTab(dir: 1 | -1) {
  const list = orderedTabs();
  if (!list.length) return;
  const i = list.findIndex((t) => t.id === state.activeId);
  const next = list[(i + dir + list.length) % list.length];
  const g = groupOf(next);
  if (g && g.collapsed) {
    g.collapsed = false;
    saveGroups();
  }
  activate(next.id);
}

// ---------- Split panes ----------

const paneEls: HTMLDivElement[] = [];
const splitV = document.createElement("div");
const splitH = document.createElement("div");

function buildPanes() {
  for (let i = 0; i < 4; i++) {
    const pane = h(
      "div",
      { className: "pane" },
      h("div", { className: "pane-head" }),
      h("div", { className: "pane-body" }),
    );
    pane.style.gridArea = AREA[i];
    pane.addEventListener("mousedown", () => focusPane(i, false));
    pane.ondragover = (e) => {
      if (!e.dataTransfer?.types.includes("application/x-agentry-tab")) return;
      e.preventDefault();
      pane.classList.add("drop-target");
    };
    pane.ondragleave = (e) => {
      if (!pane.contains(e.relatedTarget as Node)) pane.classList.remove("drop-target");
    };
    pane.ondrop = (e) => {
      pane.classList.remove("drop-target");
      const id = e.dataTransfer?.getData("application/x-agentry-tab");
      if (!id) return;
      e.preventDefault();
      showInPane(id, i);
    };
    paneEls.push(pane);
    termsEl.append(pane);
  }
  splitV.className = "splitter v";
  splitH.className = "splitter h";
  termsEl.append(splitV, splitH);
  dragSplitter(splitV, "col");
  dragSplitter(splitH, "row");
}

function dragSplitter(el: HTMLElement, axis: "col" | "row") {
  el.onpointerdown = (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    el.classList.add("dragging");
    const r = termsEl.getBoundingClientRect();
    el.onpointermove = (ev) => {
      const ratio = axis === "col" ? (ev.clientX - r.left - 6) / (r.width - 12) : (ev.clientY - r.top - 6) / (r.height - 12);
      state.split[axis] = Math.min(0.85, Math.max(0.15, ratio));
      layoutPanes();
    };
    el.onpointerup = () => {
      el.onpointermove = null;
      el.classList.remove("dragging");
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
  else render();
}

function focusPane(p: number, focusTerm = true) {
  state.focusedPane = p;
  state.activeId = state.panes[p];
  const tab = activeTab();
  if (tab && tab.status === "done" && document.hasFocus()) setStatus(tab, "idle");
  for (let i = 0; i < paneEls.length; i++) paneEls[i].classList.toggle("focused", i === p && state.panes.length > 1);
  render();
  if (tab && focusTerm) requestAnimationFrame(() => tab.term.focus());
}

function setLayout(layout: Layout) {
  const n = LAYOUTS[layout].panes;
  const shown = state.panes.slice(0, n);
  // Panes that disappear give their tabs back to the stash; new panes get unseen tabs.
  const unseen = orderedTabs().filter((t) => !shown.includes(t.id));
  while (shown.length < n) shown.push(unseen.shift()?.id ?? null);
  state.layout = layout;
  state.panes = shown;
  if (state.focusedPane >= n) state.focusedPane = n - 1;
  layoutPanes();
  focusPane(state.focusedPane);
}

function closePane(p: number) {
  const n = state.panes.length;
  if (n <= 1) return;
  const keep = state.panes.filter((_, i) => i !== p);
  const layout: Layout = n === 4 ? "three" : n === 3 ? "cols" : "single";
  state.layout = layout;
  state.panes = keep;
  state.focusedPane = Math.min(p, keep.length - 1);
  layoutPanes();
  focusPane(state.focusedPane);
}

/** Moves focus to the nearest pane in a direction, by on-screen position. */
function focusNeighbor(dx: number, dy: number) {
  const cur = paneEls[state.focusedPane].getBoundingClientRect();
  const cx = cur.left + cur.width / 2;
  const cy = cur.top + cur.height / 2;
  let best = -1;
  let bestDist = Infinity;
  state.panes.forEach((_, i) => {
    if (i === state.focusedPane) return;
    const r = paneEls[i].getBoundingClientRect();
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

/** Applies the layout to the DOM: grid, tab elements in panes, splitters, headers. */
function layoutPanes() {
  const { col, row } = state.split;
  const L = LAYOUTS[state.layout];
  const twoCols = state.layout !== "single" && state.layout !== "rows";
  const twoRows = state.layout === "rows" || state.layout === "three" || state.layout === "grid";
  termsEl.style.gridTemplateAreas = L.areas;
  termsEl.style.gridTemplateColumns = twoCols ? `calc(${col * 100}% - 3px) calc(${(1 - col) * 100}% - 3px)` : "100%";
  termsEl.style.gridTemplateRows = twoRows ? `calc(${row * 100}% - 3px) calc(${(1 - row) * 100}% - 3px)` : "100%";
  termsEl.classList.toggle("split", L.panes > 1);

  splitV.hidden = !twoCols;
  // Splitters sit in the 6px gaps; the area has 6px padding when split.
  splitV.style.left = `calc(6px + (100% - 12px) * ${col} - 3px)`;
  splitH.hidden = !twoRows;
  splitH.style.top = `calc(6px + (100% - 12px) * ${row} - 3px)`;
  splitH.style.left = state.layout === "three" ? `calc(6px + (100% - 12px) * ${col} + 3px)` : "6px";

  const shown = new Set(state.panes.filter(Boolean));
  for (const t of state.tabs) if (!shown.has(t.id) && t.el.parentElement !== stashEl) stashEl.append(t.el);
  paneEls.forEach((pane, i) => {
    const used = i < L.panes;
    pane.hidden = !used;
    const body = pane.querySelector(".pane-body") as HTMLDivElement;
    const tab = used ? tabById(state.panes[i]) : null;
    if (tab && tab.el.parentElement !== body) body.replaceChildren(tab.el);
    if (!tab) body.replaceChildren(h("div", { className: "pane-empty", textContent: "Boş · soldan bir sekme seç ya da buraya sürükle" }));
    pane.classList.toggle("focused", used && i === state.focusedPane && L.panes > 1);
  });
  emptyEl.classList.toggle("hidden", state.tabs.length > 0);
  renderPaneHeads();
  renderLayoutButtons();
  fitVisible();
}

function fitVisible() {
  requestAnimationFrame(() => {
    for (const id of state.panes) {
      const t = tabById(id);
      if (t && t.el.isConnected && t.el.offsetWidth > 0) t.fit.fit();
    }
  });
}

function renderPaneHeads() {
  paneEls.forEach((pane, i) => {
    const head = pane.querySelector(".pane-head") as HTMLDivElement;
    const tab = tabById(state.panes[i] ?? null);
    head.replaceChildren();
    if (!tab) return;
    const g = groupOf(tab);
    head.append(
      statusDot(tab),
      h("span", { className: `kind kind-${tab.kind}`, textContent: KIND_BADGE[tab.kind] }),
      h("span", { className: "pane-title", textContent: tab.title }),
      h("span", { className: "pane-group", textContent: g ? g.name : "" }),
    );
    const close = h("button", { className: "icon", textContent: "×", title: "Pane'i kapat (Ctrl+Shift+X)" });
    close.onclick = (e) => {
      e.stopPropagation();
      closePane(i);
    };
    head.append(close);
  });
}

function renderLayoutButtons() {
  layoutsEl.replaceChildren();
  for (const [key, L] of Object.entries(LAYOUTS) as [Layout, (typeof LAYOUTS)[Layout]][]) {
    const b = h("button", {
      className: "layout-btn" + (state.layout === key ? " on" : ""),
      textContent: L.icon,
      title: `${L.label} (${L.panes} terminal)`,
    });
    b.onclick = () => setLayout(key);
    layoutsEl.append(b);
  }
}

// ---------- Agent status & notifications ----------

function setStatus(tab: Tab, status: Status, msg?: string) {
  const prev = tab.status;
  tab.status = status;
  if (msg !== undefined) tab.statusMsg = msg;
  if (status === "running") tab.statusMsg = "";
  if (prev === status) return;
  if (status === "waiting" || status === "done") maybeNotify(tab);
  // A finished turn on the tab you are looking at needs no "done" mark.
  if (status === "done" && tab.id === state.activeId && document.hasFocus()) tab.status = "idle";
  render();
  renderPaneHeads();
}

/** Desktop notification unless the user is already looking at that tab. */
function maybeNotify(tab: Tab) {
  const looking = document.hasFocus() && isVisible(tab);
  if (looking) return;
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
  if (tab.kind === "shell") return;
  const waiting = /approv|permission|confirm|allow|onay|izin|input|question|waiting/i.test(text);
  setStatus(tab, waiting ? "waiting" : "done", text.slice(0, 160));
}

function onAgentEvent(ev: AgentEvent) {
  const tab = tabById(ev.tab);
  if (!tab) return;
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

function statusDot(tab: Tab): HTMLElement {
  if (tab.kind === "shell") return h("span", { className: `dot ${tab.ptyId !== null ? "shell" : "starting"}`, title: "Shell" });
  const tip = STATUS_LABEL[tab.status] + (tab.statusMsg ? `: ${tab.statusMsg}` : "");
  return h("span", { className: `dot ${tab.ptyId === null ? "starting" : tab.status}`, title: tip });
}

// ---------- Groups ----------

async function addGroup() {
  const dir = await open({ directory: true, multiple: false, title: "Grup için proje klasörü seç" });
  if (typeof dir !== "string") return;
  const name = dir.replace(/\/+$/, "").split("/").pop() || dir;
  state.groups.push({ id: uid(), name, cwd: dir, collapsed: false });
  saveGroups();
  render();
}

function deleteGroup(id: string) {
  // Tabs of a deleted group become free tabs; nothing is killed.
  for (const t of state.tabs) if (t.groupId === id) t.groupId = null;
  state.groups = state.groups.filter((g) => g.id !== id);
  saveGroups();
  render();
}

// ---------- Sidebar rendering ----------

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { dataset?: Record<string, string> } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { dataset, ...rest } = props;
  Object.assign(el, rest);
  if (dataset) Object.assign(el.dataset, dataset);
  el.append(...children);
  return el;
}

function tabRow(tab: Tab): HTMLElement {
  const pane = paneOf(tab.id);
  const row = h("div", {
    className:
      "tab-row" +
      (tab.id === state.activeId ? " active" : pane >= 0 ? " visible" : "") +
      (tab.status === "waiting" ? " attention" : ""),
    draggable: true,
    title: (groupOf(tab)?.cwd ?? "Serbest sekme (home dizini)") + (tab.statusMsg ? `\n${tab.statusMsg}` : ""),
  });
  row.append(
    statusDot(tab),
    h("span", { className: `kind kind-${tab.kind}`, textContent: KIND_BADGE[tab.kind] }),
    h("span", { className: "tab-title", textContent: tab.title }),
  );
  if (tab.memory) row.append(h("span", { className: "mem-mark", textContent: "◆", title: "Hafızalı" }));
  if (pane >= 0 && state.panes.length > 1) row.append(h("span", { className: "pane-no", textContent: String(pane + 1) }));
  const close = h("button", { className: "icon close", textContent: "×", title: "Kapat (Ctrl+Shift+W)" });
  close.onclick = (e) => {
    e.stopPropagation();
    closeTab(tab.id);
  };
  row.append(close);

  row.onclick = () => activate(tab.id);
  row.ondblclick = () => startRename(row.querySelector(".tab-title") as HTMLElement, tab.title, (v) => (tab.title = v));
  row.oncontextmenu = (e) => {
    e.preventDefault();
    const paneItems: MenuItem[] =
      state.panes.length > 1
        ? state.panes.map((_, i) => ({ label: `Pane ${i + 1}'de göster`, action: () => showInPane(tab.id, i) }))
        : [];
    showMenu(e.clientX, e.clientY, [
      { label: "Yeniden adlandır", action: () => startRename(row.querySelector(".tab-title") as HTMLElement, tab.title, (v) => (tab.title = v)) },
      "sep",
      ...paneItems,
      "sep",
      ...state.groups
        .filter((g) => g.id !== tab.groupId)
        .map((g) => ({ label: `→ ${g.name}`, action: () => moveTab(tab.id, g.id) })),
      ...(tab.groupId !== null ? [{ label: "→ Serbest", action: () => moveTab(tab.id, null) }] : []),
      "sep",
      { label: "Kapat", action: () => closeTab(tab.id), danger: true },
    ]);
  };
  row.ondragstart = (e) => {
    e.dataTransfer?.setData("text/plain", tab.id);
    e.dataTransfer?.setData("application/x-agentry-tab", tab.id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    row.classList.add("dragging");
  };
  row.ondragend = () => row.classList.remove("dragging");
  return row;
}

function makeDropZone(el: HTMLElement, groupId: string | null) {
  el.ondragover = (e) => {
    e.preventDefault();
    el.classList.add("drop-target");
  };
  el.ondragleave = (e) => {
    if (!el.contains(e.relatedTarget as Node)) el.classList.remove("drop-target");
  };
  el.ondrop = (e) => {
    e.preventDefault();
    el.classList.remove("drop-target");
    const id = e.dataTransfer?.getData("text/plain");
    if (id) moveTab(id, groupId);
  };
}

function addButton(groupId: string | null): HTMLButtonElement {
  const btn = h("button", { className: "icon add", textContent: "+", title: "Yeni sekme" });
  btn.onclick = (e) => {
    e.stopPropagation();
    const r = btn.getBoundingClientRect();
    showKindMenu(r.left, r.bottom + 4, groupId);
  };
  return btn;
}

function render() {
  treeEl.replaceChildren();

  for (const g of state.groups) {
    const tabs = state.tabs.filter((t) => t.groupId === g.id);
    const section = h("div", { className: "group" });
    const header = h(
      "div",
      { className: "group-header", title: g.cwd },
      h("span", { className: "caret", textContent: g.collapsed ? "▸" : "▾" }),
      h("span", { className: "group-name", textContent: g.name }),
      h("span", { className: "count", textContent: tabs.length ? String(tabs.length) : "" }),
      addButton(g.id),
    );
    // A collapsed group still shows that something inside needs attention.
    if (g.collapsed && tabs.some((t) => t.status === "waiting")) header.classList.add("attention");
    header.onclick = () => {
      g.collapsed = !g.collapsed;
      saveGroups();
      render();
    };
    header.ondblclick = (e) => {
      e.stopPropagation();
      startRename(header.querySelector(".group-name") as HTMLElement, g.name, (v) => {
        g.name = v;
        saveGroups();
      });
    };
    header.oncontextmenu = (e) => {
      e.preventDefault();
      showMenu(e.clientX, e.clientY, [
        ...KINDS.map((k) => ({ label: `Yeni ${KIND_LABEL[k]}`, action: () => createTab(k, g.id) })),
        "sep",
        {
          label: "Yeniden adlandır",
          action: () =>
            startRename(header.querySelector(".group-name") as HTMLElement, g.name, (v) => {
              g.name = v;
              saveGroups();
            }),
        },
        { label: "Grubu sil (sekmeler serbest kalır)", action: () => deleteGroup(g.id), danger: true },
      ]);
    };
    section.append(header);
    if (!g.collapsed) {
      if (!tabs.length) section.append(h("div", { className: "hint", textContent: "Sekme yok, + ile aç" }));
      for (const t of tabs) section.append(tabRow(t));
    }
    makeDropZone(section, g.id);
    treeEl.append(section);
  }

  const free = state.tabs.filter((t) => t.groupId === null);
  const freeSection = h("div", { className: "group free" });
  freeSection.append(
    h(
      "div",
      { className: "group-header static" },
      h("span", { className: "group-name", textContent: "Serbest" }),
      h("span", { className: "count", textContent: free.length ? String(free.length) : "" }),
      addButton(null),
    ),
  );
  for (const t of free) freeSection.append(tabRow(t));
  makeDropZone(freeSection, null);
  treeEl.append(freeSection);
}

function startRename(el: HTMLElement, current: string, commit: (v: string) => void) {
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
    render();
    renderPaneHeads();
    activeTab()?.term.focus();
  };
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Enter") finish(true);
    if (e.key === "Escape") finish(false);
  };
  input.onblur = () => finish(true);
  input.onclick = (e) => e.stopPropagation();
}

// ---------- Popup menus ----------

type MenuItem =
  | { label: string; action: () => void; danger?: boolean; hint?: string; keep?: boolean; checked?: boolean }
  | "sep";

let lastMenu: { x: number; y: number; items: () => MenuItem[] } | null = null;

function showMenu(x: number, y: number, items: MenuItem[] | (() => MenuItem[])) {
  const build = typeof items === "function" ? items : () => items;
  lastMenu = { x, y, items: build };
  menuEl.replaceChildren();
  // Drop leading/trailing/double separators.
  const clean = build().filter((it, i, arr) => it !== "sep" || (i > 0 && i < arr.length - 1 && arr[i - 1] !== "sep"));
  for (const it of clean) {
    if (it === "sep") {
      menuEl.append(h("div", { className: "sep" }));
      continue;
    }
    const b = h(
      "button",
      { className: "menu-item" + (it.danger ? " danger" : "") },
      h("span", { textContent: (it.checked === undefined ? "" : it.checked ? "◆ " : "◇ ") + it.label }),
    );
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
  (menuEl.querySelector("button") as HTMLButtonElement | null)?.focus();
}

function hideMenu() {
  if (menuEl.classList.contains("hidden")) return;
  menuEl.classList.add("hidden");
  lastMenu = null;
  activeTab()?.term.focus();
}

function showKindMenu(x: number, y: number, groupId: string | null) {
  const where = state.groups.find((g) => g.id === groupId)?.name ?? "Serbest";
  showMenu(x, y, () => [
    ...KINDS.map((k, i) => ({ label: `${KIND_LABEL[k]} · ${where}`, hint: String(i + 1), action: () => createTab(k, groupId) })),
    "sep",
    {
      label: "Ortak hafızayla başlat",
      hint: "M",
      checked: state.newTabMemory,
      keep: true,
      action: () => (state.newTabMemory = !state.newTabMemory),
    },
  ]);
}

document.addEventListener("mousedown", (e) => {
  if (!menuEl.contains(e.target as Node)) hideMenu();
  if (!usageEl.contains(e.target as Node) && e.target !== $("#usage-btn")) usageEl.classList.add("hidden");
});

// ---------- Shared memory ----------

async function showMemoryMenu() {
  try {
    state.memoryDir = await invoke<string>("get_memory_dir");
  } catch {
    /* keep last */
  }
  const r = $<HTMLButtonElement>("#memory-btn").getBoundingClientRect();
  showMenu(r.left, r.top - 8, [
    { label: state.memoryDir || "(bilinmiyor)", action: () => writeText(state.memoryDir), hint: "C" },
    "sep",
    {
      label: "Klasörü değiştir…",
      action: async () => {
        const dir = await open({ directory: true, multiple: false, title: "Ortak hafıza klasörü" });
        if (typeof dir === "string") state.memoryDir = await invoke<string>("set_memory_dir", { dir });
      },
    },
    { label: "Varsayılana dön", action: async () => (state.memoryDir = await invoke<string>("set_memory_dir", { dir: "" })) },
    "sep",
    {
      label: "Yeni sekmeler hafızalı açılsın",
      checked: state.newTabMemory,
      keep: true,
      action: () => (state.newTabMemory = !state.newTabMemory),
    },
  ]);
}

// ---------- Usage menu ----------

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
}

const level = (p: number) => (p >= 90 ? "crit" : p >= 70 ? "warn" : "ok");
const badgeFor = (id: string) => KIND_BADGE[(id === "gemini" ? "gemini" : id) as Kind] ?? "?";

function renderUsage() {
  // Compact line under the tools: the most-used window per provider.
  usageSummaryEl.replaceChildren(
    ...usage
      .filter((p) => p.windows.length)
      .map((p) => {
        const top = p.windows.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a));
        return h("span", {
          className: `usage-chip ${level(top.usedPercent)}`,
          textContent: `${badgeFor(p.id)} %${Math.round(top.usedPercent)}`,
          title: `${p.name} · ${top.label}: %${Math.round(top.usedPercent)} kullanıldı`,
        });
      }),
  );

  usageEl.replaceChildren();
  const again = h("button", { className: "icon", textContent: "↻", title: "Yenile" });
  again.onclick = () => refreshUsage();
  usageEl.append(
    h(
      "div",
      { className: "usage-head" },
      h("span", { textContent: "Kullanım limitleri" }),
      h("span", {
        className: "muted small",
        textContent: usageLoading
          ? "yenileniyor…"
          : usageAt
            ? new Date(usageAt).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })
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
        h("span", { className: "muted small", textContent: p.plan ?? "" }),
      ),
    );
    if (p.error) box.append(h("div", { className: "muted small usage-error", textContent: p.error }));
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
          h("span", { className: "usage-pct", textContent: `%${Math.round(pct)}` }),
          h("span", { className: "muted small usage-reset", textContent: w.resetsAt ? `↺ ${fmtReset(w.resetsAt)}` : "" }),
        ),
      );
    }
    usageEl.append(box);
  }
}

function toggleUsage() {
  const hidden = usageEl.classList.toggle("hidden");
  if (hidden) return;
  const r = $<HTMLButtonElement>("#usage-btn").getBoundingClientRect();
  usageEl.style.left = "8px";
  usageEl.style.bottom = `${window.innerHeight - r.top + 6}px`;
  if (Date.now() - usageAt > 60_000) refreshUsage();
  else renderUsage();
}

// ---------- Keyboard shortcuts ----------
// Captured at window level before xterm sees them. All use Shift so plain
// Ctrl+<key> combos still reach the agents running inside the terminal.

window.addEventListener(
  "keydown",
  (e) => {
    // Number / letter keys inside popup menus.
    if (!menuEl.classList.contains("hidden")) {
      if (e.key === "Escape") {
        hideMenu();
        e.preventDefault();
        return;
      }
      const items = [...menuEl.querySelectorAll<HTMLButtonElement>("button.menu-item")];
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

    const ctrl = e.ctrlKey && !e.altKey && !e.metaKey;
    if (!ctrl) return;
    let handled = true;

    if (e.code === "Tab") cycleTab(e.shiftKey ? -1 : 1);
    else if (!e.shiftKey) handled = false;
    else if (e.code === "KeyT") {
      const t = activeTab();
      showKindMenu(window.innerWidth / 2 - 110, window.innerHeight / 3, t ? t.groupId : null);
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
    else if (e.code === "ArrowLeft") focusNeighbor(-1, 0);
    else if (e.code === "ArrowRight") focusNeighbor(1, 0);
    else if (e.code === "ArrowUp") focusNeighbor(0, -1);
    else if (e.code === "ArrowDown") focusNeighbor(0, 1);
    else if (e.code === "KeyU") toggleUsage();
    else handled = false;

    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  },
  true,
);

// ---------- Boot ----------

buildPanes();
layoutPanes();
new ResizeObserver(() => fitVisible()).observe(termsEl);

$<HTMLButtonElement>("#add-group").onclick = () => addGroup();
$<HTMLButtonElement>("#usage-btn").onclick = () => toggleUsage();
$<HTMLButtonElement>("#memory-btn").onclick = () => showMemoryMenu();
for (const b of emptyEl.querySelectorAll<HTMLButtonElement>("button[data-kind]")) {
  b.onclick = () => createTab(b.dataset.kind as Kind, null);
}

listen<AgentEvent>("agent-event", (e) => onAgentEvent(e.payload));
listen<string>("notification-click", (e) => {
  const t = tabById(e.payload);
  if (!t) return;
  const g = groupOf(t);
  if (g && g.collapsed) {
    g.collapsed = false;
    saveGroups();
  }
  activate(t.id);
});

loadGroups().then(render);
refreshUsage();
setInterval(refreshUsage, 5 * 60_000);
setInterval(() => {
  if (!usageEl.classList.contains("hidden")) renderUsage();
}, 30_000);
