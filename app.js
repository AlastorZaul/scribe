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
  goalBtn: $("goal-btn"),
  goalLabel: $("goal-label"),
  goalFill: $("goal-fill"),
  goalDialog: $("goal-dialog"),
  goalForm: $("goal-form"),
  goalSave: $("goal-save"),
  tabChapters: $("tab-chapters"),
  tabNotes: $("tab-notes"),
  panelChapters: $("panel-chapters"),
  panelNotes: $("panel-notes"),
  noteList: $("note-list"),
  addNote: $("add-note"),
  noteDialog: $("note-dialog"),
  noteForm: $("note-form"),
  noteSave: $("note-save"),
  noteDelete: $("note-delete"),
  assistantBtn: $("assistant-btn"),
  noteExtract: $("note-extract"),
  gptDialog: $("gpt-dialog"),
  gptSearch: $("gpt-search"),
  gptAll: $("gpt-all"),
  gptList: $("gpt-list"),
  gptCount: $("gpt-count"),
  gptImport: $("gpt-import"),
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
  return { version: 1, title: "Mon roman", chapters: [first], notes: [], currentId: first.id, deleted: [], createdAt: now, updatedAt: now };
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
  renderGoal(total);
}

/* ---------- Objectifs ---------- */

const DAILY_KEY = "scribe.daily.v1";

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** Mots écrits aujourd'hui sur cet appareil, mesurés depuis le total au premier lancement du jour. */
function wordsToday(total) {
  let d;
  try { d = JSON.parse(localStorage.getItem(DAILY_KEY)); } catch (_) { d = null; }
  if (!d || d.date !== todayKey()) {
    d = { date: todayKey(), start: total };
    localStorage.setItem(DAILY_KEY, JSON.stringify(d));
  }
  return Math.max(0, total - d.start);
}

/** Les mots arrivés d'un autre appareil ne comptent pas comme écrits ici aujourd'hui. */
function shiftDailyBaseline(delta) {
  try {
    const d = JSON.parse(localStorage.getItem(DAILY_KEY));
    if (d && d.date === todayKey()) { d.start += delta; localStorage.setItem(DAILY_KEY, JSON.stringify(d)); }
  } catch (_) { /* ignoré */ }
}

function totalWords(n = novel) {
  return n.chapters.reduce((s, c) => s + countWords(c.content), 0);
}

function renderGoal(total) {
  const g = novel.goals || {};
  const today = wordsToday(total);
  let label, ratio;
  if (g.daily > 0) {
    label = `Aujourd'hui : ${fmt(today)} / ${fmt(g.daily)} mots`;
    ratio = today / g.daily;
  } else if (g.total > 0) {
    label = `Roman : ${fmt(total)} / ${fmt(g.total)} mots`;
    ratio = total / g.total;
  } else {
    label = today > 0 ? `Aujourd'hui : ${plural(today, "mot")} · fixer un objectif` : "Fixer un objectif";
    ratio = 0;
  }
  if (g.daily > 0 && g.total > 0) label += ` · roman ${Math.min(100, Math.round((total / g.total) * 100))} %`;
  els.goalLabel.textContent = label;
  els.goalFill.style.width = `${Math.min(100, Math.round(ratio * 100))}%`;
  els.goalBtn.classList.toggle("done", ratio >= 1);
}

function openGoalDialog() {
  const g = novel.goals || {};
  els.goalForm.elements.daily.value = g.daily || "";
  els.goalForm.elements.total.value = g.total || "";
  closeSidebar();
  els.goalDialog.showModal();
}

function saveGoals() {
  const daily = Math.max(0, parseInt(els.goalForm.elements.daily.value, 10) || 0);
  const total = Math.max(0, parseInt(els.goalForm.elements.total.value, 10) || 0);
  novel.goals = { daily, total, updatedAt: nowIso() };
  els.goalDialog.close();
  renderStats();
  changed();
}

/* ---------- Fiches ---------- */

let editingNoteId = null;

function renderNotes() {
  const notes = novel.notes || [];
  if (!notes.length) {
    const li = document.createElement("li");
    li.className = "hint empty";
    li.textContent = "Créez des fiches pour vos personnages et vos lieux. L'assistant s'en servira.";
    els.noteList.replaceChildren(li);
    return;
  }
  const rank = (n) => (n.type === "Conversation" ? 1 : 0); // conversations importées en bas
  const sorted = [...notes].sort((a, b) => rank(a) - rank(b) || (a.type || "").localeCompare(b.type || "", "fr") || (a.name || "").localeCompare(b.name || "", "fr"));
  els.noteList.replaceChildren(...sorted.map((n) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.note = n.id;
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = n.name || "Sans nom";
    const type = document.createElement("span");
    type.className = "count";
    type.textContent = n.type || "";
    b.append(name, type);
    li.append(b);
    return li;
  }));
}

function showTab(which) {
  const notes = which === "notes";
  els.tabChapters.setAttribute("aria-selected", String(!notes));
  els.tabNotes.setAttribute("aria-selected", String(notes));
  els.panelChapters.hidden = notes;
  els.panelNotes.hidden = !notes;
}

function openNote(id) {
  const n = (novel.notes || []).find((x) => x.id === id);
  editingNoteId = n ? n.id : null;
  const f = els.noteForm.elements;
  f.name.value = n ? n.name : "";
  f.type.value = n ? n.type : "Personnage";
  f.content.value = n ? n.content : "";
  els.noteDelete.hidden = !n;
  els.noteExtract.hidden = !n || n.type !== "Conversation";
  closeSidebar();
  els.noteDialog.showModal();
  if (!n) f.name.focus();
}

function saveNote() {
  if (!els.noteForm.reportValidity()) return;
  const f = els.noteForm.elements;
  const now = nowIso();
  novel.notes = novel.notes || [];
  let n = novel.notes.find((x) => x.id === editingNoteId);
  if (!n) {
    n = { id: newId(), createdAt: now };
    novel.notes.push(n);
  }
  Object.assign(n, { name: f.name.value.trim(), type: f.type.value, content: f.content.value, updatedAt: now });
  els.noteDialog.close();
  renderNotes();
  changed();
}

function deleteNote() {
  const n = (novel.notes || []).find((x) => x.id === editingNoteId);
  if (!n || !confirm(`Supprimer la fiche « ${n.name} » ?`)) return;
  novel.notes = novel.notes.filter((x) => x.id !== n.id);
  novel.deleted = [...(novel.deleted || []).filter((t) => t.id !== n.id), { id: n.id, at: nowIso() }];
  els.noteDialog.close();
  renderNotes();
  changed();
}

/* ---------- Modifications proposées par l'assistant ---------- */

/**
 * Applique un texte de l'IA au chapitre d'où venait la demande.
 * Si le texte a bougé depuis, on retrouve l'endroit ; sinon on refuse plutôt que d'écrire au mauvais endroit.
 */
function applyEdit(sel, text, mode) {
  const chapter = novel.chapters.find((c) => c.id === sel.chapterId);
  if (!chapter) return false;
  const content = chapter.content;
  let start, end;
  if (content === sel.original) {
    [start, end] = mode === "insert" ? [sel.end, sel.end] : [sel.start, sel.end];
  } else if (mode === "replace" && sel.selected) {
    start = content.indexOf(sel.selected);
    if (start < 0 || content.indexOf(sel.selected, start + 1) >= 0) return false;
    end = start + sel.selected.length;
  } else if (mode === "insert") {
    const anchor = sel.original.slice(Math.max(0, sel.end - 80), sel.end);
    const at = anchor ? content.indexOf(anchor) : 0;
    if (at < 0 || (anchor && content.indexOf(anchor, at + 1) >= 0)) return false;
    start = end = at + anchor.length;
  } else {
    return false;
  }
  let piece = text;
  if (mode === "replace") {
    // Garde les espaces et retours à la ligne qui entouraient la sélection.
    const lead = content.slice(start, end).match(/^\s*/)[0];
    const trail = content.slice(start, end).match(/\s*$/)[0];
    piece = lead + text.trim() + trail;
  }
  if (mode === "insert") {
    const prev = content[start - 1], next = content[end];
    if (prev !== undefined && prev !== "\n") piece = (prev === " " ? "" : " ") + piece;
    if (prev === "\n" || prev === undefined) piece = piece.replace(/^\s+/, "");
    if (next !== undefined && next !== "\n") piece = piece + "\n";
  }
  chapter.content = content.slice(0, start) + piece + content.slice(end);
  chapter.updatedAt = nowIso();
  if (novel.currentId !== chapter.id) openChapter(chapter.id);
  els.editor.value = chapter.content;
  renderAll();
  els.editor.focus();
  els.editor.setSelectionRange(start, start + piece.length);
  changed();
  persist();
  return true;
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
  renderNotes();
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
  const notes = n.notes || [];
  const keep = new Set([...n.chapters, ...notes].map((c) => c.id));
  const gone = [...novel.chapters, ...(novel.notes || [])].filter((c) => !keep.has(c.id)).map((c) => ({ id: c.id, at: now }));
  const next = {
    ...n,
    chapters: n.chapters.map((c) => ({ ...c, updatedAt: now })),
    notes: notes.map((c) => ({ ...c, updatedAt: now })),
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
    const gpt = await readChatGptFile(file);
    if (gpt) { openGptDialog(gpt); return; }
  } catch (e) {
    alert(e.message || "Fichier illisible.");
    return;
  }
  try {
    const n = JSON.parse(await file.text());
    if (!isValidNovel(n)) throw new Error("format");
    const ok = confirm(`Remplacer le roman ouvert par « ${n.title || "Sans titre"} » (${plural(n.chapters.length, "chapitre")}) ? Pensez à exporter l'actuel avant si besoin.`);
    if (!ok) return;
    replaceNovel(n);
  } catch (e) {
    alert("Ce fichier n'est ni une sauvegarde Scribe ni un export ChatGPT.");
  }
}

/* ---------- Import ChatGPT ---------- */

let gptConvs = [];
const gptChecked = new Set();

function openGptDialog(list) {
  gptConvs = list;
  gptChecked.clear();
  els.gptSearch.value = "";
  renderGptList();
  closeSidebar();
  els.gptDialog.showModal();
}

function gptMatches(c, q) {
  if (!q) return true;
  return c.title.toLowerCase().includes(q) || c.messages.some((m) => m.text.toLowerCase().includes(q));
}

function renderGptList() {
  const q = els.gptSearch.value.trim().toLowerCase();
  const imported = new Set((novel.notes || []).map((n) => n.source).filter(Boolean));
  const shown = gptConvs.filter((c) => gptMatches(c, q));
  els.gptList.replaceChildren(...shown.slice(0, 300).map((c) => {
    const li = document.createElement("li");
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = gptChecked.has(c.key);
    box.addEventListener("change", () => { box.checked ? gptChecked.add(c.key) : gptChecked.delete(c.key); updateGptCount(); });
    const text = document.createElement("span");
    const title = document.createElement("strong");
    title.textContent = c.title;
    const meta = document.createElement("small");
    const when = c.updated || c.date;
    meta.textContent = [when ? when.toLocaleDateString("fr-FR", { dateStyle: "medium" }) : "", plural(c.messages.length, "message"),
      imported.has(`chatgpt:${c.key}`) ? "déjà importée (sera mise à jour)" : ""].filter(Boolean).join(" · ");
    const first = document.createElement("span");
    first.className = "gpt-preview";
    first.textContent = (c.messages.find((m) => m.role === "user") || c.messages[0]).text.slice(0, 160);
    text.append(title, meta, first);
    label.append(box, text);
    li.append(label);
    return li;
  }));
  if (!shown.length) {
    const li = document.createElement("li");
    li.className = "hint";
    li.textContent = "Aucune conversation ne correspond.";
    els.gptList.append(li);
  } else if (shown.length > 300) {
    const li = document.createElement("li");
    li.className = "hint";
    li.textContent = `${shown.length - 300} autres conversations : affinez la recherche pour les voir.`;
    els.gptList.append(li);
  }
  updateGptCount();
}

function updateGptCount() {
  els.gptCount.textContent = gptChecked.size ? `${plural(gptChecked.size, "conversation")} sélectionnée${gptChecked.size > 1 ? "s" : ""}` : `${plural(gptConvs.length, "conversation")} dans l'export`;
  els.gptImport.disabled = gptChecked.size === 0;
}

function importGptSelection() {
  const now = nowIso();
  novel.notes = novel.notes || [];
  let count = 0;
  for (const c of gptConvs) {
    if (!gptChecked.has(c.key)) continue;
    const source = `chatgpt:${c.key}`;
    const content = transcript(c.messages);
    const existing = novel.notes.find((n) => n.source === source);
    if (existing) Object.assign(existing, { name: c.title, content, updatedAt: now });
    else novel.notes.push({ id: newId(), type: "Conversation", name: c.title, content, source, createdAt: now, updatedAt: now });
    count++;
  }
  els.gptDialog.close();
  renderNotes();
  showTab("notes");
  changed();
  persist();
  if (count) alert(`${plural(count, "conversation")} importée${count > 1 ? "s" : ""}. Ouvrez-en une dans les fiches et cliquez sur « Extraire des fiches » pour que l'assistant en tire personnages et lieux.`);
}

/** Ajoute les fiches proposées par l'assistant, en complétant celles qui existent déjà. */
function addNotesFromAssistant(list, sourceName) {
  const now = nowIso();
  novel.notes = novel.notes || [];
  let created = 0, updated = 0;
  for (const n of list) {
    const same = novel.notes.find((x) => x.type !== "Conversation" && (x.name || "").trim().toLowerCase() === n.name.toLowerCase());
    if (same) {
      same.content = `${same.content || ""}\n\nAjouté depuis « ${sourceName} » :\n${n.content}`.trim();
      same.updatedAt = now;
      updated++;
    } else {
      novel.notes.push({ id: newId(), type: n.type, name: n.name, content: n.content, createdAt: now, updatedAt: now });
      created++;
    }
  }
  renderNotes();
  showTab("notes");
  changed();
  persist();
  return { created, updated };
}

/* ---------- Synchronisation ---------- */

const sync = createSync({
  getNovel: () => novel,
  setNovel: (n) => {
    const before = totalWords();
    novel = { ...n, deleted: n.deleted || [], notes: n.notes || [] };
    shiftDailyBaseline(totalWords() - before);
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

els.goalBtn.addEventListener("click", openGoalDialog);
els.goalSave.addEventListener("click", saveGoals);
els.tabChapters.addEventListener("click", () => showTab("chapters"));
els.tabNotes.addEventListener("click", () => showTab("notes"));
els.addNote.addEventListener("click", () => openNote(null));
els.noteList.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-note]");
  if (b) openNote(b.dataset.note);
});
els.noteSave.addEventListener("click", saveNote);
els.noteDelete.addEventListener("click", deleteNote);

const assistant = createAssistant({
  getNovel: () => novel,
  getCurrent: current,
  editor: els.editor,
  applyEdit,
  countWords,
  addNotes: addNotesFromAssistant,
});

els.noteExtract.addEventListener("click", () => {
  const n = (novel.notes || []).find((x) => x.id === editingNoteId);
  if (!n) return;
  els.noteDialog.close();
  assistant.extractNotes(n);
});
els.gptSearch.addEventListener("input", renderGptList);
els.gptAll.addEventListener("click", () => {
  const q = els.gptSearch.value.trim().toLowerCase();
  gptConvs.filter((c) => gptMatches(c, q)).forEach((c) => gptChecked.add(c.key));
  renderGptList();
});
els.gptImport.addEventListener("click", importGptSelection);
els.gptDialog.querySelector("[data-close]").addEventListener("click", () => els.gptDialog.close());
els.assistantBtn.addEventListener("click", () => assistant.toggle());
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
