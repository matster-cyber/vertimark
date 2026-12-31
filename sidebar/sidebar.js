import { createSvgIcon } from "../shared/icons.js";
import {
  getSettings,
  saveSettings,
  getLocalCollections,
  loadActiveBookmarks,
  subscribeToChanges,
  applyAppearance,
} from "../shared/bookmarks-service.js";
import { countTreeStats } from "../shared/importer.js";
import { VerticalMenuController } from "../shared/menu-renderer.js";

const api = typeof browser !== "undefined" ? browser : typeof chrome !== "undefined" ? chrome : null;

const sourceSelect = document.getElementById("sourceSelect");
const modeDrillBtn = document.getElementById("modeDrillBtn");
const modeTreeBtn = document.getElementById("modeTreeBtn");
const openOptionsBtn = document.getElementById("openOptionsBtn");
const searchIconHost = document.getElementById("searchIconHost");
const searchInput = document.getElementById("searchInput");
const searchClearBtn = document.getElementById("searchClearBtn");
const menuStage = document.getElementById("menuStage");
const statusText = document.getElementById("statusText");
const importBtn = document.getElementById("importBtn");

modeDrillBtn.appendChild(createSvgIcon("drilldown", "vm-icon"));
modeTreeBtn.appendChild(createSvgIcon("tree", "vm-icon"));
openOptionsBtn.appendChild(createSvgIcon("settings", "vm-icon"));
searchIconHost.appendChild(createSvgIcon("search", "vm-icon"));
searchClearBtn.appendChild(createSvgIcon("close", "vm-icon"));
importBtn.appendChild(createSvgIcon("import", "vm-icon"));
importBtn.appendChild(document.createTextNode("Import / Export"));

let settings = null;
let menu = null;

function updateModeButtons(activeMode) {
  modeDrillBtn.classList.toggle("is-active", activeMode === "drilldown");
  modeTreeBtn.classList.toggle("is-active", activeMode === "tree");
}

async function populateSources() {
  const collections = await getLocalCollections();
  sourceSelect.innerHTML = "";

  const browserOpt = document.createElement("option");
  browserOpt.value = "browser";
  browserOpt.textContent = "Browser Bookmarks";
  sourceSelect.appendChild(browserOpt);

  for (const col of collections) {
    const opt = document.createElement("option");
    opt.value = `collection:${col.id}`;
    opt.textContent = `${col.title} (Local)`;
    sourceSelect.appendChild(opt);
  }

  const validValues = new Set(Array.from(sourceSelect.options).map((o) => o.value));
  sourceSelect.value = validValues.has(settings.activeSource) ? settings.activeSource : "browser";
}

async function refresh() {
  settings = await getSettings();
  applyAppearance(settings);
  await populateSources();

  const active = await loadActiveBookmarks(settings);
  const stats = countTreeStats(active.items);
  statusText.textContent = `${stats.bookmarks} bookmarks · ${stats.folders} folders`;

  menu.setSettings(settings);
  menu.setMode(settings.sidebarMode || "drilldown");
  updateModeButtons(menu.mode);
  menu.setData(active.items, active);
}

async function setSidebarMode(mode) {
  settings = await saveSettings({ sidebarMode: mode });
  menu.setMode(mode);
  updateModeButtons(mode);
}

async function init() {
  settings = await getSettings();
  applyAppearance(settings);

  menu = new VerticalMenuController({
    stageEl: menuStage,
    surface: "sidebar",
    mode: settings.sidebarMode || "drilldown",
    settings,
    onDataMutated: () => refresh(),
  });
  await menu.init();
  await refresh();

  sourceSelect.addEventListener("change", async () => {
    settings = await saveSettings({ activeSource: sourceSelect.value });
    await refresh();
  });

  modeDrillBtn.addEventListener("click", () => setSidebarMode("drilldown"));
  modeTreeBtn.addEventListener("click", () => setSidebarMode("tree"));

  const openOptions = () => {
    if (api?.runtime?.openOptionsPage) {
      api.runtime.openOptionsPage();
    } else {
      window.open("../options/options.html", "_blank");
    }
  };
  openOptionsBtn.addEventListener("click", openOptions);
  importBtn.addEventListener("click", openOptions);

  searchInput.addEventListener("input", () => {
    const val = searchInput.value;
    searchClearBtn.classList.toggle("is-visible", val.length > 0);
    menu.setSearchQuery(val);
  });

  searchClearBtn.addEventListener("click", () => {
    searchInput.value = "";
    searchClearBtn.classList.remove("is-visible");
    menu.setSearchQuery("");
    searchInput.focus();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && document.activeElement !== searchInput) {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    } else if (e.key === "Escape" && document.activeElement === searchInput && searchInput.value) {
      e.preventDefault();
      searchInput.value = "";
      searchClearBtn.classList.remove("is-visible");
      menu.setSearchQuery("");
    }
  });

  subscribeToChanges(() => refresh());
}

init();
