"use strict";

/*
 * Assistant d'écriture par IA (Claude, via l'API Anthropic).
 *
 * La clé API reste dans ce navigateur et n'est jamais synchronisée.
 * Le SDK officiel est inclus dans le dépôt (vendor/) et chargé seulement
 * au premier usage, pour ne rien ralentir quand l'assistant ne sert pas.
 * L'IA ne modifie jamais le texte d'elle-même : chaque proposition
 * attend un clic sur « Remplacer » ou « Insérer ».
 */

const AI_KEY = "scribe.ai.v1";
const SDK_URL = "./vendor/anthropic-sdk-1.23.0.js";
// Modèles proposés. Tarifs en dollars par million de jetons, pour l'estimation affichée.
const MODELS = {
  opus: { id: "claude-opus-5-5", fallbacks: true, price: { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 } },
  haiku: { id: "claude-haiku-5-5", fallbacks: false, price: { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 } },
};
// IA utilisables en copier-coller, dans leur version web.
const WEB_AIS = {
  claude: { name: "Claude", url: "https://claude.ai/new" },
  chatgpt: { name: "ChatGPT", url: "https://chatgpt.com/" },
  gemini: { name: "Gemini", url: "https://gemini.google.com/app" },
  lechat: { name: "Le Chat (Mistral)", url: "https://chat.mistral.ai/chat" },
};

const SYSTEM_PROMPT = `Tu es l'assistant d'écriture d'un romancier qui écrit en français. Tu l'aides sur son propre manuscrit.

Principes :
- Le livre appartient à l'auteur. Respecte sa voix, son style, son registre, le temps et la personne de narration. N'impose pas tes goûts.
- Appuie-toi sur le texte et les fiches fournis. N'invente pas de faits sur l'histoire ou les personnages qui contredisent ce qui est établi ; si une information manque, dis-le.
- Écris dans un français soigné, avec la typographie française (guillemets « », tirets de dialogue, espace avant : ; ! ?).
- Quand on te demande un texte à insérer dans le manuscrit (réécriture, correction, suite), renvoie uniquement ce texte, sans introduction, sans commentaire, sans guillemets autour et sans mise en forme Markdown.
- Quand on te demande un avis, des idées ou une analyse, sois concret et bref : des listes courtes, des exemples tirés du texte, pas de généralités.`;

const ACTIONS = {
  rewrite: {
    label: "Reformuler",
    needsSelection: true,
    apply: "replace",
    prompt: "Propose une réécriture du passage sélectionné : plus fluide et plus vivante, sans changer ce qui s'y passe ni la voix du narrateur. Garde à peu près la même longueur. Renvoie uniquement le passage réécrit.",
  },
  fix: {
    label: "Corriger",
    apply: "replace",
    prompt: "Corrige l'orthographe, la grammaire, la conjugaison, la ponctuation et la typographie du passage, sans toucher au style ni au vocabulaire quand ils sont corrects. Renvoie uniquement le texte corrigé, en entier.",
  },
  continue: {
    label: "Continuer",
    apply: "insert",
    prompt: "Écris la suite immédiate du texte, à partir de l'endroit marqué [CURSEUR], en un à trois paragraphes, dans le même style. Elle doit s'enchaîner naturellement avec ce qui précède et ce qui suit. Renvoie uniquement ce nouveau texte.",
  },
  ideas: {
    label: "Idées pour la suite",
    prompt: "Propose 5 pistes variées et concrètes pour la suite de ce chapitre, cohérentes avec les personnages et l'intrigue. Une ou deux phrases par piste. Varie les tons : au moins une piste surprenante.",
  },
  feedback: {
    label: "Avis de lecteur",
    prompt: "Fais une lecture éditoriale du passage : 2 ou 3 points forts, 2 ou 3 faiblesses (rythme, clarté, dialogues, tension, répétitions), puis 3 suggestions concrètes en citant les phrases concernées.",
  },
  consistency: {
    label: "Vérifier la cohérence",
    wholeNovel: true,
    prompt: "Vérifie la cohérence du chapitre ouvert avec le reste du roman et avec les fiches : personnages (noms, âges, traits, relations), lieux, chronologie, objets, faits établis. Liste chaque incohérence en citant les deux passages qui se contredisent et le chapitre où ils se trouvent. Si tu ne trouves rien, dis-le en une phrase.",
  },
};

function loadAiSettings() {
  try { return JSON.parse(localStorage.getItem(AI_KEY)) || {}; } catch (_) { return {}; }
}

function saveAiSettings(s) {
  localStorage.setItem(AI_KEY, JSON.stringify(s));
}

let sdkPromise = null;
function loadSdk() {
  if (!sdkPromise) sdkPromise = import(SDK_URL).then((m) => m.default).catch((e) => { sdkPromise = null; throw e; });
  return sdkPromise;
}

function estimateCost(u, price) {
  if (!u) return 0;
  return ((u.input_tokens || 0) * price.input +
    (u.output_tokens || 0) * price.output +
    (u.cache_creation_input_tokens || 0) * price.cacheWrite +
    (u.cache_read_input_tokens || 0) * price.cacheRead) / 1e6;
}

/** Transforme le contenu d'un message en texte brut, pour le copier-coller. */
function contentToText(content) {
  return typeof content === "string" ? content : content.map((b) => b.text).join("\n\n");
}

function explainAiError(e, A) {
  if (A && e instanceof A.APIUserAbortError) return "Demande arrêtée.";
  if (A && e instanceof A.AuthenticationError) return "Clé API refusée. Vérifiez-la dans les réglages de l'assistant.";
  if (A && e instanceof A.PermissionDeniedError) return "Cette clé API n'a pas accès à ce modèle.";
  if (A && e instanceof A.RateLimitError) return "Trop de demandes d'un coup. Réessayez dans une minute.";
  if (A && e instanceof A.APIConnectionError) return "Pas de connexion à l'IA. Vérifiez votre accès à Internet.";
  if (A && e instanceof A.APIError) {
    const msg = (e.error && e.error.error && e.error.error.message) || e.message || "";
    if (/credit balance/i.test(msg)) return "Votre crédit API est épuisé. Rechargez-le sur la console Claude.";
    return `L'IA a répondu par une erreur : ${msg}`;
  }
  return e && e.message ? e.message : "Erreur inconnue.";
}

/** Mise en forme minimale des réponses (gras, italique), sans jamais injecter de HTML reçu. */
function renderRichText(el, text) {
  el.replaceChildren();
  const re = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) el.append(text.slice(last, m.index));
    const tag = m[0].startsWith("**") ? "strong" : "em";
    const node = document.createElement(tag);
    node.textContent = m[0].replace(/^\*+|\*+$/g, "");
    el.append(node);
    last = m.index + m[0].length;
  }
  if (last < text.length) el.append(text.slice(last));
}

const NOTE_TYPES = ["Personnage", "Lieu", "Objet", "Intrigue", "Autre"];

/** Lit les fiches proposées par l'IA, au format « ### Type : Nom » suivi des notes. */
function parseNotes(text) {
  const out = [];
  let cur = null;
  for (const line of text.split("\n")) {
    const m = line.match(/^#{2,4}\s*([^:：]+?)\s*[:：]\s*(.+?)\s*$/);
    if (m) {
      const type = NOTE_TYPES.find((t) => t.toLowerCase() === m[1].trim().toLowerCase().replace(/s$/, "")) || "Autre";
      cur = { type, name: m[2].replace(/\*+/g, "").trim(), content: "" };
      out.push(cur);
    } else if (cur) {
      cur.content += line + "\n";
    }
  }
  return out.map((n) => ({ ...n, content: n.content.trim() })).filter((n) => n.name);
}

function createAssistant({ getNovel, getCurrent, editor, applyEdit, countWords, addNotes }) {
  const $ = (id) => document.getElementById(id);
  const ui = {
    panel: $("assistant"),
    close: $("assistant-close"),
    settingsBtn: $("assistant-settings-btn"),
    settings: $("assistant-settings"),
    keyInput: $("ai-key"),
    modeApi: $("ai-mode-api"),
    modeManual: $("ai-mode-manual"),
    apiFields: $("ai-api-fields"),
    model: $("ai-model"),
    keySave: $("ai-key-save"),
    keyError: $("ai-key-error"),
    main: $("assistant-main"),
    actions: $("assistant-actions"),
    scope: $("assistant-scope"),
    form: $("assistant-form"),
    question: $("assistant-question"),
    wholeNovel: $("assistant-whole"),
    conversation: $("assistant-conversation"),
    stop: $("assistant-stop"),
    reset: $("assistant-reset"),
    cost: $("assistant-cost"),
  };

  let settings = loadAiSettings();
  const mode = () => settings.mode || (settings.apiKey ? "api" : "manual");
  const modelConf = () => MODELS[settings.model] || MODELS.opus;
  const webAi = () => WEB_AIS[settings.webAi] || WEB_AIS.claude;
  let running = null;      // flux en cours
  let chat = [];           // conversation libre en cours
  let sessionCost = 0;

  /* ----- Contexte envoyé à l'IA ----- */

  function snapshotSelection() {
    const text = editor.value;
    const start = editor.selectionStart, end = editor.selectionEnd;
    return { start, end, selected: text.slice(start, end), original: text, chapterId: getCurrent().id };
  }

  function notesBlock(novel) {
    const notes = (novel.notes || []).filter((n) => n.type !== "Conversation" && (n.name || n.content || "").trim());
    if (!notes.length) return "";
    return "<fiches>\n" + notes.map((n) => `## ${n.type || "Fiche"} : ${n.name || "Sans nom"}\n${n.content || ""}`).join("\n\n") + "\n</fiches>";
  }

  function novelBlock(novel) {
    return `<roman titre="${novel.title || "Sans titre"}">\n` +
      novel.chapters.map((c, i) => `<chapitre numero="${i + 1}" titre="${c.title || "Sans titre"}">\n${c.content}\n</chapitre>`).join("\n") +
      "\n</roman>";
  }

  function chapterBlock(chapter, sel, mode) {
    const t = chapter.content;
    let body;
    if (mode === "cursor") body = t.slice(0, sel.end) + "[CURSEUR]" + t.slice(sel.end);
    else if (sel.selected) body = t.slice(0, sel.start) + "[DÉBUT SÉLECTION]" + sel.selected + "[FIN SÉLECTION]" + t.slice(sel.end);
    else body = t;
    return `<chapitre_ouvert titre="${chapter.title || "Sans titre"}">\n${body}\n</chapitre_ouvert>`;
  }

  /** Construit le premier message : le roman entier (mis en cache) puis les fiches et le chapitre. */
  function contextContent({ whole, sel, mode }) {
    const novel = getNovel();
    const chapter = getCurrent();
    const blocks = [];
    if (whole) blocks.push({ type: "text", text: novelBlock(novel), cache_control: { type: "ephemeral" } });
    else {
      const toc = novel.chapters.map((c, i) => `${i + 1}. ${c.title || "Sans titre"} (${countWords(c.content)} mots)`).join("\n");
      blocks.push({ type: "text", text: `Roman « ${novel.title || "Sans titre"} ». Sommaire :\n${toc}` });
    }
    const notes = notesBlock(novel);
    if (notes) blocks.push({ type: "text", text: notes });
    blocks.push({ type: "text", text: chapterBlock(chapter, sel, mode) });
    return blocks;
  }

  /* ----- Affichage ----- */

  function bubble(role, text) {
    const div = document.createElement("div");
    div.className = `msg msg-${role}`;
    const body = document.createElement("div");
    body.className = "msg-body";
    body.textContent = text || "";
    div.append(body);
    ui.conversation.append(div);
    ui.conversation.scrollTop = ui.conversation.scrollHeight;
    return { div, body };
  }

  function setRunning(on) {
    ui.stop.hidden = !on;
    ui.actions.querySelectorAll("button").forEach((b) => (b.disabled = on));
    ui.form.querySelector("button[type=submit]").disabled = on;
  }

  function updateScope() {
    const sel = editor.value.slice(editor.selectionStart, editor.selectionEnd);
    const n = countWords(sel);
    ui.scope.textContent = n > 0
      ? `Sélection : ${n} mot${n > 1 ? "s" : ""}`
      : "Aucune sélection : les actions portent sur le chapitre entier.";
    ui.actions.querySelector('[data-action="rewrite"]').title = n > 0 ? "" : "Sélectionnez d'abord un passage";
  }

  function showSettings(show, message) {
    ui.settings.hidden = !show;
    ui.main.hidden = show;
    ui.keyError.textContent = message || "";
    if (show) {
      ui.modeApi.checked = mode() === "api";
      ui.modeManual.checked = mode() === "manual";
      ui.model.value = settings.model || "opus";
      ui.apiFields.hidden = mode() !== "api";
      $("ai-manual-fields").hidden = mode() !== "manual";
      $("ai-web").value = settings.webAi || "claude";
      $("ai-key-remove").hidden = mode() !== "api" || !settings.apiKey;
      ui.keyInput.value = "";
      ui.keyInput.placeholder = settings.apiKey ? "Clé enregistrée (laisser vide pour la garder)" : "sk-ant-…";
    }
  }

  /* ----- Appel à l'IA ----- */

  /** Mode gratuit : la demande est copiée pour l'IA web choisie, et la réponse recollée ici. */
  function runManual({ userContent, history, onDone }) {
    const prompt = history.length === 0
      ? `${SYSTEM_PROMPT}\n\n---\n\n${contentToText(userContent)}`
      : contentToText(userContent);
    const out = bubble("assistant", "");
    out.div.classList.add("manual");
    const intro = document.createElement("p");
    intro.className = "manual-step";
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(prompt);
        intro.textContent = history.length === 0
          ? `Demande copiée. Collez-la dans une nouvelle conversation ${webAi().name}, puis recollez la réponse ci-dessous.`
          : `Question copiée. Collez-la dans la même conversation ${webAi().name}, puis recollez la réponse ci-dessous.`;
      } catch (_) {
        intro.textContent = "Copie automatique impossible : sélectionnez le texte ci-dessous et copiez-le.";
        raw.hidden = false;
      }
    };
    const raw = document.createElement("textarea");
    raw.className = "manual-raw";
    raw.readOnly = true;
    raw.rows = 4;
    raw.value = prompt;
    raw.hidden = true;
    const answer = document.createElement("textarea");
    answer.className = "manual-answer";
    answer.rows = 5;
    answer.placeholder = "Collez ici la réponse de Claude…";
    out.body.replaceWith(intro);
    out.div.append(raw);
    addResultButtons(out, [
      ["Copier à nouveau", () => copy()],
      [`Ouvrir ${webAi().name}`, () => window.open(webAi().url, "_blank", "noopener")],
    ]);
    out.div.append(answer);
    const use = document.createElement("button");
    use.type = "button";
    use.className = "btn btn-primary";
    use.textContent = "Utiliser cette réponse";
    out.div.append(use);
    use.addEventListener("click", () => {
      const text = answer.value.trim();
      if (!text) { answer.focus(); return; }
      const res = bubble("assistant", "");
      renderRichText(res.body, text);
      use.disabled = true;
      answer.readOnly = true;
      onDone && onDone(text, res, [...history, { role: "user", content: userContent }, { role: "assistant", content: text }]);
    });
    copy();
  }

  async function run(args) {
    if (mode() === "manual") return runManual(args);
    const { userContent, history, onDone } = args;
    if (!settings.apiKey) { showSettings(true, "Ajoutez votre clé API pour utiliser l'assistant."); return; }
    let A;
    const out = bubble("assistant", "");
    out.div.classList.add("pending");
    out.body.textContent = "Réflexion…";
    setRunning(true);
    let text = "";
    try {
      A = await loadSdk();
      var conf;
      const client = new A({ apiKey: settings.apiKey, dangerouslyAllowBrowser: true });
      const messages = [...history, { role: "user", content: userContent }];
      conf = modelConf();
      running = client.beta.messages.stream({
        model: conf.id,
        max_tokens: 64000,
        // Repli automatique sur un autre modèle en cas de refus (non proposé pour Haiku).
        ...(conf.fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
        output_config: { effort: "medium" },
        system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages,
      });
      for await (const event of running) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          if (!text) out.div.classList.remove("pending");
          text += event.delta.text;
          renderRichText(out.body, text);
          ui.conversation.scrollTop = ui.conversation.scrollHeight;
        }
      }
      const final = await running.finalMessage();
      if (final.stop_reason === "refusal") {
        out.body.textContent = "L'IA a refusé de traiter cette demande. Essayez de la reformuler.";
        out.div.classList.add("error");
        return;
      }
      if (final.stop_reason === "max_tokens") text += "\n\n(Réponse coupée car trop longue.)";
      const cost = estimateCost(final.usage, conf.price);
      sessionCost += cost;
      ui.cost.textContent = sessionCost < 0.001
        ? "Coût estimé de la session : moins de 0,001 $US"
        : `Coût estimé de la session : ${sessionCost.toLocaleString("fr-FR", { style: "currency", currency: "USD", maximumFractionDigits: 3 })}`;
      onDone && onDone(text.trim(), out, [...messages, { role: "assistant", content: final.content.filter((b) => b.type === "text") }]);
    } catch (e) {
      console.error(e);
      out.div.classList.remove("pending");
      out.div.classList.add("error");
      out.body.textContent = explainAiError(e, A);
      if (A && e instanceof A.AuthenticationError) showSettings(true, out.body.textContent);
    } finally {
      running = null;
      setRunning(false);
    }
  }

  function addResultButtons(out, buttons) {
    const bar = document.createElement("div");
    bar.className = "msg-actions";
    for (const [label, fn, primary] of buttons) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = primary ? "btn btn-primary" : "btn";
      b.textContent = label;
      b.addEventListener("click", () => fn(b));
      bar.append(b);
    }
    out.div.append(bar);
  }

  function copyButton(text) {
    return ["Copier", async (b) => {
      try { await navigator.clipboard.writeText(text); b.textContent = "Copié"; } catch (_) { b.textContent = "Copie impossible"; }
    }];
  }

  function runAction(key) {
    const action = ACTIONS[key];
    let sel = snapshotSelection();
    if (action.needsSelection && !sel.selected.trim()) {
      bubble("assistant", "Sélectionnez d'abord le passage à reformuler dans le texte.").div.classList.add("error");
      return;
    }
    // Sans sélection, la correction porte sur tout le chapitre.
    if (key === "fix" && !sel.selected) sel = { ...sel, start: 0, end: editor.value.length, selected: editor.value, whole: true };
    if (key === "fix" && !sel.selected.trim()) {
      bubble("assistant", "Le chapitre est vide : rien à corriger.").div.classList.add("error");
      return;
    }
    chat = [];
    ui.conversation.replaceChildren();
    const scope = sel.whole ? "le chapitre entier" : sel.selected ? "la sélection" : "le chapitre";
    bubble("user", `${action.label} (${scope})`);
    const mode = action.apply === "insert" ? "cursor" : "selection";
    const content = [
      ...contextContent({ whole: !!action.wholeNovel, sel: sel.whole ? { ...sel, selected: "" } : sel, mode }),
      { type: "text", text: action.prompt + (sel.selected && !sel.whole && mode !== "cursor" ? "\nLe passage concerné est celui entre [DÉBUT SÉLECTION] et [FIN SÉLECTION]." : "") },
    ];
    run({
      userContent: content,
      history: [],
      onDone: (text, out, messages) => {
        chat = messages;
        const buttons = [];
        if (action.apply === "replace") {
          buttons.push([sel.whole ? "Remplacer le chapitre" : "Remplacer la sélection", (b) => {
            const ok = applyEdit(sel, text, "replace");
            b.textContent = ok ? "Remplacé" : "Le texte a changé entre-temps";
            b.disabled = true;
          }, true]);
        } else if (action.apply === "insert") {
          buttons.push(["Insérer dans le texte", (b) => {
            const ok = applyEdit(sel, text, "insert");
            b.textContent = ok ? "Inséré" : "Le texte a changé entre-temps";
            b.disabled = true;
          }, true]);
        }
        buttons.push(copyButton(text));
        addResultButtons(out, buttons);
      },
    });
  }

  function ask(question) {
    const first = chat.length === 0;
    bubble("user", question);
    const sel = snapshotSelection();
    const content = first
      ? [...contextContent({ whole: ui.wholeNovel.checked, sel, mode: "selection" }), { type: "text", text: question }]
      : question;
    run({
      userContent: content,
      history: chat,
      onDone: (text, out, messages) => {
        chat = messages;
        addResultButtons(out, [copyButton(text)]);
      },
    });
  }

  /* ----- Événements ----- */

  ui.actions.replaceChildren(...Object.entries(ACTIONS).map(([key, a]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn";
    b.dataset.action = key;
    b.textContent = a.label;
    return b;
  }));

  ui.actions.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-action]");
    if (b && !b.disabled) runAction(b.dataset.action);
  });

  ui.form.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = ui.question.value.trim();
    if (!q || running) return;
    ui.question.value = "";
    ask(q);
  });

  ui.question.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ui.form.requestSubmit(); }
  });

  ui.stop.addEventListener("click", () => running && running.abort());
  ui.reset.addEventListener("click", () => { chat = []; ui.conversation.replaceChildren(); });
  ui.settingsBtn.addEventListener("click", () => showSettings(ui.settings.hidden));

  const syncModeFields = () => {
    ui.apiFields.hidden = !ui.modeApi.checked;
    $("ai-manual-fields").hidden = ui.modeApi.checked;
    $("ai-key-remove").hidden = !ui.modeApi.checked || !settings.apiKey;
  };
  ui.modeApi.addEventListener("change", syncModeFields);
  ui.modeManual.addEventListener("change", syncModeFields);

  ui.keySave.addEventListener("click", () => {
    const m = ui.modeApi.checked ? "api" : "manual";
    if (m === "api") {
      const key = ui.keyInput.value.trim();
      if (key && !key.startsWith("sk-ant-")) { ui.keyError.textContent = "Une clé API Anthropic commence par « sk-ant- »."; return; }
      if (key) settings = { ...settings, apiKey: key };
      if (!settings.apiKey) { ui.keyError.textContent = "Collez votre clé API."; return; }
    }
    settings = { ...settings, mode: m, model: ui.model.value, webAi: $("ai-web").value };
    saveAiSettings(settings);
    updateModeHint();
    showSettings(false);
  });

  $("ai-key-remove").addEventListener("click", () => {
    settings = { ...settings, apiKey: "" };
    saveAiSettings(settings);
    showSettings(true, "Clé supprimée de cet appareil.");
  });

  $("open-web-ai").addEventListener("click", () => window.open(webAi().url, "_blank", "noopener"));

  function updateModeHint() {
    $("manual-bar").hidden = mode() !== "manual";
    $("open-web-ai").textContent = `Ouvrir ${webAi().name}`;
    ui.cost.textContent = mode() === "manual" ? `Mode gratuit : copier-coller avec ${webAi().name}`
      : sessionCost ? ui.cost.textContent : (settings.model === "haiku" ? "Mode économique (Haiku)" : "");
  }

  document.addEventListener("selectionchange", () => {
    if (!ui.panel.hidden && document.activeElement === editor) updateScope();
  });

  function extractNotes(note) {
    chat = [];
    ui.conversation.replaceChildren();
    bubble("user", `Extraire des fiches de « ${note.name} »`);
    const novel = getNovel();
    const existing = notesBlock(novel);
    const content = [
      { type: "text", text: `Roman « ${novel.title || "Sans titre"} ».` + (existing ? `\nFiches déjà existantes :\n${existing}` : "\nAucune fiche pour l'instant.") },
      { type: "text", text: `<conversation_chatgpt titre="${note.name}">\n${note.content}\n</conversation_chatgpt>` },
      { type: "text", text: `Voici une conversation de travail entre l'auteur et ChatGPT à propos de ce roman. Extrais-en les éléments que l'auteur a retenus pour son histoire : personnages, lieux, objets importants, éléments d'intrigue. Ignore les propositions qu'il a écartées et les digressions.
Pour chaque élément, écris une fiche exactement sous cette forme :
### Type : Nom
Notes en quelques lignes : description, rôle, relations, détails établis.

Le Type est l'un de : ${NOTE_TYPES.join(", ")}. Ne crée pas de fiche en double avec les fiches existantes : si la conversation apporte du nouveau sur l'une d'elles, écris une fiche du même nom avec seulement les informations nouvelles. N'ajoute rien avant ni après les fiches.` },
    ];
    run({
      userContent: content,
      history: [],
      onDone: (text, out) => {
        const notes = parseNotes(text);
        if (!notes.length) {
          addResultButtons(out, [copyButton(text)]);
          const p = document.createElement("p");
          p.className = "hint small";
          p.textContent = "Je n'ai pas reconnu de fiche dans cette réponse. Chaque fiche doit commencer par « ### Type : Nom ».";
          out.div.append(p);
          return;
        }
        addResultButtons(out, [
          [`Créer ${notes.length} fiche${notes.length > 1 ? "s" : ""}`, (b) => {
            const r = addNotes(notes, note.name);
            b.textContent = `${r.created} créée${r.created > 1 ? "s" : ""}, ${r.updated} complétée${r.updated > 1 ? "s" : ""}`;
            b.disabled = true;
          }, true],
          copyButton(text),
        ]);
      },
    });
  }

  const api = {
    extractNotes(note) { this.open(); if (!ui.main.hidden) extractNotes(note); },
    open() {
      ui.panel.hidden = false;
      document.body.classList.add("assistant-open");
      updateScope();
      updateModeHint();
      showSettings(mode() === "api" && !settings.apiKey);
      if (mode() === "api") loadSdk().catch(() => {}); // préchargement
    },
    close() {
      ui.panel.hidden = true;
      document.body.classList.remove("assistant-open");
    },
    toggle() { ui.panel.hidden ? this.open() : this.close(); },
    isOpen: () => !ui.panel.hidden,
  };
  ui.close.addEventListener("click", () => api.close());
  return api;
}
