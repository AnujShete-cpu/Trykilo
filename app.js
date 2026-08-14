const DB_NAME = "memory-dashboard-v1";
const STORE = "vault";
const KEY = "state";

const defaultState = {
  profile: {
    name: "",
    interests: "AI tools, research, product ideas, learning",
    apiMode: "auto",
    supabaseUrl: "",
    supabaseAnonKey: ""
  },
  saves: [],
  messages: [
    {
      role: "assistant",
      text: "Ask me about your saved links and notes. I can summarize, connect themes, and suggest what to revisit next."
    }
  ]
};

const routeMeta = {
  chat: ["Personal knowledge vault", "Chat"],
  saved: ["Capture links and notes", "Saved"],
  threads: ["Patterns across your library", "Threads"],
  recs: ["What to read next", "Recs"],
  profile: ["Preferences and backups", "Profile"]
};

let state = structuredClone(defaultState);
let db;
let storageMode = "indexeddb";
let cloudClient;
let selectedSaveId = "";
let editingSaveId = "";

const $ = (selector) => document.querySelector(selector);
const emptyTemplate = $("#emptyTemplate");

function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function tx(mode = "readonly") {
  return db.transaction(STORE, mode).objectStore(STORE);
}

function readState() {
  if (storageMode === "localstorage") {
    try {
      return Promise.resolve(JSON.parse(localStorage.getItem("memory-dashboard-state")) || structuredClone(defaultState));
    } catch {
      return Promise.resolve(structuredClone(defaultState));
    }
  }
  return new Promise((resolve) => {
    const request = tx().get(KEY);
    request.onsuccess = () => resolve(request.result || structuredClone(defaultState));
    request.onerror = () => resolve(structuredClone(defaultState));
  });
}

function writeState() {
  if (storageMode === "localstorage") {
    localStorage.setItem("memory-dashboard-state", JSON.stringify(state));
    localStorage.setItem("memory-dashboard-last-backup", JSON.stringify(state));
    updateStorageStatus("Local fallback synced");
    return Promise.resolve();
  }
  localStorage.setItem("memory-dashboard-last-backup", JSON.stringify(state));
  return new Promise((resolve, reject) => {
    const request = tx("readwrite").put(state, KEY);
    request.onsuccess = () => {
      updateStorageStatus();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

function normalizeLoadedState(loaded) {
  const merged = {
    profile: { ...defaultState.profile, ...(loaded.profile || {}) },
    saves: Array.isArray(loaded.saves) ? loaded.saves : [],
    messages: Array.isArray(loaded.messages) ? loaded.messages : defaultState.messages
  };
  merged.saves = merged.saves.map((item) => ({
    id: item.id || uid(),
    title: item.title || hostFromUrl(item.url) || "Untitled save",
    url: item.url || "",
    tags: Array.isArray(item.tags) ? item.tags : normalizeTags(item.tags || ""),
    notes: item.notes || "",
    summary: item.summary || "",
    content: item.content || "",
    createdAt: item.createdAt || item.created_at || new Date().toISOString(),
    updatedAt: item.updatedAt || item.updated_at || new Date().toISOString()
  }));
  merged.messages = merged.messages.map((message) => ({
    id: message.id || uid(),
    role: message.role === "user" ? "user" : "assistant",
    text: message.text || "",
    createdAt: message.createdAt || message.created_at || new Date().toISOString()
  }));
  return merged;
}

function updateStorageStatus(message = "Local vault synced") {
  const count = state.saves.length;
  $("#storageStatus").textContent = `${message} - ${count} saved ${count === 1 ? "item" : "items"}`;
}

function setCloudStatus(message) {
  const status = $("#cloudStatus");
  if (status) status.textContent = message;
}

function getSupabaseClient() {
  const url = state.profile.supabaseUrl;
  const anonKey = state.profile.supabaseAnonKey;
  if (!url || !anonKey) throw new Error("Add Supabase URL and anon key in Profile first.");
  if (!window.supabase?.createClient) throw new Error("Supabase library did not load. Check your internet connection.");
  if (!cloudClient || cloudClient.supabaseUrl !== url || cloudClient.supabaseAnonKey !== anonKey) {
    cloudClient = window.supabase.createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });
    cloudClient.supabaseUrl = url;
    cloudClient.supabaseAnonKey = anonKey;
  }
  return cloudClient;
}

async function requireCloudUser() {
  const client = getSupabaseClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) throw new Error("Sign in to Supabase first.");
  return { client, user: data.user };
}

async function refreshCloudStatus() {
  try {
    const client = getSupabaseClient();
    const { data } = await client.auth.getSession();
    setCloudStatus(data.session ? `Cloud signed in as ${data.session.user.email || data.session.user.id}` : "Cloud configured. Sign in to sync.");
  } catch {
    setCloudStatus("Cloud sync not connected.");
  }
}

function saveToRow(item, userId) {
  return {
    id: item.id,
    user_id: userId,
    title: item.title || "Untitled save",
    url: item.url || "",
    tags: item.tags || [],
    notes: item.notes || "",
    summary: item.summary || "",
    content: item.content || "",
    created_at: item.createdAt,
    updated_at: item.updatedAt
  };
}

function rowToSave(row) {
  return {
    id: row.id,
    title: row.title,
    url: row.url || "",
    tags: row.tags || [],
    notes: row.notes || "",
    summary: row.summary || "",
    content: row.content || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function messageToRow(message, userId) {
  return {
    id: message.id,
    user_id: userId,
    role: message.role,
    text: message.text,
    created_at: message.createdAt
  };
}

function rowToMessage(row) {
  return {
    id: row.id,
    role: row.role,
    text: row.text,
    createdAt: row.created_at
  };
}

async function pushToCloud() {
  const { client, user } = await requireCloudUser();
  setCloudStatus("Pushing local vault to Supabase...");

  const profileRow = {
    id: user.id,
    display_name: state.profile.name || "",
    interests: state.profile.interests || "",
    api_mode: state.profile.apiMode || "auto"
  };
  const { error: profileError } = await client.from("memory_profiles").upsert(profileRow);
  if (profileError) throw profileError;

  const { error: deleteSavesError } = await client.from("memory_saves").delete().eq("user_id", user.id);
  if (deleteSavesError) throw deleteSavesError;
  if (state.saves.length) {
    const { error } = await client.from("memory_saves").insert(state.saves.map((item) => saveToRow(item, user.id)));
    if (error) throw error;
  }

  const { error: deleteMessagesError } = await client.from("memory_messages").delete().eq("user_id", user.id);
  if (deleteMessagesError) throw deleteMessagesError;
  if (state.messages.length) {
    const { error } = await client.from("memory_messages").insert(state.messages.map((message) => messageToRow(message, user.id)));
    if (error) throw error;
  }

  setCloudStatus(`Cloud synced - ${state.saves.length} saves and ${state.messages.length} messages.`);
}

async function pullFromCloud() {
  const { client } = await requireCloudUser();
  setCloudStatus("Pulling Supabase vault...");

  const [profileResult, savesResult, messagesResult] = await Promise.all([
    client.from("memory_profiles").select("*").maybeSingle(),
    client.from("memory_saves").select("*").order("created_at", { ascending: false }),
    client.from("memory_messages").select("*").order("created_at", { ascending: true })
  ]);

  if (profileResult.error) throw profileResult.error;
  if (savesResult.error) throw savesResult.error;
  if (messagesResult.error) throw messagesResult.error;

  const cloudProfile = profileResult.data
    ? {
        name: profileResult.data.display_name || "",
        interests: profileResult.data.interests || "",
        apiMode: profileResult.data.api_mode || "auto"
      }
    : {};

  state = normalizeLoadedState({
    profile: {
      ...state.profile,
      ...cloudProfile,
      supabaseUrl: state.profile.supabaseUrl,
      supabaseAnonKey: state.profile.supabaseAnonKey
    },
    saves: (savesResult.data || []).map(rowToSave),
    messages: (messagesResult.data || []).map(rowToMessage)
  });
  await writeState();
  renderAll();
  setCloudStatus(`Pulled ${state.saves.length} saves from Supabase.`);
}

function normalizeTags(value) {
  return value
    .split(",")
    .map((tag) => tag.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 8);
}

function hostFromUrl(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "note";
  }
}

function safeExternalUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : "";
  } catch {
    return "";
  }
}

function formatSavedDate(value) {
  const date = value ? new Date(value) : new Date();
  return date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

function sourceName(item) {
  const host = hostFromUrl(item.url);
  if (host.includes("instagram")) return "Instagram";
  if (host.includes("youtube") || host.includes("youtu.be")) return "YouTube";
  if (host.includes("tiktok")) return "TikTok";
  if (host === "note") return "Note";
  return host.split(".")[0].replace(/^\w/, (letter) => letter.toUpperCase());
}

function words(text) {
  return (text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 3);
}

function localSummary(item) {
  const source = [item.title, item.notes, item.content].filter(Boolean).join(" ");
  const text = source.trim();
  if (!text) return "Saved for later. Add notes or refresh the summary when you have more context.";
  const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [text];
  return sentences.slice(0, 2).join(" ").slice(0, 420);
}

async function fetchReadableText(url) {
  if (!url) return "";
  const readerUrl = `https://r.jina.ai/http://${url.replace(/^https?:\/\//, "")}`;
  const response = await fetch(readerUrl, { headers: { Accept: "text/plain" } });
  if (!response.ok) throw new Error("Reader API unavailable");
  const text = await response.text();
  return text.replace(/\s+/g, " ").slice(0, 9000);
}

async function aiText(prompt) {
  if (state.profile.apiMode === "local") throw new Error("API disabled");
  const url = `https://text.pollinations.ai/${encodeURIComponent(prompt)}?model=openai&seed=42`;
  const response = await fetch(url);
  if (!response.ok) throw new Error("Text API unavailable");
  return (await response.text()).trim();
}

async function enrichSave(item) {
  let content = item.notes || "";
  if (item.url) {
    try {
      content = await fetchReadableText(item.url);
    } catch {
      content = item.notes || "";
    }
  }

  try {
    const prompt = `Summarize this saved item in 2 concise sentences and list 3 short tags. Return plain text only.\nTitle: ${item.title}\nURL: ${item.url}\nText: ${content.slice(0, 5000)}`;
    item.summary = (await aiText(prompt)).slice(0, 700);
  } catch {
    item.summary = localSummary({ ...item, content });
  }

  item.content = content.slice(0, 5000);
  item.updatedAt = new Date().toISOString();
  return item;
}

function cardFor(item) {
  const card = document.createElement("article");
  card.className = "card";
  const safeHref = safeExternalUrl(item.url);
  const href = safeHref ? `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noreferrer">${hostFromUrl(item.url)}</a>` : "<span>private note</span>";
  card.innerHTML = `
    <div class="card-title">
      <h3>${escapeHtml(item.title || hostFromUrl(item.url))}</h3>
      ${href}
    </div>
    <p class="summary">${escapeHtml(item.summary || localSummary(item))}</p>
    <div class="tag-row">${item.tags.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("")}</div>
    <div class="card-actions">
      <button type="button" data-action="open" data-id="${item.id}">Open detail</button>
      <button type="button" data-action="resummarize" data-id="${item.id}">Refresh summary</button>
      <button class="ghost-button" type="button" data-action="chat" data-id="${item.id}">Ask about this</button>
      <button class="ghost-button" type="button" data-action="delete" data-id="${item.id}">Delete</button>
    </div>
  `;
  return card;
}

function detailFor(item) {
  if (!item) {
    return `
      <div class="empty-state">
        <h3>No saved URL yet</h3>
        <p>Use the plus button or paste a URL above to create your first saved page.</p>
      </div>
    `;
  }

  const host = item.url ? hostFromUrl(item.url) : "private note";
  const exactUrl = item.url || "No URL saved for this note";
  const title = item.title || host;
  const summary = item.summary || localSummary(item);
  const source = sourceName(item);
  const sourceHref = safeExternalUrl(item.url);
  const hrefAttr = sourceHref ? `href="${escapeHtml(sourceHref)}" target="_blank" rel="noreferrer"` : `href="#saved"`;
  const tags = [source, "Recommendation", ...item.tags.filter((tag) => tag.toLowerCase() !== source.toLowerCase()).slice(0, 3)];

  return `
    <div class="saved-media">
      <div class="media-fallback">
        <div>
          <strong>${escapeHtml(source)}</strong>
          <span>${escapeHtml(host)}</span>
        </div>
      </div>
      <div class="media-controls" aria-hidden="true">
        <span>play</span>
        <span>0:00 / 0:40</span>
        <div class="fake-progress"><span></span></div>
        <span>sound</span>
        <span>full</span>
        <span>menu</span>
      </div>
    </div>
    <a class="source-host" ${hrefAttr}>${escapeHtml(host)}</a>
    <a class="saved-url" ${hrefAttr}>${escapeHtml(exactUrl)}</a>
    <h2>${escapeHtml(title)}</h2>
    <div class="saved-pill-row">
      ${tags.map((tag, index) => `<span class="saved-pill ${index === 0 ? "primary" : ""}">${escapeHtml(tag)}</span>`).join("")}
    </div>
    <p class="saved-date">Saved on ${formatSavedDate(item.createdAt)}</p>
    <div class="saved-actions-large">
      <a class="saved-action" ${hrefAttr}>
        <span class="action-circle">open</span>
        <span>Source</span>
      </a>
      <button class="saved-action action-button" type="button" data-detail-action="share" data-id="${item.id}">
        <span class="action-circle">link</span>
        <span>Share</span>
      </button>
      <button class="saved-action action-button" type="button" data-detail-action="edit" data-id="${item.id}">
        <span class="action-circle">edit</span>
        <span>Edit</span>
      </button>
    </div>
    <section class="saved-section">
      <h3>AI Summary</h3>
      <p class="summary">${escapeHtml(summary)}</p>
    </section>
  `;
}

function escapeHtml(value = "") {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function renderSaved() {
  const query = $("#savedSearch").value.trim().toLowerCase();
  const list = $("#savedList");
  const filtered = state.saves.filter((item) => {
    const haystack = [item.title, item.url, item.notes, item.summary, item.tags.join(" ")].join(" ").toLowerCase();
    return haystack.includes(query);
  });
  list.replaceChildren();
  if (!filtered.length) {
    list.append(emptyTemplate.content.cloneNode(true));
    renderSavedDetail();
    return;
  }
  filtered
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .forEach((item) => list.append(cardFor(item)));
  renderSavedDetail();
}

function renderSavedDetail() {
  const detail = $("#savedDetail");
  if (!detail) return;
  if (!selectedSaveId && state.saves[0]) selectedSaveId = state.saves[0].id;
  const selected = state.saves.find((item) => item.id === selectedSaveId) || state.saves[0];
  if (selected) selectedSaveId = selected.id;
  detail.innerHTML = detailFor(selected);
}

function renderContext() {
  const list = $("#contextList");
  list.replaceChildren();
  state.saves.slice(0, 5).forEach((item) => {
    const div = document.createElement("div");
    div.className = "compact-item";
    div.innerHTML = `<strong>${escapeHtml(item.title || hostFromUrl(item.url))}</strong><p>${escapeHtml(item.summary || localSummary(item))}</p>`;
    list.append(div);
  });
  if (!state.saves.length) list.append(emptyTemplate.content.cloneNode(true));
}

function renderMessages() {
  const messages = $("#messages");
  messages.replaceChildren();
  state.messages.forEach((message) => {
    const div = document.createElement("div");
    div.className = `message ${message.role === "user" ? "user" : "assistant"}`;
    div.textContent = message.text;
    messages.append(div);
  });
  messages.scrollTop = messages.scrollHeight;
}

function threadGroups() {
  const map = new Map();
  state.saves.forEach((item) => {
    const tags = item.tags.length ? item.tags : words(`${item.title} ${item.summary}`).slice(0, 3);
    tags.forEach((tag) => {
      if (!map.has(tag)) map.set(tag, []);
      map.get(tag).push(item);
    });
  });
  return [...map.entries()]
    .filter(([, items]) => items.length > 1)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 8);
}

function renderThreads() {
  const list = $("#threadList");
  const groups = threadGroups();
  list.replaceChildren();
  if (!groups.length) return list.append(emptyTemplate.content.cloneNode(true));
  const max = Math.max(...groups.map(([, items]) => items.length));
  groups.forEach(([tag, items]) => {
    const card = document.createElement("article");
    card.className = "thread-card";
    card.innerHTML = `
      <h3>${escapeHtml(tag)}</h3>
      <p class="summary">${items.length} saved items connect around this theme.</p>
      <div class="thread-meter"><span style="width:${Math.max(18, (items.length / max) * 100)}%"></span></div>
      <div class="compact-list">${items.slice(0, 4).map((item) => `<div class="compact-item"><strong>${escapeHtml(item.title || hostFromUrl(item.url))}</strong><p>${escapeHtml(item.summary || localSummary(item))}</p></div>`).join("")}</div>
    `;
    list.append(card);
  });
}

async function recommendationCards() {
  const interests = state.profile.interests || "learning";
  const recent = state.saves.slice(0, 8).map((item) => `${item.title}: ${item.summary}`).join("\n");
  try {
    const text = await aiText(`Based on these interests and saved items, suggest 5 specific things to explore next. Keep each recommendation under 22 words.\nInterests: ${interests}\nSaved:\n${recent}`);
    return text
      .split(/\n+/)
      .map((line) => line.replace(/^[-*\d.)\s]+/, "").trim())
      .filter(Boolean)
      .slice(0, 5);
  } catch {
    const tags = [...new Set(state.saves.flatMap((item) => item.tags))].slice(0, 5);
    return (tags.length ? tags : normalizeTags(interests)).map((tag) => `Find one practical guide or case study about ${tag}.`);
  }
}

async function renderRecs() {
  const list = $("#recsList");
  list.innerHTML = `<div class="empty-state"><h3>Generating...</h3><p>Looking for useful next steps from your saved context.</p></div>`;
  const recs = await recommendationCards();
  list.replaceChildren();
  recs.forEach((rec) => {
    const card = document.createElement("article");
    card.className = "card";
    card.innerHTML = `<h3>${escapeHtml(rec)}</h3><p class="summary">Recommendation source: saved library, interests, and the configured free text API when available.</p>`;
    list.append(card);
  });
}

function answerLocally(question) {
  const qWords = new Set(words(question));
  const ranked = state.saves
    .map((item) => {
      const text = [item.title, item.url, item.notes, item.summary, item.tags.join(" ")].join(" ");
      const score = words(text).filter((word) => qWords.has(word)).length;
      return { item, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .filter(({ score }) => score > 0);

  if (!ranked.length) {
    return "I did not find a close match yet. Save more items or ask using a title, tag, or topic from your library.";
  }

  return ranked
    .map(({ item }) => `${item.title || hostFromUrl(item.url)}: ${item.summary || localSummary(item)}`)
    .join("\n\n");
}

async function askVault(question) {
  const context = state.saves
    .slice(0, 12)
    .map((item) => `Title: ${item.title}\nTags: ${item.tags.join(", ")}\nSummary: ${item.summary}\nNotes: ${item.notes}`)
    .join("\n---\n");
  try {
    return await aiText(`Answer the question using only this personal saved library. If the library does not contain the answer, say what is missing.\nQuestion: ${question}\nLibrary:\n${context}`);
  } catch {
    return answerLocally(question);
  }
}

async function addSave({ title, url, tags, notes }) {
  const item = {
    id: uid(),
    title: title || hostFromUrl(url) || "Untitled save",
    url,
    tags,
    notes,
    summary: "",
    content: "",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  if (editingSaveId) {
    const existing = state.saves.find((save) => save.id === editingSaveId);
    if (existing) {
      existing.title = item.title;
      existing.url = item.url;
      existing.tags = item.tags;
      existing.notes = item.notes;
      existing.updatedAt = new Date().toISOString();
      selectedSaveId = existing.id;
      editingSaveId = "";
      await writeState();
      renderAll();
      const enrichedExisting = await enrichSave(existing);
      state.saves = state.saves.map((save) => (save.id === existing.id ? enrichedExisting : save));
      await writeState();
      renderAll();
      $("#captureSheet").classList.remove("open");
      return;
    }
  }
  state.saves.unshift(item);
  selectedSaveId = item.id;
  await writeState();
  renderAll();
  const enriched = await enrichSave(item);
  state.saves = state.saves.map((save) => (save.id === item.id ? enriched : save));
  await writeState();
  renderAll();
  $("#captureSheet").classList.remove("open");
}

function setRoute(route) {
  const active = routeMeta[route] ? route : "chat";
  document.body.dataset.route = active;
  document.querySelectorAll(".view").forEach((view) => view.classList.remove("active"));
  document.querySelectorAll(".nav-link").forEach((link) => link.classList.toggle("active", link.dataset.route === active));
  $(`#view-${active}`).classList.add("active");
  $("#routeEyebrow").textContent = routeMeta[active][0];
  $("#routeTitle").textContent = routeMeta[active][1];
  if (active === "recs") renderRecs();
  if (active === "saved") renderSavedDetail();
}

function renderProfile() {
  $("#profileName").value = state.profile.name || "";
  $("#profileInterests").value = state.profile.interests || "";
  $("#apiMode").value = state.profile.apiMode || "auto";
  $("#supabaseUrl").value = state.profile.supabaseUrl || "";
  $("#supabaseAnonKey").value = state.profile.supabaseAnonKey || "";
  refreshCloudStatus();
}

function renderAll() {
  renderSaved();
  renderContext();
  renderMessages();
  renderThreads();
  renderProfile();
  updateStorageStatus();
}

function downloadBackup() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `memory-dashboard-backup-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

function bindEvents() {
  window.addEventListener("hashchange", () => setRoute(location.hash.slice(1)));
  $("#quickSaveForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const url = $("#quickUrl").value.trim();
    if (!url) return;
    $("#quickUrl").value = "";
    await addSave({ title: hostFromUrl(url), url, tags: [hostFromUrl(url).split(".")[0]], notes: "" });
    location.hash = "saved";
  });

  $("#saveForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    await addSave({
      title: $("#saveTitle").value.trim(),
      url: $("#saveUrl").value.trim(),
      tags: normalizeTags($("#saveTags").value),
      notes: $("#saveNotes").value.trim()
    });
    event.target.reset();
    $("#draftStatus").textContent = "Saved and synced locally.";
  });

  $("#summarizeDraft").addEventListener("click", async () => {
    $("#draftStatus").textContent = "Creating a draft summary...";
    const item = {
      title: $("#saveTitle").value.trim(),
      url: $("#saveUrl").value.trim(),
      tags: normalizeTags($("#saveTags").value),
      notes: $("#saveNotes").value.trim()
    };
    const enriched = await enrichSave(item);
    $("#draftStatus").textContent = enriched.summary;
  });

  $("#savedSearch").addEventListener("input", renderSaved);

  $("#savedList").addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const item = state.saves.find((save) => save.id === button.dataset.id);
    if (!item) return;
    if (button.dataset.action === "delete") {
      state.saves = state.saves.filter((save) => save.id !== item.id);
      if (selectedSaveId === item.id) selectedSaveId = state.saves[0]?.id || "";
      await writeState();
      renderAll();
    }
    if (button.dataset.action === "open") {
      selectedSaveId = item.id;
      $("#captureSheet").classList.remove("open");
      renderSavedDetail();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    if (button.dataset.action === "resummarize") {
      button.textContent = "Refreshing...";
      const enriched = await enrichSave(item);
      state.saves = state.saves.map((save) => (save.id === item.id ? enriched : save));
      await writeState();
      renderAll();
    }
    if (button.dataset.action === "chat") {
      location.hash = "chat";
      $("#chatInput").value = `What should I remember about ${item.title}?`;
      $("#chatInput").focus();
    }
  });

  $("#chatForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const question = $("#chatInput").value.trim();
    if (!question) return;
    $("#chatInput").value = "";
    state.messages.push({ role: "user", text: question });
    state.messages.push({ role: "assistant", text: "Thinking through your saved library..." });
    renderMessages();
    const answer = await askVault(question);
    state.messages[state.messages.length - 1].text = answer;
    await writeState();
    renderMessages();
  });

  $("#profileForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    state.profile = {
      name: $("#profileName").value.trim(),
      interests: $("#profileInterests").value.trim(),
      apiMode: $("#apiMode").value,
      supabaseUrl: $("#supabaseUrl").value.trim(),
      supabaseAnonKey: $("#supabaseAnonKey").value.trim()
    };
    cloudClient = null;
    await writeState();
    updateStorageStatus("Preferences saved");
    await refreshCloudStatus();
  });

  $("#exportData").addEventListener("click", downloadBackup);
  $("#exportQuick").addEventListener("click", downloadBackup);
  $("#refreshRecs").addEventListener("click", renderRecs);
  $("#refreshThreads").addEventListener("click", renderThreads);
  $("#openCapture").addEventListener("click", () => {
    location.hash = "saved";
    editingSaveId = "";
    $("#saveForm").reset();
    $("#draftStatus").textContent = "";
    $("#captureSheet").classList.toggle("open");
  });
  $("#backToLibrary").addEventListener("click", () => {
    $("#captureSheet").classList.toggle("open");
    document.querySelector(".saved-library-strip")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $("#shareCurrent").addEventListener("click", async () => {
    const item = state.saves.find((save) => save.id === selectedSaveId) || state.saves[0];
    if (!item?.url) return;
    await navigator.clipboard?.writeText(item.url);
    $("#draftStatus").textContent = "Copied saved URL.";
  });
  $("#savedDetail").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-detail-action]");
    if (!button) return;
    const item = state.saves.find((save) => save.id === button.dataset.id);
    if (!item) return;
    if (button.dataset.detailAction === "share") {
      await navigator.clipboard?.writeText(item.url || item.title);
      setCloudStatus("Saved URL copied.");
    }
    if (button.dataset.detailAction === "edit") {
      editingSaveId = item.id;
      $("#saveTitle").value = item.title || "";
      $("#saveUrl").value = item.url || "";
      $("#saveTags").value = item.tags.join(", ");
      $("#saveNotes").value = item.notes || "";
      $("#captureSheet").classList.add("open");
      $("#captureSheet").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  $("#importData").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    const imported = JSON.parse(await file.text());
    state = {
      profile: { ...defaultState.profile, ...(imported.profile || {}) },
      saves: Array.isArray(imported.saves) ? imported.saves : [],
      messages: Array.isArray(imported.messages) ? imported.messages : defaultState.messages
    };
    state = normalizeLoadedState(state);
    await writeState();
    renderAll();
  });

  $("#clearData").addEventListener("click", async () => {
    if (!confirm("Clear every saved item, chat message, and preference in this browser?")) return;
    state = structuredClone(defaultState);
    await writeState();
    renderAll();
  });

  $("#seedDemo").addEventListener("click", async () => {
    const examples = [
      {
        title: "Building reliable personal knowledge tools",
        url: "",
        tags: ["knowledge", "backup", "workflow"],
        notes: "A good personal vault should make capture fast, make retrieval conversational, and make backups obvious."
      },
      {
        title: "AI reading assistant checklist",
        url: "",
        tags: ["ai", "summary", "learning"],
        notes: "Summaries should keep source links, state uncertainty, and let the user export data in a portable format."
      }
    ];
    for (const item of examples) await addSave(item);
  });

  $("#supabaseSignIn").addEventListener("click", async () => {
    try {
      const email = $("#supabaseEmail").value.trim();
      if (!email) throw new Error("Enter your email first.");
      const client = getSupabaseClient();
      setCloudStatus("Sending Supabase sign-in email...");
      const { error } = await client.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: location.href.split("#")[0] }
      });
      if (error) throw error;
      setCloudStatus("Check your email for the Supabase sign-in link.");
    } catch (error) {
      setCloudStatus(error.message);
    }
  });

  $("#supabaseSignOut").addEventListener("click", async () => {
    try {
      const client = getSupabaseClient();
      await client.auth.signOut();
      setCloudStatus("Signed out of Supabase.");
    } catch (error) {
      setCloudStatus(error.message);
    }
  });

  $("#pushCloud").addEventListener("click", async () => {
    try {
      await pushToCloud();
    } catch (error) {
      setCloudStatus(`Cloud push failed: ${error.message}`);
    }
  });

  $("#pullCloud").addEventListener("click", async () => {
    try {
      await pullFromCloud();
    } catch (error) {
      setCloudStatus(`Cloud pull failed: ${error.message}`);
    }
  });
}

async function init() {
  try {
    db = await openDb();
  } catch {
    storageMode = "localstorage";
  }
  state = normalizeLoadedState(await readState());
  selectedSaveId = state.saves[0]?.id || "";
  bindEvents();
  renderAll();
  setRoute(location.hash.slice(1) || "chat");
}

init().catch((error) => {
  $("#storageStatus").textContent = `Storage error: ${error.message}`;
});
