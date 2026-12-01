import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { invoke, Channel } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import "./styles.css";

// ---------- Types & state ----------

type Kind = "claude" | "codex" | "shell";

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
  groupId: string | null; // null = free tab
  ptyId: number | null;
  term: Terminal;
  fit: FitAddon;
  el: HTMLDivElement;
}

type PtyEvent = { type: "output"; data: string } | { type: "exit" };

const KIND_LABEL: Record<Kind, string> = { claude: "Claude Code", codex: "Codex", shell: "Shell" };

const state = {
  groups: [] as Group[],
  tabs: [] as Tab[],
  activeId: null as string | null,
};

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const treeEl = $<HTMLDivElement>("#tree");
const termsEl = $<HTMLElement>("#terminals");
const emptyEl = $<HTMLDivElement>("#empty");
const menuEl = $<HTMLDivElement>("#menu");

const uid = () =>
  typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Math.random().toString(36).slice(2);

const groupOf = (tab: Tab) => state.groups.find((g) => g.id === tab.groupId) ?? null;
const activeTab = () => state.tabs.find((t) => t.id === state.activeId) ?? null;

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

// ---------- Terminal tabs ----------

const TERM_THEME = {
  background: "#16181d",
  foreground: "#d7dae0",
  cursor: "#78dca0",
  selectionBackground: "#3a4252",
  black: "#1e2127", red: "#e06c75", green: "#98c379", yellow: "#e5c07b",
  blue: "#61afef", magenta: "#c678dd", cyan: "#56b6c2", white: "#d7dae0",
  brightBlack: "#5c6370", brightRed: "#e06c75", brightGreen: "#98c379", brightYellow: "#e5c07b",
  brightBlue: "#61afef", brightMagenta: "#c678dd", brightCyan: "#56b6c2", brightWhite: "#ffffff",
};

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

async function createTab(kind: Kind, groupId: string | null) {
  const group = state.groups.find((g) => g.id === groupId) ?? null;
  const el = document.createElement("div");
  el.className = "term";
  termsEl.appendChild(el);

  const term = new Terminal({
    fontFamily: '"MesloLGM Nerd Font Mono", "MesloLGL Nerd Font Mono", "DejaVu Sans Mono", monospace',
    fontSize: 13,
    cursorBlink: true,
    scrollback: 10000,
    allowProposedApi: true,
    theme: TERM_THEME,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);

  const tab: Tab = {
    id: uid(),
    title: defaultTitle(kind, group ? group.id : null),
    kind,
    groupId: group ? group.id : null,
    ptyId: null,
    term,
    fit,
    el,
  };
  state.tabs.push(tab);
  if (group) group.collapsed = false;

  activate(tab.id);
  term.open(el);
  fit.fit();

  term.onData((data) => {
    if (tab.ptyId !== null) invoke("pty_write", { id: tab.ptyId, data });
  });
  term.onResize(({ cols, rows }) => {
    if (tab.ptyId !== null) invoke("pty_resize", { id: tab.ptyId, cols, rows });
  });

  const channel = new Channel<PtyEvent>();
  channel.onmessage = (ev) => {
    if (ev.type === "output") term.write(b64ToBytes(ev.data));
    else {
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
      onEvent: channel,
    });
  } catch (e) {
    term.write(`\r\n\x1b[31mBaşlatılamadı: ${e}\x1b[0m\r\n`);
  }
  render();
}

function activate(id: string | null) {
  state.activeId = id;
  for (const t of state.tabs) t.el.classList.toggle("active", t.id === id);
  emptyEl.classList.toggle("hidden", state.tabs.length > 0);
  render();
  const tab = activeTab();
  if (tab) {
    requestAnimationFrame(() => {
      tab.fit.fit();
      tab.term.focus();
    });
  }
}

function closeTab(id: string) {
  const idx = orderedTabs().findIndex((t) => t.id === id);
  const tab = state.tabs.find((t) => t.id === id);
  if (!tab) return;
  if (tab.ptyId !== null) invoke("pty_kill", { id: tab.ptyId });
  tab.term.dispose();
  tab.el.remove();
  state.tabs = state.tabs.filter((t) => t.id !== id);
  if (state.activeId === id) {
    const rest = orderedTabs();
    activate(rest.length ? rest[Math.min(idx, rest.length - 1)].id : null);
  } else {
    render();
  }
}

function moveTab(tabId: string, groupId: string | null) {
  const tab = state.tabs.find((t) => t.id === tabId);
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
  const row = h("div", {
    className: "tab-row" + (tab.id === state.activeId ? " active" : ""),
    draggable: true,
    title: groupOf(tab)?.cwd ?? "Serbest sekme (home dizini)",
  });
  row.append(
    h("span", { className: `dot ${tab.ptyId !== null ? "running" : "starting"}` }),
    h("span", { className: `kind kind-${tab.kind}`, textContent: tab.kind === "claude" ? "CC" : tab.kind === "codex" ? "CX" : "$" }),
    h("span", { className: "tab-title", textContent: tab.title }),
  );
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
    showMenu(e.clientX, e.clientY, [
      { label: "Yeniden adlandır", action: () => startRename(row.querySelector(".tab-title") as HTMLElement, tab.title, (v) => (tab.title = v)) },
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
      h("span", { className: "caret", textContent: g.collapsed ? "▶" : "▼" }),
      h("span", { className: "group-name", textContent: g.name }),
      h("span", { className: "count", textContent: tabs.length ? String(tabs.length) : "" }),
      addButton(g.id),
    );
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
        { label: "Yeni Claude Code", action: () => createTab("claude", g.id) },
        { label: "Yeni Codex", action: () => createTab("codex", g.id) },
        { label: "Yeni Shell", action: () => createTab("shell", g.id) },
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

type MenuItem = { label: string; action: () => void; danger?: boolean; hint?: string } | "sep";

function showMenu(x: number, y: number, items: MenuItem[]) {
  menuEl.replaceChildren();
  // Drop leading/trailing/double separators.
  const clean = items.filter((it, i, arr) => it !== "sep" || (i > 0 && i < arr.length - 1 && arr[i - 1] !== "sep"));
  for (const it of clean) {
    if (it === "sep") {
      menuEl.append(h("div", { className: "sep" }));
      continue;
    }
    const b = h("button", { className: "menu-item" + (it.danger ? " danger" : "") }, h("span", { textContent: it.label }));
    if (it.hint) b.append(h("kbd", { textContent: it.hint }));
    b.onclick = () => {
      hideMenu();
      it.action();
    };
    menuEl.append(b);
  }
  menuEl.classList.remove("hidden");
  const r = menuEl.getBoundingClientRect();
  menuEl.style.left = `${Math.min(x, window.innerWidth - r.width - 8)}px`;
  menuEl.style.top = `${Math.min(y, window.innerHeight - r.height - 8)}px`;
  (menuEl.querySelector("button") as HTMLButtonElement | null)?.focus();
}

function hideMenu() {
  if (menuEl.classList.contains("hidden")) return;
  menuEl.classList.add("hidden");
  activeTab()?.term.focus();
}

function showKindMenu(x: number, y: number, groupId: string | null) {
  const where = state.groups.find((g) => g.id === groupId)?.name ?? "Serbest";
  showMenu(x, y, [
    { label: `Claude Code · ${where}`, hint: "1", action: () => createTab("claude", groupId) },
    { label: `Codex · ${where}`, hint: "2", action: () => createTab("codex", groupId) },
    { label: `Shell · ${where}`, hint: "3", action: () => createTab("shell", groupId) },
  ]);
}

document.addEventListener("mousedown", (e) => {
  if (!menuEl.contains(e.target as Node)) hideMenu();
});

// ---------- Keyboard shortcuts ----------
// Captured at window level before xterm sees them. All use Shift so plain
// Ctrl+<key> combos still reach the agents running inside the terminal.

window.addEventListener(
  "keydown",
  (e) => {
    // Number keys inside the "new tab" menu.
    if (!menuEl.classList.contains("hidden")) {
      if (e.key === "Escape") {
        hideMenu();
        e.preventDefault();
        return;
      }
      const items = menuEl.querySelectorAll<HTMLButtonElement>("button.menu-item");
      const n = Number(e.key);
      if (n >= 1 && n <= items.length && items[n - 1].querySelector("kbd")) {
        e.preventDefault();
        items[n - 1].click();
      }
      return;
    }

    const ctrl = e.ctrlKey && !e.altKey && !e.metaKey;
    if (!ctrl) return;
    let handled = true;

    if (e.code === "Tab") cycleTab(e.shiftKey ? -1 : 1);
    else if (e.shiftKey && e.code === "KeyT") {
      const t = activeTab();
      showKindMenu(window.innerWidth / 2 - 110, window.innerHeight / 3, t ? t.groupId : null);
    } else if (e.shiftKey && e.code === "KeyW") {
      const t = activeTab();
      if (t) closeTab(t.id);
    } else if (e.shiftKey && e.code === "KeyG") addGroup();
    else if (e.shiftKey && e.code === "KeyC") {
      const sel = activeTab()?.term.getSelection();
      if (sel) writeText(sel);
    } else if (e.shiftKey && e.code === "KeyV") {
      const t = activeTab();
      if (t) readText().then((txt) => txt && t.term.paste(txt)).catch(() => {});
    } else handled = false;

    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  },
  true,
);

// ---------- Boot ----------

new ResizeObserver(() => activeTab()?.fit.fit()).observe(termsEl);

$<HTMLButtonElement>("#add-group").onclick = () => addGroup();
for (const b of emptyEl.querySelectorAll<HTMLButtonElement>("button[data-kind]")) {
  b.onclick = () => createTab(b.dataset.kind as Kind, null);
}

loadGroups().then(render);
