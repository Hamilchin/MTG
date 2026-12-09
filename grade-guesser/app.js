// Grade Guesser: shows a card from the Star Trek set, takes a guess at its
// 17Lands grade, then reveals the grade and the numbers behind it. Guesses are
// kept in this browser's localStorage.

const GRADES = ["F", "D-", "D", "D+", "C-", "C", "C+", "B-", "B", "B+", "A-", "A", "A+"];
const ROWS = [["A-", "A", "A+"], ["B-", "B", "B+"], ["C-", "C", "C+"], ["D-", "D", "D+"], ["F"]];
const RARITIES = ["common", "uncommon", "rare", "mythic"];
const COLORS = [["W", "White"], ["U", "Blue"], ["B", "Black"], ["R", "Red"], ["G", "Green"], ["M", "Multicolor"], ["C", "Colorless"]];
const PAIR_NAMES = { WU: "Azorius", UB: "Dimir", BR: "Rakdos", RG: "Gruul", WG: "Selesnya", WB: "Orzhov", UR: "Izzet", BG: "Golgari", WR: "Boros", UG: "Simic" };
const KEY = { guesses: "trek.guesses.v1", settings: "trek.settings.v1", deck: "trek.deck.v1" };

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pct = (x, d = 1) => (x == null ? "–" : (100 * x).toFixed(d) + "%");
const pp = (x, d = 1) => (x == null ? "–" : (x >= 0 ? "+" : "−") + Math.abs(100 * x).toFixed(d));
const num = (x) => (x == null ? "–" : x.toLocaleString());
const letter = (g) => (g ? g[0] : "C");
const gi = (g) => GRADES.indexOf(g);

const store = {
  get(k, fallback) {
    try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
  },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; }
  },
};

const state = {
  data: null,
  byName: new Map(),
  settings: Object.assign({ rarities: [], colors: [], skipSeen: false, lowData: false }, store.get(KEY.settings, {})),
  guesses: store.get(KEY.guesses, []),
  deck: null,
  phase: "guess",
  sel: null,
  face: 0,
  last: null,
  session: { n: 0, exact: 0, near: 0, streak: 0, best: 0 },
};

// ---------- deck ----------

function colorClass(c) {
  if (!c.colors) return "C";
  return c.colors.length > 1 ? "M" : c.colors;
}

function matches(c, s = state.settings) {
  if (s.rarities.length && !s.rarities.includes(c.rarity)) return false;
  if (s.colors.length) {
    const ok = s.colors.some((k) => (k === "M" ? c.colors.length > 1 : k === "C" ? !c.colors : c.colors.includes(k)));
    if (!ok) return false;
  }
  if (!s.lowData && !c.grade) return false;
  return true;
}

function deckKey() {
  const s = state.settings;
  return JSON.stringify([s.rarities.slice().sort(), s.colors.slice().sort(), s.lowData, s.skipSeen, state.data.built]);
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function buildDeck() {
  const seen = state.settings.skipSeen ? new Set(state.guesses.map((g) => g.n)) : null;
  const names = state.data.cards.filter((c) => matches(c) && !(seen && seen.has(c.name))).map((c) => c.name);
  state.deck = { key: deckKey(), order: shuffle(names), i: 0 };
  saveDeck();
}

function saveDeck() { store.set(KEY.deck, state.deck); }

function loadDeck() {
  const d = store.get(KEY.deck, null);
  if (d && d.key === deckKey() && Array.isArray(d.order) && d.order.every((n) => state.byName.has(n))) {
    state.deck = d;
  } else {
    buildDeck();
  }
}

const current = () => state.byName.get(state.deck.order[state.deck.i]);

// ---------- rendering: filters ----------

function renderFilters() {
  const cards = state.data.cards;
  const s = state.settings;
  $("#rarityChips").innerHTML = RARITIES.map((r) => {
    const n = cards.filter((c) => c.rarity === r && (s.lowData || c.grade)).length;
    return `<button type="button" class="chip" data-rarity="${r}" aria-pressed="${s.rarities.includes(r)}"><i class="rdot ${r}"></i>${r[0].toUpperCase() + r.slice(1)} <small>${n}</small></button>`;
  }).join("");
  $("#colorChips").innerHTML = COLORS.map(([k, label]) => {
    const pip = "WUBRG".includes(k) ? `<i class="pip ${k}" style="width:12px;height:12px"></i>` : "";
    return `<button type="button" class="chip" data-color="${k}" aria-pressed="${s.colors.includes(k)}">${pip}${label}</button>`;
  }).join("");
  $("#skipSeen").checked = s.skipSeen;
  $("#lowData").checked = s.lowData;
  const low = cards.filter((c) => !c.grade).length;
  $("#lowDataCount").textContent = low ? `(${low})` : "";
  $("#lowData").closest(".toggle").hidden = !low;
  const active = s.rarities.length + s.colors.length + (s.skipSeen ? 1 : 0) + (s.lowData ? 1 : 0);
  $("#filterCount").textContent = active ? String(active) : "";
}

function changeSettings(fn) {
  fn(state.settings);
  store.set(KEY.settings, state.settings);
  renderFilters();
  buildDeck();
  state.phase = "guess";
  state.sel = null;
  render(true);
}

// ---------- rendering: the stage ----------

function sessionStrip() {
  const s = state.session;
  if (!s.n) return "";
  return `<div class="session">
    <span>This session <b>${s.n}</b></span>
    <span>Exact <b>${s.exact}</b></span>
    <span>Within one <b>${Math.round((100 * s.near) / s.n)}%</b></span>
    <span class="streak">Streak <b>${s.streak}</b>${s.best > 1 ? ` <span class="muted">(best ${s.best})</span>` : ""}</span>
  </div>`;
}

function cardMeta(c) {
  const r = c.rarity[0].toUpperCase() + c.rarity.slice(1);
  const flip = c.img_back ? `<button type="button" class="flip" id="flipBtn"><svg viewBox="0 0 20 20"><path d="M4 8a6 6 0 0 1 11-2M16 12a6 6 0 0 1-11 2M15 3v3h-3M5 17v-3h3"/></svg>Flip</button>` : "";
  const guest = c.guest ? `<span class="sep">·</span><span>Special guest</span>` : "";
  return `<div class="cardmeta"><span><i class="rdot ${c.rarity}" style="display:inline-block;margin-right:5px"></i>${r}</span>${guest}${flip}</div>`;
}

function render(enter = false) {
  const stage = $("#stage");
  const d = state.deck;
  const total = d.order.length;
  $("#progressBar").style.width = total ? `${(100 * (d.i + (state.phase === "reveal" ? 1 : 0))) / total}%` : "0";

  if (!total) {
    stage.innerHTML = `<div class="progress"><div class="bar" id="progressBar"></div></div>
      <div class="empty"><h2>No cards match</h2><p>${state.settings.skipSeen ? "You've guessed every card that matches these filters." : "Try turning a filter off."}</p>
      <button type="button" class="pill" data-act="clearFilters">Clear filters</button></div>`;
    return;
  }
  if (d.i >= total) {
    stage.innerHTML = `<div class="progress"><div class="bar" id="progressBar" style="width:100%"></div></div>
      <div class="empty"><h2>That's the whole deck.</h2><p>You went through all ${total} cards. ${sessionLine()}</p>
      <button type="button" class="pill" data-act="reshuffle">Shuffle and go again</button>
      <button type="button" class="pill" data-act="history">See your record</button></div>`;
    return;
  }

  const c = current();
  const img = state.face && c.img_back ? c.img_back : c.img;
  stage.innerHTML = `<div class="progress"><div class="bar" id="progressBar" style="width:${$("#progressBar")?.style.width || 0}"></div></div>
    ${sessionStrip() ? `<div style="margin:-4px 0 12px">${sessionStrip()}</div>` : ""}
    <div class="play">
      <div class="cardcol">
        <div class="cardwrap ${enter ? "enter" : ""} ${state.phase === "reveal" ? "revealed" : ""} ${state.phase === "reveal" && state.last?.diff === 0 ? "hit" : ""}">
          <div class="shimmer"></div>
          <img alt="${esc(c.name)}" src="${esc(img)}" decoding="async">
        </div>
        ${cardMeta(c)}
      </div>
      <div class="panel" id="panel">${state.phase === "guess" ? guessPanel(c) : revealPanel(c)}</div>
    </div>`;
  const im = $(".cardwrap img", stage);
  const show = () => { im.classList.add("on"); $(".shimmer", stage)?.remove(); };
  if (im.complete && im.naturalWidth) show(); else im.addEventListener("load", show, { once: true });
  // Warm the cache for the next card so it appears instantly.
  const nx = state.byName.get(d.order[d.i + 1]);
  if (nx) new Image().src = nx.img;
}

function guessPanel(c) {
  const d = state.deck;
  const rows = ROWS.map((row) => row.map((g) => `<button type="button" class="g ${letter(g)} ${state.sel === g ? "sel" : ""}" data-grade="${g}">${g}</button>`).join("")).join("");
  const nograde = !c.grade ? `<p class="hint">17Lands doesn't have enough games to grade this one yet, so it won't count toward your record until it does.</p>` : "";
  return `<div class="prompt"><h2>What's its grade?</h2><span class="pos">${d.i + 1} / ${d.order.length}</span></div>
    <div class="grid" role="group" aria-label="Grades">${rows}</div>
    ${nograde}
    <div class="hint"><span class="keys">Keys: <kbd>A</kbd>–<kbd>F</kbd> then <kbd>+</kbd>/<kbd>−</kbd>, <kbd>Enter</kbd> to lock in</span>
    <button type="button" class="linkbtn" data-act="skip">Skip this card</button></div>`;
}

function verdictText(diff, signed) {
  if (diff === 0) return "Bullseye.";
  const dir = signed > 0 ? "You liked it more than the data did." : "The data liked it more than you did.";
  if (diff === 1) return ["One notch off.", dir];
  if (diff === 2) return ["Close. Two notches.", dir];
  if (diff <= 4) return [`Off by ${diff}.`, dir];
  return ["Way off!", dir];
}

function revealPanel(c) {
  const g = state.last;
  const D = state.data;
  let verdict;
  if (c.grade) {
    const t = verdictText(g.diff, g.signed);
    const [msg, dir] = Array.isArray(t) ? t : [t, ""];
    verdict = `<div class="verdict">
      <div class="biggrade c${letter(c.grade)}">${c.grade}</div>
      <div><div class="what">17Lands grade</div><div class="msg">${msg}</div>
      <div class="you">You said <span class="gchip c${letter(g.guess)}">${g.guess}</span>. ${dir}</div></div></div>`;
  } else {
    verdict = `<div class="verdict"><div class="biggrade none">No grade<br>yet</div>
      <div><div class="what">Not enough data</div><div class="msg">Saved for later.</div>
      <div class="you">You said <span class="gchip c${letter(g.guess)}">${g.guess}</span>. It has ${num(c.gih_n)} of the ${D.min_gih} games in hand 17Lands needs; your guess will be scored once it gets there.</div></div></div>`;
  }

  // Where the card and the guess sit on the 13-step scale.
  const cells = GRADES.map((x) => `<i class="c${letter(x)} ${x === c.grade ? "act" : ""}"></i>`).join("");
  const labels = GRADES.map((x) => `<span>${x}</span>`).join("");
  const youLeft = ((gi(g.guess) + 0.5) / 13) * 100;
  const realPos = c.z != null ? Math.max(0, Math.min(12.999, 3 * (c.z + 2 - 1 / 6))) : null;
  const realMark = realPos != null ? `<div class="mark real" style="left:${(realPos / 13) * 100}%">17Lands</div>` : "";
  const scale = `<div class="scale"><div class="mark you" style="left:${youLeft}%">You</div><div class="cells">${cells}</div><div class="labels">${labels}</div>${realMark}</div>`;

  const vs = c.gih_wr != null ? c.gih_wr - D.gih_mean : null;
  const stat = (k, v, s, title, hero = false) =>
    `<div class="stat ${hero ? "hero" : ""}"><div class="k"><abbr title="${esc(title)}">${k}</abbr></div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  const stats = `<div class="stats">
    ${stat("GIH WR", pct(c.gih_wr), vs == null ? "too few games" : `<span class="${vs >= 0 ? "up" : "down"}">${pp(vs)}</span> vs avg ${pct(D.gih_mean)}`, "Win rate in games where the card was in the opening hand or drawn. This is what the grade is based on.", true)}
    ${stat("ALSA", c.alsa?.toFixed(2) ?? "–", "avg last seen at", "Average pick number at which drafters last saw the card in a pack. Lower means it gets taken sooner.")}
    ${stat("ATA", c.ata?.toFixed(2) ?? "–", "avg taken at", "Average pick number at which the card was taken, when someone took it.")}
    ${stat("IWD", c.iwd != null ? pp(c.iwd) + "pp" : "–", "improvement when drawn", "GIH WR minus the win rate in games the card was in the deck but never drawn.")}
    ${stat("GP WR", pct(c.gp_wr), `${num(c.gp_n)} games`, "Win rate of decks that maindecked the card.")}
    ${stat("OH WR", pct(c.oh_wr), "in opening hand", "Win rate when the card was in the opening hand.")}
    ${stat("GD WR", pct(c.gd_wr), "drawn later", "Win rate when the card was drawn after the opening hand.")}
    ${stat("# GIH", num(c.gih_n), "games in hand", "Number of games the card was in hand. More games means a steadier number.")}
  </div>`;

  return `${verdict}${scale}${stats}${pairsBlock(c)}
    <div class="nextbar sticky"><button type="button" class="next" data-act="next" id="nextBtn">Next card <svg viewBox="0 0 20 20"><path d="M5 10h10M11 6l4 4-4 4"/></svg></button></div>
    <div class="ext">${c.scryfall ? `<a href="${esc(c.scryfall)}" target="_blank" rel="noopener">Card on Scryfall</a> · ` : ""}<span class="muted">Win rates from 17Lands Premier Draft data</span></div>`;
}

function pairsBlock(c) {
  const D = state.data;
  const rows = Object.entries(c.pairs || {}).map(([p, v]) => {
    const arch = D.archetypes[p]?.wr;
    return { p, ...v, arch, delta: arch != null ? v.wr - arch : 0, mine: c.colors && [...c.colors].every((x) => p.includes(x)) };
  });
  if (!rows.length) return "";
  rows.sort((a, b) => (b.mine - a.mine) || (b.n - a.n));
  const span = 0.12; // the bar runs from -12 to +12 points around the pair's average
  const html = rows.map((r) => {
    const w = Math.min(Math.abs(r.delta), span) / span * 50;
    const left = r.delta >= 0 ? 50 : 50 - w;
    const weak = r.n < D.pair_solid;
    return `<div class="prow ${weak ? "weak" : ""} ${r.mine ? "mine" : ""}" title="${PAIR_NAMES[r.p]}: ${pct(r.wr)} in ${num(r.n)} games in hand; ${PAIR_NAMES[r.p]} decks win ${pct(r.arch)} overall">
      <div class="pips">${[...r.p].map((x) => `<i class="pip ${x}">${x}</i>`).join("")}</div>
      <div class="ptrack"><div class="rail"></div><div class="fill ${r.delta >= 0 ? "pos" : "neg"}" style="left:${left}%;width:${w}%"></div><div class="tick" style="left:calc(50% - 1px)"></div></div>
      <div class="pval">${pct(r.wr)}<small>${pp(r.delta)} · ${num(r.n)}</small></div>
      <div class="pgrade">${r.grade ? `<span class="gchip c${letter(r.grade)}">${r.grade}</span>` : `<span class="muted" style="font-size:11px">${weak ? "few" : "–"}</span>`}</div>
    </div>`;
  }).join("");
  return `<div class="pairs"><h3>By color pair <small>GIH WR in that pair's decks</small></h3>${html}
    <div class="foot">Bars show the card against the pair's own average win rate (the middle line). Numbers under each rate: points above or below that average, then games in hand. Grades appear once a pair has ${D.pair_solid}+ games; faded rows are small samples.</div></div>`;
}

function sessionLine() {
  const s = state.session;
  if (!s.n) return "";
  return `This session: ${s.exact} exact and ${Math.round((100 * s.near) / s.n)}% within one notch over ${s.n} guesses.`;
}

// ---------- actions ----------

function submit(g) {
  if (state.phase !== "guess" || !GRADES.includes(g)) return;
  const c = current();
  const entry = { n: c.name, g, a: c.grade, w: c.gih_wr, r: c.rarity, t: Date.now() };
  state.guesses.push(entry);
  if (!store.set(KEY.guesses, state.guesses)) toast("Couldn't save to this browser's storage");
  // A reload after the reveal should move on rather than ask about this card again.
  store.set(KEY.deck, { ...state.deck, i: state.deck.i + 1 });
  const diff = c.grade ? Math.abs(gi(g) - gi(c.grade)) : null;
  state.last = { guess: g, diff, signed: c.grade ? gi(g) - gi(c.grade) : 0 };
  if (c.grade) {
    const s = state.session;
    s.n++;
    if (diff === 0) s.exact++;
    if (diff <= 1) { s.near++; s.streak++; s.best = Math.max(s.best, s.streak); } else s.streak = 0;
  }
  state.phase = "reveal";
  state.sel = null;
  render();
  if (diff === 0) sparks();
  if (matchMedia("(max-width: 760px)").matches) $(".verdict")?.scrollIntoView({ behavior: "smooth", block: "start" });
  else $("#nextBtn")?.focus({ preventScroll: true });
}

function next() {
  state.deck.i++;
  saveDeck();
  state.phase = "guess";
  state.sel = null;
  state.face = 0;
  render(true);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function reshuffle() {
  buildDeck();
  state.phase = "guess";
  state.sel = null;
  state.face = 0;
  render(true);
  toast(`Shuffled ${state.deck.order.length} cards`);
}

function select(g) {
  state.sel = g;
  document.querySelectorAll(".g").forEach((b) => b.classList.toggle("sel", b.dataset.grade === g));
}

function sparks() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const r = $(".biggrade")?.getBoundingClientRect();
  if (!r) return;
  const colors = ["var(--gA)", "var(--accent)", "#fff", "var(--mU)"];
  for (let i = 0; i < 26; i++) {
    const s = document.createElement("i");
    s.className = "spark";
    const a = Math.random() * Math.PI * 2, d = 50 + Math.random() * 90;
    s.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;background:${colors[i % 4]};--dx:${Math.cos(a) * d}px;--dy:${Math.sin(a) * d}px;--r:${Math.random() * 360}deg`;
    document.body.appendChild(s);
    setTimeout(() => s.remove(), 1000);
  }
}

let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("on"), 1800);
}

// ---------- record ----------

function scored() {
  // Use the grade stored with the guess; a guess made before the card had a
  // grade is scored against the grade it has now, if any.
  return state.guesses.map((e) => ({ ...e, a: e.a || state.byName.get(e.n)?.grade || null })).filter((e) => e.a);
}

function summarize(list) {
  const n = list.length;
  if (!n) return { n: 0 };
  let exact = 0, near = 0, abs = 0, signed = 0;
  for (const e of list) {
    const d = gi(e.g) - gi(e.a);
    if (d === 0) exact++;
    if (Math.abs(d) <= 1) near++;
    abs += Math.abs(d);
    signed += d;
  }
  return { n, exact: exact / n, near: near / n, mae: abs / n, bias: signed / n };
}

function renderHistory() {
  const all = scored();
  const s = summarize(all);
  const pending = state.guesses.length - all.length;
  const body = $("#historyBody");
  if (!state.guesses.length) {
    body.innerHTML = `<p class="muted">No guesses yet. Your guesses are saved in this browser as you make them.</p>`;
    return;
  }
  const kpi = (k, v, sub) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`;
  const biasTxt = !s.n ? "" : Math.abs(s.bias) < 0.15 ? "no lean either way" : s.bias > 0 ? `you rate ${s.bias.toFixed(1)} notches high` : `you rate ${(-s.bias).toFixed(1)} notches low`;
  const kpis = s.n ? `<div class="kpis">
      ${kpi("Guesses", num(s.n), pending ? `+${pending} waiting on data` : "scored")}
      ${kpi("Exact", pct(s.exact, 0), "bullseyes")}
      ${kpi("Within one", pct(s.near, 0), "notch of the grade")}
      ${kpi("Avg miss", s.mae.toFixed(2), biasTxt)}
    </div>` : `<p class="muted">${pending} guess${pending === 1 ? "" : "es"} waiting for cards to get enough data.</p>`;

  // How far off, guess minus grade, clamped to ±4.
  const bins = Array(9).fill(0);
  for (const e of all) bins[Math.max(-4, Math.min(4, gi(e.g) - gi(e.a))) + 4]++;
  const bmax = Math.max(1, ...bins);
  const offby = s.n ? `<div class="block"><div class="section-title">How far off <small>your guess minus the grade</small></div>
    <div class="offby">${bins.map((b, i) => `<div class="${i === 4 ? "zero" : ""}" style="height:${(100 * b) / bmax}%" title="${b}"></div>`).join("")}</div>
    <div class="offby-labels">${["≤−4", "−3", "−2", "−1", "0", "+1", "+2", "+3", "≥+4"].map((x) => `<span>${x}</span>`).join("")}</div>
    <p>Left of zero: you graded it too low. Right: too high.</p></div>` : "";

  const byR = RARITIES.map((r) => [r, summarize(all.filter((e) => e.r === r))]).filter(([, x]) => x.n);
  const table = byR.length > 1 ? `<div class="block"><div class="section-title">By rarity</div><table class="byr">
      <tr><th>Rarity</th><th>Guesses</th><th>Exact</th><th>Within one</th><th>Avg miss</th><th>Lean</th></tr>
      ${byR.map(([r, x]) => `<tr><td>${r}</td><td>${x.n}</td><td>${pct(x.exact, 0)}</td><td>${pct(x.near, 0)}</td><td>${x.mae.toFixed(2)}</td><td>${x.bias >= 0 ? "+" : "−"}${Math.abs(x.bias).toFixed(1)}</td></tr>`).join("")}
    </table></div>` : "";

  const row = (e) => {
    const c = state.byName.get(e.n);
    const d = e.a ? gi(e.g) - gi(e.a) : null;
    const small = c?.img ? c.img.replace("/normal/", "/small/") : "";
    return `<div class="gl"><img src="${esc(small)}" alt="" loading="lazy">
      <div class="nm">${esc(e.n)}<small>${new Date(e.t).toLocaleDateString(undefined, { month: "short", day: "numeric" })} · ${e.r}</small></div>
      <span class="gchip c${letter(e.g)}">${e.g}</span><span class="arrow">${e.a ? `→ <span class="gchip c${letter(e.a)}">${e.a}</span>` : `<span class="muted" style="font-size:12px">pending</span>`}</span>
      <span class="d ${d === 0 ? "z" : ""}">${d == null ? "" : d === 0 ? "✓" : (d > 0 ? "+" : "−") + Math.abs(d)}</span></div>`;
  };
  const misses = all.map((e) => ({ ...e, d: Math.abs(gi(e.g) - gi(e.a)) })).filter((e) => e.d >= 3).sort((a, b) => b.d - a.d || b.t - a.t).slice(0, 5);
  const missBlock = misses.length ? `<div class="block"><div class="section-title">Biggest misses</div><div class="glist">${misses.map(row).join("")}</div></div>` : "";
  const recent = state.guesses.slice().reverse();
  const shown = recent.slice(0, 150);

  body.innerHTML = `${kpis}${offby}${table}${missBlock}
    <div class="block"><div class="section-title">Every guess <small>${num(recent.length)}</small></div>
    <div class="glist">${shown.map((e) => row({ ...e, a: e.a || state.byName.get(e.n)?.grade })).join("")}</div>
    ${recent.length > shown.length ? `<p>Showing the latest ${shown.length}. Export to see them all.</p>` : ""}</div>
    <div class="rowbtns">
      <button type="button" class="pill" data-act="exportCsv">Export CSV</button>
      <button type="button" class="pill" data-act="exportJson">Export JSON</button>
      <button type="button" class="pill danger" data-act="clearHistory" data-armed="false">Clear record</button>
    </div>`;
}

function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function exportCsv() {
  const q = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const lines = [["time", "card", "rarity", "guess", "grade", "notches_off", "gih_wr"].join(",")];
  for (const e of state.guesses) {
    const a = e.a || state.byName.get(e.n)?.grade || "";
    const d = a ? gi(e.g) - gi(a) : "";
    lines.push([new Date(e.t).toISOString(), q(e.n), e.r, e.g, a, d, e.w ?? ""].join(","));
  }
  download("trek-grade-guesses.csv", lines.join("\n"), "text/csv");
}

function openHistory() {
  renderHistory();
  $("#history").hidden = false;
  $("#historyClose").focus();
}
function closeHistory() {
  $("#history").hidden = true;
  $("#historyBtn").focus({ preventScroll: true });
}

// ---------- wiring ----------

document.addEventListener("click", (ev) => {
  const t = ev.target.closest("button");
  if (!t) {
    if (ev.target.id === "history") closeHistory();
    return;
  }
  if (t.dataset.grade) return submit(t.dataset.grade);
  if (t.dataset.rarity) {
    return changeSettings((s) => {
      s.rarities = s.rarities.includes(t.dataset.rarity) ? s.rarities.filter((x) => x !== t.dataset.rarity) : [...s.rarities, t.dataset.rarity];
    });
  }
  if (t.dataset.color) {
    return changeSettings((s) => {
      s.colors = s.colors.includes(t.dataset.color) ? s.colors.filter((x) => x !== t.dataset.color) : [...s.colors, t.dataset.color];
    });
  }
  if (t.id === "flipBtn") {
    state.face = state.face ? 0 : 1;
    const c = current();
    const im = $(".cardwrap img");
    im.src = state.face ? c.img_back : c.img;
    return;
  }
  switch (t.dataset.act || t.id) {
    case "next": return next();
    case "skip": state.deck.i++; saveDeck(); state.sel = null; state.face = 0; return render(true);
    case "reshuffle": case "shuffleBtn": return reshuffle();
    case "history": case "historyBtn": return openHistory();
    case "historyClose": return closeHistory();
    case "clearFilters": return changeSettings((s) => { s.rarities = []; s.colors = []; s.skipSeen = false; });
    case "filtersBtn": {
      const f = $("#filters");
      f.hidden = !f.hidden;
      t.setAttribute("aria-expanded", String(!f.hidden));
      return;
    }
    case "exportCsv": return exportCsv();
    case "exportJson": return download("trek-grade-guesses.json", JSON.stringify(state.guesses, null, 1), "application/json");
    case "clearHistory": {
      if (t.dataset.armed !== "true") {
        t.dataset.armed = "true";
        t.textContent = "Tap again to erase everything";
        setTimeout(() => { if (t.isConnected) { t.dataset.armed = "false"; t.textContent = "Clear record"; } }, 3500);
        return;
      }
      state.guesses = [];
      store.set(KEY.guesses, []);
      renderHistory();
      if (state.settings.skipSeen) buildDeck(), render(true);
      return toast("Record cleared");
    }
  }
});

$("#skipSeen").addEventListener("change", (e) => changeSettings((s) => { s.skipSeen = e.target.checked; }));
$("#lowData").addEventListener("change", (e) => changeSettings((s) => { s.lowData = e.target.checked; }));

document.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest?.("input, textarea, select")) return;
  if (e.key === "Escape") {
    if (!$("#history").hidden) return closeHistory();
    if (!$("#filters").hidden) return $("#filtersBtn").click();
    return;
  }
  if (!$("#history").hidden || !state.deck || state.deck.i >= state.deck.order.length) return;
  const k = e.key.toLowerCase();
  if (state.phase === "guess") {
    if ("abcdf".includes(k) && k.length === 1) { select(k.toUpperCase()); e.preventDefault(); return; }
    if (state.sel && (k === "+" || k === "=" || k === "arrowright" || k === "arrowup")) {
      const up = state.sel.endsWith("-") ? state.sel[0] : state.sel.length === 1 && state.sel !== "F" ? state.sel + "+" : state.sel;
      select(k.startsWith("arrow") ? GRADES[Math.min(12, gi(state.sel) + 1)] : up);
      e.preventDefault(); return;
    }
    if (state.sel && (k === "-" || k === "_" || k === "arrowleft" || k === "arrowdown")) {
      const down = state.sel.endsWith("+") ? state.sel[0] : state.sel.length === 1 && state.sel !== "F" ? state.sel + "-" : state.sel;
      select(k.startsWith("arrow") ? GRADES[Math.max(0, gi(state.sel) - 1)] : down);
      e.preventDefault(); return;
    }
    if (k === "enter" && state.sel) { e.preventDefault(); submit(state.sel); return; }
    if (k === "s") { e.preventDefault(); $('[data-act="skip"]')?.click(); }
  } else if (k === "enter" || k === " " || k === "arrowright" || k === "n") {
    e.preventDefault();
    next();
  }
});

async function main() {
  try {
    const res = await fetch("cards.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(res.status);
    state.data = await res.json();
  } catch (err) {
    $("#loading").textContent = "Couldn't load the card data. Try reloading.";
    return;
  }
  const D = state.data;
  for (const c of D.cards) state.byName.set(c.name, c);
  const fmt = (s) => new Date(s + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
  $("#cite").innerHTML = `Grades and win rates computed from <a href="https://www.17lands.com/public_datasets" target="_blank" rel="noopener">17Lands public data</a>: ${D.games.toLocaleString()} Premier Draft games, ${fmt(D.first_game)} – ${fmt(D.last_game)}. Card images from <a href="https://scryfall.com/sets/trk" target="_blank" rel="noopener">Scryfall</a>.`;
  renderFilters();
  loadDeck();
  render(true);
}

main();
