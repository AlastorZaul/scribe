"use strict";

/*
 * Scribe : éditeur de roman qui tourne entièrement dans le navigateur.
 * Les données restent sur l'appareil (localStorage). La synchronisation
 * avec GitHub viendra s'appuyer sur le même format (voir exportNovel).
 */

const STORAGE_KEY = "scribe.novel.v1";
const SAVE_DELAY_MS = 600;

const $ = (id) => document.getElementById(id);

const els = {
  app: $("app"),
  sidebar: $("sidebar"),
  scrim: $("scrim"),
  toggleSidebar: $("toggle-sidebar"),
  novelTitle: $("novel-title"),
  novelStats: $("novel-stats"),
  chapterList: $("chapter-list"),
  addChapter: $("add-chapter"),
  chapterTitle: $("chapter-title"),
  editor: $("editor"),
  saveState: $("save-state"),
  chapterStats: $("chapter-stats"),
  menuBtn: $("chapter-menu-btn"),
  menu: $("chapter-menu"),
  exportBtn: $("export-btn"),
  importBtn: $("import-btn"),
  importFile: $("import-file"),
};

/* ---------- Données ---------- */

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function newChapter(number) {
  const now = new Date().toISOString();
  return { id: newId(), title: `Chapitre ${number}`, content: "", createdAt: now, updatedAt: now };
}

function newNovel() {
  const now = new Date().toISOString();
  const first = newChapter(1);
  return { version: 1, title: "Mon roman", chapters: [first], currentId: first.id, createdAt: now, updatedAt: now };
}

function isValidNovel(n) {
  return n && typeof n === "object" && Array.isArray(n.chapters) && n.chapters.length > 0 &&
    n.chapters.every((c) => c && typeof c.id === "string" && typeof c.content === "string");
}

function loadNovel() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const n = JSON.parse(raw);
      if (isValidNovel(n)) return n;
    }
  } catch (e) {
    console.error("Lecture impossible, nouveau roman créé.", e);
  }
  return newNovel();
}

let novel = loadNovel();
let saveTimer = null;

function current() {
  return novel.chapters.find((c) => c.id === novel.currentId) || novel.chapters[0];
}

function persist() {
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(novel));
    els.saveState.textContent = "Enregistré";
  } catch (e) {
    console.error(e);
    els.saveState.textContent = "Échec de l'enregistrement";
  }
}

function scheduleSave() {
  novel.updatedAt = new Date().toISOString();
  els.saveState.textContent = "…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, SAVE_DELAY_MS);
}

/* ---------- Comptage ---------- */

function countWords(text) {
  const m = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu);
  return m ? m.length : 0;
}

function fmt(n) {
  return n.toLocaleString("fr-FR");
}

function plural(n, word) {
  return `${fmt(n)} ${word}${n > 1 ? "s" : ""}`;
}

/* ---------- Affichage ---------- */

function renderList() {
  const cur = current();
  els.chapterList.replaceChildren(...novel.chapters.map((c) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.id = c.id;
    if (c.id === cur.id) b.setAttribute("aria-current", "true");
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = c.title || "Sans titre";
    const count = document.createElement("span");
    count.className = "count";
    count.textContent = fmt(countWords(c.content));
    b.append(name, count);
    li.append(b);
    return li;
  }));
}

function renderStats() {
  const cur = current();
  const words = countWords(cur.content);
  const chars = cur.content.length;
  els.chapterStats.textContent = `${plural(words, "mot")} · ${plural(chars, "caractère")}`;
  const total = novel.chapters.reduce((s, c) => s + countWords(c.content), 0);
  els.novelStats.textContent = `${plural(novel.chapters.length, "chapitre")} · ${plural(total, "mot")}`;
  const active = els.chapterList.querySelector('[aria-current="true"] .count');
  if (active) active.textContent = fmt(words);
}

function renderAll() {
  const cur = current();
  els.novelTitle.value = novel.title;
  els.chapterTitle.value = cur.title;
  if (els.editor.value !== cur.content) els.editor.value = cur.content;
  document.title = `${cur.title || "Sans titre"} · ${novel.title || "Scribe"}`;
  renderList();
  renderStats();
}

/* ---------- Actions ---------- */

function openChapter(id) {
  if (saveTimer) persist();
  novel.currentId = id;
  els.editor.value = current().content;
  renderAll();
  persist();
  closeSidebar();
  els.editor.scrollTop = 0;
}

function addChapter() {
  const c = newChapter(novel.chapters.length + 1);
  novel.chapters.push(c);
  openChapter(c.id);
  els.chapterTitle.select();
  els.chapterTitle.focus();
}

function moveChapter(delta) {
  const i = novel.chapters.findIndex((c) => c.id === novel.currentId);
  const j = i + delta;
  if (j < 0 || j >= novel.chapters.length) return;
  [novel.chapters[i], novel.chapters[j]] = [novel.chapters[j], novel.chapters[i]];
  scheduleSave();
  renderList();
}

function deleteChapter() {
  const cur = current();
  const words = countWords(cur.content);
  const msg = words > 0
    ? `Supprimer « ${cur.title} » et ses ${plural(words, "mot")} ? Cette action est définitive.`
    : `Supprimer « ${cur.title} » ?`;
  if (!confirm(msg)) return;
  const i = novel.chapters.indexOf(cur);
  novel.chapters.splice(i, 1);
  if (novel.chapters.length === 0) novel.chapters.push(newChapter(1));
  novel.currentId = novel.chapters[Math.max(0, i - 1)].id;
  els.editor.value = current().content;
  renderAll();
  persist();
}

function slug(s) {
  return (s || "sans-titre").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "sans-titre";
}

function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadChapter() {
  const c = current();
  download(`${slug(c.title)}.txt`, `${c.title}\n\n${c.content}\n`, "text/plain;charset=utf-8");
}

function exportNovel() {
  if (saveTimer) persist();
  const date = new Date().toISOString().slice(0, 10);
  download(`${slug(novel.title)}-${date}.json`, JSON.stringify(novel, null, 2), "application/json");
}

async function importNovel(file) {
  try {
    const n = JSON.parse(await file.text());
    if (!isValidNovel(n)) throw new Error("format");
    const ok = confirm(`Remplacer le roman ouvert par « ${n.title || "Sans titre"} » (${plural(n.chapters.length, "chapitre")}) ? Pensez à exporter l'actuel avant si besoin.`);
    if (!ok) return;
    if (!n.chapters.some((c) => c.id === n.currentId)) n.currentId = n.chapters[0].id;
    novel = n;
    renderAll();
    persist();
  } catch (e) {
    alert("Ce fichier n'est pas une sauvegarde Scribe valide.");
  }
}

/* ---------- Barre latérale (téléphone) ---------- */

function openSidebar() {
  els.app.classList.add("sidebar-open");
  els.scrim.hidden = false;
  els.toggleSidebar.setAttribute("aria-expanded", "true");
}

function closeSidebar() {
  els.app.classList.remove("sidebar-open");
  els.scrim.hidden = true;
  els.toggleSidebar.setAttribute("aria-expanded", "false");
}

/* ---------- Menu du chapitre ---------- */

function openMenu() {
  const i = novel.chapters.findIndex((c) => c.id === novel.currentId);
  els.menu.querySelector('[data-action="up"]').disabled = i <= 0;
  els.menu.querySelector('[data-action="down"]').disabled = i >= novel.chapters.length - 1;
  els.menu.hidden = false;
  els.menuBtn.setAttribute("aria-expanded", "true");
}

function closeMenu() {
  els.menu.hidden = true;
  els.menuBtn.setAttribute("aria-expanded", "false");
}

/* ---------- Événements ---------- */

els.editor.addEventListener("input", () => {
  const c = current();
  c.content = els.editor.value;
  c.updatedAt = new Date().toISOString();
  renderStats();
  scheduleSave();
});

els.chapterTitle.addEventListener("input", () => {
  const c = current();
  c.title = els.chapterTitle.value;
  c.updatedAt = new Date().toISOString();
  const name = els.chapterList.querySelector('[aria-current="true"] .name');
  if (name) name.textContent = c.title || "Sans titre";
  document.title = `${c.title || "Sans titre"} · ${novel.title || "Scribe"}`;
  scheduleSave();
});

els.chapterTitle.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); els.editor.focus(); }
});

els.novelTitle.addEventListener("input", () => {
  novel.title = els.novelTitle.value;
  scheduleSave();
});

els.chapterList.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-id]");
  if (b) openChapter(b.dataset.id);
});

els.addChapter.addEventListener("click", addChapter);
els.toggleSidebar.addEventListener("click", openSidebar);
els.scrim.addEventListener("click", closeSidebar);

els.menuBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  els.menu.hidden ? openMenu() : closeMenu();
});

els.menu.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-action]");
  if (!b || b.disabled) return;
  closeMenu();
  ({ up: () => moveChapter(-1), down: () => moveChapter(1), download: downloadChapter, delete: deleteChapter })[b.dataset.action]();
});

document.addEventListener("click", (e) => {
  if (!els.menu.hidden && !els.menu.contains(e.target)) closeMenu();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { closeMenu(); closeSidebar(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); persist(); }
});

els.exportBtn.addEventListener("click", exportNovel);
els.importBtn.addEventListener("click", () => els.importFile.click());
els.importFile.addEventListener("change", () => {
  const f = els.importFile.files[0];
  els.importFile.value = "";
  if (f) importNovel(f);
});

// Enregistre tout de suite si l'onglet est fermé ou mis en arrière-plan (téléphone).
document.addEventListener("visibilitychange", () => { if (document.hidden && saveTimer) persist(); });
window.addEventListener("pagehide", () => { if (saveTimer) persist(); });

// D'autres onglets ouverts sur le même roman restent à jour.
window.addEventListener("storage", (e) => {
  if (e.key !== STORAGE_KEY || !e.newValue) return;
  try {
    const n = JSON.parse(e.newValue);
    if (isValidNovel(n)) { novel = n; renderAll(); }
  } catch (_) { /* ignoré */ }
});

/* ---------- Démarrage ---------- */

renderAll();
els.saveState.textContent = "Enregistré";

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch((e) => console.warn("Hors ligne indisponible", e));
}
