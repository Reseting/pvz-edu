/* ============================================
 * main.js — 界面导航 / 配置 / 题库管理 / 统计 / 结算
 * ============================================ */
'use strict';

// ---------------- 屏幕切换 ----------------
const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];

function show(id) {
  $$('.screen').forEach(s => s.classList.add('hidden'));
  $('#screen-' + id).classList.remove('hidden');
}

// 通用导航按钮
$$('[data-nav]').forEach(b => b.onclick = () => {
  show(b.dataset.nav);
  if (b.dataset.nav === 'menu') syncWrongBadge();
  if (b.dataset.nav === 'stats') renderStats();
  if (b.dataset.nav === 'bank') renderBankInfo();
});

// ---------------- 错题专练 ----------------
function syncWrongBadge() {
  const el = $('#wrong-count');
  if (!el) return;
  const n = StatStore.trainable();
  el.textContent = n;
  el.classList.toggle('zero', n === 0);
}
$('#btn-wrong-mode').onclick = () => {
  const n = StatStore.trainable();
  if (!n) { alert('错题本还是空的 —— 先玩几局，答错的题会自动收进来。'); return; }
  startGame({ wrongMode: true });
};

// ---------------- 全屏切换 ----------------
function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen();
  } else {
    (document.documentElement.requestFullscreen && document.documentElement.requestFullscreen() || Promise.resolve()).catch(() => {});
  }
}
window.toggleFullscreen = toggleFullscreen;
document.addEventListener('fullscreenchange', () => {
  $$('.fs-btn').forEach(b => b.textContent = document.fullscreenElement ? '⛶ 取消全屏' : '⛶ 全屏');
  setTimeout(() => { if (window.gameInstance) gameInstance._fitScale(); }, 60);
});
$$('.fs-btn').forEach(b => b.onclick = toggleFullscreen);

// ---------------- 分段选择器 ----------------
function segInit(id, onChange) {
  const box = $(id);
  box.querySelectorAll('button').forEach(b => b.onclick = () => {
    box.querySelectorAll('button').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    if (onChange) onChange(b.dataset.v);
  });
}
const segVal = id => $(id).querySelector('.active').dataset.v;

// ---------------- 配置页 ----------------
const G_NAME = { 1: '一', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六' };
const BOOK_NAME = { all: '全册', up: '上册', down: '下册' };
const CFG = {
  subject: 'pinyin', mode: 'solo', grade: 2, zspeed: 1, ppower: 1, answer: 'choice', duration: 180,
  grades: [2],                 // 已选年级
  bookMap: {},                 // 每个年级各自的册次：{ 2: {up:true, down:true} }
  targets: [],                 // 传给游戏：[{grade:2, books:['up','down']}]
};

segInit('#cfg-subject', v => { CFG.subject = v; });
segInit('#cfg-mode', v => {
  CFG.mode = v;
  $('#mode-hint').textContent = v === 'solo'
    ? '单人生存：答题种植物、答对强化攻击，守住 5 行草坪！'
    : '双人对战：左屏玩家1（植物方）、右屏玩家2（僵尸方），同题竞速，快者获得战场优势！';
  $('#row-answer').style.display = CFG.subject === 'english' ? '' : 'none';
});

// ---------------- 年级：可多选；每个年级各有一行册次 ----------------
(function initGrades() {
  const box = $('#cfg-grade');
  if (!box) return;
  const sync = () => {
    const vals = [...box.querySelectorAll('button.active')].map(b => +b.dataset.v);
    CFG.grades = vals.length ? vals.sort((a, b) => a - b) : [2];
    CFG.grade = Math.max(...CFG.grades);
    renderBookRows();
  };
  box.querySelectorAll('button').forEach(b => {
    b.onclick = () => {
      b.classList.toggle('active');
      if (!box.querySelector('button.active')) b.classList.add('active'); // 至少留一个年级
      sync();
    };
  });
  sync();
})();

function bookState(grade) {
  if (!CFG.bookMap[grade]) CFG.bookMap[grade] = { up: true, down: false }; // 默认只上册（不铺全册）
  return CFG.bookMap[grade];
}

function bookText(st) { return st.up && st.down ? 'all' : (st.up ? 'up' : 'down'); }

// 为每个已选年级渲染一行「全册 / 上册 / 下册」
function renderBookRows() {
  const box = $('#book-per-grade');
  if (!box) return;
  box.innerHTML = '';
  CFG.grades.forEach(g => {
    const st = bookState(g);
    const line = document.createElement('div');
    line.className = 'book-line';
    line.dataset.g = g;
    const tag = document.createElement('span');
    tag.className = 'book-g';
    tag.textContent = G_NAME[g] + '年级';
    line.appendChild(tag);
    const seg = document.createElement('div');
    seg.className = 'seg';
    ['all', 'up', 'down'].forEach(v => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.v = v;
      b.textContent = BOOK_NAME[v];
      b.onclick = () => {
        // 三选一：全册 / 上册 / 下册，选哪个就只亮哪个
        if (v === 'all') { st.up = true; st.down = true; }
        else { st.up = (v === 'up'); st.down = (v === 'down'); }
        syncBookBtn(line, st);
        renderPickHint();
      };
      seg.appendChild(b);
    });
    line.appendChild(seg);
    box.appendChild(line);
    syncBookBtn(line, st);
  });
  renderPickHint();
}

function syncBookBtn(line, st) {
  const all = st.up && st.down;
  line.querySelectorAll('button').forEach(b => {
    const v = b.dataset.v;
    // 全册时只亮「全册」，上/下册不再一起点亮（避免看起来像"全选"）
    b.classList.toggle('active', v === 'all' ? all : (!all && !!st[v]));
  });
}

function renderPickHint() {
  const el = $('#book-hint');
  if (!el) return;
  const parts = CFG.grades.map(g => G_NAME[g] + '年级' + BOOK_NAME[bookText(bookState(g))]);
  el.textContent = '当前：' + parts.join(' + ');
  // 同步打包给出题引擎的组合
  CFG.targets = CFG.grades.map(g => {
    const key = bookText(bookState(g));
    return { grade: g, books: key === 'all' ? ['up', 'down'] : [key] };
  });
}

segInit('#cfg-zspeed', v => { CFG.zspeed = +v; });
segInit('#cfg-ppower', v => { CFG.ppower = +v; });
segInit('#cfg-answer', v => { CFG.answer = v; });
$('#row-answer').style.display = CFG.subject === 'english' ? '' : 'none';   // 默认语文：先收起
segInit('#cfg-duration', v => { CFG.duration = +v; });

// 科目切换时联动显示
$('#cfg-subject').addEventListener('click', () => {
  $('#row-answer').style.display = CFG.subject === 'english' ? '' : 'none';
});

$('#btn-start').onclick = () => startGame();

function startGame(opt) {
  const wrongMode = !!(opt && opt.wrongMode);
  if (wrongMode && !StatStore.trainable()) {
    alert('错题本已经清空了，去打一局新的吧。');
    return;
  }
  show('game');
  const opts = {
    mode: wrongMode ? 'solo' : CFG.mode, subject: CFG.subject, grade: CFG.grade,
    targets: CFG.targets,
    zombieSpeedMul: CFG.zspeed, plantPowerMul: CFG.ppower,
    answerMode: CFG.answer, duration: CFG.duration,
    wrongMode,
    onFinish: showResult,
    onQuit: () => { show('menu'); syncWrongBadge(); },
  };
  gameInstance = new EduGame($('#game-root'), opts);
}
let gameInstance = null;

// ---------------- 结算报告 ----------------
function showResult(rep) {
  show('result');
  const box = $('#result-body');
  const winText = rep.mode === 'battle'
    ? (rep.win === 'p1' ? '🛡 玩家1（植物方）获胜！基地守住了！' : '🧟 玩家2（僵尸方）获胜！攻陷了基地！')
    : (rep.win ? '🎉 挑战成功！你守住了草坪！' : '😢 僵尸吃掉了你的脑子…再试一次！');
  const subjName = rep.wrongMode ? '错题专练' : ({ pinyin: '语文', english: '英语', math: '数学', words: '语文词语' }[rep.subject] || '语文');

  let html = `<h2>📋 对局报告</h2>
    <p style="font-size:22px;margin:10px 0;"><b>${winText}</b></p>
    <p>科目：${subjName} · 年级难度：${rep.grade} · 时长：${Math.floor(rep.duration / 60)} 分 ${rep.duration % 60} 秒 · 击杀僵尸：${rep.kills}</p>`;

  if (rep.mode === 'battle' && rep.battle) {
    const b = rep.battle;
    html += `<table class="stat-table"><tr><th></th><th>玩家1 · 植物方</th><th>玩家2 · 僵尸方</th></tr>
      <tr><td><b>得分</b></td><td>${b.p1.score}</td><td>${b.p2.score}</td></tr>
      <tr><td><b>答题数</b></td><td>${b.p1.total}</td><td>${b.p2.total}</td></tr>
      <tr><td><b>正确率</b></td><td>${b.p1.acc}%</td><td>${b.p2.acc}%</td></tr>
      <tr><td><b>平均答题速度</b></td><td>${b.p1.avgT} 秒</td><td>${b.p2.avgT} 秒</td></tr>
      <tr><td><b>召唤单位</b></td><td>${b.p1.summons} 个植物</td><td>${b.p2.summons} 个僵尸</td></tr>
      <tr><td><b>基地剩余血量</b></td><td colspan="2">${b.baseHp} / 5</td></tr></table>`;
    html += `<p class="cfg-hint">速度更快的一方：${(b.p1.avgT && (!b.p2.avgT || b.p1.avgT <= b.p2.avgT)) ? '玩家1' : '玩家2'}（平均答题用时更短，获得的战场优势次数更多）</p>`;
  } else {
    html += `<p style="margin-top:12px;font-size:18px;">答题统计：共 <b>${rep.questions.total}</b> 题，正确 <b>${rep.questions.right}</b> 题，正确率 <span class="acc-big">${rep.questions.acc}%</span></p>`;
    if (rep.wrongMode) {
      html += `<p class="wrong-line">🔁 错题专练结束：错题本还剩 <b>${rep.wrongLeft}</b> 道题${rep.wrongLeft === 0 ? ' —— 🎉 全部攻克！' : '，连对两次就会移出错题本。'}</p>`;
    }
  }

  html += `<div class="btn-row">
    <button class="mbtn big" id="btn-again">🔄 再来一局</button>
    <button class="mbtn ghost" id="btn-home">🏠 返回主页</button>
  </div>`;
  box.innerHTML = html;
  $('#btn-again').onclick = () => startGame({ wrongMode: !!rep.wrongMode });
  $('#btn-home').onclick = () => show('menu');
}

// ---------------- 题库管理 ----------------
let bankSubject = 'pinyin';
segInit('#bank-subject', v => { bankSubject = v; renderBankInfo(); });

function renderBankInfo() {
  const c = QuestionEngine.customCount();
  $('#bank-count').textContent =
    `当前自定义题量：语文生字 ${c.pinyin} 字 · 语文词语 ${c.words} 题 · 看拼音选词 ${c.pyWords} 题 · 看词语选拼音 ${c.wPinyin} 题 · 英语 ${c.english} 词 · 数学 ${c.math} 题`;
  const t = BANK_TEMPLATE[bankSubject];
  $('#bank-template').textContent =
    `${t.desc}\n示例：\n` + JSON.stringify(t.example, null, 2);
}

$('#btn-bank-import').onclick = () => {
  try {
    const raw = $('#bank-text').value.trim();
    if (!raw) return alert('请先选择 JSON 文件或粘贴题库内容');
    const data = JSON.parse(raw);
    const n = QuestionEngine.importBank(bankSubject, data);
    alert(`✅ 导入成功！${names()[bankSubject]}题库新增 ${n} 条`);
    $('#bank-text').value = '';
    renderBankInfo();
  } catch (e) {
    alert('❌ 导入失败：' + e.message);
  }
};
function names() { return { pinyin: '语文生字', words: '语文词语', english: '英语', math: '数学' }; }

$('#btn-bank-clear').onclick = () => {
  if (confirm('确定清空' + names()[bankSubject] + '的自定义题库吗？')) {
    QuestionEngine.clearCustom(bankSubject);
    renderBankInfo();
  }
};

$('#bank-file').onchange = e => {
  const f = e.target.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => { $('#bank-text').value = reader.result; };
  reader.readAsText(f, 'utf-8');
};

// ---------------- 学习统计 ----------------
function renderStats() {
  const box = $('#stats-body');
  const esc = s => String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const rep = StatStore.report();
  if (!rep.total) {
    box.innerHTML = '<h2>📊 学习统计</h2><p style="margin:16px 0;color:#888;">还没有答题记录，快去玩一局吧！</p><div class="btn-row"><button class="mbtn ghost" data-nav2="menu">返回</button></div>';
    bindBack(box); return;
  }
  let html = `<h2>📊 学习统计</h2>
    <p style="margin:12px 0;">累计答题 <b>${rep.total}</b> 次 · 总正确率 <span class="acc-big">${rep.acc}%</span></p>`;
  if (rep.weak.length) {
    html += `<p><b>⚠️ 薄弱知识点（正确率 &lt; 70%）：</b></p><div>${rep.weak.map(w => `<span class="weak-tag">${w.kp}（${w.acc}%）</span>`).join('')}</div>`;
  } else {
    html += '<p>✅ 暂无明显薄弱知识点，继续加油！</p>';
  }
  html += `<table class="stat-table"><tr><th>知识点</th><th>答题数</th><th>正确率</th><th>平均用时</th></tr>`;
  rep.kps.forEach(k => {
    html += `<tr><td>${k.kp}</td><td>${k.total}</td><td>${k.acc}%</td><td>${k.avgT} 秒</td></tr>`;
  });
  html += `</table>`;
  // 错题本：答错的题会记录下来，之后出题自动加权多出；也能单独练
  const wi = StatStore.weakItems(8);
  const wrongN = StatStore.wrongCount();
  if (wi.length) {
    html += `<p style="margin-top:16px;"><b>🔁 错题本：${wrongN} 道题答错过</b>（之后出题会自动多出；连对 2 次移出）</p>
      <div class="btn-row" style="margin:8px 0 12px;"><button class="mbtn" id="btn-stats-wrong">🔁 开始错题专练</button></div>
      <table class="stat-table"><tr><th>题目</th><th>正确答案</th><th>错</th><th>对</th></tr>`;
    wi.forEach(it => {
      const s = it.sample || {};
      html += `<tr><td>${esc(s.text)}</td><td>${esc(s.answer)}</td><td>${it.w || 0}</td><td>${it.ok || 0}</td></tr>`;
    });
    html += `</table>`;
  }
  html += `<div class="btn-row">
    <button class="mbtn ghost" id="btn-stats-clear">🗑 清空统计数据</button>
    ${wi.length ? '<button class="mbtn ghost" id="btn-wrong-clear">🗑 只清空错题本</button>' : ''}
    <button class="mbtn ghost" data-nav2="menu">返回</button></div>`;
  box.innerHTML = html;
  bindBack(box);
  $('#btn-stats-clear').onclick = () => { if (confirm('确定清空所有学习统计数据吗？')) { StatStore.clear(); renderStats(); } };
  if ($('#btn-wrong-clear')) {
    $('#btn-wrong-clear').onclick = () => { if (confirm('只清空错题本？（累计统计保留）')) { StatStore.clearWrong(); renderStats(); } };
  }
  if ($('#btn-stats-wrong')) {
    $('#btn-stats-wrong').onclick = () => startGame({ wrongMode: true });
  }
}
function bindBack(box) {
  box.querySelectorAll('[data-nav2]').forEach(b => b.onclick = () => show(b.dataset.nav2));
}

// ---------------- 初始化 ----------------
renderBankInfo();
show('menu');
syncWrongBadge();
