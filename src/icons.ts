// Small inline SVG icon set (16×16, stroke = currentColor). No icon font, no network.

const P: Record<string, string> = {
  plus: '<path d="M8 3.5v9M3.5 8h9"/>',
  close: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>',
  minimize: '<path d="M4 10.5h8"/>',
  split: '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M8 3v10"/>',
  zoom: '<path d="M6 2.5H2.5V6M10 2.5h3.5V6M6 13.5H2.5V10M10 13.5h3.5V10"/>',
  unzoom: '<path d="M2.5 6H6V2.5M13.5 6H10V2.5M2.5 10H6v3.5M13.5 10H10v3.5"/>',
  closePane: '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M6.2 6.2l3.6 3.6M9.8 6.2L6.2 9.8"/>',
  single: '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/>',
  cols: '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M8 3v10"/>',
  rows: '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M2.5 8h11"/>',
  three: '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M7 3v10M7 8h6.5"/>',
  grid: '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M8 3v10M2.5 8h11"/>',
  command: '<path d="M3.5 5.5l3 2.5-3 2.5M8 11h4.5"/>',
  help: '<circle cx="8" cy="8" r="5.5"/><path d="M6.4 6.4a1.7 1.7 0 1 1 2.3 1.6c-.5.2-.7.5-.7 1v.3M8 11.2v.1"/>',
  sidebar: '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M6 3v10"/>',
  memory: '<path d="M8 2.5l4.5 2.6v5.8L8 13.5l-4.5-2.6V5.1z"/><path d="M8 8v5.5M8 8l4.5-2.9M8 8L3.5 5.1"/>',
  folder: '<path d="M2.5 4.5a1 1 0 0 1 1-1h3l1.5 1.5h4.5a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z"/>',
  chevronRight: '<path d="M6.5 4l4 4-4 4"/>',
  chevronDown: '<path d="M4 6.5l4 4 4-4"/>',
  check: '<path d="M3.5 8.5l3 3 6-7"/>',
  alert: '<path d="M8 4v5M8 11.5v.1"/>',
  gauge: '<path d="M2.8 11.5a5.5 5.5 0 1 1 10.4 0"/><path d="M8 8.5l2.5-2.5"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/>',
  edit: '<path d="M10.5 3l2.5 2.5L6 12.5H3.5V10z"/>',
  trash: '<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>',
  refresh: '<path d="M12.5 8a4.5 4.5 0 1 1-1.3-3.2M12.5 3v2.5H10"/>',
  bell: '<path d="M4 11V7.5a4 4 0 0 1 8 0V11l1 1H3zM6.8 13.5a1.3 1.3 0 0 0 2.4 0"/>',
};

export type IconName = keyof typeof P;

export function icon(name: IconName, cls = ""): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = `ic ${cls}`.trim();
  span.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name]}</svg>`;
  return span;
}
