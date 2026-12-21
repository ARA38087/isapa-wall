// Shared logic for the phone page, the wall and the moderator page.
import { CONFIG } from "./config.js";

export const params = new URLSearchParams(location.search);
export const isDemo = params.has("demo");

export function isConfigured() {
  const k = CONFIG.firebase && CONFIG.firebase.apiKey;
  return !!k && !k.startsWith("PASTE");
}

export const EVENT_START = new Date(CONFIG.eventStart).getTime();
export const EVENT_END = new Date(CONFIG.eventEnd).getTime();

// ---------- Cleaning answers ----------
// Display text: tidy spaces, remove hidden direction-control characters. Keeps every script and emoji.
export function cleanAnswer(raw) {
  return String(raw || "")
    .normalize("NFC")
    .replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

// Key: used to merge identical answers ("Inclusion", "inclusion!", Arabic with or without vowel marks).
export function answerKey(text) {
  return cleanAnswer(text)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")              // Arabic vowel marks and tatweel
    .replace(/[.,!?;:"'“”‘’«»()\[\]{}…،؟؛¿¡。、！？]+/gu, "")   // punctuation
    .replace(/\s+/gu, " ")
    .trim();
}

export const wordCount = (t) => (t ? t.split(" ").length : 0);
export const charCount = (t) => Array.from(t).length;

const BLOCKED = (CONFIG.blockedWords || []).map((w) => answerKey(w)).filter(Boolean);
export function isBlocked(key) {
  if (!BLOCKED.length) return false;
  const tokens = key.split(" ");
  return BLOCKED.some((b) => tokens.includes(b) || (Array.from(b).length >= 4 && key.includes(b)));
}

export function phoneUrl() {
  if (CONFIG.phoneUrl) return CONFIG.phoneUrl;
  const u = new URL("./", location.href);
  if (isDemo) u.search = "?demo";
  return u.href;
}

// ---------- Backends ----------
export async function connectBackend() {
  if (isDemo) return demoBackend();
  if (!isConfigured()) return null;
  return firebaseBackend();
}

async function firebaseBackend() {
  const fb = await import("./vendor/firebase.js");
  const app = fb.initializeApp(CONFIG.firebase);
  const db = fb.getFirestore(app);
  const auth = fb.getAuth(app);
  const stateRef = fb.doc(db, "moderation", "state");

  return {
    mode: "live",
    async phoneUser() {
      await auth.authStateReady();
      if (auth.currentUser) return auth.currentUser.uid;
      const cred = await fb.signInAnonymously(auth);
      return cred.user.uid;
    },
    async mySlots(uid) {
      const out = [];
      for (let n = 1; n <= CONFIG.answersPerPhone; n++) {
        const s = await fb.getDoc(fb.doc(db, "answers", `${uid}_${n}`));
        if (s.exists()) out.push({ n, text: String(s.data().text || "") });
      }
      return out;
    },
    async submit(uid, n, text, key) {
      await fb.setDoc(fb.doc(db, "answers", `${uid}_${n}`), {
        text, key, uid, createdAt: fb.serverTimestamp()
      });
    },
    watchAnswers(cursor, onChanges, onError) {
      const q = fb.query(
        fb.collection(db, "answers"),
        fb.where("createdAt", ">=", new fb.Timestamp(cursor.s, cursor.n)),
        fb.orderBy("createdAt")
      );
      return fb.onSnapshot(q, (snap) => {
        const added = [], removed = [];
        snap.docChanges().forEach((ch) => {
          if (ch.type === "removed") { removed.push(ch.doc.id); return; }
          const d = ch.doc.data();
          if (!d.createdAt) return;
          added.push({
            id: ch.doc.id, text: String(d.text || ""), key: String(d.key || ""),
            ts: d.createdAt.toMillis(), s: d.createdAt.seconds, n: d.createdAt.nanoseconds
          });
        });
        onChanges(added, removed, snap.metadata.fromCache);
      }, onError);
    },
    watchState(cb, onError) {
      return fb.onSnapshot(stateRef, (s) => {
        const d = s.exists() ? s.data() : {};
        cb({ epoch: d.epoch || 0, hiddenKeys: Array.isArray(d.hiddenKeys) ? d.hiddenKeys : [] });
      }, onError);
    },
    onModerator(cb) {
      return fb.onAuthStateChanged(auth, (u) => cb(u && !u.isAnonymous ? { email: u.email } : null));
    },
    async signInModerator() { await fb.signInWithPopup(auth, new fb.GoogleAuthProvider()); },
    async signOut() { await fb.signOut(auth); },
    async setHidden(key, hidden) {
      await fb.setDoc(stateRef, { hiddenKeys: hidden ? fb.arrayUnion(key) : fb.arrayRemove(key) }, { merge: true });
    },
    async clearAll(onProgress) {
      const snap = await fb.getDocs(fb.collection(db, "answers"));
      const docs = snap.docs;
      for (let i = 0; i < docs.length; i += 400) {
        const b = fb.writeBatch(db);
        docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
        await b.commit();
        if (onProgress) onProgress(Math.min(i + 400, docs.length), docs.length);
      }
      await fb.setDoc(stateRef, { epoch: Date.now(), hiddenKeys: [] });
    }
  };
}

// Demo mode: works without Firebase, inside one browser (open the wall and the phone page in two tabs).
const DEMO_SAMPLES = [
  "inclusion", "community", "family", "friendship", "Bridging the Gaps", "belonging", "joy of movement",
  "everyone plays", "hope", "home", "عيلة", "أمل", "دمج", "aile", "dostluk", "kapsayıcılık", "familia",
  "inclusión", "communauté", "partage", "仲間", "함께", "共融", "inclusão", "Gemeinschaft",
  "αλληλεγγύη", "समावेश", "yhteisö", "umoja", "pobal", "juntos", "community", "inclusion", "family",
  "friendship", "inclusion", "community", "عيلة", "hope", "inclusion", "belonging", "aile"
];

function demoBackend() {
  const LS = "isapa-demo-answers", ST = "isapa-demo-state";
  const bc = "BroadcastChannel" in window ? new BroadcastChannel("isapa-demo") : null;
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const toCursorFields = (ts) => ({ s: Math.floor(ts / 1000), n: (ts % 1000) * 1e6 });

  if (!read(LS, null)) {
    const now = Date.now();
    write(LS, DEMO_SAMPLES.map((t, i) => {
      const ts = now - (DEMO_SAMPLES.length - i) * 60000;
      return { id: "seed" + i, text: t, key: answerKey(t), ts, ...toCursorFields(ts) };
    }));
  }
  const listeners = new Set(), stateListeners = new Set();
  function emitLocal(msg) {
    if (msg.type === "add") listeners.forEach((f) => f([msg.a], []));
    if (msg.type === "clear") listeners.forEach((f) => f([], msg.ids));
    if (msg.type === "state") stateListeners.forEach((f) => f(msg.state));
  }
  if (bc) bc.onmessage = (e) => emitLocal(e.data);
  const broadcast = (msg) => { emitLocal(msg); if (bc) bc.postMessage(msg); };

  function add(text, key, id) {
    const ts = Date.now();
    const a = { id: id || "d" + ts + Math.random().toString(36).slice(2, 6), text, key, ts, ...toCursorFields(ts) };
    const all = read(LS, []); all.push(a); write(LS, all);
    broadcast({ type: "add", a });
  }

  return {
    mode: "demo",
    async phoneUser() {
      let id = read("isapa-demo-uid", null);
      if (!id) { id = "demo-" + Math.random().toString(36).slice(2, 10); write("isapa-demo-uid", id); }
      return id;
    },
    async mySlots(uid) {
      return read(LS, []).filter((a) => a.id.startsWith(uid + "_"))
        .map((a) => ({ n: Number(a.id.split("_").pop()), text: a.text }));
    },
    async submit(uid, n, text, key) {
      const id = `${uid}_${n}`;
      if (read(LS, []).some((a) => a.id === id)) { const e = new Error("exists"); e.code = "permission-denied"; throw e; }
      await new Promise((r) => setTimeout(r, 400));
      add(text, key, id);
    },
    addRandom() { const t = DEMO_SAMPLES[Math.floor(Math.random() * DEMO_SAMPLES.length)]; add(t, answerKey(t)); },
    watchAnswers(cursor, onChanges) {
      const since = cursor.s * 1000 + Math.floor(cursor.n / 1e6);
      setTimeout(() => onChanges(read(LS, []).filter((a) => a.ts >= since), [], false), 50);
      listeners.add(onChanges);
      return () => listeners.delete(onChanges);
    },
    watchState(cb) {
      setTimeout(() => cb(read(ST, { epoch: 0, hiddenKeys: [] })), 20);
      stateListeners.add(cb);
      return () => stateListeners.delete(cb);
    },
    onModerator(cb) { setTimeout(() => cb({ email: "demo moderator" }), 20); return () => {}; },
    async signInModerator() {}, async signOut() {},
    async setHidden(key, hidden) {
      const st = read(ST, { epoch: 0, hiddenKeys: [] });
      const set = new Set(st.hiddenKeys); hidden ? set.add(key) : set.delete(key);
      st.hiddenKeys = [...set]; write(ST, st); broadcast({ type: "state", state: st });
    },
    async clearAll() {
      const ids = read(LS, []).map((a) => a.id);
      write(LS, []);
      const st = { epoch: Date.now(), hiddenKeys: [] }; write(ST, st);
      broadcast({ type: "clear", ids }); broadcast({ type: "state", state: st });
    }
  };
}

// ---------- Answer store with a local cache ----------
// The wall and the moderator page keep a copy of the answers in this browser, so reloading the page
// only downloads NEW answers. This keeps you far inside Firebase's free daily limits.
export class AnswerStore {
  constructor(backend, cacheKey, { onUpdate, onError } = {}) {
    this.backend = backend;
    this.cacheKey = cacheKey + (backend.mode === "demo" ? "-demo" : "-" + (CONFIG.firebase.projectId || ""));
    this.onUpdate = onUpdate || (() => {});
    this.onError = onError || (() => {});
    this.answers = new Map();
    this.hidden = new Set();
    this.epoch = null;
    this.cursor = { s: 0, n: 0 };
    this.unsubAnswers = null;
    this.saveTimer = null;
    this.live = false;
  }
  loadCache() {
    try {
      const c = JSON.parse(localStorage.getItem(this.cacheKey));
      if (c && c.v === 1) {
        this.epoch = c.epoch; this.cursor = c.cursor || this.cursor;
        this.hidden = new Set(c.hidden || []);
        for (const a of c.answers || []) this.answers.set(a[0], { id: a[0], text: a[1], key: a[2], ts: a[3] });
      }
    } catch {}
  }
  saveCache() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(this.cacheKey, JSON.stringify({
          v: 1, epoch: this.epoch, cursor: this.cursor, hidden: [...this.hidden],
          answers: [...this.answers.values()].map((a) => [a.id, a.text, a.key, a.ts])
        }));
      } catch {}
    }, 1500);
  }
  reset() { this.answers.clear(); this.cursor = { s: 0, n: 0 }; }
  start() {
    this.loadCache();
    if (this.answers.size) this.onUpdate({ added: [], fromCache: true });
    this.backend.watchState((st) => {
      const epochChanged = this.epoch !== st.epoch;
      this.hidden = new Set(st.hiddenKeys);
      if (epochChanged) {
        if (this.epoch !== null) this.reset();
        else if (this.answers.size) this.reset();  // cache from an old session
        this.epoch = st.epoch;
        this.listenAnswers();
      }
      this.saveCache();
      this.onUpdate({ added: [], stateChanged: true });
    }, (e) => this.onError(e));
  }
  listenAnswers() {
    if (this.unsubAnswers) this.unsubAnswers();
    this.unsubAnswers = this.backend.watchAnswers(this.cursor, (added, removed, fromCache) => {
      const fresh = [];
      for (const a of added) {
        if (!this.answers.has(a.id)) fresh.push(a);
        this.answers.set(a.id, { id: a.id, text: a.text, key: a.key, ts: a.ts });
        if (a.s > this.cursor.s || (a.s === this.cursor.s && a.n > this.cursor.n)) this.cursor = { s: a.s, n: a.n };
      }
      for (const id of removed) this.answers.delete(id);
      this.live = !fromCache;
      this.saveCache();
      this.onUpdate({ added: fresh, removed, fromCache });
    }, (e) => this.onError(e));
  }
}

export function escapeCsv(v) {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? '"' + s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""') + '"' : s;
}

export function downloadBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
