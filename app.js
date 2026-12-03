(() => {
  "use strict";

  // オフライン用キャッシュの更新中に、古い index.html と新しい app.js が組み合わさった場合は1回だけ再読込する
  if (!document.getElementById("exam-switch") || typeof DM_QUESTIONS === "undefined") {
    try {
      if (!sessionStorage.getItem("quiz-reloaded")) {
        sessionStorage.setItem("quiz-reloaded", "1");
        location.reload();
      }
    } catch { /* 何もしない */ }
    return;
  }
  try { sessionStorage.removeItem("quiz-reloaded"); } catch { /* 何もしない */ }

  const LABELS = ["ア", "イ", "ウ", "エ", "オ", "カ", "キ", "ク", "ケ"];
  const ALL = "すべて";
  const PASS_SCORE = 600;
  const CURRENT_EXAM_KEY = "quiz-current-exam";

  // ---------- 試験ごとの設定 ----------
  // mocks: 模擬試験の種類。plan の順に出題する（本番の出題構成に合わせる）
  const isFeSec = (q) => q.field === "科目B" && q.category === "情報セキュリティ";
  const EXAMS = {
    fe: {
      name: "基本情報",
      title: "基本情報 問題集",
      questions: QUESTIONS,
      recordsKey: "fe-quiz-records-v1",
      examKey: "fe-quiz-exam-v1",
      mocks: {
        A: {
          name: "科目A", minutes: 90,
          desc: "60問・90分（テクノロジ系41問・マネジメント系7問・ストラテジ系12問）",
          plan: [
            { n: 41, match: (q) => q.field === "テクノロジ系" },
            { n: 7, match: (q) => q.field === "マネジメント系" },
            { n: 12, match: (q) => q.field === "ストラテジ系" },
          ],
        },
        B: {
          name: "科目B", minutes: 100,
          desc: "20問・100分（アルゴリズムとプログラミング16問・情報セキュリティ4問）",
          plan: [
            { n: 16, match: (q) => q.field === "科目B" && !isFeSec(q) },
            { n: 4, match: isFeSec },
          ],
        },
      },
      note: "",
    },
    dm: {
      name: "データマネジメント",
      title: "データマネジメント 問題集",
      questions: DM_QUESTIONS,
      recordsKey: "dm-quiz-records-v1",
      examKey: "dm-quiz-exam-v1",
      mocks: {
        AB: {
          name: "科目A・科目B", minutes: 120,
          desc: "60問・120分（科目A 48問・科目B 12問）",
          plan: [
            { n: 20, match: (q) => q.field === "データマネジメント" },
            { n: 10, match: (q) => q.field === "データ分析・利活用" },
            { n: 6, match: (q) => q.field === "AI利活用" },
            { n: 3, match: (q) => q.field === "データベース" },
            { n: 3, match: (q) => q.field === "セキュリティ" },
            { n: 6, match: (q) => q.field === "倫理・法規" },
            { n: 12, match: (q) => q.field === "科目B" },
          ],
        },
      },
      note: "※ 2027年度に新設予定の試験です。問題数・試験時間は IPA の検討状況に基づく暫定の設定で、科目Aの分野ごとの配分は IPA のサンプル問題の傾向（データマネジメント分野が中心）を踏まえた独自の想定です。問題は IPA のシラバス案 Ver.0.1 とサンプル問題を参考にしたオリジナル問題と、IPA のサンプル問題（出典を表示）です。",
    },
  };

  const $ = (id) => document.getElementById(id);

  // ---------- 現在の試験 ----------
  let current = "fe";
  let conf = EXAMS.fe;
  let QS = conf.questions;
  let byId = new Map();
  let records = {};

  function loadCurrentExamKey() {
    try {
      const k = localStorage.getItem(CURRENT_EXAM_KEY);
      return EXAMS[k] ? k : "fe";
    } catch {
      return "fe";
    }
  }

  function setExam(key) {
    current = EXAMS[key] ? key : "fe";
    conf = EXAMS[current];
    QS = conf.questions;
    byId = new Map(QS.map((q) => [q.id, q]));
    records = loadRecords();
    selectedField = ALL;
    try { localStorage.setItem(CURRENT_EXAM_KEY, current); } catch { /* 保存できなくても動作 */ }
    document.title = conf.title;
    $("home-link").textContent = conf.title;
    renderSwitch();
    renderMockCard();
  }

  // ---------- 学習記録（localStorage・試験ごと） ----------
  // records: { [id]: { tries, correct, lastCorrect } }
  function loadRecords() {
    try {
      return JSON.parse(localStorage.getItem(conf.recordsKey)) || {};
    } catch {
      return {};
    }
  }
  function saveRecords() {
    try {
      localStorage.setItem(conf.recordsKey, JSON.stringify(records));
    } catch {
      /* 保存できない環境では記録なしで動作 */
    }
  }

  // ---------- 状態 ----------
  let selectedField = ALL;
  let session = null; // { items: [{q, order}], index, answers: [{q, chosen, ok}] }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // 選択肢の並び。fixedOrder の問題（組合せの解答群など）は並べ替えない
  function choiceOrder(q, shuffleChoices) {
    const idx = q.choices.map((_, i) => i);
    return shuffleChoices && !q.fixedOrder ? shuffle(idx) : idx;
  }

  // プログラム・表（code）または事例の資料（material）を表示する
  function setMaterial(el, q) {
    const text = q.code || q.material || "";
    el.textContent = text;
    el.classList.toggle("hidden", !text);
    el.classList.toggle("material", !q.code && !!q.material);
  }

  function categoryText(q) {
    return `${q.field}｜${q.category}${q.source ? "｜IPAサンプル問題" : ""}`;
  }

  // 解説中の選択肢の参照（「（イ）」「2番目」）を、画面に表示している並びの記号に置き換える
  function explanationText(q, order) {
    const label = (orig) => LABELS[order ? order.indexOf(orig) : orig] || LABELS[orig];
    let text = q.explanation
      .replace(/（([アイウエオカキクケ])）/g, (m, l) => `（${label(LABELS.indexOf(l))}）`)
      .replace(/([1-9])番目/g, (m, d) => label(Number(d) - 1));
    if (q.source) text += `

出典：${q.source}`;
    return text;
  }

  function showScreen(name) {
    for (const s of document.querySelectorAll(".screen")) s.classList.add("hidden");
    $("screen-" + name).classList.remove("hidden");
    window.scrollTo(0, 0);
  }

  // ---------- ホーム ----------
  function renderSwitch() {
    const box = $("exam-switch");
    box.innerHTML = "";
    for (const [key, e] of Object.entries(EXAMS)) {
      const b = document.createElement("button");
      b.className = "switch-btn" + (key === current ? " active" : "");
      b.textContent = e.name;
      b.setAttribute("aria-pressed", key === current);
      b.onclick = () => {
        if (key === current) return;
        setExam(key);
        renderHome();
      };
      box.appendChild(b);
    }
  }

  function renderMockCard() {
    const list = $("exam-types");
    list.innerHTML = "";
    const buttons = $("exam-start-buttons");
    buttons.innerHTML = "";
    const many = Object.keys(conf.mocks).length > 1;
    for (const [type, m] of Object.entries(conf.mocks)) {
      const li = document.createElement("li");
      li.innerHTML = "<strong></strong>　<span></span>";
      li.firstChild.textContent = m.name;
      li.lastChild.textContent = m.desc;
      list.appendChild(li);

      const b = document.createElement("button");
      b.className = "btn primary";
      b.textContent = many ? `${m.name}をはじめる` : "模擬試験をはじめる";
      b.onclick = () => startExam(type);
      buttons.appendChild(b);
    }
    $("exam-note").textContent = conf.note;
    $("exam-note").classList.toggle("hidden", !conf.note);
  }

  function fields() {
    return [ALL, ...new Set(QS.map((q) => q.field))];
  }

  function wrongQuestions() {
    return QS.filter((q) => records[q.id] && records[q.id].lastCorrect === false);
  }

  function renderHome() {
    const box = $("field-options");
    box.innerHTML = "";
    for (const f of fields()) {
      const n = f === ALL ? QS.length : QS.filter((q) => q.field === f).length;
      const b = document.createElement("button");
      b.className = "chip" + (f === selectedField ? " active" : "");
      b.textContent = `${f}（${n}）`;
      b.onclick = () => { selectedField = f; renderHome(); };
      box.appendChild(b);
    }
    const wrong = wrongQuestions().length;
    $("wrong-count").textContent = wrong;
    $("review-btn").disabled = wrong === 0;
    const saved = loadExam();
    $("exam-resume-btn").classList.toggle("hidden", !saved);
    if (saved) {
      const done = saved.answers.filter((a) => a !== null).length;
      const left = saved.endTime ? saved.endTime - Date.now() : saved.remainingMs;
      $("exam-resume-info").textContent =
        `${mockConf(saved.type).name}・${done}/${saved.ids.length}問解答済み・残り${fmtTime(left)}`;
    }
    renderStats();
    showScreen("home");
  }

  function renderStats() {
    const rows = fields().slice(1).map((f) => {
      const qs = QS.filter((q) => q.field === f);
      let tries = 0, correct = 0, done = 0;
      for (const q of qs) {
        const r = records[q.id];
        if (!r) continue;
        done++;
        tries += r.tries;
        correct += r.correct;
      }
      return { f, total: qs.length, done, tries, correct };
    });
    const anyTries = rows.some((r) => r.tries > 0);
    if (!anyTries) {
      $("stats").innerHTML = '<p class="empty">まだ記録がありません。問題を解くとここに分野別の正答率が表示されます。</p>';
      return;
    }
    let html = '<table class="stats-table"><tr><th>分野</th><th>解いた問題</th><th>正答率</th></tr>';
    for (const r of rows) {
      const rate = r.tries ? Math.round((r.correct / r.tries) * 100) : null;
      html += `<tr><td>${esc(r.f)}</td><td class="num">${r.done} / ${r.total}</td><td class="num">${
        rate === null ? "−" : rate + "%"
      }<span class="rate-bar"><span style="width:${rate || 0}%"></span></span></td></tr>`;
    }
    html += "</table>";
    $("stats").innerHTML = html;
  }

  // ---------- 出題 ----------
  function startSession(questions) {
    if (questions.length === 0) return;
    const shuffleChoices = $("shuffle-choices").checked;
    session = {
      items: shuffle(questions).map((q) => ({
        q,
        order: choiceOrder(q, shuffleChoices),
      })),
      index: 0,
      answers: [],
      answered: false,
    };
    renderQuestion();
    showScreen("quiz");
  }

  function renderQuestion() {
    const { items, index } = session;
    const { q, order } = items[index];
    session.answered = false;

    $("quiz-progress").textContent = `${index + 1} / ${items.length} 問`;
    $("quiz-category").textContent = categoryText(q);
    $("progress-fill").style.width = `${(index / items.length) * 100}%`;
    $("quiz-question").textContent = q.question;

    setMaterial($("quiz-code"), q);

    const box = $("quiz-choices");
    box.innerHTML = "";
    order.forEach((origIdx, pos) => {
      const b = document.createElement("button");
      b.className = "choice";
      b.dataset.orig = origIdx;
      b.innerHTML = `<span class="label">${LABELS[pos]}</span><span></span>`;
      b.lastChild.textContent = q.choices[origIdx];
      b.onclick = () => answer(pos);
      box.appendChild(b);
    });

    $("quiz-feedback").classList.add("hidden");
    $("next-btn").classList.add("hidden");
  }

  function answer(pos) {
    if (session.answered) return;
    session.answered = true;
    const { q, order } = session.items[session.index];
    const chosen = order[pos];
    const ok = chosen === q.answer;

    const buttons = $("quiz-choices").children;
    for (const b of buttons) {
      b.disabled = true;
      if (Number(b.dataset.orig) === q.answer) b.classList.add("correct");
    }
    if (!ok) buttons[pos].classList.add("wrong");

    const correctPos = order.indexOf(q.answer);
    const res = $("feedback-result");
    res.textContent = ok ? "○ 正解！" : `× 不正解（正解は ${LABELS[correctPos]}）`;
    res.className = "result " + (ok ? "ok" : "ng");
    $("feedback-explanation").textContent = explanationText(q, order);
    $("quiz-feedback").classList.remove("hidden");

    const r = records[q.id] || { tries: 0, correct: 0, lastCorrect: null };
    r.tries++;
    if (ok) r.correct++;
    r.lastCorrect = ok;
    records[q.id] = r;
    saveRecords();

    session.answers.push({ q, chosen, ok });

    const next = $("next-btn");
    next.textContent = session.index + 1 < session.items.length ? "次の問題へ" : "結果を見る";
    next.classList.remove("hidden");
    next.focus();
  }

  function nextQuestion() {
    if (!session || !session.answered) return;
    session.index++;
    if (session.index < session.items.length) {
      renderQuestion();
    } else {
      renderResult();
    }
  }

  // ---------- 結果 ----------
  function renderResult() {
    const { answers } = session;
    const correct = answers.filter((a) => a.ok).length;
    const rate = Math.round((correct / answers.length) * 100);
    $("result-score").textContent = `${correct} / ${answers.length}（${rate}%）`;
    $("result-message").textContent =
      rate >= 80 ? "すばらしい！合格ラインを大きく超えています。" :
      rate >= 60 ? "合格ライン（60%）クリア！この調子で続けましょう。" :
      "解説を読み返して、間違えた問題を復習しましょう。";

    const list = $("result-list");
    list.innerHTML = "";
    for (const a of answers) {
      const li = document.createElement("li");
      li.innerHTML = `<span class="mark ${a.ok ? "ok" : "ng"}">${a.ok ? "○" : "×"}</span><div><span></span><small></small></div>`;
      li.querySelector("div span").textContent = a.q.question;
      li.querySelector("small").textContent = `${a.q.field}｜${a.q.category}　正解: ${a.q.choices[a.q.answer]}`;
      list.appendChild(li);
    }
    $("retry-wrong-btn").classList.toggle("hidden", correct === answers.length);
    showScreen("result");
  }

  // ---------- 模擬試験 ----------
  const mockConf = (type) => conf.mocks[type] || Object.values(conf.mocks)[0];
  const mockMs = (type) => mockConf(type).minutes * 60 * 1000;

  // exam: { type, ids, orders, answers: (元の選択肢index | null)[], flags: bool[], index,
  //         endTime（実行中）または remainingMs（中断中） }
  let exam = null;
  let timerId = null;
  let lastExam = null; // 採点結果（間違えた問題の解き直し用）

  function saveExam() {
    try {
      if (exam) localStorage.setItem(conf.examKey, JSON.stringify(exam));
      else localStorage.removeItem(conf.examKey);
    } catch { /* 保存できない環境では再開機能なし */ }
  }
  function loadExam() {
    try {
      const e = JSON.parse(localStorage.getItem(conf.examKey));
      if (e && Array.isArray(e.ids) && e.ids.every((id) => byId.has(id))) return e;
    } catch { /* 壊れたデータは無視 */ }
    return null;
  }

  function remainingMs() {
    return exam.endTime ? exam.endTime - Date.now() : exam.remainingMs;
  }

  function fmtTime(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const mm = String(m).padStart(2, "0"), ss = String(sec).padStart(2, "0");
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function buildExamQuestions(type) {
    const { plan } = mockConf(type);
    const total = plan.reduce((s, p) => s + p.n, 0);
    const picked = [];
    for (const p of plan) {
      picked.push(...shuffle(QS.filter(p.match)).slice(0, p.n));
    }
    // ある区分の問題が足りないときは、同じ試験のほかの区分から補う
    if (picked.length < total) {
      const used = new Set(picked.map((q) => q.id));
      const rest = shuffle(QS.filter((q) => !used.has(q.id) && plan.some((p) => p.match(q))));
      picked.push(...rest.slice(0, total - picked.length));
    }
    return picked; // plan の順に並ぶ
  }

  function startExam(type) {
    if (loadExam() && !confirm("中断中の模擬試験があります。破棄して新しく始めますか？")) return;
    const qs = buildExamQuestions(type);
    const shuffleChoices = $("shuffle-choices").checked;
    exam = {
      type,
      ids: qs.map((q) => q.id),
      orders: qs.map((q) => choiceOrder(q, shuffleChoices)),
      answers: qs.map(() => null),
      flags: qs.map(() => false),
      index: 0,
      endTime: Date.now() + mockMs(type),
    };
    saveExam();
    openExam();
  }

  function resumeExam() {
    exam = loadExam();
    if (!exam) return renderHome();
    if (!exam.endTime) {
      exam.endTime = Date.now() + exam.remainingMs;
      delete exam.remainingMs;
      saveExam();
    }
    openExam();
  }

  function openExam() {
    showScreen("exam");
    renderExamQuestion();
    clearInterval(timerId);
    tick();
    timerId = setInterval(tick, 1000);
  }

  function tick() {
    const ms = remainingMs();
    const t = $("exam-timer");
    t.textContent = fmtTime(ms);
    t.classList.toggle("warn", ms <= 5 * 60 * 1000);
    if (ms <= 0) {
      clearInterval(timerId);
      alert("試験時間が終了しました。採点します。");
      submitExam();
    }
  }

  function pauseExam() {
    clearInterval(timerId);
    exam.remainingMs = remainingMs();
    delete exam.endTime;
    saveExam();
    exam = null;
  }

  function renderExamQuestion() {
    const i = exam.index;
    const q = byId.get(exam.ids[i]);
    const order = exam.orders[i];
    $("exam-progress").textContent = `問 ${i + 1} / ${exam.ids.length}`;
    $("exam-category").textContent = categoryText(q);
    $("exam-question").textContent = q.question;
    setMaterial($("exam-code"), q);

    const box = $("exam-choices");
    box.innerHTML = "";
    order.forEach((origIdx, pos) => {
      const b = document.createElement("button");
      b.className = "choice" + (exam.answers[i] === origIdx ? " selected" : "");
      b.innerHTML = `<span class="label">${LABELS[pos]}</span><span></span>`;
      b.lastChild.textContent = q.choices[origIdx];
      b.onclick = () => selectExamChoice(pos);
      box.appendChild(b);
    });

    $("exam-flag").checked = exam.flags[i];
    $("exam-prev").disabled = i === 0;
    $("exam-next").disabled = i === exam.ids.length - 1;
    renderExamGrid();
  }

  function renderExamGrid() {
    const grid = $("exam-grid");
    grid.innerHTML = "";
    exam.ids.forEach((_, i) => {
      const b = document.createElement("button");
      b.textContent = i + 1;
      if (exam.answers[i] !== null) b.classList.add("answered");
      if (exam.flags[i]) b.classList.add("flagged");
      if (i === exam.index) b.classList.add("current");
      b.onclick = () => goExam(i);
      grid.appendChild(b);
    });
    const done = exam.answers.filter((a) => a !== null).length;
    $("exam-answered").textContent = `解答済み ${done} / ${exam.ids.length}`;
  }

  function selectExamChoice(pos) {
    const i = exam.index;
    const orig = exam.orders[i][pos];
    if (orig === undefined) return;
    exam.answers[i] = exam.answers[i] === orig ? null : orig; // 同じ選択肢をもう一度押すと取り消し
    saveExam();
    renderExamQuestion();
  }

  function goExam(i) {
    if (i < 0 || i >= exam.ids.length) return;
    exam.index = i;
    saveExam();
    renderExamQuestion();
    window.scrollTo(0, 0);
  }

  function confirmSubmit() {
    const unanswered = exam.answers.filter((a) => a === null).length;
    const flagged = exam.flags.filter(Boolean).length;
    let msg = "解答を提出して採点しますか？";
    if (unanswered) msg += `\n・未解答が ${unanswered} 問あります（不正解として扱います）`;
    if (flagged) msg += `\n・見直しマークが ${flagged} 問あります`;
    if (confirm(msg)) submitExam();
  }

  function submitExam() {
    clearInterval(timerId);
    const type = exam.type;
    const usedMs = mockMs(type) - Math.max(0, remainingMs());
    const items = exam.ids.map((id, i) => {
      const q = byId.get(id);
      const chosen = exam.answers[i];
      return { q, order: exam.orders[i], chosen, ok: chosen === q.answer };
    });

    for (const it of items) {
      const r = records[it.q.id] || { tries: 0, correct: 0, lastCorrect: null };
      r.tries++;
      if (it.ok) r.correct++;
      r.lastCorrect = it.ok;
      records[it.q.id] = r;
    }
    saveRecords();

    exam = null;
    saveExam();
    lastExam = { items, usedMs, type };
    renderExamResult();
  }

  function rateRow(label, ok, total) {
    const rate = Math.round((ok / total) * 100);
    return `<tr><td>${esc(label)}</td><td class="num">${ok} / ${total}</td><td class="num">${rate}%<span class="rate-bar"><span style="width:${rate}%"></span></span></td></tr>`;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function renderExamResult() {
    const { items, usedMs } = lastExam;
    const correct = items.filter((it) => it.ok).length;
    const unanswered = items.filter((it) => it.chosen === null).length;
    const score = Math.round((correct / items.length) * 1000);
    const pass = score >= PASS_SCORE;

    $("exam-result-title").textContent = `模擬試験の結果（${conf.name}・${mockConf(lastExam.type).name}）`;
    $("exam-score").textContent = `${score} 点`;
    const v = $("exam-verdict");
    v.textContent = pass ? "合格ライン到達（600点以上）" : `合格ラインまであと ${PASS_SCORE - score} 点`;
    v.className = "verdict " + (pass ? "ok" : "ng");
    $("exam-detail").textContent =
      `正解 ${correct} / ${items.length} 問（未解答 ${unanswered} 問）・所要時間 ${fmtTime(usedMs)}`;

    // 分野別・分類別
    const group = (key) => {
      const m = new Map();
      for (const it of items) {
        const k = key(it.q);
        const g = m.get(k) || { ok: 0, total: 0 };
        g.total++;
        if (it.ok) g.ok++;
        m.set(k, g);
      }
      return m;
    };
    let html = "";
    const byField = group((q) => q.field);
    if (byField.size > 1) {
      html += '<table class="stats-table"><tr><th>分野</th><th>正解</th><th>正答率</th></tr>';
      for (const [f, g] of byField) html += rateRow(f, g.ok, g.total);
      html += '</table><h3 class="sub">分類別（正答率の低い順）</h3>';
    }
    const cats = [...group((q) => q.category)].sort((a, b) => a[1].ok / a[1].total - b[1].ok / b[1].total);
    html += '<table class="stats-table"><tr><th>分類</th><th>正解</th><th>正答率</th></tr>';
    for (const [c, g] of cats) html += rateRow(c, g.ok, g.total);
    html += "</table>";
    $("exam-breakdown").innerHTML = html;

    renderExamReview();
    $("exam-retry-wrong").classList.toggle("hidden", correct === items.length);
    showScreen("exam-result");
  }

  function renderExamReview() {
    const onlyWrong = $("exam-only-wrong").checked;
    let html = "";
    lastExam.items.forEach((it, n) => {
      if (onlyWrong && it.ok) return;
      const { q, order, chosen } = it;
      const mark = it.ok ? '<span class="mark ok">○</span>' : '<span class="mark ng">×</span>';
      const choices = order.map((orig, pos) => {
        const cls = orig === q.answer ? "is-correct" : orig === chosen ? "is-wrong" : "";
        const who = [orig === chosen ? "あなたの解答" : "", orig === q.answer ? "正解" : ""].filter(Boolean).join("・");
        return `<li class="${cls}"><b>${LABELS[pos]}</b>　${esc(q.choices[orig])}${who ? `<span class="who">${who}</span>` : ""}</li>`;
      }).join("");
      html += `<details class="review-item"><summary>${mark}<span class="qtext">問${n + 1}　${esc(q.question)}</span></summary>
        <div class="review-body">
          <p>${esc(q.question)}</p>
          ${q.code ? `<pre class="code">${esc(q.code)}</pre>` : q.material ? `<pre class="code material">${esc(q.material)}</pre>` : ""}
          ${chosen === null ? '<p class="muted">未解答</p>' : ""}
          <ul>${choices}</ul>
          <p class="explain"><b>解説</b>　${esc(explanationText(q, order))}</p>
        </div></details>`;
    });
    $("exam-review").innerHTML = html || '<p class="empty">間違えた問題はありません。</p>';
  }

  // ---------- イベント ----------
  $("start-btn").onclick = () => {
    const pool = selectedField === ALL ? QS : QS.filter((q) => q.field === selectedField);
    const count = Number($("count-select").value);
    const picked = shuffle(pool).slice(0, count > 0 ? count : pool.length);
    startSession(picked);
  };
  $("review-btn").onclick = () => startSession(wrongQuestions());
  $("next-btn").onclick = nextQuestion;
  $("quit-btn").onclick = () => {
    if (confirm("学習を中断してホームに戻りますか？（解答済みの記録は保存されています）")) renderHome();
  };
  $("retry-wrong-btn").onclick = () => startSession(session.answers.filter((a) => !a.ok).map((a) => a.q));
  $("back-home-btn").onclick = renderHome;
  $("home-link").onclick = () => {
    if (!$("screen-quiz").classList.contains("hidden")) $("quit-btn").click();
    else if (!$("screen-exam").classList.contains("hidden")) $("exam-quit").click();
    else renderHome();
  };

  $("exam-resume-btn").onclick = resumeExam;
  $("exam-prev").onclick = () => goExam(exam.index - 1);
  $("exam-next").onclick = () => goExam(exam.index + 1);
  $("exam-flag").onchange = (e) => {
    exam.flags[exam.index] = e.target.checked;
    saveExam();
    renderExamGrid();
  };
  $("exam-submit-btn").onclick = confirmSubmit;
  $("exam-quit").onclick = () => {
    if (confirm("模擬試験を中断してホームに戻りますか？\n（解答と残り時間は保存され、ホームから再開できます。中断中はタイマーが止まります）")) {
      pauseExam();
      renderHome();
    }
  };
  $("exam-only-wrong").onchange = renderExamReview;
  $("exam-retry-wrong").onclick = () =>
    startSession(lastExam.items.filter((it) => !it.ok).map((it) => it.q));
  $("exam-home").onclick = renderHome;
  $("reset-btn").onclick = () => {
    if (confirm(`「${conf.name}」の学習記録をすべて削除します。よろしいですか？`)) {
      records = {};
      saveRecords();
      renderHome();
    }
  };

  document.addEventListener("keydown", (e) => {
    if (exam && !$("screen-exam").classList.contains("hidden")) {
      if (/^[1-9]$/.test(e.key)) selectExamChoice(Number(e.key) - 1);
      else if (e.key === "ArrowLeft") goExam(exam.index - 1);
      else if (e.key === "ArrowRight") goExam(exam.index + 1);
      return;
    }
    if ($("screen-quiz").classList.contains("hidden")) return;
    if (/^[1-9]$/.test(e.key)) {
      const b = $("quiz-choices").children[Number(e.key) - 1];
      if (b && !b.disabled) b.click();
    } else if (e.key === "Enter" && session && session.answered) {
      e.preventDefault();
      nextQuestion();
    }
  });

  setExam(loadCurrentExamKey());
  renderHome();
})();
