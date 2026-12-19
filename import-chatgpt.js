"use strict";

/*
 * Import des conversations ChatGPT.
 *
 * ChatGPT envoie par e-mail une archive .zip (Paramètres > Gestion des données >
 * Exporter les données) qui contient conversations.json. On lit l'archive
 * directement dans le navigateur, sans bibliothèque, puis on garde pour chaque
 * conversation la branche affichée (les réponses régénérées sont écartées).
 */

/* ---------- Lecture d'une archive .zip ---------- */

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Renvoie le contenu des fichiers de l'archive dont le nom passe le filtre. */
async function readZipEntries(buffer, accept) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  // Fin du répertoire central : signature 0x06054b50, cherchée depuis la fin.
  let eocd = -1;
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Archive .zip illisible.");
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const out = [];
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error("Archive .zip abîmée.");
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!accept(name)) continue;
    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const start = localOffset + 30 + lNameLen + lExtraLen;
    const data = bytes.subarray(start, start + compSize);
    if (method === 0) out.push({ name, data });
    else if (method === 8) out.push({ name, data: await inflateRaw(data) });
    else throw new Error(`Compression non prise en charge dans ${name}.`);
  }
  return out;
}

/* ---------- Format ChatGPT ---------- */

function isChatGptExport(data) {
  return Array.isArray(data) && data.length > 0 && data.every((c) => c && typeof c === "object" && c.mapping);
}

function messageText(message) {
  const c = message.content || {};
  if (Array.isArray(c.parts)) {
    return c.parts.map((p) => (typeof p === "string" ? p : p && typeof p.text === "string" ? p.text : "")).join("\n").trim();
  }
  if (typeof c.text === "string") return c.text.trim();
  return "";
}

/** Suit la branche affichée, du dernier message jusqu'à la racine. */
function conversationMessages(conv) {
  const mapping = conv.mapping || {};
  let nodeId = conv.current_node;
  if (!nodeId || !mapping[nodeId]) {
    // Pas de nœud courant : on prend le dernier nœud sans enfant.
    nodeId = Object.keys(mapping).find((id) => !(mapping[id].children || []).length);
  }
  const chain = [];
  const seen = new Set();
  while (nodeId && mapping[nodeId] && !seen.has(nodeId)) {
    seen.add(nodeId);
    chain.push(mapping[nodeId]);
    nodeId = mapping[nodeId].parent;
  }
  return chain.reverse()
    .map((node) => node.message)
    .filter((m) => m && m.author && (m.author.role === "user" || m.author.role === "assistant"))
    .filter((m) => !(m.metadata && m.metadata.is_visually_hidden_from_conversation))
    .filter((m) => !m.content || !["thoughts", "reasoning_recap", "code", "execution_output"].includes(m.content.content_type))
    .map((m) => ({ role: m.author.role, text: messageText(m), time: m.create_time }))
    .filter((m) => m.text);
}

function transcript(messages) {
  return messages.map((m) => `${m.role === "user" ? "Moi" : "ChatGPT"} :\n${m.text}`).join("\n\n");
}

/** Lit un fichier choisi par la personne : archive .zip ou conversations.json. */
async function readChatGptFile(file) {
  let raw = [];
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  if (isZip) {
    if (typeof DecompressionStream === "undefined") throw new Error("Ce navigateur ne sait pas ouvrir les .zip. Ouvrez l'archive et choisissez conversations.json.");
    const entries = await readZipEntries(await file.arrayBuffer(), (n) => /(^|\/)conversations[^/]*\.json$/i.test(n));
    if (!entries.length) throw new Error("Pas de fichier conversations.json dans cette archive.");
    const decoder = new TextDecoder();
    for (const e of entries) raw = raw.concat(JSON.parse(decoder.decode(e.data)));
  } else {
    raw = JSON.parse(await file.text());
  }
  if (!isChatGptExport(raw)) return null;
  return raw.map((conv, i) => {
    const messages = conversationMessages(conv);
    return {
      key: conv.id || conv.conversation_id || String(i),
      title: (conv.title || "Conversation sans titre").trim(),
      date: conv.create_time ? new Date(conv.create_time * 1000) : null,
      updated: conv.update_time ? new Date(conv.update_time * 1000) : null,
      messages,
    };
  }).filter((c) => c.messages.length)
    .sort((a, b) => (b.updated || b.date || 0) - (a.updated || a.date || 0));
}
