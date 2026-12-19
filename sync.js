"use strict";

/*
 * Synchronisation et historique via un dépôt GitHub privé.
 *
 * Le roman est enregistré dans un seul fichier JSON du dépôt. Chaque envoi
 * crée un commit : l'historique Git devient l'historique des versions.
 * Si le roman a changé sur deux appareils, les deux versions sont fusionnées
 * chapitre par chapitre (le plus récent l'emporte), sans rien perdre :
 * la version écartée reste consultable dans l'historique.
 */

const SYNC_KEY = "scribe.sync.v1";
const API = "https://api.github.com";

/* ---------- Encodage ---------- */

function utf8ToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function base64ToUtf8(b64) {
  const bin = atob(b64.replace(/\s/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/* ---------- Fusion ---------- */

const time = (s) => (s ? Date.parse(s) || 0 : 0);

function mergeNovels(local, remote) {
  const tomb = new Map();
  for (const t of [...(local.deleted || []), ...(remote.deleted || [])]) {
    if (!tomb.has(t.id) || time(t.at) > time(tomb.get(t.id))) tomb.set(t.id, t.at);
  }

  const localFirst = time(local.orderUpdatedAt) >= time(remote.orderUpdatedAt);

  // Fusionne une liste d'éléments datés (chapitres, fiches) en respectant les suppressions.
  function mergeList(la = [], ra = [], localOrder = true) {
    const L = new Map(la.map((c) => [c.id, c]));
    const R = new Map(ra.map((c) => [c.id, c]));
    const chosen = new Map();
    for (const id of new Set([...L.keys(), ...R.keys()])) {
      const l = L.get(id), r = R.get(id);
      const c = !r ? l : !l ? r : time(r.updatedAt) > time(l.updatedAt) ? r : l;
      if (tomb.has(id) && time(tomb.get(id)) >= time(c.updatedAt)) continue;
      chosen.set(id, c);
    }
    const [a, b] = localOrder ? [la, ra] : [ra, la];
    return [...a, ...b].map((c) => c.id)
      .filter((id, i, arr) => chosen.has(id) && arr.indexOf(id) === i)
      .map((id) => chosen.get(id));
  }

  const titleFromLocal = time(local.titleUpdatedAt) >= time(remote.titleUpdatedAt);
  const merged = {
    ...remote,
    ...local,
    title: titleFromLocal ? local.title : remote.title,
    titleUpdatedAt: titleFromLocal ? local.titleUpdatedAt : remote.titleUpdatedAt,
    orderUpdatedAt: localFirst ? local.orderUpdatedAt : remote.orderUpdatedAt,
    chapters: mergeList(local.chapters, remote.chapters, localFirst),
    notes: mergeList(local.notes, remote.notes, true),
    deleted: [...tomb].map(([id, at]) => ({ id, at })),
    updatedAt: new Date().toISOString(),
  };
  return merged;
}

/* ---------- API GitHub ---------- */

class GitHubError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function gh(cfg, path, options = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      ...options,
      cache: "no-store",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${cfg.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
      },
    });
  } catch (e) {
    throw new GitHubError(0, "Pas de connexion à GitHub.");
  }
  if (res.status === 404 && options.allow404) return null;
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).message || msg; } catch (_) { /* ignoré */ }
    throw new GitHubError(res.status, msg);
  }
  return res.status === 204 ? null : res.json();
}

function repoPath(cfg) {
  return `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;
}

function filePath(cfg) {
  return cfg.path.split("/").map(encodeURIComponent).join("/");
}

async function readFile(cfg, ref) {
  const q = ref ? `?ref=${encodeURIComponent(ref)}` : cfg.branch ? `?ref=${encodeURIComponent(cfg.branch)}` : "";
  const data = await gh(cfg, `${repoPath(cfg)}/contents/${filePath(cfg)}${q}`, { allow404: true });
  if (!data) return null;
  let b64 = data.content;
  if (!b64 || data.encoding === "none") {
    // Fichier de plus de 1 Mo : on passe par l'API des blobs.
    b64 = (await gh(cfg, `${repoPath(cfg)}/git/blobs/${data.sha}`)).content;
  }
  return { sha: data.sha, novel: JSON.parse(base64ToUtf8(b64)) };
}

function deviceLabel() {
  return matchMedia("(pointer: coarse)").matches ? "téléphone" : "ordinateur";
}

async function writeFile(cfg, novel, sha) {
  const when = new Date().toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
  const body = {
    message: `Sauvegarde du ${when} (${deviceLabel()})`,
    content: utf8ToBase64(JSON.stringify(novel, null, 2) + "\n"),
    ...(sha ? { sha } : {}),
    ...(cfg.branch ? { branch: cfg.branch } : {}),
  };
  const data = await gh(cfg, `${repoPath(cfg)}/contents/${filePath(cfg)}`, { method: "PUT", body: JSON.stringify(body) });
  return data.content.sha;
}

async function listVersions(cfg) {
  const q = new URLSearchParams({ path: cfg.path, per_page: "50" });
  if (cfg.branch) q.set("sha", cfg.branch);
  const list = await gh(cfg, `${repoPath(cfg)}/commits?${q}`, { allow404: true });
  return (list || []).map((c) => ({ sha: c.sha, message: c.commit.message, date: c.commit.committer.date }));
}

async function checkRepo(cfg) {
  const data = await gh(cfg, repoPath(cfg));
  return { private: data.private, canWrite: !!(data.permissions && data.permissions.push), url: data.html_url };
}

/** Traduit une erreur GitHub en message compréhensible. */
function explainError(e) {
  const msg = e.message || "";
  if (e.status === 0) return "Pas de connexion à GitHub.";
  if (e.status === 401) return "Jeton refusé ou expiré. Créez-en un nouveau et collez-le dans Synchronisation.";
  if (e.status === 403 && /not accessible/i.test(msg)) {
    return "Le jeton n'a pas le droit d'écrire dans ce dépôt. Dans les réglages du jeton sur GitHub, mettez « Contents » sur « Read and write ».";
  }
  if (e.status === 404) return "Dépôt introuvable avec ce jeton. Vérifiez le nom du dépôt et que le jeton y donne accès.";
  if (/repository is empty/i.test(msg)) {
    return "Le dépôt est vide. Sur GitHub, ajoutez-y un premier fichier (par exemple un README), puis réessayez.";
  }
  return `GitHub a répondu : ${msg || "erreur inconnue"} (code ${e.status}).`;
}

/* ---------- Moteur de synchronisation ---------- */

function createSync({ getNovel, setNovel, isEmpty, onStatus }) {
  let meta = loadMeta();
  let running = null;
  let again = false;
  let changeCount = 0;
  let timer = null;
  let firstChangeAt = 0;
  let lastError = "";

  const IDLE_MS = 20000;      // envoi 20 s après la dernière frappe
  const MAX_WAIT_MS = 120000; // et au moins toutes les 2 min pendant l'écriture

  function loadMeta() {
    try { return JSON.parse(localStorage.getItem(SYNC_KEY)) || {}; } catch (_) { return {}; }
  }

  function saveMeta() {
    localStorage.setItem(SYNC_KEY, JSON.stringify(meta));
  }

  function configured() {
    return !!(meta.token && meta.owner && meta.repo && meta.path);
  }

  function status(state, detail) {
    onStatus({ state, detail, lastSyncAt: meta.lastSyncAt, configured: configured(), dirty: !!meta.dirty });
  }

  function markChanged() {
    changeCount++;
    if (!meta.dirty) { meta.dirty = true; saveMeta(); }
    if (!configured()) return;
    const now = Date.now();
    if (!firstChangeAt) firstChangeAt = now;
    clearTimeout(timer);
    const wait = Math.max(0, Math.min(IDLE_MS, firstChangeAt + MAX_WAIT_MS - now));
    timer = setTimeout(() => sync(), wait);
    status("pending");
  }

  async function runOnce() {
    const cfg = meta;
    const remote = await readFile(cfg);

    if (remote && remote.sha !== meta.sha) {
      const local = getNovel();
      const takeRemote = (!meta.sha && isEmpty(local))   // premier lien sur un nouvel appareil
        || (meta.sha && !meta.dirty);                     // rien de neuf ici : on prend l'autre appareil
      let next = takeRemote ? remote.novel : mergeNovels(local, remote.novel);
      if (local.chapters.some((c) => c.id === local.currentId) && next.chapters.some((c) => c.id === local.currentId)) {
        next = { ...next, currentId: local.currentId };
      }
      setNovel(next);
      meta.sha = remote.sha;
      if (takeRemote) meta.dirty = false;
      saveMeta();
    }

    if (meta.dirty || !remote) {
      const startCount = changeCount;
      const snapshot = getNovel();
      const { currentId, ...toSave } = snapshot;
      meta.sha = await writeFile(cfg, toSave, remote ? meta.sha : undefined);
      if (changeCount === startCount) meta.dirty = false;
      saveMeta();
    }
    meta.lastSyncAt = new Date().toISOString();
    saveMeta();
  }

  async function sync() {
    if (!configured()) { status("off"); return; }
    if (running) { again = true; return running; }
    clearTimeout(timer);
    timer = null;
    firstChangeAt = 0;
    status("syncing");
    running = (async () => {
      try {
        try {
          await runOnce();
        } catch (e) {
          // Le fichier a changé entre la lecture et l'écriture : on recommence une fois.
          if ((e.status === 409 || e.status === 422) && !/empty/i.test(e.message)) await runOnce();
          else throw e;
        }
        lastError = "";
        status(meta.dirty ? "pending" : "ok");
      } catch (e) {
        console.error(e);
        lastError = explainError(e);
        const detail = lastError;
        status(e.status === 0 ? "offline" : "error", detail);
      } finally {
        running = null;
        if (again) { again = false; sync(); }
      }
    })();
    return running;
  }

  function flush() {
    if (configured() && meta.dirty) sync();
  }

  async function configure({ token, repo, branch, path }) {
    const [owner, name] = repo.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "").split("/");
    if (!owner || !name) throw new Error("Indiquez le dépôt sous la forme propriétaire/nom.");
    const cfg = { token: token.trim(), owner, repo: name, branch: branch.trim(), path: path.trim() || "roman.json" };
    const info = await checkRepo(cfg);
    if (!info.canWrite) throw new Error("Ce jeton ne permet pas d'écrire dans le dépôt.");
    const changed = cfg.owner !== meta.owner || cfg.repo !== meta.repo || cfg.path !== meta.path || cfg.branch !== meta.branch;
    meta = { ...meta, ...cfg, ...(changed ? { sha: null, dirty: true } : {}) };
    saveMeta();
    return info;
  }

  function disconnect() {
    clearTimeout(timer);
    meta = { dirty: meta.dirty };
    saveMeta();
    status("off");
  }

  function settings() {
    return { repo: meta.owner ? `${meta.owner}/${meta.repo}` : "", branch: meta.branch || "", path: meta.path || "roman.json", hasToken: !!meta.token };
  }

  return {
    sync, flush, markChanged, configure, disconnect, settings, configured,
    lastError: () => lastError,
    versions: () => listVersions(meta),
    readVersion: (sha) => readFile(meta, sha),
    refreshStatus: () => status(configured() ? (meta.dirty ? "pending" : "ok") : "off"),
  };
}
