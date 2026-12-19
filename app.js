"use strict";

/*
 * Scribe : éditeur de roman qui tourne entièrement dans le navigateur.
 * Le roman est enregistré sur l'appareil (localStorage) et, si la
 * synchronisation est activée, dans un dépôt GitHub privé (voir sync.js).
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
  syncBtn: $("sync-btn"),
  syncStatus: $("sync-status"),
  syncDialog: $("sync-dialog"),
  syncForm: $("sync-form"),
  syncError: $("sync-error"),
  syncSave: $("sync-save"),
  syncDisconnect: $("sync-disconnect"),
  historyBtn: $("history-btn"),
  historyDialog: $("history-dialog"),
  versionList: $("version-list"),
  versionDetail: $("version-detail"),
};

/* ---------- Données ---------- */

const nowIso = () => new Date().toISOString();

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function newChapter(number) {
  const now = nowIso();
  return { id: newId(), title: `Chapitre ${number}`, content: "", createdAt: now, updatedAt: now };
}

function newNovel() {
  const now = nowIso();
  const first = newChapter(1);
  return { version: 1, title: "Mon roman", chapters: [first], currentId: first.id, deleted: [], createdAt: now, updatedAt: now };
}

function isValidNovel(n) {
  return n && typeof n === "object" && Array.isArray(n.chapters) && n.chapters.length > 0 &&
    n.chapters.every((c) => c && typeof c.id === "string" && typeof c.content === "string");
}

function isEmptyNovel(n) {
  return n.chapters.every((c) => !c.content.trim());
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
  els.saveState.textContent = "…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, SAVE_DELAY_MS);
}

/** À appeler après toute modification du roman lui-même. */
function changed() {
  novel.updatedAt = nowIso();
  scheduleSave();
  sync.markChanged();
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

function formatDate(iso) {
  return new Date(iso).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });
}

function formatTime(iso) {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : formatDate(iso);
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

function setEditorText(text) {
  if (els.editor.value === text) return;
  // Garde la position du curseur quand le texte change pendant qu'on écrit.
  const { selectionStart, selectionEnd } = els.editor;
  const focused = document.activeElement === els.editor;
  els.editor.value = text;
  if (focused) els.editor.setSelectionRange(Math.min(selectionStart, text.length), Math.min(selectionEnd, text.length));
}

function renderAll() {
  const cur = current();
  novel.currentId = cur.id;
  if (document.activeElement !== els.novelTitle) els.novelTitle.value = novel.title;
  if (document.activeElement !== els.chapterTitle) els.chapterTitle.value = cur.title;
  setEditorText(cur.content);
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
  novel.orderUpdatedAt = nowIso();
  changed();
  openChapter(c.id);
  els.chapterTitle.select();
  els.chapterTitle.focus();
}

function moveChapter(delta) {
  const i = novel.chapters.findIndex((c) => c.id === novel.currentId);
  const j = i + delta;
  if (j < 0 || j >= novel.chapters.length) return;
  [novel.chapters[i], novel.chapters[j]] = [novel.chapters[j], novel.chapters[i]];
  novel.orderUpdatedAt = nowIso();
  changed();
  renderList();
}

function deleteChapter() {
  const cur = current();
  const words = countWords(cur.content);
  const where = sync.configured() ? " Il restera consultable dans l'historique." : " Cette action est définitive.";
  const msg = words > 0
    ? `Supprimer « ${cur.title} » et ses ${plural(words, "mot")} ?${where}`
    : `Supprimer « ${cur.title} » ?`;
  if (!confirm(msg)) return;
  const i = novel.chapters.indexOf(cur);
  novel.chapters.splice(i, 1);
  novel.deleted = [...(novel.deleted || []).filter((t) => t.id !== cur.id), { id: cur.id, at: nowIso() }];
  if (novel.chapters.length === 0) novel.chapters.push(newChapter(1));
  novel.currentId = novel.chapters[Math.max(0, i - 1)].id;
  novel.orderUpdatedAt = nowIso();
  els.editor.value = current().content;
  renderAll();
  changed();
}

/**
 * Remplace tout le roman (import, restauration d'une version).
 * Les dates sont remises à maintenant pour que cette version l'emporte
 * à la prochaine synchronisation, et les chapitres absents sont marqués supprimés.
 */
function replaceNovel(n) {
  const now = nowIso();
  const keep = new Set(n.chapters.map((c) => c.id));
  const gone = novel.chapters.filter((c) => !keep.has(c.id)).map((c) => ({ id: c.id, at: now }));
  const next = {
    ...n,
    chapters: n.chapters.map((c) => ({ ...c, updatedAt: now })),
    deleted: [...(novel.deleted || []).filter((t) => !keep.has(t.id) && !gone.some((g) => g.id === t.id)), ...gone],
    titleUpdatedAt: now,
    orderUpdatedAt: now,
  };
  next.currentId = keep.has(novel.currentId) ? novel.currentId : next.chapters[0].id;
  novel = next;
  els.editor.value = current().content;
  renderAll();
  changed();
  persist();
}

function restoreChapter(old) {
  const now = nowIso();
  const existing = novel.chapters.find((c) => c.id === old.id);
  if (existing) {
    existing.title = old.title;
    existing.content = old.content;
    existing.updatedAt = now;
  } else {
    novel.chapters.push({ ...old, updatedAt: now });
    novel.deleted = (novel.deleted || []).filter((t) => t.id !== old.id);
    novel.orderUpdatedAt = now;
  }
  novel.currentId = old.id;
  els.editor.value = current().content;
  renderAll();
  changed();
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
    replaceNovel(n);
  } catch (e) {
    alert("Ce fichier n'est pas une sauvegarde Scribe valide.");
  }
}

/* ---------- Synchronisation ---------- */

const sync = createSync({
  getNovel: () => novel,
  setNovel: (n) => {
    novel = { ...n, deleted: n.deleted || [] };
    renderAll();
    persist();
  },
  isEmpty: isEmptyNovel,
  onStatus: renderSyncStatus,
});

function renderSyncStatus({ state, detail, lastSyncAt, configured }) {
  const labels = {
    off: "Synchronisation désactivée",
    pending: "Modifications à envoyer",
    syncing: "Synchronisation…",
    ok: lastSyncAt ? `Synchronisé à ${formatTime(lastSyncAt)}` : "Synchronisé",
    offline: "Hors ligne, envoi plus tard",
    error: "Erreur de synchronisation (cliquer pour le détail)",
  };
  els.syncStatus.textContent = labels[state] || "";
  els.syncStatus.dataset.state = state;
  els.syncStatus.title = detail || (configured ? "Cliquer pour synchroniser maintenant" : "Configurer la synchronisation");
}

function openSyncDialog(errorText) {
  const s = sync.settings();
  const f = els.syncForm.elements;
  f.repo.value = s.repo;
  f.branch.value = s.branch;
  f.path.value = s.path === "roman.json" ? "" : s.path;
  f.token.value = "";
  f.token.placeholder = s.hasToken ? "Jeton déjà enregistré (laisser vide pour le garder)" : "github_pat_…";
  f.token.required = !s.hasToken;
  els.syncDisconnect.hidden = !s.hasToken;
  els.syncError.textContent = typeof errorText === "string" ? errorText : "";
  closeSidebar();
  els.syncDialog.showModal();
}

async function saveSyncSettings() {
  const f = els.syncForm.elements;
  if (!els.syncForm.reportValidity()) return;
  els.syncError.textContent = "";
  els.syncSave.disabled = true;
  try {
    const token = f.token.value || JSON.parse(localStorage.getItem(SYNC_KEY) || "{}").token || "";
    if (!token) throw new Error("Collez votre jeton d'accès.");
    const info = await sync.configure({ token, repo: f.repo.value, branch: f.branch.value, path: f.path.value });
    if (!info.private && !confirm("Ce dépôt est public : tout le monde pourra lire votre roman. Continuer quand même ?")) {
      sync.disconnect();
      return;
    }
    await sync.sync();
    if (sync.lastError()) { els.syncError.textContent = sync.lastError(); return; }
    els.syncDialog.close();
  } catch (e) {
    els.syncError.textContent = e.status !== undefined ? explainError(e) : e.message;
  } finally {
    els.syncSave.disabled = false;
  }
}

/* ---------- Historique ---------- */

async function openHistory() {
  closeSidebar();
  if (!sync.configured()) { openSyncDialog(); return; }
  els.versionDetail.innerHTML = '<p class="hint">Choisissez une version.</p>';
  els.versionList.innerHTML = '<li class="hint">Chargement…</li>';
  els.historyDialog.showModal();
  try {
    await sync.sync();
    const versions = await sync.versions();
    if (!versions.length) { els.versionList.innerHTML = '<li class="hint">Aucune version pour l\'instant.</li>'; return; }
    els.versionList.replaceChildren(...versions.map((v) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.sha = v.sha;
      const d = document.createElement("strong");
      d.textContent = formatDate(v.date);
      const m = document.createElement("span");
      m.textContent = (v.message.match(/\((.+)\)$/) || [])[1] || v.message.split("\n")[0];
      b.append(d, m);
      li.append(b);
      return li;
    }));
  } catch (e) {
    els.versionList.innerHTML = "";
    const li = document.createElement("li");
    li.className = "form-error";
    li.textContent = `Impossible de charger l'historique : ${e.message}`;
    els.versionList.append(li);
  }
}

function wordDiffLabel(oldText, newText) {
  const d = countWords(newText) - countWords(oldText);
  if (oldText === newText) return "identique à aujourd'hui";
  if (d === 0) return "modifié depuis";
  return d > 0 ? `${plural(d, "mot")} ajoutés depuis` : `${plural(-d, "mot")} retirés depuis`;
}

async function showVersion(sha, button) {
  els.versionList.querySelectorAll("[aria-current]").forEach((b) => b.removeAttribute("aria-current"));
  button.setAttribute("aria-current", "true");
  els.versionDetail.innerHTML = '<p class="hint">Chargement…</p>';
  try {
    const v = await sync.readVersion(sha);
    if (!v || !isValidNovel(v.novel)) throw new Error("version illisible");
    const old = v.novel;
    const box = document.createDocumentFragment();

    const head = document.createElement("div");
    head.className = "version-head";
    const total = old.chapters.reduce((s, c) => s + countWords(c.content), 0);
    const p = document.createElement("p");
    p.textContent = `« ${old.title} » : ${plural(old.chapters.length, "chapitre")}, ${plural(total, "mot")}.`;
    const all = document.createElement("button");
    all.type = "button";
    all.className = "btn";
    all.textContent = "Restaurer tout le roman";
    all.addEventListener("click", () => {
      if (!confirm("Revenir à cette version pour tout le roman ? La version actuelle restera dans l'historique.")) return;
      replaceNovel(old);
      els.historyDialog.close();
    });
    head.append(p, all);
    box.append(head);

    const list = document.createElement("ul");
    list.className = "version-chapters";
    for (const c of old.chapters) {
      const now = novel.chapters.find((x) => x.id === c.id);
      const li = document.createElement("li");
      const det = document.createElement("details");
      const sum = document.createElement("summary");
      const name = document.createElement("span");
      name.textContent = c.title || "Sans titre";
      const info = document.createElement("small");
      info.textContent = `${plural(countWords(c.content), "mot")} · ${now ? wordDiffLabel(c.content, now.content) : "supprimé depuis"}`;
      sum.append(name, info);
      const text = document.createElement("div");
      text.className = "version-text";
      text.textContent = c.content || "(vide)";
      const restore = document.createElement("button");
      restore.type = "button";
      restore.className = "btn";
      restore.textContent = now ? "Restaurer ce chapitre" : "Récupérer ce chapitre";
      restore.disabled = !!now && now.content === c.content && now.title === c.title;
      restore.addEventListener("click", () => {
        if (now && !confirm(`Remplacer le texte actuel de « ${now.title} » par cette version ?`)) return;
        restoreChapter(c);
        els.historyDialog.close();
      });
      det.append(sum, text, restore);
      li.append(det);
      list.append(li);
    }
    box.append(list);
    els.versionDetail.replaceChildren(box);
  } catch (e) {
    els.versionDetail.innerHTML = "";
    const p = document.createElement("p");
    p.className = "form-error";
    p.textContent = `Impossible d'ouvrir cette version : ${e.message}`;
    els.versionDetail.append(p);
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
  c.updatedAt = nowIso();
  renderStats();
  changed();
});

els.chapterTitle.addEventListener("input", () => {
  const c = current();
  c.title = els.chapterTitle.value;
  c.updatedAt = nowIso();
  const name = els.chapterList.querySelector('[aria-current="true"] .name');
  if (name) name.textContent = c.title || "Sans titre";
  document.title = `${c.title || "Sans titre"} · ${novel.title || "Scribe"}`;
  changed();
});

els.chapterTitle.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); els.editor.focus(); }
});

els.novelTitle.addEventListener("input", () => {
  novel.title = els.novelTitle.value;
  novel.titleUpdatedAt = nowIso();
  changed();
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
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); persist(); sync.sync(); }
});

els.exportBtn.addEventListener("click", exportNovel);
els.importBtn.addEventListener("click", () => els.importFile.click());
els.importFile.addEventListener("change", () => {
  const f = els.importFile.files[0];
  els.importFile.value = "";
  if (f) importNovel(f);
});

els.syncBtn.addEventListener("click", () => openSyncDialog(sync.lastError()));
els.syncStatus.addEventListener("click", () => {
  if (sync.lastError()) openSyncDialog(sync.lastError());
  else if (sync.configured()) sync.sync();
  else openSyncDialog();
});
els.syncSave.addEventListener("click", saveSyncSettings);
els.syncForm.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); saveSyncSettings(); }
});
els.syncDisconnect.addEventListener("click", () => {
  if (!confirm("Déconnecter cet appareil de GitHub ? Le roman reste sur l'appareil et dans le dépôt.")) return;
  sync.disconnect();
  els.syncDialog.close();
});

els.historyBtn.addEventListener("click", openHistory);
els.historyDialog.querySelector("[data-close]").addEventListener("click", () => els.historyDialog.close());
els.versionList.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-sha]");
  if (b) showVersion(b.dataset.sha, b);
});

// En quittant l'appli ou en la mettant en arrière-plan (téléphone) : on enregistre et on envoie.
// En y revenant : on récupère ce qui a été écrit sur un autre appareil.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (saveTimer) persist();
    sync.flush();
  } else if (sync.configured()) {
    sync.sync();
  }
});
window.addEventListener("pagehide", () => { if (saveTimer) persist(); });
window.addEventListener("online", () => sync.flush());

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
sync.refreshStatus();
if (sync.configured()) sync.sync();

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch((e) => console.warn("Hors ligne indisponible", e));
}
