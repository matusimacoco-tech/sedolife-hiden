/* 仕入れ秘伝の書 — 教科書と問題集のWeb教材
 * データは data/ 以下のJSON（meta.json に読み込むファイルを列挙）。
 * 画面はハッシュ（#/...）で切り替える。採点はAPIを使わず、正解・許容回答と照合する。
 * キャラクター画像は data/characters.json、練習用画像は data/images.json で差し替える。
 */
(function () {
  "use strict";

  var FEE_RATE = 0.1; // メルカリ販売手数料（2026-10-28確認）。validate.py と合わせる
  var app = document.getElementById("app");
  var DB = { meta: null, parts: [], sections: {}, order: [], questions: [], qById: {}, sources: {}, chara: {}, images: {}, work: null, gate: null };
  var session = null; // 解答中の問題セッション（教科書を見に行っても保持する）

  var BOX_LABEL = {
    fact: "確認した事実",
    own: "まっちゃんの資料より",
    proposal: "練習用の目安（仮）",
    warn: "注意",
    skip: "調べる前に見送るサイン",
    example: "練習用の例",
    check: "チェックリスト",
    ask: "分からないときに確かめること",
    tip: "ひとことメモ"
  };
  var BOX_ICON = { fact: "✓", own: "★", proposal: "仮", warn: "!", skip: "×", example: "例", check: "☑", ask: "?", tip: "＊" };
  var STAGES = [
    { n: 1, label: "見つける", sub: "素材・形・色・状態・付属品を見る" },
    { n: 2, label: "調べる", sub: "同じような商品が、いくらで売れているか" },
    { n: 3, label: "判断する", sub: "費用を引いて、利益が残るか" }
  ];

  // ---------- ユーティリティ ----------
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  // **太字**、==マーカー==、[[項目ID|ラベル]] を変換（先にエスケープする）
  function inline(s) {
    return esc(s)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/==(.+?)==/g, "<mark>$1</mark>")
      .replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, function (_, id, label) {
        var sec = DB.sections[id];
        var text = label || (sec ? sec.title : id);
        return '<a href="#/book/' + esc(id) + '">' + text + "</a>";
      });
  }
  function yen(n) { return n.toLocaleString("ja-JP") + "円"; }
  function store(key, val) {
    try {
      if (val === undefined) return JSON.parse(localStorage.getItem(key) || "null");
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) { return null; }
  }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function genre(id) {
    return DB.meta.genres.filter(function (x) { return x.id === id; })[0] || { id: "all", label: "全ジャンル", icon: "kiso" };
  }
  function questionsFor(sectionId) {
    return DB.questions.filter(function (q) { return q.sectionIds.indexOf(sectionId) >= 0; });
  }
  function readMap() { return store("hiden-read") || {}; }
  function solvedMap() { return store("hiden-solved") || {}; }

  // ---------- 採点の正規化（validate.py と同じ規則） ----------
  function normalizeText(s) {
    s = String(s).normalize("NFKC").toLowerCase();
    s = s.replace(/[ぁ-ゖ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 0x60); });
    return s.replace(/[\s・･\-‐－—()（）「」『』]/g, "");
  }
  function normalizeNumber(s) {
    s = String(s).normalize("NFKC").replace(/[\s,，、]/g, "").replace(/(円|点|%|パーセント|cm|センチ)$/, "");
    return /^\d+(\.\d+)?$/.test(s) ? s : null;
  }
  function gradeFill(q, input) {
    if (q.answerType === "number") {
      var n = normalizeNumber(input);
      return n !== null && q.accept.some(function (a) { return Number(normalizeNumber(a)) === Number(n); });
    }
    var t = normalizeText(input);
    return t !== "" && q.accept.some(function (a) { return normalizeText(a) === t; });
  }

  // ---------- イラスト（ジャンルの目印。キャラクターの代わりには使わない） ----------
  var ICONS = {
    kiso: '<path d="M14 12h22a6 6 0 0 1 6 6v26H20a6 6 0 0 1-6-6z"/><path d="M14 38a6 6 0 0 1 6-6h22"/><path d="M22 20h12M22 26h8"/>',
    bag: '<path d="M10 22h36l-4 24H14z"/><path d="M20 22v-4a8 8 0 0 1 16 0v4"/><path d="M24 30h8"/>',
    pumps: '<path d="M8 38c8 0 14-4 20-12l6 2c2 6 6 10 14 10v4H12c-3 0-4-2-4-4z"/><path d="M40 42v6"/>',
    down: '<path d="M18 10h20l8 8-4 6v22H14V24l-4-6z"/><path d="M14 22h28M14 30h28M14 38h28"/><path d="M28 10v36"/>',
    coat: '<path d="M20 8h16l8 8-2 32H14l-2-32z"/><path d="M28 8l-6 12 6 28 6-28z"/><circle cx="31" cy="28" r="1.4"/><circle cx="31" cy="36" r="1.4"/>',
    mil: '<path d="M18 12h20l8 8-2 22H12l-2-22z"/><path d="M12 42h32v4H12z"/><path d="M28 12v30"/><path d="M38 22l4 2"/>',
    leather: '<path d="M18 10h20l8 8-2 28H12l-2-28z"/><path d="M18 10l10 14 10-14"/><path d="M28 24l6 22"/><path d="M14 30h8"/>',
    fur: '<path d="M18 14h20l8 8-2 24H12l-2-24z"/><path d="M28 18v28"/><path d="M14 16c2-5 6-5 8-2 1-4 5-4 6-1 1-3 5-3 6 1 2-3 6-3 8 2"/><path d="M12 30c2 1 2 3 0 4M44 30c-2 1-2 3 0 4"/>',
    wallet: '<rect x="8" y="16" width="40" height="28" rx="5"/><path d="M8 24h40"/><path d="M34 30h14v8H34a4 4 0 0 1 0-8z"/><circle cx="35" cy="34" r="1.2"/>',
    suit: '<path d="M20 8h16l8 8-2 32H14l-2-32z"/><path d="M22 8l6 16 6-16"/><path d="M28 24v24"/><path d="M22 8l-4 12 6 4M34 8l4 12-6 4"/><circle cx="31" cy="32" r="1.4"/><circle cx="31" cy="40" r="1.4"/>',
    shoes: '<path d="M10 16h14l4 10 12 4c5 2 8 5 8 10H8c0-8 2-14 2-24z"/><path d="M8 40v5h12v-3h28v-2"/><path d="M38 29c-3 3-4 7-4 11"/><path d="M24 22l5-2M26 27l5-3"/>'
  };
  function icon(id, cls) {
    return '<svg class="gicon ' + (cls || "") + '" viewBox="0 0 56 56" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
      (ICONS[id] || ICONS.kiso) + "</svg>";
  }

  // ---------- キャラクター ----------
  // 画像が未登録（ready=false）または読み込めないときは、名前入りの仮の枠を出す
  function avatar(who, face) {
    var c = DB.chara[who] || { name: who };
    var src = c.ready && c.images ? (c.images[face] || c.images["default"]) : "";
    var ph = '<span class="avatar-ph" aria-hidden="true">' + esc((c.name || "?").slice(0, 1)) + "<small>仮</small></span>";
    if (!src) return '<span class="avatar ' + esc(who) + '" title="' + esc(c.name) + '（画像準備中）">' + ph + "</span>";
    return '<span class="avatar ' + esc(who) + '"><img src="' + esc(src) + '" alt="" onerror="this.replaceWith(this.nextElementSibling.content.cloneNode(true))"><template>' + ph + "</template></span>";
  }
  function pose(who, name, cls) {
    var c = DB.chara[who];
    var src = c && c.ready && c.poses ? c.poses[name] : "";
    return src ? '<img class="pose ' + (cls || "") + '" src="' + esc(src) + '" alt="' + esc(c.name) + '" loading="lazy">' : "";
  }
  function talk(lines) {
    return '<div class="talk">' + lines.map(function (l) {
      var c = DB.chara[l.who] || { name: l.who };
      return '<div class="say ' + esc(l.who) + '">' + avatar(l.who, l.face) +
        '<div class="bubble"><b class="who">' + esc(c.name) + "</b>" + inline(callName(l.text)) + "</div></div>";
    }).join("") + "</div>";
  }

  // ---------- 読む人の呼び名 ----------
  // 会員ログインや表紙で入れた呼び名を、キャラクターのせりふの {name} に入れる（「たろう」→「たろうさん」）。
  // 呼び名はこの端末（localStorage の hiden-name）に保存し、入れた人だけ、来た記録（count）と一緒に送る（2026-12-21 まっちゃんの指示）。
  // 呼び名が無いときは「{name}、」ごと消えるので、せりふは名前なしでも自然に読めるように書く。
  function cleanName(s) {
    return String(s || "").normalize("NFKC").replace(/[*=\[\]|<>{}"'`\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 12)
      .replace(/(さん|様|さま|ちゃん|くん|君)$/, "");
  }
  function userName() { return cleanName(store("hiden-name")); }
  function saveName(s) { store("hiden-name", cleanName(s)); }
  function callName(text) {
    var n = userName();
    return String(text == null ? "" : text).replace(/\{name\}([、！!]?)/g, function (_, p) { return n ? n + "さん" + p : ""; });
  }
  // 「おかえり！」のあとの「今日のひとコマ」（data/greetings.json）。
  // start の日から1日ずつ順番に並べるので、だれが見ても同じ日は同じ話。「あしたの予告」は、次の日の話の teaser をそのまま出す（ずれない）。
  // 日付の話（dates）が最優先。それ以外は common を順に出し、4話に1話は季節の話をはさむ。2日続きの話は、間に日付の話が入る日には始めない。
  function dayStories(key) {
    var g = DB.greetings, DAY = 86400000, start = Date.parse(g.start + "T00:00:00Z");
    var last = Math.max(0, Math.round((Date.parse(key + "T00:00:00Z") - start) / DAY)) + 1;
    var ci = 0, si = { winter: 0, spring: 0, summer: 0, autumn: 0 }, turn = 0, next = null, out = [];
    function special(n) { return g.dates[new Date(start + n * DAY).toISOString().slice(5, 10)]; }
    for (var n = 0; n <= last; n++) {
      var story = special(n);
      if (!story && next) { story = next; next = null; }
      if (!story) {
        var m = new Date(start + n * DAY).getUTCMonth() + 1;
        var season = m === 12 || m <= 2 ? "winter" : m <= 5 ? "spring" : m <= 8 ? "summer" : "autumn";
        var unit = g.common[ci % g.common.length];
        if (turn % 4 === 3 || (unit.length > 1 && special(n + 1))) {
          unit = g.seasons[season][si[season]++ % g.seasons[season].length];
        } else ci++;
        turn++;
        story = unit[0]; next = unit[1] || null;
      }
      out.push(story);
    }
    return out.slice(-2);
  }
  function dayNote() {
    if (!DB.greetings) return "";
    var key = todayKey(), s = dayStories(key), sec = s[0].to && DB.sections[s[0].to];
    var w = "日月火水木金土".charAt(new Date(key + "T00:00:00Z").getUTCDay());
    return '<section class="day-note" aria-label="今日のひとコマ"><h2>今日のひとコマ<small>' +
      Number(key.slice(5, 7)) + "月" + Number(key.slice(8)) + "日（" + w + "）</small></h2>" + talk(s[0].lines) +
      (sec ? '<a class="day-link" href="#/book/' + esc(sec.id) + '">「' + esc(sec.title) + "」を読む →</a>" : "") +
      '<p class="day-next"><b>あしたの予告</b>' + esc(s[1].teaser) + "</p></section>";
  }
  // 呼び名カード（呼び名が無いときは入れる欄、あるときは呼びかけと「変える」）。今日のひとコマは、呼び名が無くても出す
  function nameCard() {
    var n = userName();
    if (n && !nameEditing) {
      return '<div class="name-card has-name"><p>' + esc(n) + 'さん、おかえり！</p>' + dayNote() +
        '<button type="button" class="name-edit" id="name-edit">呼び名を変える</button></div>';
    }
    return '<div class="name-card has-name">' + dayNote() + '</div><form class="name-card" id="name-form" autocomplete="off">' +
      '<label for="name-input">あなたの呼び名を教えてね（任意）</label>' +
      '<p class="small muted">まっちゃんとかわのすけが、名前で呼んでくれます。</p>' +
      '<div class="name-row"><input id="name-input" type="text" maxlength="12" placeholder="例：たろう" value="' + esc(n) + '">' +
      '<button class="btn primary" type="submit">決める</button></div></form>';
  }
  var nameEditing = false;
  function bindName() {
    var f = document.getElementById("name-form"), e = document.getElementById("name-edit");
    if (f) f.addEventListener("submit", function (ev) {
      ev.preventDefault();
      saveName(document.getElementById("name-input").value);
      nameEditing = false;
      render();
    });
    if (e) e.addEventListener("click", function () {
      nameEditing = true;
      render();
      var i = document.getElementById("name-input"); if (i) i.focus();
    });
  }

  // ---------- 練習用画像 ----------
  // 教科書では、作成済み（ready）の画像だけを表示する（未作成の画像は出さない）。
  // 問題の画面（opts.quiz）では、答えを考えるのに画像が必要なので、未作成なら内容説明つきの仮枠を出す。
  // そのとき説明は答えになる言葉を含まない quizAlt を使い、見出し（caption）も出さない。
  function figure(id, opts) {
    var im = DB.images[id];
    opts = opts || {};
    if (!im) return "";
    var ready = im.status === "ready" && im.file;
    if (!ready && !opts.quiz) return "";
    var alt = opts.quiz ? (im.quizAlt || im.alt) : im.alt;
    var body = ready
      ? '<img src="' + esc(im.file) + '" alt="' + esc(alt) + '" loading="lazy">'
      : '<div class="fig-ph"><b>画像準備中</b><span>この場所には、次の内容のAI生成の練習用画像が入ります。</span><p>' + inline(alt) + "</p></div>";
    return '<figure class="fig' + (opts.small ? " small" : "") + '">' + body +
      "<figcaption>" + (im.caption && !opts.quiz ? inline(im.caption) + "<br>" : "") +
      '<span class="ai-note">AI生成の練習用画像（実際の仕入れ商品・販売実績の写真ではありません）</span></figcaption></figure>';
  }
  function figures(ids) {
    var html = ids.map(function (id) { return figure(id); }).join("");
    return html ? '<div class="figs">' + html + "</div>" : "";
  }

  // ---------- データ読み込み ----------
  function getJSON(path) {
    return fetch("data/" + path, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error(path + " を読み込めません（" + r.status + "）");
      return r.json();
    });
  }
  function load() {
    return getJSON("meta.json").then(function (meta) {
      DB.meta = meta;
      return Promise.all([
        Promise.all(meta.bookFiles.map(getJSON)),
        Promise.all(meta.questionFiles.map(getJSON)),
        getJSON("sources.json"),
        getJSON("characters.json"),
        getJSON("images.json"),
        meta.workbookFile ? getJSON(meta.workbookFile) : null,
        getJSON("gate.json").catch(function () { return null; }),
        getJSON("greetings.json").catch(function () { return null; })
      ]);
    }).then(function (res) {
      DB.greetings = res[7];
      DB.parts = res[0].sort(function (a, b) { return a.part.order - b.part.order; });
      DB.parts.forEach(function (p) {
        p.chapters.forEach(function (ch) {
          ch.sections.forEach(function (sec) {
            sec.part = p.part; sec.chapter = ch;
            DB.sections[sec.id] = sec;
            DB.order.push(sec.id);
          });
        });
      });
      res[1].forEach(function (f) { DB.questions = DB.questions.concat(f.questions); });
      DB.questions.forEach(function (q) { DB.qById[q.id] = q; });
      res[2].sources.forEach(function (s) { DB.sources[s.id] = s; });
      DB.chara = res[3].characters;
      res[4].images.forEach(function (im) { DB.images[im.id] = im; });
      DB.work = res[5];
      DB.gate = res[6];
    });
  }

  // ---------- 画面：表紙 ----------
  function progressBar(done, total) {
    var pct = total ? Math.round((done / total) * 100) : 0;
    return '<div class="meter" role="img" aria-label="' + done + " / " + total + '"><span style="width:' + pct + '%"></span></div>';
  }
  // 図鑑は一度でも正解した記録。診断には直近の正誤を使う。
  function collection() {
    const found = store("hiden-found") || {}, latest = solvedMap();
    DB.questions.forEach(q => { if (latest[q.id] === true) found[q.id] = true; });
    return found;
  }
  // 一度正解した通常問題だけで進級。追加授業は別枠なので分母が変わらない。
  function schoolYear(g, found) {
    const total = g.regular.length, won = g.regular.filter(id => found[id]).length;
    const year = 1 + Math.floor(5 * won / total);
    return {year, won, total, left: Math.ceil(year * total / 5) - won};
  }
  function finished(lesson, found) {
    return lesson.ids.every(id => found[id]);
  }
  // 追加の確認問題（meta.json の specialLessons）。そのジャンルの教材ページに出す
  function lessonCards(genres) {
    const found = collection();
    return DB.meta.specialLessons.filter(l => genres.includes(l.genre)).map(l => {
      const todo = l.ids.filter(id => !found[id]), done = !todo.length;
      const target = done ? l.ids : todo;
      return `<article class="card lesson-card"><small>確認問題 ・ ${l.ids.length-todo.length}／${l.ids.length}問 正解</small>
        <h3>${esc(l.title)}</h3>
        <p class="school-badge ${done ? "earned" : ""}">${done ? "🏅 バッジ獲得" : "全問正解でもらえるバッジ"}「${esc(l.badge)}」</p>
        <a class="btn ghost" href="#/quiz/play?ids=${target.join(",")}&amp;label=${encodeURIComponent(l.title)}">${done ? "もう一度解く" : todo.length === l.ids.length ? "この確認問題を解く（"+l.ids.length+"問）" : "残り"+todo.length+"問を解く"}</a></article>`;
    }).join("");
  }
  function viewReport() {
    const found = collection(), read = readMap(), latest = solvedMap();
    const nRead = DB.order.filter(id => read[id]).length, nFound = DB.questions.filter(q => found[q.id]).length;
    const wrong = DB.questions.filter(q => latest[q.id] === false).map(q => q.id);
    const run = dailyRun();
    return '<h1>学習の記録</h1><p>どこまで読んだか、確認問題をどれだけ解けたかが分かります。</p>' +
      '<section class="card progress-card"><p>読んだ項目 <b>' + nRead + '</b> / ' + DB.order.length + '</p>' + progressBar(nRead, DB.order.length) +
      '<p>正解した確認問題 <b>' + nFound + '</b> / ' + DB.questions.length + '</p>' + progressBar(nFound, DB.questions.length) + '</section>' +
      '<h2>復習する</h2>' +
      (wrong.length ? `<a class="btn accent" href="#/quiz/play?ids=${wrong.join(",")}&amp;label=${encodeURIComponent("まちがえた問題の復習")}">まちがえた問題を解き直す<small>${wrong.length}問</small></a>` : "") +
      `<a class="btn ${wrong.length ? "ghost" : "accent"}" href="#/quiz/play?daily=1">今日の3問を解く<small>${run.done ? "今日は終わりました。結果を見る" : "毎日変わる確認問題 ・ 約3分"}</small></a>` +
      '<a class="btn ghost" href="#/quiz">ジャンルを選んで解く</a>' +
      '<h2>これまでの記録</h2>' +
      `<a class="school-row" href="#/treasure">覚えたコツ一覧 <span>${nFound}／${DB.questions.length} →</span></a>` +
      '<p class="row-note">正解した問題のコツを、まとめて読み返せます。</p>' +
      '<a class="school-row" href="#/skills">ジャンル別の正答率 <span>見る →</span></a>' +
      '<p class="row-note">得意なジャンルと、苦手なジャンルが分かります。</p>' +
      '<h2>ジャンル別の進み具合</h2><p class="small">確認問題に正解すると、1年生から6年生まで上がります。まちがえても下がりません。</p>' +
      '<div class="school-grid">' + DB.meta.genres.map(g => {
        const {year, won, total, left} = schoolYear(g, found);
        const todo = g.regular.filter(id => !found[id]);
        return `<a class="school-subject" href="#/quiz/play?ids=${(todo.length ? todo : g.regular).join(",")}&amp;label=${encodeURIComponent(g.label+"の確認問題")}">
          <strong>${esc(g.label)} <b>${year}年生</b></strong>
          <small>${won}／${total}問 正解</small>${progressBar(won, total)}
          <span>${year === 6 ? "全問クリア！ 復習する" : "あと"+left+"問で"+(year+1)+"年生"} →</span></a>`;
      }).join("") + '</div>' + badgeList(found);
  }
  function badgeList(found) {
    const won = DB.meta.specialLessons.filter(l => finished(l, found));
    return won.length ? '<h2>もらったバッジ</h2>' + won.map(l => `<p class="school-badge earned">🏅 ${esc(l.badge)}</p>`).join("") : "";
  }
  function todayKey() {
    return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  }
  function dailyRun() {
    const day = todayKey(), old = store("hiden-daily");
    if (old && old.day === day && old.ids.every(id => DB.qById[id])) return old;
    const ids = [], latest = solvedMap(), previous = old ? old.ids : [];
    function pick(test, review) {
      const pool = DB.questions.filter(q => !ids.includes(q.id) && test(q));
      const fresh = pool.filter(q => !previous.includes(q.id));
      const choices = fresh.length ? fresh : pool;
      const unseen = choices.filter(q => latest[q.id] === undefined);
      const q = shuffle(unseen.length && !review ? unseen : choices)[0];
      if (q) ids.push(q.id);
    }
    pick(q => q.difficulty === 1 && latest[q.id] !== false);
    if (!ids.length) pick(q => q.difficulty === 1);
    pick(q => latest[q.id] === false, true);
    if (ids.length < 2) pick(q => q.stage === 2);
    pick(q => q.image || q.stage === 3);
    const run = {day, ids, answers: {}, i: 0, done: false};
    store("hiden-daily", run);
    return run;
  }
  function saveDaily() {
    if (session.day === todayKey()) store("hiden-daily", session);
  }
  // 結果の画面に出す、そのジャンルの進み具合
  function resultPanel() {
    const last = DB.qById[session.ids[session.ids.length-1]];
    const g = genre(last.genre), {year, left} = schoolYear(g, collection());
    return `<section class="hunt"><div class="hunt-rank"><strong>${esc(g.label)}　${year}年生</strong>
      <span>${year < 6 ? "あと"+left+"問正解で"+(year+1)+"年生" : "全問クリア！"}</span></div>
      <a class="school-row" href="#/report">学習の記録を見る <span>→</span></a></section>`;
  }
  function viewHunt(skills) {
    const latest = solvedMap(), found = collection();
    const groups = DB.meta.genres.map(g => {
      const qs = DB.questions.filter(q => q.genre === g.id);
      return {g, qs, won: qs.filter(q => found[q.id]), tried: qs.filter(q => typeof latest[q.id] === "boolean"),
        wrong: qs.filter(q => latest[q.id] === false)};
    }).filter(row => row.qs.length);
    const focus = groups.slice().sort((a,b) => b.wrong.length - a.wrong.length)[0];
    const back = '<p class="crumbs"><a href="#/report">学習の記録</a> ›</p>';
    let html = skills ? back + "<h1>ジャンル別の正答率</h1><p>解いた確認問題ごとに、最後の答えで計算します。</p>" :
      back + "<h1>覚えたコツ一覧</h1><p>確認問題に正解すると、まっちゃんのコツがここに増えます。あとでまちがえても消えません。</p>";
    if (skills && focus.wrong.length) html += '<a class="btn primary" href="#/quiz/play?ids=' + focus.wrong.map(q => q.id).join(",") + '">次のおすすめ　' + esc(focus.g.label) + 'を復習（' + focus.wrong.length + '問）</a>';
    return html + groups.map(({g,qs,won,tried,wrong}) => {
      const count = skills ? tried.length-wrong.length : won.length;
      const total = skills ? tried.length : qs.length;
      const status = skills ? total ? Math.round(count*100/total)+"%（"+count+"/"+total+"問）" : "未挑戦" : count+"/"+total;
      return `<details class="card hunt-group"><summary>${esc(g.label)}　${status}</summary>
        ${progressBar(count,total)}
        ${skills ? "<p>"+g.label+"の全"+qs.length+"問中、未挑戦は"+(qs.length-total)+"問です。</p>" :
          won.map(q => `<article><b>◆ ${esc(DB.sections[q.sectionIds[0]].title)}</b>
            ${q.image ? figure(q.image) : ""}<p>${inline(q.short || q.explanation)}</p>
            <a href="#/book/${esc(q.sectionIds[0])}">教材で読む</a>　<a href="#/quiz/play?ids=${q.id}">解き直す</a></article>`).join("")}
        <a class="btn accent" href="#/quiz/play?genre=${g.id}">${esc(g.label)}の確認問題を解く</a></details>`;
    }).join("") + '<a class="btn ghost" href="#/report">学習の記録へ戻る</a>';
  }

  // 「続きから読む」の行き先。途中でやめた項目はその項目、最後まで読んだらその次のまだ読んでいない項目
  // 使い方の説明と付録は、続きとしては案内しない（目次からは読める）
  function resumeTarget(ids) {
    const read = readMap(), last = store("hiden-last-read"), skip = ["kiso-howto"];
    const list = (ids || DB.order).filter(id => !skip.includes(id) && DB.sections[id].part.id !== "furoku");
    if (last && !last.done && list.includes(last.id)) return last.id;
    let from = last ? list.indexOf(last.id) : -1;
    if (from < 0) list.forEach((id, i) => { if (read[id]) from = i; });
    return list.slice(from + 1).concat(list.slice(0, from + 1)).find(id => !read[id]) || null;
  }
  function partIds(p) {
    return p.chapters.flatMap(ch => ch.sections.map(s => s.id));
  }
  // thumb は練習用画像のID、または「キャラクター:ポーズ」
  function thumb(p) {
    const [who, name] = String(p.part.thumb || "").split(":");
    if (name) return pose(who, name) || icon(p.part.icon || p.part.id);
    const im = DB.images[p.part.thumb];
    return im && im.status === "ready" ? `<img src="${esc(im.file)}" alt="" width="800" height="600">` : icon(p.part.icon || p.part.id);
  }
  // トップは「何のサイトか → ボタン1つ → 教材カード」。初めての人には会話や記録を出さない（2026-12-24 まっちゃんの決定）
  function viewHome() {
    const m = DB.meta, read = readMap(), nRead = DB.order.filter(id => read[id]).length;
    const returning = nRead > 0, next = returning ? resumeTarget() : m.firstSection;
    const start = !returning
      ? `<a class="btn primary big" href="#/book/${esc(next)}">仕入れの基本3ステップを読む →<small>見つける・調べる・判断する</small></a>`
      : next
        ? `<a class="btn primary big" href="#/book/${esc(next)}">続きから読む →<small>${esc(DB.sections[next].title)}</small></a>`
        : '<a class="btn primary big" href="#/report">全部読みました！ 復習する →</a>';
    const found = collection(), nFound = DB.questions.filter(q => found[q.id]).length;
    let html = '<section class="hero"><h1>' + m.heroTitle.map(esc).join("<br>") + '</h1><p class="hero-text">' + esc(m.heroLead) + "</p>" +
      '<div class="hero-poses">' + pose("matchan", "good") + pose("kawauso", "joy") + "</div>" + start + "</section>";
    html += '<section><h2 class="h-sub">' + esc(m.bookTitle) + '<small>学びたい教材を選んで読む</small></h2><div class="course-grid">' +
      DB.parts.filter(p => p.part.id !== "furoku").map(p => {
        const ids = partIds(p), r = ids.filter(id => read[id]).length;
        return `<a class="course-card" href="#/course/${esc(p.part.id)}"><span class="course-img">${thumb(p)}</span>
          <b>${esc(p.part.courseTitle)}</b><small>${r ? r + "/" + ids.length + " 読んだ" : "全" + ids.length + "項目"}</small></a>`;
      }).join("") + '</div><p class="ai-note">写真はAI生成の練習用画像です。</p></section>';
    if (returning) html += "<section>" + nameCard() + "</section>";
    if (DB.work) {
      const wDone = workDoneCount();
      html += '<section><h2>目標と計画を書く</h2><a class="work-card" href="#/work"><b>' + esc(DB.work.title) + "</b>" +
        "<small>" + esc(DB.work.tagline) + "　全" + DB.work.works.length + "ワーク・書き込み式</small>" +
        (wDone ? '<span class="tile-meter">' + wDone + "/" + DB.work.works.length + " 書いた</span>" : "") + "</a></section>";
    }
    html += '<section><h2>学習の記録</h2><a class="school-row" href="#/report">どこまで進んだか見る <span>読んだ ' + nRead + "/" + DB.order.length +
      "　正解 " + nFound + "/" + DB.questions.length + " →</span></a></section>";
    return html + "<section><h2>まっちゃんに相談する</h2>" + lineBox(true) + "</section>" +
      '<p class="small muted center">最終更新：' + esc(m.updated) + "（v" + esc(m.version) + '）　<a href="#/updates">更新履歴</a></p>';
  }
  // 公式LINEの入り口。スマホでは自分の画面のQRを読み取れないので、開くボタンも必ず並べる
  // withConsult：個別相談の入口も出す（ワークブックの最終ページは本文に案内があるので出さない）
  function lineBox(withConsult) {
    var L = DB.meta.line;
    if (!L) return "";
    return '<div class="line-box"><a class="btn line-btn" href="' + esc(L.url) + '" target="_blank" rel="noopener">公式LINEを開く</a>' +
      (withConsult ? '<a class="btn line-btn line-consult" href="' + esc(L.consultUrl) + '" target="_blank" rel="noopener">個別相談の日程を相談する<small>無料・Zoom</small></a>' +
        '<p class="small">公式LINEから「個別相談」と送ってください。</p>' +
        '<p class="small muted">相談内容に応じてスクールをご案内する場合がありますが、入会は任意です。</p>' : "") +
      '<img class="line-qr" src="' + esc(L.qr) + '" width="540" height="540" alt="公式LINEのQRコード">' +
      '<p class="small muted">パソコンで見ているときは、スマホのカメラでQRコードを読み取ってください。</p></div>';
  }
  function lineBoxPrint() {
    var L = DB.meta.line;
    if (!L) return "";
    return '<div class="pw-line"><img src="' + esc(L.qr) + '" width="540" height="540" alt="公式LINEのQRコード">' +
      "<p>スマホのカメラで読み取ると、公式LINEが開きます。<br>" + esc(L.url) + "</p></div>";
  }
  // ---------- 画面：目次 ----------
  function chapterList(ch) {
    const read = readMap();
    return ch.sections.map(s => '<li><a href="#/book/' + esc(s.id) + '"><span>' + esc(s.title) + "<small>" + esc(s.hook || s.summary) + "</small></span>" +
      (read[s.id] ? '<span class="toc-badges"><span class="badge read">読んだ</span></span>' : "") + "</a></li>").join("");
  }
  function viewToc() {
    return "<h1>教材</h1>" +
      '<p class="muted small">気になる項目から読んでOK。読んだ項目には「読んだ」が付きます。</p>' +
      DB.parts.map(p => '<section class="toc-part g-' + esc(p.part.id) + '"><div class="toc-head">' + icon(p.part.icon || p.part.id) +
        "<div><h2>" + esc(p.part.courseTitle || p.part.title) + "</h2><p>" + esc(p.part.lead) + "</p></div></div>" +
        p.chapters.map(ch => '<div class="toc-chapter"><h3>' + esc(ch.title) + "</h3><ol>" + chapterList(ch) + "</ol></div>").join("") + "</section>").join("");
  }
  // 教材カードを押した先。何をどの順番で学ぶかを見せて、最初の1本へ進める
  function viewCourse(id) {
    const p = DB.parts.find(x => x.part.id === id);
    if (!p) return viewNotFound();
    const ids = partIds(p), read = readMap(), r = ids.filter(x => read[x]).length;
    const next = r ? resumeTarget(ids) : id === "kiso" ? DB.meta.firstSection : ids[0];
    const genres = [...new Set(p.chapters.map(ch => ch.genre).concat(id))];
    return '<p class="crumbs"><a href="#/book">教材</a> ›</p><header class="course-head g-' + esc(id) + '"><span class="course-img">' + thumb(p) + "</span>" +
      "<h1>" + esc(p.part.courseTitle || p.part.title) + "</h1><p>" + esc(p.part.lead) + "</p>" +
      (next ? `<a class="btn primary big" href="#/book/${esc(next)}">${r ? "続きから読む" : "最初から読む"} →<small>${esc(DB.sections[next].title)}</small></a>`
        : '<p class="school-badge earned">全部読みました！</p>') + "</header>" +
      '<h2>学ぶ流れ<small class="muted small">　全' + ids.length + "項目" + (r ? "・" + r + "項目 読んだ" : "") + "</small></h2>" +
      '<div class="g-' + esc(id) + '">' + p.chapters.map(ch => '<div class="toc-chapter">' + (p.chapters.length > 1 ? "<h3>" + esc(ch.title) + "</h3>" : "") +
        '<ol class="flow">' + chapterList(ch) + "</ol></div>").join("") + "</div>" + lessonCards(genres) +
      '<p class="ai-note">写真はAI生成の練習用画像です。</p><a class="btn ghost" href="#/">ほかの教材を選ぶ</a>';
  }

  // ---------- 画面：教科書の項目 ----------
  function stagesBar(now) {
    return '<ol class="stages" aria-label="判断の段階">' + STAGES.map(function (s) {
      return '<li class="' + (s.n === now ? "now" : "") + '"' + (s.n === now ? ' aria-current="step"' : "") + ">" +
        '<span class="sn">' + s.n + "</span><b>" + s.label + "</b><small>" + s.sub + "</small>" +
        (s.n === now ? '<em class="here">いまここ</em>' : "") + "</li>";
    }).join("") + "</ol>";
  }
  function stageTag(n) {
    var s = STAGES[n - 1];
    return s ? '<span class="stage-tag s' + n + '"><span class="sn">' + n + "</span>" + s.label + "段階</span>" : "";
  }
  function listHtml(items, ordered) {
    var tag = ordered ? "ol" : "ul";
    return "<" + tag + ">" + items.map(function (i) { return "<li>" + inline(i) + "</li>"; }).join("") + "</" + tag + ">";
  }
  function srcNote(ids) {
    if (!ids || !ids.length) return "";
    return '<p class="box-src">出典：' + ids.map(function (id) { return esc(DB.sources[id] ? DB.sources[id].short || DB.sources[id].title : id); }).join("／") + "</p>";
  }
  function renderBlock(b) {
    switch (b.type) {
      case "p": return "<p>" + inline(b.text) + "</p>";
      case "h": return "<h3>" + inline(b.text) + "</h3>";
      case "formula": return '<div class="formula">' + inline(b.text) + "</div>";
      case "list": return listHtml(b.items, b.ordered);
      case "talk": return talk(b.lines);
      case "stages": return stagesBar(b.now);
      case "figure": return figure(b.image);
      case "figures": return figures(b.images);
      case "tag": return tagHtml(b);
      case "term":
        return '<div class="term"><p class="term-easy">' + inline(b.easy) + "</p>" +
          '<p class="term-word"><span>正式な呼び方</span><b>' + esc(b.word) + "</b>" + (b.reading ? "<small>（" + esc(b.reading) + "）</small>" : "") + "</p>" +
          (b.note ? '<p class="term-note">' + inline(b.note) + "</p>" : "") + "</div>";
      case "memo":
        return '<div class="memo"><p class="memo-title">ここがコツ！</p>' + listHtml(b.items) + "</div>";
      case "steps":
        return '<ol class="steps">' + b.items.map(function (i) {
          return "<li><b>" + inline(i.title) + "</b>" + inline(i.text) + "</li>";
        }).join("") + "</ol>";
      case "box":
        return '<div class="box ' + esc(b.kind) + '"><p class="box-title"><span class="box-icon" aria-hidden="true">' + (BOX_ICON[b.kind] || "") + "</span>" +
          esc(b.title || BOX_LABEL[b.kind] || "") + "</p>" +
          (b.text ? "<p>" + inline(b.text) + "</p>" : "") +
          (b.items ? listHtml(b.items) : "") + srcNote(b.src) + "</div>";
      case "table":
        return '<div class="table-wrap"><table><thead><tr>' +
          b.head.map(function (h) { return "<th>" + inline(h) + "</th>"; }).join("") + "</tr></thead><tbody>" +
          b.rows.map(function (r) { return "<tr>" + r.map(function (c) { return "<td>" + inline(c) + "</td>"; }).join("") + "</tr>"; }).join("") +
          "</tbody></table></div>";
      case "calc": return calcHtml(b);
      case "more":
        return '<details class="more"><summary>' + esc(b.title || "詳しく見る") + "</summary>" + b.blocks.map(renderBlock).join("") + "</details>";
      case "case": return caseHtml(b);
      default: return "";
    }
  }
  // 品質表示タグの見本（文字は画像にせず画面で表示する）
  function tagHtml(b) {
    return '<figure class="tagcard"><div class="tag-body">' + b.lines.map(function (l) { return "<p>" + esc(l) + "</p>"; }).join("") + "</div>" +
      "<figcaption>" + (b.caption ? inline(b.caption) : "練習用のタグの見本（実在の商品のタグではありません）") + "</figcaption></figure>";
  }
  function calcHtml(b) {
    var fee = b.price * FEE_RATE;
    var profit = b.price - fee - b.shipping - (b.packing || 0) - b.cost;
    return '<div class="calc"><p class="calc-title"><span class="ex-tag">練習用の例</span>' + esc(b.title) + "</p><table><tbody>" +
      "<tr><td>売れる値段（予想）</td><td>" + yen(b.price) + "</td></tr>" +
      "<tr><td>販売手数料（売れた値段の10%）</td><td>− " + yen(fee) + "</td></tr>" +
      "<tr><td>送料（" + esc(b.shippingLabel) + "）</td><td>− " + yen(b.shipping) + "</td></tr>" +
      (b.packing ? "<tr><td>梱包資材費</td><td>− " + yen(b.packing) + "</td></tr>" : "") +
      "<tr><td>仕入れ値（税込）</td><td>− " + yen(b.cost) + "</td></tr>" +
      '<tr class="total"><td>残る利益</td><td>' + yen(profit) + "</td></tr>" +
      "</tbody></table>" + (b.note ? '<p class="note">' + inline(b.note) + "</p>" : "") + "</div>";
  }
  // 練習用の例：段階ごとにカードを分け、答えは開いて確認する
  function caseHtml(b) {
    return '<div class="case"><p class="case-title"><span class="ex-tag">練習用の例</span>' + esc(b.title) + "</p>" +
      (b.image ? figure(b.image, { small: true }) : "") +
      b.parts.map(function (pt) {
        return '<div class="case-part">' + stageTag(pt.stage) +
          (pt.lines ? talk(pt.lines) : "") +
          (pt.facts ? listHtml(pt.facts) : "") +
          (pt.calc ? calcHtml(pt.calc) : "") +
          (pt.question ? '<p class="case-q"><b>考えてみよう</b>' + inline(pt.question) + "</p>" : "") +
          (pt.answer ? '<details class="reveal"><summary>まっちゃんの答えを見る</summary>' + talk([{ who: "matchan", text: pt.answer }]) + "</details>" : "") +
          "</div>";
      }).join("") + "</div>";
  }

  function viewSection(id) {
    var s = DB.sections[id];
    if (!s) return viewNotFound();
    var read = readMap();
    if (!read[id]) { read[id] = new Date().toISOString().slice(0, 10); store("hiden-read", read); }
    var last = store("hiden-last-read");
    if (!last || last.id !== id) store("hiden-last-read", { id: id, done: false });
    var idx = DB.order.indexOf(id);
    var prev = DB.sections[DB.order[idx - 1]];
    var qs = questionsFor(id);
    var html = '<p class="crumbs"><a href="#/book">教材</a> › <a href="#/course/' + esc(s.part.id) + '">' + esc(s.part.courseTitle || s.part.title) + "</a> › " + esc(s.chapter.title) + "</p>" +
      '<header class="sec-head g-' + esc(s.part.id) + '">' + icon(s.part.icon || s.part.id) +
      "<div><h1>" + esc(s.title) + "</h1>" + (s.hook ? '<p class="hook">' + inline(s.hook) + "</p>" : "") + "</div></header>" +
      (s.summary ? '<p class="goal"><b>今日はこれができたらOK！</b>' + inline(s.summary) + "</p>" : "") +
      '<div class="note-page">' + s.blocks.map(renderBlock).join("") + "</div>";
    html += '<div class="read-end" id="read-end"><p class="to-quiz-title">ここまで読めたらOK！</p>' +
      (qs.length ? '<a class="btn ghost" href="#/quiz/play?section=' + esc(id) + '">確認問題を解く<small>この項目から' + qs.length + "問</small></a>" : "") +
      nextButton(id) + "</div>";
    if (s.sources && s.sources.length) {
      html += '<details class="sources"><summary>この項目の情報源（' + s.sources.length + "件）</summary><ul>" + s.sources.map(function (sid) {
        var src = DB.sources[sid];
        if (!src) return "";
        var title = src.url && /^https?:/.test(src.url)
          ? '<a href="' + esc(src.url) + '" target="_blank" rel="noopener">' + esc(src.title) + "</a>"
          : esc(src.title);
        return "<li>" + title + "（" + esc(src.publisher) + "、確認日 " + esc(src.checked) + "）</li>";
      }).join("") + "</ul></details>";
    }
    html += '<p class="updated">更新日：' + esc(s.updated) + "　ID：" + esc(s.id) + "</p>";
    html += '<nav class="pager">' +
      (prev ? '<a class="btn ghost" href="#/book/' + esc(prev.id) + '"><small>前へ</small>' + esc(prev.title) + "</a>" : "<span></span>") +
      '<a class="btn ghost" href="#/course/' + esc(s.part.id) + '"><small>一覧へ</small>' + esc(s.part.courseTitle || s.part.title) + "</a></nav>";
    if (session && !session.done) {
      html += '<a class="btn primary resume" href="#/quiz/play">確認問題に戻る（' + (session.i + 1) + "/" + session.ids.length + "問目）</a>";
    }
    return html;
  }

  function nextButton(id) {
    var next = DB.sections[DB.order[DB.order.indexOf(id) + 1]];
    return next ? '<a class="btn primary big" href="#/book/' + esc(next.id) + '">次の項目へ進む →<small>' + esc(next.title) + "</small></a>"
      : '<a class="btn primary big" href="#/">教材の一覧へ</a>';
  }
  // 本文の最後が画面に入ったら「最後まで読んだ」にする（続きから読むの行き先に使う）
  function bindReading() {
    var end = document.getElementById("read-end"), last = store("hiden-last-read");
    if (!end || !last || last.done) return;
    var seen = new IntersectionObserver(function (es) {
      if (!es.some(function (e) { return e.isIntersecting; })) return;
      seen.disconnect();
      var now = store("hiden-last-read");
      if (now && now.id === last.id) store("hiden-last-read", { id: last.id, done: true });
    });
    seen.observe(end);
  }

  // ---------- 画面：確認問題の一覧 ----------
  function viewQuizHome() {
    var last = store("hiden-last") || {};
    var html = '<p class="crumbs"><a href="#/report">学習の記録</a> ›</p><h1>' + esc(DB.meta.quizTitle) + "</h1>" +
      "<p>読んだ内容を覚えているか、四択と穴埋めで確かめます。ジャンルを選んでください。</p>" +
      '<label class="option"><input type="checkbox" id="opt-shuffle"' + (store("hiden-shuffle") ? " checked" : "") + "> 問題の順番をシャッフルする</label>" +
      '<div class="genre-grid">';
    DB.meta.genres.forEach(function (g) {
      var n = g.regular.length;
      var l = last[g.id];
      html += '<a class="gbtn g-' + esc(g.part || g.id) + '" href="#/quiz/play?genre=' + esc(g.id) + '">' + icon(g.icon || g.id) +
        "<b>" + esc(g.label) + "</b><small>" + n + "問" + (l ? "・前回 " + l.score + "/" + l.total : "") + "</small></a>";
    });
    html += "</div>" +
      '<a class="btn primary" href="#/quiz/play?genre=all">全ジャンルから解く（' + DB.questions.length + "問）</a>";
    if (session && !session.done) {
      html += '<a class="btn accent" href="#/quiz/play">とちゅうの問題に戻る（' + (session.i + 1) + "/" + session.ids.length + "問目）</a>";
    }
    html += '<div class="card small"><b>採点について</b><br>四択は、正解が1つだけになる条件で作っています。穴埋めは、全角・半角、カンマ（1,750 / 1750）、「円」などの単位、ひらがな・カタカナの違いを同じ答えとして採点します。</div>';
    return html;
  }

  function startSession(params) {
    if (params.daily) {
      session = Object.assign(dailyRun(), {label: "今日の3問", params: params});
      return;
    }
    var ids, label, key;
    if (params.section) {
      ids = questionsFor(params.section).map(function (q) { return q.id; });
      label = DB.sections[params.section] ? DB.sections[params.section].title : params.section;
    } else if (params.ids) {
      ids = params.ids.split(",").filter(function (id) { return DB.qById[id]; });
      label = params.label || "選んだ問題";
    } else {
      var g = params.genre || "all";
      key = g;
      ids = g === "all" ? DB.questions.map(q => q.id) : (genre(g).regular || []).slice();
      label = genre(g).label;
    }
    if (store("hiden-shuffle")) ids = shuffle(ids);
    session = { ids: ids, i: 0, answers: {}, label: label, key: key, done: false, params: params };
  }

  // ---------- 画面：解答 ----------
  function viewPlay() {
    if (!session) return viewQuizHome();
    if (!session.ids.length) return '<p>この条件の問題はまだありません。</p><a class="btn" href="#/quiz">確認問題の一覧へ</a>';
    if (session.i >= session.ids.length) return viewResult();
    var q = DB.qById[session.ids[session.i]];
    var a = session.answers[q.id];
    var total = session.ids.length;
    var html = '<div class="q-head"><span>' + esc(session.label) + "</span><span>" + (session.i + 1) + " / " + total + "</span></div>" +
      '<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="' + total + '" aria-valuenow="' + session.i + '"><div style="width:' + Math.round((session.i / total) * 100) + '%"></div></div>' +
      '<p class="q-meta">' + stageTag(q.stage) + '<span class="pill">' + esc(genre(q.genre).label) + '</span><span class="pill">' + (q.type === "choice" ? "四択" : "穴埋め") + "</span>" +
      '<span class="pill" aria-label="難易度' + q.difficulty + '">難易度 ' + "★★★".slice(0, q.difficulty) + "☆☆☆".slice(0, 3 - q.difficulty) + "</span></p>" +
      (q.scene ? talk(q.scene) : "") +
      (q.image ? figure(q.image, { quiz: true }) : "") +
      (q.tag ? tagHtml(q.tag) : "") +
      '<p class="q-lead">こんなとき、どうする？</p>' +
      '<p class="q-text">' + inline(q.question) + "</p>" +
      (q.condition ? '<div class="q-cond"><b>条件</b>' + inline(q.condition) + "</div>" : "") +
      (q.point ? '<p class="q-point"><b>考えるポイント</b>' + inline(q.point) + "</p>" : "");

    if (q.type === "choice") {
      html += '<div class="choices">' + q.choices.map(function (c, i) {
        var cls = "", tag = "";
        if (a) {
          if (i === q.answer) { cls = " correct"; tag = '<span class="ctag">正解</span>'; }
          else if (i === a.picked) { cls = " wrong"; tag = '<span class="ctag">あなたの答え</span>'; }
        }
        return '<button class="choice' + cls + '" data-choice="' + i + '"' + (a ? " disabled" : "") + '><span class="mark">' + "ABCD"[i] + "</span><span>" + inline(c) + "</span>" + tag + "</button>";
      }).join("") + "</div>";
    } else {
      html += '<form class="fill" id="fill-form" autocomplete="off"><input id="fill-input" ' +
        (q.answerType === "number" ? 'inputmode="numeric" ' : "") +
        'placeholder="ここに入力" aria-label="解答" value="' + esc(a ? a.input : "") + '"' + (a ? " disabled" : "") + ">" +
        (q.unit ? '<span class="unit">' + esc(q.unit) + "</span>" : "") + "</form>" +
        (a ? "" : '<button class="btn primary" id="fill-submit">答える</button>');
    }

    if (a) {
      var correctText = q.type === "choice" ? "ABCD"[q.answer] + "．" + inline(q.choices[q.answer]) : esc(q.answer) + esc(q.unit || "");
      html += '<div class="verdict ' + (a.correct ? "ok" : "ng") + '" tabindex="-1">' +
        '<p class="v-title">' + (a.correct ? '<span class="v-icon" aria-hidden="true">◎</span>正解！ ' + esc(callName("{name}、")) + "この調子！" : '<span class="v-icon" aria-hidden="true">△</span>おしい！ ' + esc(callName("{name}、")) + "ここが覚えどころ。答え合わせをしてみよう") + "</p>" +
        (a.correct ? "" : '<p class="v-answer">正解：' + correctText + "</p>") +
        (a.reward ? '<p class="hunt-reward">' + esc(a.reward) + '</p>' : "") +
        (a.correct && q.gotIt ? '<p class="v-msg">' + inline(q.gotIt) + "</p>" : "") +
        (!a.correct && q.nextHint ? '<p class="v-msg"><b>次はここを見てみよう：</b>' + inline(q.nextHint) + "</p>" : "") +
        "</div>" +
        talk([{ who: "matchan", face: a.correct ? "joy" : "good", text: q.short || q.explanation }]
          .concat(q.wrapUp ? [{ who: "kawauso", face: a.correct ? "laugh" : "think", text: q.wrapUp }] : []));
      html += '<details class="more answer-check"' + (a.correct ? "" : " open") + "><summary>答え合わせ（解説" + (q.type === "choice" ? "と各選択肢" : "") + "）</summary>" +
        "<p>" + inline(q.explanation) + "</p>";
      if (q.type === "choice" && q.choiceNotes) {
        html += '<ul class="notes">' + q.choiceNotes.map(function (n, i) {
          var cls = i === q.answer ? "is-correct" : (i === a.picked ? "is-picked" : "");
          return '<li class="' + cls + '"><span class="mark">' + "ABCD"[i] + "</span><span>" + inline(n) + "</span></li>";
        }).join("") + "</ul>";
      }
      if (q.type === "fill" && q.answerType === "text") {
        html += '<p class="small muted">正解として扱う表記：' + q.accept.map(esc).join("／") + "</p>";
      }
      html += "</details>";
      html += '<p class="small muted">教材で確かめる</p><div class="backlinks">' + q.sectionIds.map(function (sid) {
        var s = DB.sections[sid];
        return s ? '<a class="btn ghost" href="#/book/' + esc(sid) + '">' + esc(s.title) + "</a>" : "";
      }).join("") + "</div>";
      html += '<button class="btn primary big" id="next-q">' + (session.i + 1 < total ? "次の問題へ" : "結果を見る") + "</button>";
      html += '<p class="updated">問題ID：' + esc(q.id) + "　更新日：" + esc(q.updated) +
        (q.sources.length ? "　出典：" + q.sources.map(function (s) { return esc(DB.sources[s] ? DB.sources[s].short || DB.sources[s].title : s); }).join("／") : "") + "</p>";
    }
    return html;
  }

  function answer(q, payload) {
    var correct = q.type === "choice" ? payload.picked === q.answer : gradeFill(q, payload.input);
    payload.correct = correct;
    session.answers[q.id] = payload;
    const found = collection();
    if (correct && !found[q.id]) {
      const g = genre(q.genre), before = schoolYear(g, found).year;
      found[q.id] = true;
      const after = schoolYear(g, found).year;
      payload.reward = "覚えたコツが1つ増えました！";
      if (after > before) payload.reward += "　"+g.label+"で"+after+"年生に進級！";
      for (const l of DB.meta.specialLessons) {
        if (l.ids.includes(q.id) && finished(l, found)) payload.reward += "　🏅 バッジ「"+l.badge+"」獲得！";
      }
    }
    store("hiden-found", found);
    saveDaily();
    var solved = solvedMap(); solved[q.id] = correct; store("hiden-solved", solved);
    render();
    var v = app.querySelector(".verdict");
    if (v) { v.scrollIntoView({ block: "center" }); v.focus({ preventScroll: true }); }
  }

  function bindPlay() {
    if (!session || session.i >= session.ids.length) return;
    var q = DB.qById[session.ids[session.i]];
    if (!q) return;
    app.querySelectorAll("[data-choice]").forEach(function (b) {
      b.addEventListener("click", function () {
        if (!session.answers[q.id]) answer(q, { picked: Number(b.getAttribute("data-choice")) });
      });
    });
    var form = document.getElementById("fill-form");
    var submit = document.getElementById("fill-submit");
    function onFill(e) {
      if (e) e.preventDefault();
      var v = document.getElementById("fill-input").value;
      if (!v.trim()) { document.getElementById("fill-input").focus(); return; }
      answer(q, { input: v });
    }
    if (form) form.addEventListener("submit", onFill);
    if (submit) submit.addEventListener("click", onFill);
    var next = document.getElementById("next-q");
    if (next) next.addEventListener("click", function () {
      session.i += 1;
      if (session.i >= session.ids.length) finish();
      saveDaily();
      render(); window.scrollTo(0, 0);
    });
  }

  function finish() {
    session.done = true;
    if (session.key) {
      var last = store("hiden-last") || {};
      last[session.key] = { score: score(), total: session.ids.length, date: new Date().toISOString().slice(0, 10) };
      store("hiden-last", last);
    }
  }
  function score() {
    return session.ids.filter(function (id) { return session.answers[id] && session.answers[id].correct; }).length;
  }

  // ---------- 画面：結果 ----------
  function viewResult() {
    var total = session.ids.length, sc = score();
    var wrong = session.ids.filter(function (id) { return !(session.answers[id] && session.answers[id].correct); });
    var msg = sc === total
      ? [{ who: "kawauso", face: "laugh", text: "{name}、全問正解！ 見るポイントが、自分の言葉で説明できるようになってきたね。" }, { who: "matchan", face: "joy", text: "その調子。次は別のジャンルでも、同じ順番で見てみよう。" }]
      : [{ who: "kawauso", face: "fire", text: "まちがえたところが、覚えどころだね。{name}、もう一回チャレンジ！" }, { who: "matchan", text: "下のリストから秘伝の書を見返して、理由を確かめてから解き直してみよう。" }];
    var html = "<h1>結果</h1>" +
      '<div class="card result-score">' + (sc === total ? pose("kawauso", "joy", "result-pose") : pose("kawauso", "fire", "result-pose")) +
      '<span class="muted">' + esc(session.label) + "</span><b>" + sc + " / " + total + "</b>" +
      "正解 " + Math.round((sc / total) * 100) + "%" + progressBar(sc, total) + "</div>" + resultPanel() + talk(msg) +
      '<ul class="result-list">' + session.ids.map(function (id, i) {
        var q = DB.qById[id], a = session.answers[id];
        var s = DB.sections[q.sectionIds[0]];
        var ok = a && a.correct;
        return '<li class="' + (ok ? "ok" : "ng") + '"><span class="rmark">' + (ok ? "正解" : "おさらい") + "</span>" +
          "<span>第" + (i + 1) + "問　" + esc(q.question.length > 40 ? q.question.slice(0, 40) + "…" : q.question) +
          (s ? '<br><a href="#/book/' + esc(s.id) + '">秘伝の書：' + esc(s.title) + "</a>" : "") + "</span></li>";
      }).join("") + "</ul>";
    if (wrong.length && wrong.length < total) {
      html += '<button class="btn accent big" id="retry-wrong">もう一回チャレンジ！<small>まちがえた問題だけ（' + wrong.length + "問）</small></button>";
    }
    html += '<button class="btn primary" id="retry-all">' + (sc === total ? "もう一度ぜんぶ解く" : "もう一回チャレンジ！") + "<small>ぜんぶ（" + total + "問）</small></button>";
    if (session.params && session.params.section) html += nextButton(session.params.section);
    html += '<div class="btn-row"><a class="btn ghost" href="#/quiz">確認問題の一覧へ</a><a class="btn ghost" href="#/book">秘伝の書を読む</a></div>';
    return html;
  }
  function bindResult() {
    var all = document.getElementById("retry-all");
    var wr = document.getElementById("retry-wrong");
    if (all) all.addEventListener("click", function () {
      var p = session.day ? {ids: session.ids.join(","), label: "今日の3問（復習）"} : session.params; startSession(p); render(); window.scrollTo(0, 0);
    });
    if (wr) wr.addEventListener("click", function () {
      var ids = session.ids.filter(function (id) { return !(session.answers[id] && session.answers[id].correct); });
      startSession({ ids: ids.join(","), label: session.label + "（まちがえた問題）" });
      render(); window.scrollTo(0, 0);
    });
  }

  // ---------- 画面：ワークブック（書き込み式） ----------
  // 書いた内容はこの端末の localStorage（hiden-work）にだけ保存し、どこにも送らない
  function workAnswers() { return store("hiden-work") || {}; }
  function workFieldIds(w) {
    var ids = [];
    w.items.forEach(function (it) {
      if (!it.noBox) ids.push(it.id);
      (it.fields || []).forEach(function (f) { ids.push(f.id); });
    });
    return ids;
  }
  function workDoneCount() {
    var ans = workAnswers();
    return DB.work.works.filter(function (w) {
      return workFieldIds(w).some(function (id) { return String(ans[id] || "").trim(); });
    }).length;
  }
  function workPrivacy() {
    return '<p class="work-privacy">書いた内容は、<b>このスマホ（ブラウザ）の中だけ</b>に自動で保存されます。どこにも送られません。</p>';
  }
  function viewWorkHome() {
    var W = DB.work, ans = workAnswers();
    var html = '<section class="work-cover"><p class="work-catch">' + esc(W.catch) + "</p><h1>" + esc(W.title) + "</h1>" +
      '<p class="work-tagline">' + esc(W.tagline) + "</p><p class=\"small muted\">" + esc(W.target) + "</p></section>" +
      talk([
        { who: "kawauso", face: "think", text: "自分のことを書くのって、ちょっと照れるね…。" },
        { who: "matchan", text: "正解はないよ。書けない欄は飛ばしても大丈夫。" }
      ]) +
      '<div class="note-page"><h3>' + esc(W.intro.title) + "</h3><p><b>" + esc(W.intro.lead) + "</b></p>" +
      W.intro.text.map(function (t) { return "<p>" + esc(t) + "</p>"; }).join("") +
      "<h3>" + esc(W.intro.stepsTitle) + '</h3><ol class="steps">' +
      W.intro.steps.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ol>" +
      '<div class="memo"><p class="memo-title">' + esc(W.intro.note) + "</p></div></div>" + workPrivacy() +
      '<ol class="work-list">' + W.works.map(function (w) {
        var n = workFieldIds(w).filter(function (id) { return String(ans[id] || "").trim(); }).length;
        return '<li><a href="#/work/' + esc(w.id) + '"><span class="work-no">' + esc(w.no) + "</span><b>" + esc(w.title) + "</b>" +
          '<small>' + esc(w.lead) + "</small>" + (n ? '<span class="done-mark">書いた</span>' : "") + "</a></li>";
      }).join("") + "</ol>" +
      '<a class="btn primary big" href="#/work/' + esc(W.works[0].id) + '">WORK 01から書いてみる</a>' +
      '<a class="btn ghost" href="#/work/summary">書いた内容をまとめて見る</a>' +
      '<div class="btn-row"><a class="btn ghost" href="#/work/print">書いた内容を印刷</a><a class="btn ghost" href="#/work/print?blank=1">空欄の用紙を印刷</a></div>';
    return html;
  }
  function workItemHtml(it, ans) {
    var html = '<div class="work-item"><p class="work-q">' + esc(it.label) + "</p>" + (it.hint ? '<p class="work-hint">' + esc(it.hint) + "</p>" : "");
    if (it.fields) {
      html += '<p class="work-fields">' + it.fields.map(function (f) {
        return "<label>" + esc(f.before) + '<input class="work-input' + (f.text ? " wide" : "") + '" data-work="' + esc(f.id) + '"' +
          (f.text ? "" : ' inputmode="decimal"') + ' value="' + esc(ans[f.id] || "") + '" aria-label="' + esc(it.label + " " + f.before + f.unit) + '">' + esc(f.unit) + "</label>";
      }).join("") + "</p>";
    }
    if (!it.noBox) {
      html += it.short
        ? '<input class="work-input full" data-work="' + esc(it.id) + '" value="' + esc(ans[it.id] || "") + '" aria-label="' + esc(it.label) + '">'
        : '<textarea class="work-box" data-work="' + esc(it.id) + '" rows="4" aria-label="' + esc(it.label) + '">' + esc(ans[it.id] || "") + "</textarea>";
    }
    return html + "</div>";
  }
  function viewWork(id) {
    var W = DB.work, i = W.works.map(function (w) { return w.id; }).indexOf(id);
    if (i < 0) return viewNotFound();
    var w = W.works[i], ans = workAnswers(), prev = W.works[i - 1], next = W.works[i + 1];
    return '<p class="crumbs"><a href="#/work">' + esc(W.title) + "</a> › " + esc(w.no) + "</p>" +
      '<header class="work-head"><span class="work-no">' + esc(w.no) + "</span><h1>" + esc(w.title) + "</h1></header>" +
      '<p class="work-lead">' + esc(w.lead) + "</p>" +
      '<div class="note-page">' + w.items.map(function (it) { return workItemHtml(it, ans); }).join("") +
      '<p class="work-note">' + esc(w.note) + "</p></div>" +
      '<div class="work-saved" id="work-saved" aria-live="polite">' + workPrivacy() + "</div>" +
      '<nav class="pager">' +
      (prev ? '<a class="btn ghost" href="#/work/' + esc(prev.id) + '"><small>前へ</small>' + esc(prev.title) + "</a>" : '<a class="btn ghost" href="#/work"><small>前へ</small>使い方</a>') +
      (next ? '<a class="btn ghost" href="#/work/' + esc(next.id) + '"><small>次へ</small>' + esc(next.title) + "</a>" : '<a class="btn ghost" href="#/work/next"><small>次へ</small>' + esc(W.next.title) + "</a>") +
      "</nav>" + '<a class="btn ghost" href="#/work">ワークの一覧に戻る</a>';
  }
  function viewWorkNext() {
    var N = DB.work.next;
    return '<p class="crumbs"><a href="#/work">' + esc(DB.work.title) + "</a> › " + esc(N.no) + "</p>" +
      '<header class="work-head"><span class="work-no">' + esc(N.no) + "</span><h1>" + esc(N.title) + "</h1></header>" +
      '<p class="work-lead">' + esc(N.lead) + "</p>" +
      '<div class="note-page">' + N.text.map(function (t) { return "<p>" + esc(t) + "</p>"; }).join("") +
      '<div class="box check"><p class="box-title"><span class="box-icon" aria-hidden="true">☑</span>' + esc(N.listTitle) + "</p>" + listHtml(N.list) + "</div>" +
      '<p class="work-cta">' + esc(N.cta) + "</p>" + lineBox() + N.notes.map(function (t) { return '<p class="small muted">' + esc(t) + "</p>"; }).join("") +
      '<p class="work-sign">' + esc(N.sign) + "</p></div>" +
      '<a class="btn primary big" href="#/work/print">書いた内容を印刷して残す<small>PDFで保存もできます</small></a>' +
      '<a class="btn ghost" href="#/work/summary">書いた内容をまとめて見る</a>' +
      '<div class="btn-row"><a class="btn ghost" href="#/work">ワークの一覧へ</a><a class="btn ghost" href="#/book">秘伝の書を読む</a></div>';
  }
  function workSummaryText() {
    var ans = workAnswers(), out = [DB.work.title];
    DB.work.works.forEach(function (w) {
      out.push("", "■ " + w.no + "　" + w.title);
      w.items.forEach(function (it) {
        var parts = (it.fields || []).map(function (f) { return f.before + (ans[f.id] || "＿") + f.unit; });
        if (!it.noBox && String(ans[it.id] || "").trim()) parts.push(ans[it.id]);
        out.push(it.label, parts.length ? parts.join("\n") : "（未記入）");
      });
    });
    return out.join("\n");
  }
  // 印刷用：PDFのワークブックと同じ並び（使い方 → WORK 01〜07 → NEXT STEP）。各ワークは1ページずつ。
  // blank のときは空欄の用紙（手書き用）。書いていない欄も、手で書き足せるように枠を残す。
  function viewWorkPrint(blank) {
    var W = DB.work, ans = blank ? {} : workAnswers();
    var d = new Date(), today = d.getFullYear() + "年" + (d.getMonth() + 1) + "月" + d.getDate() + "日";
    function answerBox(it) {
      var v = String(ans[it.id] || "");
      return '<div class="pw-box' + (it.short ? " short" : "") + '">' + esc(v) + "</div>";
    }
    var html = '<div class="no-print">' +
      '<p class="crumbs"><a href="#/work">' + esc(W.title) + "</a> › 印刷</p>" +
      "<h1>" + (blank ? "空欄の用紙を印刷" : "書いた内容を印刷") + "</h1>" +
      '<p class="small">' + (blank
        ? "手で書き込める、空欄のワークブックです。"
        : "書いた内容を、ワークブックの形で印刷できます。書いていない欄は空いたままなので、あとから手で書き足せます。") + "</p>" +
      '<button class="btn primary big" id="work-print">印刷・PDFで保存する</button>' +
      '<p class="small muted">スマホでは、印刷の画面から「PDFとして保存」や「ファイルに保存」もできます（機種によって表示が違います）。</p>' +
      '<a class="btn ghost" href="#/work/print' + (blank ? "" : "?blank=1") + '">' + (blank ? "書いた内容を印刷する" : "空欄の用紙を印刷する") + "</a>" +
      '<a class="btn ghost" href="#/work">ワークの一覧へ</a>' +
      '<p class="small muted">↓ 印刷される内容</p></div>' +
      '<div class="print-book">' +
      '<section class="pw-page pw-cover"><p class="pw-catch">' + esc(W.catch) + "</p><h2>" + esc(W.title) + "</h2>" +
      '<p class="pw-tagline">' + esc(W.tagline) + "</p><p>" + esc(W.target) + "</p>" +
      '<p class="pw-name">名前：<span></span></p><p class="pw-date">' + (blank ? "書いた日：<span></span>" : "印刷した日：" + today) + "</p>" +
      '<h3>' + esc(W.intro.title) + "</h3><p><b>" + esc(W.intro.lead) + "</b></p>" +
      W.intro.text.map(function (t) { return "<p>" + esc(t) + "</p>"; }).join("") +
      "<p><b>" + esc(W.intro.stepsTitle) + "</b></p><ol>" + W.intro.steps.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ol>" +
      '<p class="pw-note">' + esc(W.intro.note) + "</p></section>";
    W.works.forEach(function (w) {
      html += '<section class="pw-page"><p class="pw-no">' + esc(w.no) + "</p><h2>" + esc(w.title) + "</h2>" +
        '<p class="pw-lead">' + esc(w.lead) + "</p>" +
        w.items.map(function (it) {
          return '<div class="pw-item"><p class="pw-q">' + esc(it.label) + "</p>" + (it.hint ? '<p class="pw-hint">' + esc(it.hint) + "</p>" : "") +
            (it.fields ? '<p class="pw-fields">' + it.fields.map(function (f) {
              return esc(f.before) + '<span class="pw-blank' + (f.text ? " wide" : "") + '">' + esc(ans[f.id] || "") + "</span>" + esc(f.unit);
            }).join("　") + "</p>" : "") +
            (it.noBox ? "" : answerBox(it)) + "</div>";
        }).join("") +
        '<p class="pw-note">' + esc(w.note) + "</p></section>";
    });
    var N = W.next;
    html += '<section class="pw-page"><p class="pw-no">' + esc(N.no) + "</p><h2>" + esc(N.title) + "</h2>" +
      '<p class="pw-lead">' + esc(N.lead) + "</p>" + N.text.map(function (t) { return "<p>" + esc(t) + "</p>"; }).join("") +
      "<p><b>" + esc(N.listTitle) + "</b></p>" + listHtml(N.list) +
      '<p class="pw-cta">' + esc(N.cta) + "</p>" + lineBoxPrint() + N.notes.map(function (t) { return '<p class="pw-small">' + esc(t) + "</p>"; }).join("") +
      '<p class="pw-sign">' + esc(N.sign) + "</p></section></div>";
    return html;
  }
  function viewWorkSummary() {
    return '<p class="crumbs"><a href="#/work">' + esc(DB.work.title) + "</a> › まとめ</p><h1>書いた内容のまとめ</h1>" + workPrivacy() +
      '<pre class="work-summary">' + esc(workSummaryText()) + "</pre>" +
      '<button class="btn primary" id="work-copy">まとめてコピーする</button>' +
      '<a class="btn accent" href="#/work/print">ワークブックの形で印刷する</a>' +
      '<button class="btn ghost danger" id="work-clear">書いた内容をすべて消す</button>' +
      '<a class="btn ghost" href="#/work">ワークの一覧へ</a>';
  }
  function bindWork() {
    var saved = document.getElementById("work-saved");
    app.querySelectorAll("[data-work]").forEach(function (el) {
      el.addEventListener("input", function () {
        var ans = workAnswers(); ans[el.getAttribute("data-work")] = el.value; store("hiden-work", ans);
        if (saved) saved.innerHTML = '<span class="work-ok">✓ 保存しました</span>（このスマホの中だけ）';
      });
    });
    var copy = document.getElementById("work-copy");
    if (copy) copy.addEventListener("click", function () {
      var t = workSummaryText();
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () {
        copy.textContent = "コピーしました";
      }, function () { copy.textContent = "コピーできませんでした（上の文字を長押しで選べます）"; });
    });
    var pr = document.getElementById("work-print");
    if (pr) pr.addEventListener("click", function () { window.print(); });
    var cl = document.getElementById("work-clear");
    if (cl) cl.addEventListener("click", function () {
      if (window.confirm("このスマホに保存した、ワークの書き込みをすべて消します。よろしいですか？")) { store("hiden-work", {}); render(); }
    });
  }

  // ---------- 画面：出典・更新履歴 ----------
  function viewSources() {
    var STATUS = { verified: "本文を確認", partial: "一部を確認", "summary-only": "本文未確認（参考のみ）", own: "まっちゃんの素材" };
    return "<h1>出典一覧</h1>" +
      '<p class="muted small">教材の根拠にした情報源と確認日です。料金や制度は変わることがあるため、使う前に最新情報を確認してください。</p>' +
      Object.keys(DB.sources).map(function (id) {
        var s = DB.sources[id];
        var title = s.url && /^https?:/.test(s.url)
          ? '<a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.title) + "</a>" : esc(s.title);
        return '<div class="card small"><b>' + title + "</b><br>" + esc(s.publisher) + "　確認日：" + esc(s.checked) +
          '　<span class="pill">' + esc(STATUS[s.status] || s.status) + "</span>" +
          "<br>使った内容：" + esc(s.usedFor) + (s.note ? '<br><span class="muted">メモ：' + esc(s.note) + "</span>" : "") +
          '<br><span class="muted">ID：' + esc(s.id) + "</span></div>";
      }).join("");
  }
  function viewUpdates() {
    return "<h1>更新履歴</h1>" +
      '<p class="muted small">最終更新：' + esc(DB.meta.updated) + "（v" + esc(DB.meta.version) + "）</p>" +
      DB.meta.changelog.map(function (c) {
        return '<div class="card"><b>' + esc(c.date) + "　v" + esc(c.version) + '</b><ul class="history">' +
          c.items.map(function (i) { return "<li>" + inline(i) + "</li>"; }).join("") + "</ul></div>";
      }).join("");
  }
  function viewNotFound() {
    return '<h1>ページが見つかりません</h1><a class="btn" href="#/">表紙に戻る</a>';
  }

  // ---------- パスワード画面と、来た人数・ログイン数を数える ----------
  // 設定は data/gate.json。passwordHash が空なら画面は出さない。countUrl が空なら数えない。
  // 送るのは「種類（gate=画面まで来た／login=パスワードを入れた／open=中に入った）」と端末ごとのランダムな番号だけ。
  // ドリルの答え・ワークに書いた内容・名前やメールは送らない。gate と open は1端末1日1回だけ送る。
  function gateHash() { return DB.gate && DB.gate.passwordHash || ""; }
  function unlocked() { return !gateHash() || store("hiden-gate") === gateHash(); }
  // 全角・半角、大文字・小文字、ひらがな・カタカナ、前後の空白は区別しない（set_password.py と同じ規則）
  function normalizePassword(s) {
    return String(s).normalize("NFKC").trim().toLowerCase()
      .replace(/[ぁ-ゖ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 0x60); });
  }
  function sha256(text) {
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
    });
  }
  function deviceId() {
    var id = store("hiden-device");
    if (!id) { id = Math.random().toString(36).slice(2) + Date.now().toString(36); store("hiden-device", id); }
    return id;
  }
  function today() {
    var d = new Date();
    return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
  }
  function count(ev, oncePerDay) {
    var url = DB.gate && DB.gate.countUrl;
    if (!url || /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return; // 手元での確認は数えない
    if (oncePerDay) {
      var sent = store("hiden-count") || {};
      if (sent[ev] === today()) return;
      sent[ev] = today(); store("hiden-count", sent);
    }
    try {
      fetch(url + (url.indexOf("?") < 0 ? "?" : "&") + "e=" + ev + "&d=" + encodeURIComponent(deviceId()) +
        (userName() ? "&n=" + encodeURIComponent(userName()) : ""), // 呼び名は、入れた人だけ一緒に送る（2026-12-21 まっちゃんの指示）
        { mode: "no-cors", keepalive: true }).catch(function () {});
    } catch (e) { /* 数えられなくても教材はそのまま使える */ }
  }
  function viewGate() {
    var G = DB.gate, L = DB.meta.line;
    return '<section class="gate card">' +
      '<p class="gate-site">' + esc(DB.meta.siteTitle || DB.meta.bookTitle) + "</p>" +
      "<h1>会員ログイン</h1>" +
      "<p>パスワードを入れると、教材・確認問題・ワークが開きます。</p>" +
      '<form id="gate-form" autocomplete="off">' +
      '<label for="gate-name">あなたの呼び名<small>（任意）</small></label>' +
      '<input id="gate-name" type="text" maxlength="12" placeholder="例：たろう" value="' + esc(userName()) + '">' +
      '<p class="small muted gate-note">まっちゃんとかわのすけが、名前で呼んでくれます。</p>' +
      '<label for="gate-pw">パスワード</label>' +
      '<input id="gate-pw" type="text" inputmode="text" autocapitalize="off" spellcheck="false" required>' +
      '<p id="gate-msg" class="gate-msg" role="alert"></p>' +
      '<button class="btn primary big" type="submit">開く</button></form>' +
      '<div class="gate-ask"><p><b>パスワードは、毎月1日と、新しい内容が増えたときに変わります。</b><br>今のパスワードは公式LINEで聞いてね。</p>' +
      (G.askUrl ? '<a class="btn line-btn" href="' + esc(G.askUrl) + '" target="_blank" rel="noopener">公式LINEでパスワードを聞く</a>' : "") +
      (L ? '<img class="line-qr" src="' + esc(L.qr) + '" width="540" height="540" alt="公式LINEのQRコード">' +
        '<p class="small muted">パソコンで見ているときは、スマホのカメラでQRコードを読み取ってください。</p>' : "") +
      "</div></section>";
  }
  function bindGate() {
    var f = document.getElementById("gate-form");
    if (!f) return;
    f.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var pw = normalizePassword(document.getElementById("gate-pw").value);
      sha256(DB.gate.salt + pw).then(function (h) {
        if (h === gateHash()) {
          saveName(document.getElementById("gate-name").value);
          store("hiden-gate", h);
          count("login");
          render();
        } else {
          document.getElementById("gate-msg").textContent = "パスワードがちがうみたい。分からない時は、下のボタンから公式LINEで聞いてね。";
        }
      });
    });
  }

  // ---------- ルーティング ----------
  function parseHash() {
    var h = location.hash.replace(/^#/, "") || "/";
    var q = h.split("?"); var params = {};
    (q[1] || "").split("&").forEach(function (kv) {
      if (!kv) return; var p = kv.split("="); params[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || "");
    });
    return { path: q[0].split("/").filter(Boolean), params: params };
  }

  var lastHash = null;
  function render() {
    var r = parseHash(), p = r.path, html, nav = "";
    var locked = !unlocked();
    document.body.classList.toggle("locked", locked);
    if (locked) {
      app.innerHTML = viewGate();
      document.title = "会員ログイン｜" + (DB.meta.siteTitle || DB.meta.bookTitle);
      bindGate(); count("gate", true);
      return;
    }
    count("open", true);
    if (p[0] === "book" && p[1]) { html = viewSection(p[1]); nav = "book"; }
    else if (p[0] === "book") { html = viewToc(); nav = "book"; }
    else if (p[0] === "course") { html = viewCourse(p[1]); nav = "book"; }
    else if (p[0] === "quiz" && p[1] === "play") {
      // パラメータ付きで来たときだけ新しく始める（教科書から戻ったときは続きから）
      if (Object.keys(r.params).length && location.hash !== lastHash) {
        startSession(r.params);
        history.replaceState(null, "", "#/quiz/play");
      }
      html = viewPlay(); nav = "report";
    }
    else if (p[0] === "quiz") { html = viewQuizHome(); nav = "report"; }
    else if (p[0] === "work" && DB.work) {
      html = p[1] === "next" ? viewWorkNext() : p[1] === "summary" ? viewWorkSummary() : p[1] === "print" ? viewWorkPrint(r.params.blank === "1") :
        p[1] ? viewWork(p[1]) : viewWorkHome();
      nav = "work";
    }
    else if (p[0] === "report") { html = viewReport(); nav = "report"; }
    else if (p[0] === "treasure" || p[0] === "skills") { html = viewHunt(p[0] === "skills"); nav = "report"; }
    else if (p[0] === "sources") html = viewSources();
    else if (p[0] === "updates") html = viewUpdates();
    else if (!p.length) html = viewHome();
    else html = viewNotFound();
    lastHash = location.hash;
    app.innerHTML = html;
    document.querySelectorAll("[data-nav]").forEach(function (a) {
      a.classList.toggle("active", a.getAttribute("data-nav") === nav);
    });
    bindPlay(); bindResult(); bindWork(); bindName(); bindReading();
    var sh = document.getElementById("opt-shuffle");
    if (sh) sh.addEventListener("change", function () { store("hiden-shuffle", sh.checked); });
    var title = app.querySelector("h1");
    document.title = (title && p.length ? title.textContent + "｜" : "") + (DB.meta.siteTitle || DB.meta.bookTitle);
  }

  window.addEventListener("hashchange", function () { render(); window.scrollTo(0, 0); });
  load().then(render).catch(function (e) {
    app.innerHTML = '<h1>教材データを読み込めませんでした</h1><p>' + esc(e.message) + "</p>" +
      "<p>ファイルを直接開いた場合は表示できません。kyozai フォルダの <b>start.command</b> をダブルクリックするか、ターミナルで次を実行してください。</p>" +
      '<pre class="card small">python3 -m http.server 8765 --directory kyozai/site</pre>';
  });

  // 検証用に採点関数を公開（画面からは使わない）
  window.__hiden = { gradeFill: gradeFill, normalizeText: normalizeText, normalizeNumber: normalizeNumber, DB: DB };
})();
