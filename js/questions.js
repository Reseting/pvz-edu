/* ============================================
 * questions.js — 出题引擎（拼音 / 英语 / 数学）
 * 依据科目 + 年级自动生成题目；支持自定义题库混入
 * 题目结构：{ text, sub, options, answer, tip, kp, input }
 *   - input=true 时为输入题（answer 为字符串）
 *   - 否则为选择题（answer 为正确选项文本）
 * ============================================ */
'use strict';

// 安全存储封装：localStorage 被浏览器禁用时（如沙箱 iframe）自动降级为内存存储，
// 保证游戏永不因存储问题卡死（本局数据仍在，仅刷新后不保留）
const SafeStore = {
  _mem: {},
  get(k) { try { return localStorage.getItem(k); } catch (e) { return this._mem[k] !== undefined ? this._mem[k] : null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { this._mem[k] = v; } },
  remove(k) { try { localStorage.removeItem(k); } catch (e) { delete this._mem[k]; } },
};

const QuestionEngine = {

  config: {
    subject: 'pinyin',   // pinyin | english | math
    grade: 2,            // 1-6（兼容旧用法：单一年级）
    grades: [2],          // 可多选年级，如 [1,2]；出题时随机从中取
    answerMode: 'choice', // choice | input（仅英语"看中文拼英语"受影响）
    battleSpeed: true,   // 对战模式比拼答题速度
    book: 'all',          // 教材册次：all 全册 | up 上册 | down 下册（兼容旧用法）
    books: ['up', 'down'],// 可多选册次，如 ['up'] 或 ['up','down']
    targets: [{ grade: 2, books: ['up', 'down'] }], // 年级+册次组合，可多条（如一年级全册 + 二年级上册）
  },
  _cur: null,             // 当前这一道题用的组合

  // 自定义题库（localStorage 加载 + 手动导入）
  custom: { pinyinChars: [], englishWords: [], mathQuestions: [], words: [], pyWords: [], wPinyin: [] },

  // 当前启用的年级（多选）；未设置时退回单个 grade
  _gradeList() {
    const g = this.config.grades;
    const list = Array.isArray(g) && g.length ? g : [this.config.grade || 2];
    return list.map(Number).filter(x => x >= 1 && x <= 6);
  },
  _pickGrade() { return this._rand(this._gradeList()); },

  // 组合（年级 + 册次）：一道题用其中一条
  _pickTarget() {
    const ts = this.config.targets;
    if (Array.isArray(ts) && ts.length) return this._rand(ts);
    return { grade: this.config.grade || 2, books: this.config.books || ['up', 'down'] };
  },
  _curBooks() {
    const t = this._cur;
    const bs = (t && Array.isArray(t.books) && t.books.length) ? t.books : this.config.books;
    if (Array.isArray(bs) && bs.length) return bs;
    const b = this.config.book;
    return (!b || b === 'all') ? ['up', 'down'] : [b];
  },

  // 年级筛选：自定义题默认二年级，可用 g 字段改
  _gradeOK(it) {
    const g = Number(it.g || it.grade || 2);
    const list = this._cur && this._cur.grade ? [Number(this._cur.grade)] : this._gradeList();
    return list.indexOf(g) >= 0;
  },

  // 册次筛选：题目可带 bk=up/down，未标注的视为通用
  _bookOK(it) {
    const bs = this._curBooks();
    if (bs.length >= 2) return true;
    return !it.bk || it.bk === 'all' || it.bk === bs[0];
  },
  _pickBook(arr) {
    const list = arr || [];
    const hit = list.filter(x => this._bookOK(x));
    return hit.length ? hit : list;
  },
  // 年级 + 册次双重过滤（自定义题库用）
  _pickBank(arr) {
    const list = (arr || []).filter(x => this._gradeOK(x));
    const hit = list.filter(x => this._bookOK(x));
    return hit.length ? hit : list;
  },
  // 按“错题权重”抽题：错过越多的题越容易被抽到（bidFn 算出题目身份）
  _pickWeighted(list, bidFn) {
    if (!list || !list.length) return null;
    if (typeof StatStore === 'undefined' || !bidFn) return this._rand(list);
    const ws = list.map(x => StatStore.weight(bidFn(x)));
    const total = ws.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (let i = 0; i < list.length; i++) {
      r -= ws[i];
      if (r <= 0) return list[i];
    }
    return list[list.length - 1];
  },
  // 是否在"只看某一册"模式（此时语文只考教材字词）
  _singleBook() {
    return this._curBooks().length === 1;
  },

  _rand(arr) { return arr[Math.floor(Math.random() * arr.length)]; },
  _ri(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); },
  _shuffle(arr) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; },

  _choice(text, sub, correct, distractors, tip, kp) {
    const ans = String(correct), seen = {}, opts = [];
    seen[ans] = 1; opts.push(ans);
    (distractors || []).forEach(d => {
      const s = String(d);
      if (s && !seen[s]) { seen[s] = 1; opts.push(s); }
    });
    const options = this._shuffle(opts);
    return { text, sub, options, answer: ans, tip: tip || '', kp, input: false };
  },
  _input(text, sub, answer, tip, kp) {
    return { text, sub, options: null, answer: String(answer), tip: tip || '', kp, input: true };
  },

  // ==================== 拼音 ====================
  _genPinyin(grade) {
    const P = BANKS.pinyin;
    const allYunmu = P.yunmu_single.concat(P.yunmu_compound);
    // 课文词语题（近反义词 / 量词 / 四字词语）：有词库时约 40% 概率出现
    const wpool = this._pickBank(this.custom.words);
    if (wpool.length && Math.random() < 0.4) return this._genWord(grade);
    // 看词语选拼音（二字 / 三字 / 四字）：有词库时约 20% 概率出现
    const wppy = this._pickBank(this.custom.wPinyin);
    if (wppy.length && Math.random() < 0.2) return this._genWordPinyin();
    // 看拼音选词语（二字 / 三字 / 四字）：有词库时约 25% 概率出现
    const pypool = this._pickBank(this.custom.pyWords);
    if (pypool.length && Math.random() < 0.3) return this._genPyWord();
    const cpool = this._pickBank(this.custom.pinyinChars);
    // 选了上册/下册：只考本册字词（认字 + 注音 + 词语），不掺通用拼音口诀题
    const types = this._singleBook() && cpool.length
      ? ['char2p', 'char2p', 'p2char', 'p2char']
      : ['char2p', 'p2char', 'classify', 'spell'];
    if (!this._singleBook() && grade >= 2) types.push('zhengti', 'sanpin');
    if (!this._singleBook() && grade >= 3) types.push('sanpin', 'biaodiao');
    const t = this._rand(types);

    if (t === 'char2p') { // 给汉字选拼音
      const pool = cpool.length && (this._singleBook() || Math.random() < 0.5) ? cpool : P.chars;
      const w = this._pickWeighted(pool, x => '字~' + x.h);
      const others = pool.filter(x => x.p !== w.p);
      const ds = this._shuffle(others).slice(0, 3).map(x => x.p);
      const q = this._choice(`" ${w.h} " 的正确拼音是？`, '给汉字选拼音', w.p, ds.length === 3 ? ds : P.chars.slice(0, 3).map(x => x.p), w.ls ? '出处：《' + w.ls + '》' : '', '拼音标注');
      q.bid = '字~' + w.h; return q;
    }
    if (t === 'p2char') { // 给拼音选汉字
      const pool = cpool.length && (this._singleBook() || Math.random() < 0.5) ? cpool : P.chars;
      const w = this._pickWeighted(pool, x => '字~' + x.h);
      const ds = this._shuffle(pool.filter(x => x.h !== w.h && x.p !== w.p)).slice(0, 3).map(x => x.h);
      const q = this._choice(`拼音" ${w.p} "对应的汉字是？`, '给拼音选汉字', w.h, ds, w.ls ? '出处：《' + w.ls + '》' : '', '拼音认读');
      q.bid = '字~' + w.h; return q;
    }
    if (t === 'classify') { // 声母/韵母/整体认读分类
      const items = [
        { v: this._rand(P.shengmu), c: '声母' },
        { v: this._rand(allYunmu), c: '韵母' },
        { v: this._rand(P.zhengti), c: '整体认读音节' },
      ];
      const it = this._rand(items);
      return this._choice(`" ${it.v} " 属于哪一类？`, '字母分类', it.c, ['声母', '韵母', '整体认读音节'].filter(x => x !== it.c), '整体认读音节要整体记忆，不用拼读。', '拼音分类');
    }
    if (t === 'spell') { // 声母+韵母拼读组合（限定为真实存在的音节，避免拼出 fui 这类不存在的音）
      const OK = ('ba pa ma fa da ta na la ga ka ha bo po mo fo de te ne le ge ke he ' +
        'bi pi mi di ti ni li ji qi xi bu pu mu fu du tu nu lu gu ku hu ' +
        'bai pai mai dai tai nai lai gai kai hai bei pei mei fei nei lei gei hei ' +
        'bao pao mao dao tao nao lao gao kao hao pou mou fou dou tou nou lou gou kou hou zou cou sou ' +
        'ban pan man fan dan tan nan lan gan kan han zan can san ben pen men fen nen gen ken hen zen cen sen ' +
        'bang pang mang fang dang tang nang lang gang kang hang zang cang sang ' +
        'beng peng meng feng deng teng neng leng geng keng heng zeng ceng seng ' +
        'bing ping ming ding ting ning ling jing qing xing dong tong nong long gong kong hong zong cong song ' +
        'zha cha sha za ca sa zhe che she re ze ce se zhu chu shu ru zu cu su zhi chi shi ri zi ci si ' +
        'zhai chai shai zhao chao shao rao zao cao sao zhou chou shou rou zhan chan shan ran zhen chen shen ren ' +
        'zhang chang shang rang zheng cheng sheng reng zhong chong rong ' +
        'jia qia xia jie qie xie jiao qiao xiao jiu qiu xiu jian qian xian jiang qiang xiang jin qin xin ' +
        'jiong qiong xiong ju qu xu jue que xue juan quan xuan jun qun xun ' +
        'guo kuo huo zhuo chuo shuo ruo zuo cuo suo gua kua hua zhua shua guai kuai huai shuai ' +
        'gui kui hui zhui chui shui rui zui cui sui gun kun hun zhun chun shun run zun cun sun ' +
        'guang kuang huang zhuang chuang shuang').split(' ');
      const SM = ['zh', 'ch', 'sh', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l', 'g', 'k', 'h', 'j', 'q', 'x', 'r', 'z', 'c', 's'];
      const pickPair = () => {
        const syl = this._rand(OK);
        const sm = SM.find(m => syl.startsWith(m) && syl.length > m.length);
        return sm ? { s: sm, y: syl.slice(sm.length), syl } : null;
      };
      let pair = pickPair(), guard = 0;
      while (!pair && guard++ < 30) pair = pickPair();
      if (!pair) pair = { s: 'b', y: 'a', syl: 'ba' };
      const s = pair.s, y = pair.y, correct = pair.syl;
      const ds = [y + s, s + this._rand(allYunmu.filter(x => x !== y)), this._rand(P.zhengti)].filter(x => x !== correct);
      const two = P.yunmu_compound.includes(y);
      return this._choice(`声母" ${s} "和韵母" ${y} "拼在一起是？`, '拼音组合', correct, ds.slice(0, 3), two ? BANKS.pinyin.koujue.liangpin : '', '拼读组合');
    }
    if (t === 'zhengti') { // 找出整体认读音节
      const zt = this._rand(P.zhengti);
      const ds = [];
      while (ds.length < 3) {
        const s = this._rand(P.shengmu), y = this._rand(allYunmu);
        const c = s + y; if (c !== zt && !P.zhengti.includes(c) && !ds.includes(c)) ds.push(c);
      }
      return this._choice('下面哪一个是整体认读音节？', '整体认读', zt, ds, BANKS.pinyin.koujue.zhengti, '整体认读音节');
    }
    if (t === 'sanpin') { // 三拼音节判断
      const san = ['guā','huá','xià','jiā','kuài','shuō','guǒ','huā','jiǎo','xióng','zuò','huài'];
      const liang = ['bā','mǔ','dà','tì','nǚ','lè','pó','fǎ','sì','bǐ','mǎ','tè'];
      const pickSan = Math.random() < 0.5;
      const correct = pickSan ? this._rand(san) : this._rand(liang);
      const ds = this._shuffle(pickSan ? liang : san).slice(0, 3);
      return this._choice('下面哪一个音节是' + (pickSan ? '三' : '两') + '拼音节？', '拼读判断', correct, ds, BANKS.pinyin.koujue.sanpin, '三拼音节');
    }
    // biaodiao 标调规则
    const pairs = [['iu', 'u'], ['ui', 'i'], ['ao', 'a'], ['ou', 'o']];
    const pr = this._rand(pairs);
    return this._choice(`" ${pr[0]} " 两个字母并列时，声调应标在谁上面？`, '标调规则', pr[1], pr[0].split('').filter(x => x !== pr[1]), BANKS.pinyin.koujue.biaodiao, '标调规则');
  },

  // ==================== 词语（近反义词 / 量词 / 四字词语）====================
  _genWord(grade) {
    const pool = this._pickBank(this.custom.words);
    if (!pool.length) return this._genPinyin(grade);
    const w = this._pickWeighted(pool, x => '词~' + x.q);
    const ds = (w.d || []).filter(x => x !== w.a);
    const q = this._choice(w.q, '课文词语', w.a, ds.slice(0, 3), '', w.kp || '课文词语');
    q.bid = '词~' + w.q;
    return q;
  },

  // 看拼音选词语 / 成语（两个字、三个字、四个字都能考）
  _genPyWord() {
    const pool = this._pickBank(this.custom.pyWords);
    if (!pool.length) return this._genWord(2);
    const it = this._pickWeighted(pool, x => '词~' + x.a);
    const n = it.len || String(it.a).length;
    const kind = n >= 4 ? '成语' : (n === 3 ? '三字词语' : '词语');
    const ds = (it.d || []).filter(x => x !== it.a);
    const q = this._choice(`拼音" ${it.p} "对应哪个${kind}？`, '看拼音选词', it.a, ds.slice(0, 3), '', it.kp || '拼音选词');
    q.bid = '词~' + it.a;
    return q;
  },

  // ==================== 英语 ====================
  _genEnglish(grade) {
    let pool = BANKS.english.filter(w => w.grade <= grade);
    if (pool.length < 8) pool = BANKS.english.filter(w => w.grade <= grade + 1);
    const cw = this._pickBank(this.custom.englishWords);
    // 选了某一册时只用本册词表；全册时与内置词库合并
    const words = cw.length ? (this._singleBook() ? cw : cw.concat(pool)) : pool;

    const unitKp = (w, tail) => (w.unit ? w.unit + ' · ' + tail : tail);
    const single = words.filter(w => !/[\s\-]/.test(String(w.en).trim()) && String(w.en).trim().length > 1); // 拼写/补字母只用单个单词
    const inputMode = this.config.answerMode === 'input';

    // 题型配比：拼写题在"输入模式"下更多；选择题模式也会出（弹窗里直接打字）
    const r = Math.random();
    const pSpell = inputMode ? 0.45 : 0.22;
    const pLetter = 0.20;
    const pZ2E = 0.30;

    // ① 单词拼写：给中文 + 首字母 + 字母数，自己拼出来
    if (r < pSpell && single.length) {
      const w = this._pickWeighted(single, x => '英~' + x.en);
      const en = String(w.en).trim();
      const q = this._input(`请拼写：" ${w.zh} " 的英语单词`, '单词拼写', en, '',
        unitKp(w, '单词拼写'));
      q.tip = `共 ${en.replace(/[^A-Za-z]/g, '').length} 个字母，以 "${en[0]}" 开头`;
      q.bid = '英~' + en;
      return q;
    }

    // ② 补全单词：挖掉一个字母，四选一选出缺的字母（不打字也能练拼写）
    if (r < pSpell + pLetter && single.length) {
      const w = this._pickWeighted(single, x => '英~' + x.en);
      const en = String(w.en).trim();
      const idx = this._ri(1, en.length - 1);                 // 不挖首字母，避免整词认不出
      const ans = en[idx];
      const shown = en.slice(0, idx) + '_' + en.slice(idx + 1);
      const upper = ans >= 'A' && ans <= 'Z';
      const letters = 'abcdefghijklmnopqrstuvwxyz'.split('');
      const cand = this._shuffle(letters.filter(c => c !== ans.toLowerCase())).slice(0, 3)
        .map(c => (upper ? c.toUpperCase() : c));
      const q = this._choice(`单词 " ${shown} "（${w.zh}）缺了哪个字母？`, '补全单词', ans, cand, '',
        unitKp(w, '补全单词'));
      q.bid = '英~' + en;
      return q;
    }

    // ③ 中文选单词 / ④ 英文选中文
    const t = r < pSpell + pLetter + pZ2E ? 'z2e' : 'e2z';
    const w = this._pickWeighted(words, x => '英~' + x.en);
    const others = words.filter(x => x.zh !== w.zh && x.en !== w.en);
    const ds = this._shuffle(others).slice(0, 3);
    if (t === 'e2z') {
      const q = this._choice(`" ${w.en} " 的中文意思是？`, '英译中', w.zh, ds.map(x => x.zh), '', unitKp(w, '英译中'));
      q.bid = '英~' + w.en;
      return q;
    }
    const q2 = this._choice(`" ${w.zh} " 的英语单词是？`, '中文选单词', w.en, ds.map(x => x.en), '', unitKp(w, '中文选单词'));
    q2.bid = '英~' + w.en;
    return q2;
  },

  // ==================== 数学 ====================
  _genMath(grade) {
    // 自定义数学题 50% 概率混入
    const cmq = this._pickBank(this.custom.mathQuestions);
    if (cmq.length && (this._singleBook() || Math.random() < 0.5)) {
      const q0 = this._pickWeighted(cmq, x => '数~' + x.q);
      const q = { text: q0.q, sub: '自定义题库', options: null, answer: String(q0.a), tip: '', kp: q0.kp || '自定义', input: true };
      q.bid = '数~' + q0.q;
      return q;
    }
    const g = grade;
    if (g === 1) {
      const t = Math.random() < 0.5 ? 'a10' : 'a20';
      if (t === 'a10') {
        const a = this._ri(1, 9), b = this._ri(1, 9 - a + 1);
        return Math.random() < 0.5
          ? this._input(`${a} + ${b} = ?`, '10以内加法', a + b, '', '10以内加减法')
          : this._input(`${a + b} - ${a} = ?`, '10以内减法', b, '', '10以内加减法');
      }
      const a = this._ri(5, 18), b = this._ri(2, 20 - a);
      return Math.random() < 0.5
        ? this._input(`${a} + ${b} = ?`, '20以内加法', a + b, '', '20以内加减法')
        : this._input(`${a + b} - ${b} = ?`, '20以内减法', a, '', '20以内加减法');
    }
    if (g === 2) {
      if (Math.random() < 0.5) { // 100以内加减
        const a = this._ri(11, 89), b = this._ri(11, 99 - a);
        return Math.random() < 0.5
          ? this._input(`${a} + ${b} = ?`, '两位数加法', a + b, '', '六 两位数加、减两位数')
          : this._input(`${a + b} - ${b} = ?`, '两位数减法', a, '', '六 两位数加、减两位数');
      }
      const a = this._ri(2, 9), b = this._ri(2, 9); // 表内乘法
      return this._input(`${a} × ${b} = ?`, '表内乘法', a * b, BANKS.math.koujue.chengfa,
        Math.max(a, b) <= 6 ? '一 1~6的表内乘法' : '三 7~9的表内乘除法');
    }
    if (g === 3) {
      if (Math.random() < 0.5) { // 表内除法
        const a = this._ri(2, 9), b = this._ri(2, 9);
        return this._input(`${a * b} ÷ ${a} = ?`, '表内除法', b, BANKS.math.koujue.chufa, '表内除法');
      }
      const a = this._ri(2, 9), b = this._ri(2, 9), c = this._ri(2, 20); // 两步混合
      return this._input(`${a} × ${b} + ${c} = ?`, '两步混合运算', a * b + c, BANKS.math.koujue.yunsuan, '四则混合运算');
    }
    if (g === 4) {
      const t = Math.random();
      if (t < 0.4) { // (a+b)×c
        const a = this._ri(2, 15), b = this._ri(2, 15), c = this._ri(2, 6);
        return this._input(`(${a} + ${b}) × ${c} = ?`, '带括号混合运算', (a + b) * c, BANKS.math.koujue.yunsuan, '四则混合运算');
      }
      if (t < 0.7) { // a×b − c÷d
        const d = this._ri(2, 6), c = d * this._ri(2, 6), a = this._ri(3, 9), b = this._ri(3, 9);
        return this._input(`${a} × ${b} − ${c} ÷ ${d} = ?`, '乘除混合运算', a * b - c / d, BANKS.math.koujue.yunsuan, '四则混合运算');
      }
      const p = this._ri(2, 6), q = this._ri(2, 6); // 倍数应用题
      return this._input(`果园里有 ${p} 棵桃树，梨树的棵数是桃树的 ${q} 倍，梨树有多少棵？`, '倍数应用题', p * q, '', '简单应用题');
    }
    if (g === 5) { // 小数加减
      const a = (this._ri(10, 900) / 10).toFixed(1), b = (this._ri(10, 900) / 10).toFixed(1);
      const A = parseFloat(a), B = parseFloat(b);
      return Math.random() < 0.5
        ? this._input(`${a} + ${b} = ?`, '小数加法', +(A + B).toFixed(2), '', '小数加减法')
        : this._input(`${Math.max(A, B)} − ${Math.min(A, B)} = ?`, '小数减法', +Math.abs(A - B).toFixed(2), '', '小数加减法');
    }
    // g >= 6：混合运算 + 行程应用题
    const t = Math.random();
    if (t < 0.4) {
      const a = this._ri(2, 20), b = this._ri(2, 9), c = this._ri(2, 9), d = this._ri(2, 5);
      return this._input(`${a} × ${b} + ${c} × ${d} = ?`, '多步混合运算', a * b + c * d, BANKS.math.koujue.yunsuan, '四则混合运算');
    }
    const v = this._ri(20, 60), h = this._ri(2, 5); // 行程
    return this._input(`一辆汽车每小时行驶 ${v} 千米，行驶了 ${h} 小时，一共行驶多少千米？`, '行程应用题', v * h, '', '简单应用题');
  },

  // 按科目分派（内部用，不切换组合）
  _gen(s, g) {
    if (s === 'pinyin') return this._genPinyin(g);
    if (s === 'words') {
      if (this.custom.wPinyin && this.custom.wPinyin.length && Math.random() < 0.3) return this._genWordPinyin();
      if (this.custom.pyWords && this.custom.pyWords.length && Math.random() < 0.35) return this._genPyWord();
      return this._genWord(g);
    }
    if (s === 'english') return this._genEnglish(g);
    return this._genMath(g);
  },

  // 看词语选拼音：给一个词（二字/三字/四字），选出它的拼音
  _genWordPinyin() {
    const pool = this._pickBank(this.custom.wPinyin);
    if (!pool.length) return this._genWord(2);
    const it = this._pickWeighted(pool, x => '音~' + x.w);
    const nSyl = x => String(x.p).split(/\s+/).length;
    const ds = pool
      .filter(x => x.p !== it.p && x.w !== it.w)
      .sort((a, b) => Math.abs(nSyl(a) - nSyl(it)) - Math.abs(nSyl(b) - nSyl(it)));
    // 先在同音节数里随机挑，保证选项看不出“长短”就直接排除
    const near = ds.filter(x => nSyl(x) === nSyl(it));
    const cand = this._shuffle(near.length >= 3 ? near : ds).slice(0, 3).map(x => x.p);
    const kind = it.w.length >= 4 ? '四字词语' : (it.w.length === 3 ? '三字词语' : '词语');
    const q = this._choice(`" ${it.w} " 的拼音是？`, '看词语选拼音', it.p, cand, '', '词语注音');
    q.bid = '音~' + it.w;
    return q;
  },

  // 错题专练：从错题本里取题（题目快照 + 选项重新打乱），没有错题时返回 null
  genWrong(subject) {
    if (typeof StatStore === 'undefined') return null;
    const items = StatStore.wrongItems(subject);
    if (!items.length) return null;
    const pick = this._pickWeighted(items, x => x.bid);
    const s = pick.snap || {};
    const q = {
      text: s.text || '', sub: '错题复习', answer: String(pick.snap.answer),
      options: null, tip: s.tip || '', kp: s.kp || '错题复习',
      input: !!s.input, bid: pick.bid, grade: s.grade || 2, books: s.books || ['up', 'down'],
      wrongTimes: pick.w || 1,
    };
    if (!q.input && Array.isArray(s.options) && s.options.length >= 3) {
      q.options = this._shuffle(s.options.slice());
    } else {
      q.input = true;
    }
    return q;
  },

  // 生成一道题：从"年级 + 册次"组合里随机取一条
  gen(subject, grade) {
    const s = subject || this.config.subject;
    const t = this._pickTarget();
    const g = grade || (t && t.grade) || this._pickGrade();
    const prev = this._cur;
    this._cur = t || null;
    try {
      const q = this._gen(s, g);
      if (q) {
        q.grade = g; q.books = this._curBooks().slice(); // 便于统计/排查：这题来自哪个年级哪几册
        // 题目身份（用于错题统计 / 加权重出）：没单独标的题型按「科目+知识点+题面」兜底
        if (!q.bid) q.bid = [s, q.kp || '', q.text || ''].join('~');
      }
      return q;
    } finally { this._cur = prev; }
  },

  // 输入题 → 选择题（对战模式 / 触屏场景使用）
  toChoice(q) {
    if (!q.input) return q;
    const ans = String(q.answer);
    let ds = [];
    const num = parseFloat(ans);
    if (!isNaN(num)) { // 数学答案 → 数值干扰项
      while (ds.length < 3) {
        const d = num + this._ri(-10, 10);
        if (d !== num && d >= 0 && !ds.includes(d)) ds.push(d);
      }
    } else { // 英语拼写 → 其他单词干扰项
      const pool = BANKS.english.map(w => w.en).filter(e => e !== ans.toLowerCase());
      ds = this._shuffle(pool).slice(0, 3);
    }
    return Object.assign({}, q, { input: false, options: this._shuffle([ans].concat(ds.map(String))) });
  },

  // 对战模式：双方各一道（同一组合、同一难度，公平）
  genPair(subject, grade) {
    const s = subject || this.config.subject;
    const t = this._pickTarget();
    const g = grade || (t && t.grade) || this._pickGrade();
    const prev = this._cur;
    this._cur = t || null;
    try {
      const mk = () => {
        const q = this.toChoice(this._gen(s, g));
        if (q) { q.grade = g; q.books = this._curBooks().slice(); }
        return q;
      };
      return [mk(), mk()];
    } finally { this._cur = prev; }
  },

  // ---------- 自定义题库导入 ----------
  _loadCustom() {
    try {
      const raw = SafeStore.get('pvzEduCustomBanks');
      if (raw) this.custom = Object.assign(this.custom, JSON.parse(raw));
    } catch (e) { console.warn('自定义题库读取失败', e); }
  },
  saveCustom() {
    SafeStore.set('pvzEduCustomBanks', JSON.stringify(this.custom));
  },
  importBank(subject, data) {
    let added = 0;
    if (subject === 'pinyin') {
      if (!Array.isArray(data)) throw new Error('拼音题库应为数组，元素格式 {h:汉字, p:拼音, bk:up|down}');
      data.forEach(it => {
        if (it && it.h && it.p) { this.custom.pinyinChars.push({ h: String(it.h), p: String(it.p), bk: it.bk || 'all' }); added++; }
      });
    } else if (subject === 'words') {
      if (!Array.isArray(data)) throw new Error('词语题库应为数组，元素格式 {q:题干, a:答案, d:[干扰项], bk:up|down}');
      data.forEach(it => {
        if (it && it.w && it.p && !it.q) { // 看词语选拼音：{w:词语, p:拼音}
          this.custom.wPinyin.push({ w: String(it.w), p: String(it.p), len: String(it.w).length, kp: it.kp || '词语注音', bk: it.bk || 'all' });
          added++; return;
        }
        if (it && it.q && it.a) {
          const d = (Array.isArray(it.d) ? it.d : []).map(x => String(x));
          this.custom.words.push({ q: String(it.q), a: String(it.a), d, kp: it.kp || '课文词语', bk: it.bk || 'all' });
          added++;
        }
      });
    } else if (subject === 'english') {
      if (!Array.isArray(data)) throw new Error('英语题库应为数组，元素格式 {en:英文, zh:中文, grade:年级}');
      data.forEach(it => {
        if (it && it.en && it.zh) { this.custom.englishWords.push({ en: String(it.en).trim(), zh: String(it.zh), grade: +it.grade || 2, bk: it.bk || 'all' }); added++; }
      });
    } else if (subject === 'math') {
      if (!Array.isArray(data)) throw new Error('数学题库应为数组，元素格式 {q:题目, a:答案, kp:知识点}');
      data.forEach(it => {
        if (it && it.q && it.a !== undefined) { this.custom.mathQuestions.push({ q: String(it.q), a: String(it.a), kp: it.kp || '自定义', bk: it.bk || 'all' }); added++; }
      });
    } else throw new Error('科目必须是 pinyin / words / english / math');
    this.saveCustom();
    return added;
  },
  clearCustom(subject) {
    if (subject === 'pinyin') this.custom.pinyinChars = [];
    if (subject === 'words') { this.custom.words = []; this.custom.pyWords = []; this.custom.wPinyin = []; }
    if (subject === 'english') this.custom.englishWords = [];
    if (subject === 'math') this.custom.mathQuestions = [];
    this.saveCustom();
  },
  customCount() {
    return {
      pinyin: this.custom.pinyinChars.length, words: this.custom.words.length,
      pyWords: this.custom.pyWords.length, wPinyin: this.custom.wPinyin.length,
      english: this.custom.englishWords.length, math: this.custom.mathQuestions.length,
    };
  },
};

QuestionEngine._loadCustom();

// ---------- 学习数据统计（localStorage） ----------
const StatStore = {
  KEY: 'pvzEduStats',
  WKEY: 'pvzEduWrong',
  record(q, correct, seconds, mode) {
    try {
      let all = this.all();
      all.push({ kp: q.kp, subject: QuestionEngine.config.subject, correct: !!correct, t: Math.round(seconds), time: Date.now(), mode });
      if (all.length > 2000) all = all.slice(-2000);
      SafeStore.set(this.KEY, JSON.stringify(all));
    } catch (e) { console.warn('统计记录失败（不影响游戏）', e); }
    try { this._note(this.bidOf(q), q, correct); } catch (e) { console.warn('错题记录失败（不影响游戏）', e); }
  },
  all() { try { return JSON.parse(SafeStore.get(this.KEY)) || []; } catch (e) { return []; } },
  report() {
    const all = this.all();
    const byKp = {};
    all.forEach(r => {
      if (!byKp[r.kp]) byKp[r.kp] = { total: 0, right: 0, timeSum: 0 };
      byKp[r.kp].total++; if (r.correct) byKp[r.kp].right++; byKp[r.kp].timeSum += r.t;
    });
    const list = Object.entries(byKp).map(([kp, v]) => ({
      kp, total: v.total, right: v.right, acc: Math.round(v.right / v.total * 100), avgT: Math.round(v.timeSum / v.total),
    })).sort((a, b) => a.acc - b.acc);
    return {
      total: all.length,
      acc: all.length ? Math.round(all.filter(r => r.correct).length / all.length * 100) : 0,
      kps: list,
      weak: list.filter(x => x.total >= 3 && x.acc < 70).slice(0, 6),
    };
  },
  // ---------- 错题本：按“题目”记录，答错的题之后会多出 ----------
  bidOf(q) {
    return q.bid || [QuestionEngine.config.subject || 'x', q.kp || '', q.text || q.q || ''].join('~');
  },
  // 错题本缓存：每次抽题要查几百次权重，不能每次都 JSON.parse
  _wc: null,
  wrongMap() {
    if (this._wc) return this._wc;
    let m = {};
    try { m = JSON.parse(SafeStore.get(this.WKEY)) || {}; } catch (e) { m = {}; }
    this._wc = m;
    return m;
  },
  _saveWrong(m) { this._wc = m || {}; try { SafeStore.set(this.WKEY, JSON.stringify(this._wc)); } catch (e) {} },
  _note(bid, q, correct) {
    const m = this.wrongMap();
    const it = m[bid] || { w: 0, s: 0, ok: 0, total: 0, last: 0, sample: null, snap: null };
    it.total = (it.total || 0) + 1;
    it.last = Date.now();
    if (correct) {
      it.ok = (it.ok || 0) + 1;
      it.s = (it.s || 0) + 1;                  // 连续答对
      if (it.s >= 2) {                          // 连对两次：错题权重降一级，降到 0 就移出错题本
        it.s = 0;
        it.w = Math.max(0, (it.w || 0) - 1);
        if (!it.w) { delete m[bid]; this._saveWrong(m); return; }
      }
    } else {
      it.w = (it.w || 0) + 1;                  // 答错次数
      it.s = 0;
    }
    it.sample = { text: q.text || q.q || '', answer: String(q.answer), kp: q.kp || '', subject: (it.snap && it.snap.subject) || QuestionEngine.config.subject || '' };
    // 完整题目快照：错题专练关卡靠它原题重现（选项原样存，出题时再打乱）
    it.snap = {
      text: q.text || q.q || '', answer: String(q.answer),
      options: Array.isArray(q.options) ? q.options.slice(0, 8) : null,
      input: !!q.input, tip: q.tip || '', kp: q.kp || '',
      grade: q.grade || QuestionEngine.config.grade || 2, books: q.books || null,
      subject: (it.snap && it.snap.subject) || QuestionEngine.config.subject || '',
    };
    m[bid] = it;
    this._saveWrong(m);
  },
  // 出现权重：错得越多权重越高，答对几次后回落，正常题=1
  weight(bid) {
    const it = this.wrongMap()[bid];
    if (!it) return 1;
    const w = 1 + Math.min(it.w || 0, 4) * 1.5 - Math.min(it.ok || 0, 3) * 0.5;
    return Math.max(0.6, Math.min(6, w));
  },
  weakItems(n) {
    const m = this.wrongMap();
    return Object.entries(m)
      .filter(([, v]) => (v.w || 0) > 0)
      .map(([bid, v]) => Object.assign({ bid }, v))
      .sort((a, b) => (b.w - a.w) || (b.last - a.last))
      .slice(0, n || 10);
  },
  wrongCount() { return Object.values(this.wrongMap()).filter(v => (v.w || 0) > 0).length; },
  // 错题专练用：返回带题目快照的错题列表，可按科目筛
  wrongItems(subject) {
    const m = this.wrongMap();
    return Object.entries(m)
      .filter(([, v]) => (v.w || 0) > 0 && v.snap && v.snap.text)
      .filter(([, v]) => !subject || v.snap.subject === subject || !v.snap.subject)
      .map(([bid, v]) => Object.assign({ bid }, v));
  },
  clearWrong() { this._saveWrong({}); },
  // 可用来专练的错题数（有完整快照的；老版本残留的条目不算）
  trainable() { return this.wrongItems().length; },
  clear() { SafeStore.remove(this.KEY); this._saveWrong({}); },
};
