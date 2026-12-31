/* 试卷整理工坊 v3 —— 本地存储 + 公开网页导入 + 附件 + 答案隐藏 + Word 导出 */
const STORE_KEY = 'exam-builder-exams-v1';
const DRAFT_KEY = 'exam-builder-draft-v1';
const DB_NAME = 'exam-builder-db-v1';
const DB_STORE = 'attachments';

const $ = (id) => document.getElementById(id);
const pages = { list: $('pageList'), form: $('pageForm'), preview: $('pagePreview'), drill: $('pageDrill') };

function showPage(name) {
  Object.values(pages).forEach(p => p.classList.remove('active'));
  pages[name].classList.add('active');
  window.scrollTo(0, 0);
}

function loadExams() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; }
  catch { return []; }
}
function saveExams(list) {
  localStorage.setItem(STORE_KEY, JSON.stringify(list));
}
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 1800);
}
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}
// 优先 FileSaver，缺失时用原生下载（Blob + a.click）
function downloadBlob(blob, filename) {
  if (typeof saveAs === 'function') { saveAs(blob, filename); return; }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ---------- 附件 IndexedDB ---------- */
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbPut(rec) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(rec);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function idbGet(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const req = tx.objectStore(DB_STORE).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}
async function idbDelete(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* ---------- 内容分区与行类型 ---------- */
function parseContent(text) {
  const sections = [];
  let current = { heading: '试卷题目', lines: [] };
  text.split(/\r?\n/).forEach(raw => {
    const line = raw.trimEnd();
    const m = line.match(/^\[(.+)\]$/);
    if (m) {
      current = { heading: m[1].trim(), lines: [] };
      sections.push(current);
    } else if (line.trim() !== '') {
      current.lines.push(line);
    }
  });
  if (!sections.length) sections.push(current);
  return sections;
}

// 选项行：A. / B、 / C)
function isOptionLine(t) {
  return /^[A-G][\.．、\)]\s/.test(t);
}
// 答案行：21. B ｜ 答案：B ｜ 1-5 BAABC
function isAnswerLine(t) {
  if (/^答案\s*[:：]\s*[A-G]/.test(t)) return true;
  if (/^\d{1,3}[\.\．、]\s*[A-G]$/.test(t)) return true;
  const m = t.match(/^(\d{1,3})\s*[-–—]\s*(\d{1,3})[\s:：]?([A-Ga-g\s]+)$/);
  if (m) {
    const letters = m[3].replace(/\s/g, '');
    if (letters.length >= 2 && /^[A-Ga-g]+$/.test(letters)) return true;
  }
  return false;
}
function classifyLine(line) {
  const t = line.trim();
  if (isAnswerLine(t)) return 'answer';
  if (isOptionLine(t)) return 'option';
  return 'normal';
}
// 学生版：隐藏答案/解析类分区与答案行
function isAnswerHeading(h) {
  return /(参考答案|答案与解析|答案解析|答案详解|解析|详解|评分细则|评分标准)/.test(h) && !/听力原文/.test(h);
}
function filterSectionsForStudent(sections) {
  return sections
    .filter(sec => !isAnswerHeading(sec.heading))
    .map(sec => ({
      heading: sec.heading,
      lines: sec.lines.filter(l => !isAnswerLine(l.trim())),
    }))
    .filter(sec => sec.lines.length);
}

/* ---------- 列表渲染（搜索 + 科目筛选） ---------- */
function getFilteredExams() {
  const kw = $('searchInput').value.trim().toLowerCase();
  const subj = $('filterSubject').value;
  return loadExams().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).filter(exam => {
    if (subj && exam.subject !== subj) return false;
    if (!kw) return true;
    const hay = `${exam.title} ${exam.subject} ${exam.grade} ${exam.examType} ${exam.note || ''}`.toLowerCase();
    return hay.includes(kw);
  });
}

function renderList() {
  const list = loadExams();
  $('countBadge').textContent = list.length;
  const box = $('examList');
  const filtered = getFilteredExams();
  if (!list.length) {
    box.innerHTML = `<div class="empty">
      <div class="empty-icon">🗂️</div>
      <p>还没有生成过试卷</p>
      <p class="muted">点击底部「＋ 生成试卷」开始整理第一份 Word 卷子</p>
    </div>`;
    return;
  }
  if (!filtered.length) {
    box.innerHTML = `<div class="empty"><div class="empty-icon">🔍</div><p>没有符合条件的试卷</p></div>`;
    return;
  }
  box.innerHTML = '';
  filtered.forEach(exam => {
    const card = document.createElement('div');
    card.className = 'exam-card';
    const date = new Date(exam.createdAt);
    const dateStr = `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    card.innerHTML = `
      <div class="row1">
        <h3>${escapeHtml(exam.title || '未命名试卷')}</h3>
      </div>
      <div class="tags">
        <span class="tag">${escapeHtml(exam.grade)}</span>
        <span class="tag">${escapeHtml(exam.subject)}</span>
        <span class="tag">${escapeHtml(exam.examType)}</span>
        ${exam.note ? `<span class="tag">${escapeHtml(exam.note)}</span>` : ''}
      </div>
      <div class="exam-meta">
        <span>${dateStr}</span>
        <span>${exam.files && exam.files.length ? `附件 ${exam.files.length} 个` : '无附件'}</span>
      </div>
      <div class="card-actions">
        <button class="ghost-btn" data-act="preview" type="button">查看</button>
        <button class="ghost-btn" data-act="drill" type="button">速刷</button>
        <button class="ghost-btn" data-act="edit" type="button">编辑</button>
        <button class="ghost-btn" data-act="copy" type="button">复制</button>
        <button class="ghost-btn" data-act="export" type="button">导出 Word</button>
        <button class="ghost-btn" data-act="delete" type="button">删除</button>
      </div>`;
    card.querySelectorAll('button').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const act = btn.dataset.act;
        if (act === 'preview') openPreview(exam.id);
        else if (act === 'drill') openDrill(exam.id);
        else if (act === 'edit') openEdit(exam.id);
        else if (act === 'copy') duplicateExam(exam.id);
        else if (act === 'export') exportExam(exam);
        else if (act === 'delete') deleteExam(exam.id);
      });
    });
    card.addEventListener('click', () => openPreview(exam.id));
    box.appendChild(card);
  });
}

$('searchInput').addEventListener('input', renderList);
$('filterSubject').addEventListener('change', renderList);

/* ---------- 复制试卷 ---------- */
async function duplicateExam(id) {
  const exam = loadExams().find(x => x.id === id);
  if (!exam) return;
  const newId = 'ex_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  const copies = [];
  for (const f of (exam.files || [])) {
    const rec = await idbGet(f.id);
    if (rec && rec.blob) {
      const nid = 'att_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      await idbPut({ id: nid, examId: newId, name: f.name, type: f.type, size: f.size, blob: rec.blob });
      copies.push({ id: nid, name: f.name, type: f.type, size: f.size });
    }
  }
  const copy = {
    ...exam,
    id: newId,
    title: (exam.title || '未命名试卷') + ' 副本',
    createdAt: new Date().toISOString(),
    files: copies,
  };
  saveExams([...loadExams(), copy]);
  renderList();
  toast('已复制一份');
}

/* ---------- 表单读写 ---------- */
let editingId = null;
let pendingFiles = [];
let existingAttachments = [];
let removedAttachments = new Set();
let draftTimer = null;
let formDirty = false;

function readForm() {
  return {
    grade: $('grade').value,
    subject: $('subject').value,
    examType: $('examType').value,
    title: $('title').value.trim(),
    note: $('note').value.trim(),
    content: $('content').value,
  };
}
function fillForm(exam) {
  $('grade').value = exam.grade;
  $('subject').value = exam.subject;
  $('examType').value = exam.examType;
  $('title').value = exam.title;
  $('note').value = exam.note;
  $('content').value = exam.content;
  updateQCount();
}

function updateQCount() {
  const text = $('content').value;
  const n = text.split(/\n/).filter(l => /^\d{1,3}[\.\．、]\s*\S/.test(l.trim()) && classifyLine(l) !== 'answer').length;
  $('qCount').textContent = n ? `识别到约 ${n} 道小题` : '';
}

function renderFileList() {
  const box = $('fileList');
  box.innerHTML = '';
  const all = [
    ...existingAttachments.map(f => ({ ...f, existing: true })),
    ...pendingFiles.map(f => ({ ...f, existing: false })),
  ];
  if (!all.length) {
    box.innerHTML = '<p class="muted small">尚未选择附件</p>';
    return;
  }
  all.forEach(f => {
    const row = document.createElement('div');
    row.className = 'file-item';
    const icon = isAudioFile(f) ? '🎧' : ((f.type || '').startsWith('image/') ? '🖼️' : '📄');
    row.innerHTML = `<span class="file-icon">${icon}</span><span class="file-name">${escapeHtml(f.name)}</span><span class="file-size">${formatSize(f.size)}</span>`;
    const dl = document.createElement('button');
    dl.className = 'ghost-btn mini';
    dl.type = 'button';
    dl.textContent = '下载';
    dl.addEventListener('click', () => downloadAttachment(f));
    const rm = document.createElement('button');
    rm.className = 'ghost-btn mini danger';
    rm.type = 'button';
    rm.textContent = '移除';
    rm.addEventListener('click', () => removeAttachment(f));
    row.append(dl, rm);
    appendAudioPlayer(row, f);
    box.appendChild(row);
  });
}

async function downloadAttachment(f) {
  try {
    let blob, name = f.name;
    if (f.existing) {
      const rec = await idbGet(f.id);
      if (!rec || !rec.blob) { toast('附件文件已丢失，可能已被浏览器清理'); return; }
      blob = rec.blob;
    } else {
      blob = f.file;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (e) {
    toast('下载失败：' + e.message);
  }
}

/* 听力音频在线播放：缓存 blob URL，避免重复创建 */
const audioUrlCache = new Map();
function isAudioFile(f) {
  const t = (f && f.type) || '';
  const n = (f && f.name) || '';
  return t.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|oga|flac|webm)$/i.test(n);
}
async function getAudioUrl(f) {
  const key = f.id;
  if (audioUrlCache.has(key)) return audioUrlCache.get(key);
  let blob = null;
  if (f.existing) {
    const rec = await idbGet(f.id);
    blob = rec && rec.blob;
  } else {
    blob = f.file;
  }
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  audioUrlCache.set(key, url);
  return url;
}
function revokeAudioUrl(id) {
  const u = audioUrlCache.get(id);
  if (u) { URL.revokeObjectURL(u); audioUrlCache.delete(id); }
}
function appendAudioPlayer(row, f) {
  if (!isAudioFile(f)) return;
  row.classList.add('has-audio');
  const player = document.createElement('audio');
  player.className = 'file-audio';
  player.controls = true;
  player.preload = 'none';
  player.setAttribute('aria-label', '听力音频播放器');
  row.appendChild(player);
  getAudioUrl(f).then(url => {
    if (url) {
      player.src = url;
    } else {
      player.remove();
      const lost = document.createElement('span');
      lost.className = 'muted small';
      lost.textContent = '音频文件已丢失，可能已被浏览器清理';
      row.appendChild(lost);
    }
  });
}

function removeAttachment(f) {
  revokeAudioUrl(f.id);
  if (f.existing) {
    removedAttachments.add(f.id);
    existingAttachments = existingAttachments.filter(x => x.id !== f.id);
  } else {
    pendingFiles = pendingFiles.filter(x => x.id !== f.id);
  }
  renderFileList();
}

/* ---------- 草稿自动保存 ---------- */
function saveDraft() {
  if (editingId) return; // 编辑已有试卷时不写草稿
  const data = readForm();
  if (!data.title && !data.content.trim()) return;
  localStorage.setItem(DRAFT_KEY, JSON.stringify(data));
  $('draftState').textContent = '草稿已自动保存';
  $('draftState').classList.add('draft-tip');
  $('btnClearDraft').hidden = false;
}
function restoreDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY));
    if (!d) return false;
    fillForm(d);
    $('draftState').textContent = '已恢复上次未保存的草稿';
    $('draftState').classList.add('draft-tip');
    $('btnClearDraft').hidden = false;
    return true;
  } catch { return false; }
}
function clearDraft() {
  localStorage.removeItem(DRAFT_KEY);
  $('draftState').textContent = '';
  $('btnClearDraft').hidden = true;
}

function openNew() {
  editingId = null;
  pendingFiles = [];
  existingAttachments = [];
  removedAttachments = new Set();
  $('formTitle').textContent = '生成新试卷';
  ['title', 'note', 'content', 'urlInput', 'srcQuery'].forEach(id => $(id).value = '');
  $('urlStatus').textContent = '仅读取无需登录、公开可访问的页面；需要登录、付费或明确禁止转载的内容不会抓取，听力音频也无法自动获取。抓取失败时可直接复制网页正文粘贴到下方。';
  $('files').value = '';
  $('exportMode').value = 'teacher';
  renderFileList();
  formDirty = false;
  if (!restoreDraft()) {
    $('draftState').textContent = '';
    $('btnClearDraft').hidden = true;
    updateQCount();
  }
  showPage('form');
}

async function openEdit(id) {
  const exam = loadExams().find(x => x.id === id);
  if (!exam) return;
  editingId = id;
  pendingFiles = [];
  removedAttachments = new Set();
  existingAttachments = (exam.files || []).map(f => ({ ...f }));
  $('formTitle').textContent = '编辑试卷';
  fillForm(exam);
  $('urlInput').value = '';
  const sq = $('srcQuery'); if (sq) sq.value = '';
  $('urlStatus').textContent = '仅读取无需登录、公开可访问的页面；需要登录、付费或明确禁止转载的内容不会抓取，听力音频也无法自动获取。抓取失败时可直接复制网页正文粘贴到下方。';
  $('files').value = '';
  $('exportMode').value = 'teacher';
  $('draftState').textContent = '';
  $('btnClearDraft').hidden = true;
  formDirty = false;
  renderFileList();
  showPage('form');
}

function deleteExam(id) {
  if (!confirm('确定删除这份试卷吗？本机记录与附件将一并清除。')) return;
  const exam = loadExams().find(x => x.id === id);
  (exam?.files || []).forEach(f => { revokeAudioUrl(f.id); idbDelete(f.id).catch(() => {}); });
  saveExams(loadExams().filter(x => x.id !== id));
  renderList();
  toast('已删除');
}

async function saveExam() {
  const data = readForm();
  if (!data.title) { toast('请填写试卷标题'); return null; }
  if (!data.content.trim()) { toast('请填写试卷内容'); return null; }
  const list = loadExams();
  let examId, saved;
  if (editingId) {
    examId = editingId;
    const idx = list.findIndex(x => x.id === examId);
    if (idx < 0) { toast('原记录不存在'); return null; }
    for (const rid of removedAttachments) {
      await idbDelete(rid).catch(() => {});
    }
    for (const f of pendingFiles) {
      await idbPut({ id: f.id, examId, name: f.name, type: f.type, size: f.size, blob: f.file });
    }
    const files = [
      ...existingAttachments.filter(f => !removedAttachments.has(f.id)),
      ...pendingFiles.map(f => ({ id: f.id, name: f.name, type: f.type, size: f.size })),
    ];
    saved = { ...list[idx], ...data, files };
    list[idx] = saved;
  } else {
    examId = 'ex_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    for (const f of pendingFiles) {
      await idbPut({ id: f.id, examId, name: f.name, type: f.type, size: f.size, blob: f.file });
    }
    const files = pendingFiles.map(f => ({ id: f.id, name: f.name, type: f.type, size: f.size }));
    saved = { id: examId, createdAt: new Date().toISOString(), ...data, files };
    list.push(saved);
  }
  saveExams(list);
  clearDraft();
  formDirty = false;
  editingId = null;
  pendingFiles = [];
  existingAttachments = [];
  removedAttachments = new Set();
  renderList();
  showPage('list');
  toast('已保存到列表');
  return saved;
}

/* ---------- 快捷模板 / TXT 导入 / 草稿 ---------- */
$('tplBar').addEventListener('click', (e) => {
  const btn = e.target.closest('.chip');
  if (!btn) return;
  const ta = $('content');
  const marker = `\n[${btn.dataset.tpl}]\n`;
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? start;
  const before = ta.value.slice(0, start);
  const after = ta.value.slice(end);
  const needNL = before && !before.endsWith('\n') ? '\n' : '';
  ta.value = before + needNL + marker + after;
  ta.focus();
  const pos = (before + needNL + marker).length;
  ta.setSelectionRange(pos, pos);
  updateQCount();
  saveDraft();
});

$('btnImportTxt').addEventListener('click', () => $('txtFile').click());
$('txtFile').addEventListener('change', () => {
  const f = $('txtFile').files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => {
    const text = String(reader.result || '');
    const cur = $('content').value;
    $('content').value = cur ? cur + '\n\n' + text : text;
    updateQCount();
    saveDraft();
    toast('文件内容已导入');
  };
  reader.readAsText(f, 'utf-8');
  $('txtFile').value = '';
});

$('btnClearDraft').addEventListener('click', () => {
  clearDraft();
  ['title', 'note', 'content'].forEach(id => $(id).value = '');
  updateQCount();
  toast('草稿已清除');
});

['title', 'note', 'content', 'grade', 'subject', 'examType'].forEach(id => {
  $(id).addEventListener('input', () => {
    formDirty = true;
    updateQCount();
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 500);
  });
});

/* 一键填入示例试卷（同时用于功能自测） */
const SAMPLE_EXAM = {
  grade: '高一', subject: '英语', examType: '名校联考',
  title: '高一12月名校联考英语练习卷（示例）',
  note: '含听力原文 · 示例数据',
  content: `[听力原文]
第一节 听下面5段对话。每段对话后有一个小题，从题中所给的 A、B、C 三个选项中选出最佳选项。
W: Shall we cycle there?
M: Mum will take us in the car. It is raining outside.

[阅读理解]
阅读下列短文，从每题所给的 A、B、C、D 四个选项中选出最佳选项。
Volunteer Match is a website that helps people find nearby chances to help others. It matches your skills with local organizations.
21. What is the purpose of Volunteer Match?
A. To collect money online
B. To help people find nearby chances
C. To train garden volunteers
D. To teach young children
22. How does the website work?
A. It sells books to students.
B. It matches skills with local organizations.
C. It gives away free bikes.
D. It organizes music concerts.

[完形填空]
Last Saturday, Li Hua went to the park and met an old man who was looking for his dog. He helped him look for it.
41. A. for  B. at  C. after  D. up
42. A. happy  B. angry  C. worried  D. tired

[语法填空]
Reading English every day ______ (be) a good way to learn the language.
56. is

[书面表达]
假定你是李华，你的英国笔友 Peter 来信询问你的周末安排。请写一封邮件，内容包括：1. 周末做了什么；2. 你的感受；3. 邀请他来中国。

[参考答案]
21. B
22. B
41. A
42. C
56. is

[解析]
21. 细节理解题。根据第一段“helps people find nearby chances”可知选 B。
22. 细节理解题。根据第二段“matches your skills with local organizations”可知选 B。
41. 固定搭配 look for 表示“寻找”，选 A。
42. 老人找不到狗，心情应是焦急的，选 C。
56. 动名词短语作主语，谓语用单数 is。`
};

/* 六科整卷结构示例（仅示范分区与题型，题目为基础示例，非真题） */
const SUBJECT_PACKS = {
  语文: {
    note: '整卷结构示例 · 题目请替换为合法获取的真题',
    content: `[现代文阅读]
阅读下面的文字，完成 1 题。（此处粘贴现代文原文）
1. 下列关于原文内容的理解，正确的一项是（ ）
A. （粘贴选项）
B. （粘贴选项）
C. （粘贴选项）
D. （粘贴选项）

[古代诗文阅读]
2. 补写出下列句子中的空缺部分。
（1）无边落木萧萧下，______。（杜甫《登高》）

[语言文字运用]
3. 下列词语中没有错别字的一项是（ ）
A. 再接再励
B. 走头无路
C. 名副其实
D. 滥芋充数

[写作]
4. 阅读下面的材料，按要求写作。（此处粘贴作文材料；要求不少于 800 字）

[参考答案]
2. 不尽长江滚滚来
3. C

[解析]
3. A 应为“再接再厉”，B 应为“走投无路”，D 应为“滥竽充数”。`
  },
  数学: {
    note: '整卷结构示例 · 题目请替换为合法获取的真题',
    content: `[单项选择题]
1. 已知集合 A={1,2,3}，B={2,3,4}，则 A∩B=
A. {1,2}
B. {2,3}
C. {3,4}
D. {1,2,3,4}

[多项选择题]
2. 下列函数中，在区间 (0,+∞) 上单调递增的有
A. y=x
B. y=x²
C. y=1/x
D. y=√x

[填空题]
3. 函数 f(x)=x+1 的零点为______。

[解答题]
4. 已知等差数列 {a_n} 中，a1=1，公差 d=2，求前 10 项和 S10。

[参考答案]
1. B
2. ABD
3. x=-1
4. S10=100

[解析]
1. 交集取两个集合的公共元素 {2,3}，选 B。
2. y=1/x 在 (0,+∞) 上单调递减，其余三项均单调递增，选 ABD。
3. 令 x+1=0，得 x=-1。
4. S10=10×1+10×9/2×2=100。`
  },
  物理: {
    note: '整卷结构示例 · 题目请替换为合法获取的真题',
    content: `[单项选择题]
1. 物体做自由落体运动时（ ）
A. 速度与质量成正比
B. 加速度恒为重力加速度 g
C. 速度保持不变
D. 不受重力作用

[多项选择题]
2. 关于速度和加速度，下列说法正确的是（ ）
A. 加速度为零时速度可能不为零
B. 速度增大时加速度可能在减小
C. 加速度越大速度一定越大
D. 速度为零时加速度一定为零

[实验题]
3. 用打点计时器测重力加速度，相邻点时间间隔为 T，连续两段位移为 x1、x2，则 g≈______（用 x1、x2、T 表示）。

[计算题]
4. 一物体从高 h=20m 处由静止自由下落，取 g=10m/s²，求落地时间和落地速度。

[参考答案]
1. B
2. AB
3. (x2-x1)/T²
4. t=2s，v=20m/s

[解析]
1. 自由落体只受重力，加速度为 g，与物体质量无关。
2. 匀速运动加速度为零但速度不为零，A 正确；加速度减小但仍与速度同向时速度继续增大，B 正确。
3. 由 Δx=gT² 得 g=(x2-x1)/T²。
4. 由 h=½gt² 得 t=√(2h/g)=2s；v=gt=20m/s。`
  },
  化学: {
    note: '整卷结构示例 · 题目请替换为合法获取的真题',
    content: `[选择题]
1. 下列物质属于纯净物的是（ ）
A. 空气
B. 海水
C. 蒸馏水
D. 石油
2. 下列反应属于置换反应的是（ ）
A. 2H2+O2=2H2O
B. Zn+H2SO4=ZnSO4+H2↑
C. CaCO3=CaO+CO2↑
D. NaOH+HCl=NaCl+H2O

[非选择题]
3. 写出实验室用大理石与稀盐酸制取二氧化碳的化学方程式：______。

[参考答案]
1. C
2. B
3. CaCO3+2HCl=CaCl2+H2O+CO2↑

[解析]
1. 蒸馏水只含一种物质，属于纯净物；空气、海水、石油均为混合物。
2. 置换反应是单质与化合物反应生成新单质和新化合物，B 符合。`
  },
  生物: {
    note: '整卷结构示例 · 题目请替换为合法获取的真题',
    content: `[选择题]
1. 细胞中被称为“动力车间”的结构是（ ）
A. 细胞核
B. 线粒体
C. 叶绿体
D. 核糖体
2. 下列生物属于真核生物的是（ ）
A. 细菌
B. 蓝细菌
C. 酵母菌
D. 支原体

[非选择题]
3. 光合作用的实质是：绿色植物通过叶绿体，利用光能，把二氧化碳和水转化成储存能量的有机物，并释放______。

[参考答案]
1. B
2. C
3. 氧气（O2）

[解析]
1. 线粒体是有氧呼吸的主要场所，被称为细胞的“动力车间”。
2. 酵母菌是真菌，属于真核生物；细菌、蓝细菌、支原体均为原核生物。`
  }
};

/* 各科目快捷分区模板 */
const SUBJECT_SECTIONS = {
  英语: ['听力原文','阅读理解','七选五','完形填空','语法填空','书面表达','参考答案','解析'],
  语文: ['现代文阅读','古代诗文阅读','语言文字运用','写作','参考答案','解析'],
  数学: ['单项选择题','多项选择题','填空题','解答题','参考答案','解析'],
  物理: ['单项选择题','多项选择题','实验题','计算题','参考答案','解析'],
  化学: ['选择题','非选择题','参考答案','解析'],
  生物: ['选择题','非选择题','参考答案','解析']
};
function renderTplBar() {
  const subj = $('subject').value || '英语';
  const list = SUBJECT_SECTIONS[subj] || SUBJECT_SECTIONS['英语'];
  $('tplBar').innerHTML = list.map(s =>
    `<button class="chip" type="button" data-tpl="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join('');
}
$('subject').addEventListener('change', renderTplBar);
renderTplBar();

$('btnSample').addEventListener('click', () => {
  if (formDirty && $('content').value.trim() && !confirm('当前编辑内容尚未保存，填入示例会覆盖现有内容，确定继续吗？')) return;
  const grade = $('grade').value || '高一';
  const subj = $('subject').value || '英语';
  const pack = subj === '英语' ? SAMPLE_EXAM : (SUBJECT_PACKS[subj] || SUBJECT_PACKS['语文']);
  $('title').value = `${grade}名校联考${subj}练习卷（结构示例）`;
  $('note').value = pack.note || '结构示例';
  $('content').value = pack.content;
  formDirty = true;
  updateQCount();
  saveDraft();
  toast(`${subj}整卷结构示例已填入，可替换为真题后导出`);
});

// 有未保存修改时，关闭/刷新页面给出提醒
window.addEventListener('beforeunload', (e) => {
  if (formDirty) {
    e.preventDefault();
    e.returnValue = '';
  }
});

/* ---------- 公开网页导入 ---------- */
function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,noscript,svg,iframe,form').forEach(el => el.remove());
  doc.querySelectorAll('br,p,div,li,tr,h1,h2,h3,h4,h5,section,article,td,th').forEach(el => el.append('\n'));
  let text = doc.body ? (doc.body.innerText || doc.body.textContent || '') : '';
  return text
    .replace(/ /g, ' ')
    .split(/\n/)
    .map(l => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

async function fetchPublicPage(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error('网址格式不正确'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('仅支持 http / https 网址');
  const targets = [
    `https://api.allorigins.win/get?url=${encodeURIComponent(u.href)}`,
    `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u.href)}`,
    `https://api.allorigins.win/raw?url=${encodeURIComponent(u.href)}`,
    `https://thingproxy.freeboard.io/fetch/${u.href}`,
  ];
  let lastErr = null;
  for (const target of targets) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      const resp = await fetch(target, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const ct = resp.headers.get('content-type') || '';
      let html;
      if (ct.includes('application/json')) {
        const j = await resp.json();
        html = j.contents || '';
      } else {
        html = await resp.text();
      }
      if (!html || html.length < 50) throw new Error('返回内容为空');
      if (/cloudflare|challenge-platform|just a moment|captcha/i.test(html.slice(0, 3000))) throw new Error('代理被安全验证拦截');
      const text = htmlToText(html);
      if (text.length < 30) throw new Error('提取正文太短');
      return text;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('所有代理均不可用');
}

$('btnFetchUrl').addEventListener('click', async () => {
  const url = $('urlInput').value.trim();
  const status = $('urlStatus');
  if (!url) { status.textContent = '请先粘贴网页链接。'; return; }
  const btn = $('btnFetchUrl');
  btn.disabled = true;
  status.textContent = '正在抓取公开网页正文，最多等待约 15 秒……';
  try {
    const text = await fetchPublicPage(url);
    const cur = $('content').value.trim();
    const chunk = `【网页来源】${url}\n${text}`;
    $('content').value = cur ? cur + '\n\n' + chunk : chunk;
    updateQCount();
    saveDraft();
    status.textContent = '抓取成功，正文已填入下方文本框，请检查并按 [分区] 整理；如内容有缺失，可直接在网页复制后粘贴。';
    toast('网页正文已填入');
  } catch (e) {
    status.textContent = '自动抓取失败（' + e.message + '）。可能是该页面需要登录、有反爬限制，或当前网络无法访问代理；请直接打开网页复制正文，粘贴到下方文本框。';
  } finally {
    btn.disabled = false;
  }
});

/* ---------- 预览 ---------- */
let previewId = null;
function renderPreview(exam, mode) {
  let sections = parseContent(exam.content);
  if (mode === 'student') sections = filterSectionsForStudent(sections);
  const meta = `${exam.grade} · ${exam.subject} · ${exam.examType}${exam.note ? ' · ' + exam.note : ''}${mode === 'student' ? ' · 学生刷题版（已隐藏答案与解析）' : ''}`;
  let html = `<h2 class="pv-title">${escapeHtml(exam.title)}</h2><div class="pv-meta">${escapeHtml(meta)}</div>`;
  sections.forEach(sec => {
    html += `<div class="pv-section"><h4>${escapeHtml(sec.heading)}</h4>`;
    sec.lines.forEach(line => {
      const kind = classifyLine(line);
      const cls = kind === 'answer' ? 'pv-ans' : kind === 'option' ? 'pv-opt' : '';
      html += `<div class="pv-line ${cls}">${escapeHtml(line)}</div>`;
    });
    html += `</div>`;
  });
  $('previewCard').innerHTML = html;
}
async function openPreview(id) {
  const exam = loadExams().find(x => x.id === id);
  if (!exam) return;
  previewId = id;
  $('exportMode2').value = 'teacher';
  renderPreview(exam, 'teacher');
  const filesBox = $('pvFiles');
  filesBox.innerHTML = '';
  if (exam.files && exam.files.length) {
    filesBox.style.display = 'block';
    const title = document.createElement('h4');
    title.className = 'pv-files-title';
    title.textContent = '附件（本机保存，可在线播放 / 下载）';
    filesBox.appendChild(title);
    for (const meta of exam.files) {
      const row = document.createElement('div');
      row.className = 'file-item';
      const icon = isAudioFile(meta) ? '🎧' : ((meta.type || '').startsWith('image/') ? '🖼️' : '📄');
      row.innerHTML = `<span class="file-icon">${icon}</span><span class="file-name">${escapeHtml(meta.name)}</span><span class="file-size">${formatSize(meta.size)}</span>`;
      const dl = document.createElement('button');
      dl.className = 'ghost-btn mini';
      dl.type = 'button';
      dl.textContent = '下载';
      dl.addEventListener('click', () => downloadAttachment({ ...meta, existing: true }));
      row.appendChild(dl);
      appendAudioPlayer(row, { ...meta, existing: true });
      filesBox.appendChild(row);
    }
  } else {
    filesBox.style.display = 'none';
  }
  showPage('preview');
}
$('exportMode2').addEventListener('change', () => {
  const exam = loadExams().find(x => x.id === previewId);
  if (exam) renderPreview(exam, $('exportMode2').value);
});

/* ---------- Word 导出 ---------- */
async function exportExam(exam, mode) {
  mode = mode || $('exportMode').value || 'teacher';
  let sections = parseContent(exam.content);
  if (mode === 'student') sections = filterSectionsForStudent(sections);
  try { await window.__libsReady; } catch { /* 走降级导出 */ }

  if (typeof docx === 'undefined' || !docx.Packer) {
    exportDocFallback(exam, mode, sections);
    return;
  }

  const FONT = { ascii: 'Times New Roman', eastAsia: '宋体' };
  const children = [];

  children.push(new docx.Paragraph({
    alignment: docx.AlignmentType.CENTER,
    children: [new docx.TextRun({ text: exam.title, bold: true, size: 36, font: FONT })],
  }));
  const meta = `${exam.grade}　${exam.subject}　${exam.examType}${exam.note ? '　' + exam.note : ''}${mode === 'student' ? '　（学生刷题版）' : ''}`;
  children.push(new docx.Paragraph({
    alignment: docx.AlignmentType.CENTER,
    children: [new docx.TextRun({ text: meta, size: 20, color: '7A86A0', font: FONT })],
  }));
  children.push(new docx.Paragraph({ children: [] }));

  sections.forEach(sec => {
    children.push(new docx.Paragraph({
      spacing: { before: 160, after: 80 },
      children: [new docx.TextRun({ text: sec.heading, bold: true, size: 26, color: '2F6DF6', font: FONT })],
    }));
    sec.lines.forEach(line => {
      const kind = classifyLine(line);
      const runOpts = { text: line, size: 22, font: FONT };
      if (kind === 'answer') { runOpts.bold = true; runOpts.color = 'C0392B'; }
      const paraOpts = { spacing: { after: 60 }, children: [new docx.TextRun(runOpts)] };
      if (kind === 'option') paraOpts.indent = { left: 360 };
      children.push(new docx.Paragraph(paraOpts));
    });
  });

  if (exam.files && exam.files.length) {
    children.push(new docx.Paragraph({
      spacing: { before: 200 },
      children: [new docx.TextRun({ text: '附件清单（原文件保存在本机浏览器，可在预览页下载）', bold: true, size: 24, font: FONT })],
    }));
    exam.files.forEach(f => children.push(new docx.Paragraph({
      children: [new docx.TextRun({ text: `· ${f.name}（${Math.round(f.size / 1024)} KB）`, size: 22, font: FONT })],
    })));
  }

  const doc = new docx.Document({ sections: [{ properties: {}, children }] });
  const blob = await docx.Packer.toBlob(doc);
  const safeName = (exam.title || '试卷').replace(/[\\/:*?"<>|]/g, '_') + (mode === 'student' ? '_学生版' : '');
  downloadBlob(blob, `${safeName}.docx`);
  toast(mode === 'student' ? '学生版 Word 已导出（答案与解析已隐藏）' : 'Word 已导出到下载目录');
}

/* 降级方案：docx 组件与 CDN 均不可用时，导出 Word/WPS 可直接打开的 .doc（HTML 内核） */
function exportDocFallback(exam, mode, sections) {
  const meta = `${exam.grade}　${exam.subject}　${exam.examType}${exam.note ? '　' + exam.note : ''}${mode === 'student' ? '　（学生刷题版）' : ''}`;
  let body = `<h1 style="text-align:center;font-size:20pt;margin:0 0 6pt">${escapeHtml(exam.title)}</h1>`;
  body += `<p style="text-align:center;color:#7A86A0;font-size:10.5pt;margin:0 0 14pt">${escapeHtml(meta)}</p>`;
  sections.forEach(sec => {
    body += `<h2 style="color:#2F6DF6;font-size:13pt;margin:12pt 0 4pt">${escapeHtml(sec.heading)}</h2>`;
    sec.lines.forEach(line => {
      const kind = classifyLine(line);
      const style = kind === 'answer'
        ? 'color:#C0392B;font-weight:bold'
        : kind === 'option' ? 'margin-left:18pt' : '';
      body += `<p style="margin:2pt 0;line-height:1.6;${style}">${escapeHtml(line)}</p>`;
    });
  });
  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><title>${escapeHtml(exam.title)}</title>
<style>body{font-family:'Times New Roman','宋体',serif;font-size:11pt}</style></head>
<body>${body}</body></html>`;
  const blob = new Blob(['﻿', html], { type: 'application/msword;charset=utf-8' }); // ﻿ = UTF-8 BOM
  const safeName = (exam.title || '试卷').replace(/[\\/:*?"<>|]/g, '_') + (mode === 'student' ? '_学生版' : '');
  downloadBlob(blob, `${safeName}.doc`);
  toast('已导出 .doc 文档（可用 Word / WPS 打开，另存为 .docx 即可）');
}

/* ---------- 事件绑定 ---------- */
$('btnNew').addEventListener('click', openNew);
$('btnBack').addEventListener('click', () => { editingId = null; showPage('list'); });
$('btnBack2').addEventListener('click', () => showPage('list'));
$('btnSave').addEventListener('click', () => saveExam());
$('btnExport').addEventListener('click', async () => {
  const exam = await saveExam();
  if (exam) await exportExam(exam, $('exportMode').value);
});
$('btnExport2').addEventListener('click', () => {
  const exam = loadExams().find(x => x.id === previewId);
  if (exam) exportExam(exam, $('exportMode2').value);
});
$('btnEdit').addEventListener('click', () => openEdit(previewId));
$('files').addEventListener('change', () => {
  const input = $('files');
  Array.from(input.files).forEach(f => {
    pendingFiles.push({
      id: 'att_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      name: f.name, type: f.type, size: f.size, file: f,
    });
  });
  input.value = '';
  renderFileList();
});
$('btnHelp').addEventListener('click', () => {
  alert('使用说明\n\n1. 点击底部「＋ 生成试卷」，可先点「填入示例试卷」快速体验；选择年级、科目、考试类型，填写标题。\n2. 可先在「免费真题来源」里打开官方平台或用搜索模板找题；有公开网页链接时，也可在「从公开网页导入」粘贴网址抓取正文（仅限无需登录的公开页面，失败可手动复制）；还能导入 TXT/MD 文件。\n3. 用快捷模板或方括号标题分区：[听力原文] [阅读理解] [参考答案] [解析] 等；答案行会自动标红。\n4. 导出时可选「学生刷题版」，自动隐藏参考答案与解析分区。\n5. 可上传 PDF / 图片 / 听力音频等附件，保存在本机浏览器；听力音频在预览页可直接在线播放，也可下载，音频需自行合法取得。\n6. 列表支持搜索、科目筛选、复制试卷；点卡片「速刷」或顶部「⚡小题速刷」可逐题练习、自动收录错题。\n7. 语数英物化生六科都有整卷结构示例，可替换为你合法获取的真题；未保存内容刷新前会提醒。\n\n说明：本应用在本机浏览器保存记录与附件；不抓取需要登录、付费或受版权保护的真题与听力音频。');
});

/* ---------- v3.3 免费真题来源与检索 ---------- */
const FREE_SOURCES = [
  { name: '国家中小学智慧教育平台', desc: '教育部官方免费平台，含课程教学、习题库与组卷，部分题目和答案文档可下载（部分功能需登录）。', url: 'https://basic.smartedu.cn' },
  { name: '国家智慧教育公共服务平台', desc: '国家智慧教育官方总入口，可进入基础教育等板块。', url: 'https://www.smartedu.cn' },
  { name: '中国教育考试网', desc: '教育部考试中心官网，提供高考等考试的官方信息、政策与成绩查询入口。', url: 'https://www.neea.edu.cn' },
];
function renderSources() {
  const box = $('srcList');
  if (!box) return;
  box.innerHTML = FREE_SOURCES.map(s => `
    <div class="src-card">
      <div class="src-name">${escapeHtml(s.name)}</div>
      <div class="src-desc">${escapeHtml(s.desc)}</div>
      <a class="src-go" href="${s.url}" target="_blank" rel="noopener noreferrer">打开官网 ↗</a>
    </div>`).join('');
}
function buildSrcQuery() {
  const g = ($('grade') && $('grade').value) || '高中';
  const s = ($('subject') && $('subject').value) || '';
  const t = ($('examType') && $('examType').value) || '试卷';
  const extra = s === '英语' ? ' 听力原文 答案' : ' 答案';
  return `${g} ${s} ${t} 试卷${extra}`.replace(/\s+/g, ' ').trim();
}
function syncSrcPlaceholder() {
  const el = $('srcQuery');
  if (el) el.placeholder = '例如：' + buildSrcQuery();
}
function openSearch(base) {
  const el = $('srcQuery');
  const q = (el && el.value.trim()) || buildSrcQuery();
  if (!q) { toast('请先填写搜索词'); return; }
  window.open(base + encodeURIComponent(q), '_blank', 'noopener');
}
function copyQuery() {
  const el = $('srcQuery');
  const q = (el && el.value.trim()) || buildSrcQuery();
  const done = () => toast('搜索词已复制');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(q).then(done).catch(() => fallbackCopy(q, done));
  } else {
    fallbackCopy(q, done);
  }
}
function fallbackCopy(text, cb) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); cb(); } catch { toast('复制失败，请手动选择'); }
  document.body.removeChild(ta);
}
function initSources() {
  renderSources();
  syncSrcPlaceholder();
  ['grade', 'subject', 'examType'].forEach(id => {
    const node = $(id);
    if (node) node.addEventListener('change', syncSrcPlaceholder);
  });
  const gen = $('btnGenQuery'); if (gen) gen.addEventListener('click', () => { $('srcQuery').value = buildSrcQuery(); });
  const bd = $('btnBaidu'); if (bd) bd.addEventListener('click', () => openSearch('https://www.baidu.com/s?wd='));
  const bing = $('btnBing'); if (bing) bing.addEventListener('click', () => openSearch('https://www.bing.com/search?q='));
  const cp = $('btnCopyQuery'); if (cp) cp.addEventListener('click', copyQuery);
}
initSources();

renderList();

/* ================= v3.5 小题速刷 ================= */
const DRILL_WRONG_KEY = 'exam-builder-drill-wrong-v1';
const D = { qs: [], idx: 0, correct: 0, answered: false, sessionWrong: [], subject: '英语', grade: '高一', source: 'exam' };

function loadWrongBook() {
  try { return JSON.parse(localStorage.getItem(DRILL_WRONG_KEY)) || {}; }
  catch { return {}; }
}
function saveWrongBook(m) { localStorage.setItem(DRILL_WRONG_KEY, JSON.stringify(m)); }
function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) | 0; }
  return String(h);
}
function questionId(q) {
  return hashStr(`${q.subject}|${q.no}|${q.stem.join('')}`);
}

/* 把“题干 A.… B.… C.…”这类同行选项拆成多行 */
function expandInlineOptions(lines) {
  const out = [];
  lines.forEach(raw => {
    const line = raw.trim();
    const re = /([A-G])[\.．、\)]\s*/g, hits = [];
    let m;
    while ((m = re.exec(line))) hits.push({ key: m[1], start: m.index, contentStart: re.lastIndex });
    if (!hits.length) { out.push(raw); return; }
    const before = line.slice(0, hits[0].start).trim();
    const startsQuestion = before === '' || /^\d{1,3}[\.．、]/.test(before);
    const sequential = hits.length >= 2 && hits[0].key === 'A' && startsQuestion &&
      hits.every((h, i) => h.key === String.fromCharCode(65 + i));
    if (sequential) {
      const stem = line.slice(0, hits[0].start).trim();
      if (stem) out.push(stem);
      hits.forEach((h, i) => {
        const end = i + 1 < hits.length ? hits[i + 1].start : line.length;
        out.push(`${h.key}. ${line.slice(h.contentStart, end).trim()}`);
      });
    } else {
      out.push(raw);
    }
  });
  return out;
}

/* 从试卷正文解析小题（跳过答案/解析分区） */
function parseDrillQuestions(text, subject) {
  const sections = parseContent(text);
  const answerMap = {}, explMap = {};
  sections.forEach(sec => {
    if (!isAnswerHeading(sec.heading)) return;
    sec.lines.forEach(l => {
      const t = l.trim();
      const m = t.match(/^(\d{1,3})[\.．、]\s*(.+)$/);
      if (!m) return;
      const rest = m[2].trim();
      if (/^[A-Ga-g]$/.test(rest)) answerMap[m[1]] = rest.toUpperCase();
      else if (rest.length > 1) explMap[m[1]] = rest;
    });
  });
  const qs = [];
  sections.forEach(sec => {
    if (isAnswerHeading(sec.heading)) return;
    let cur = null;
    expandInlineOptions(sec.lines).forEach(raw => {
      const line = raw.trim();
      if (!line) return;
      const nm = line.match(/^(\d{1,3})[\.．、]\s*(.*)$/);
      if (nm && !isOptionLine(line)) {
        if (cur) qs.push(cur);
        cur = { no: nm[1], stem: [nm[2]], options: [], answer: answerMap[nm[1]] || '', expl: explMap[nm[1]] || '' };
      } else if (cur) {
        if (isOptionLine(line)) {
          const om = line.match(/^([A-G])[\.．、\)]\s*(.*)$/);
          if (om) cur.options.push({ key: om[1], text: om[2] });
          else cur.stem.push(line);
        } else {
          cur.stem.push(line);
        }
      }
    });
    if (cur) qs.push(cur);
  });
  qs.forEach(q => { q.subject = subject; q.id = questionId(q); });
  return qs.filter(q => q.stem.join('').replace(/[\s_\-（）()]/g, '').length > 0);
}

function refreshDrillExamSelect() {
  const sel = $('dExam');
  const list = loadExams().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  sel.innerHTML = list.length
    ? list.map(e => `<option value="${e.id}">${escapeHtml(e.title)}（${escapeHtml(e.subject)}）</option>`).join('')
    : '<option value="">（还没有保存的试卷，请用粘贴模式）</option>';
}
function refreshWrongInfo() {
  const book = loadWrongBook();
  const subj = $('dSubject').value;
  const total = Object.keys(book).length;
  const inSubj = Object.values(book).filter(q => q.subject === subj).length;
  $('dWrongInfo').textContent = total
    ? `错题本共 ${total} 题，其中当前科目（${subj}）${inSubj} 题。`
    : '错题本还是空的，答错的小题会自动收进来。';
}
function openDrill(examId) {
  showPage('drill');
  $('drillSetup').hidden = false;
  $('drillRun').hidden = true;
  $('drillResult').hidden = true;
  refreshDrillExamSelect();
  refreshWrongInfo();
  if (examId) {
    $('dSource').value = 'exam';
    toggleDrillSource();
    const exam = loadExams().find(e => e.id === examId);
    if (exam) {
      $('dExam').value = exam.id;
      $('dSubject').value = exam.subject || $('dSubject').value;
      $('dGrade').value = exam.grade || $('dGrade').value;
    }
  }
}
function toggleDrillSource() {
  const src = $('dSource').value;
  $('dExamWrap').hidden = src !== 'exam';
  $('dPasteWrap').hidden = src !== 'paste';
}

function startDrill(qs, subject, grade) {
  if (!qs || !qs.length) { toast('没有解析出可刷的小题，请检查题号格式或改用粘贴'); return; }
  D.qs = qs; D.idx = 0; D.correct = 0; D.answered = false; D.sessionWrong = [];
  D.subject = subject; D.grade = grade;
  $('drillSetup').hidden = true;
  $('drillResult').hidden = true;
  $('drillRun').hidden = false;
  renderQuestion();
}

function currentQ() { return D.qs[D.idx]; }

function renderQuestion() {
  const q = currentQ();
  D.answered = false;
  const total = D.qs.length;
  $('drillBar').style.width = `${(D.idx / total) * 100}%`;
  $('drillPos').textContent = `第 ${D.idx + 1} / ${total} 题`;
  $('drillScore').textContent = `已答对 ${D.correct} 题`;
  $('drillStem').textContent = `${q.no}. ${q.stem.join('\n')}`;
  const optsBox = $('drillOpts');
  optsBox.innerHTML = '';
  const ansBox = $('drillAns');
  ansBox.hidden = true;
  ansBox.textContent = '';

  const hasOpts = q.options.length > 0;
  const autoJudge = hasOpts && /^[A-G]$/.test(q.answer || '');
  $('btnDrillReveal').hidden = autoJudge;
  $('btnDrillRight').hidden = autoJudge;
  $('btnDrillWrong').hidden = autoJudge;
  $('btnDrillNext').textContent = D.idx === total - 1 ? '查看结果' : '下一题 →';

  if (hasOpts) {
    q.options.forEach(o => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'drill-opt';
      b.textContent = `${o.key}. ${o.text}`;
      b.addEventListener('click', () => judgeChoice(o.key, b));
      optsBox.appendChild(b);
    });
  }
}

function showAnswer(q) {
  const ansBox = $('drillAns');
  ansBox.hidden = false;
  ansBox.innerHTML = '';
  const line = document.createElement('div');
  line.innerHTML = `<strong style="color:#c0392b">参考答案：${escapeHtml(q.answer || '（无标准答案，可自行对照）')}</strong>`;
  ansBox.appendChild(line);
  if (q.expl) {
    const ex = document.createElement('div');
    ex.style.marginTop = '6px';
    ex.textContent = '解析：' + q.expl;
    ansBox.appendChild(ex);
  }
}

function markOptionColors(chosen) {
  const q = currentQ();
  $('drillOpts').querySelectorAll('.drill-opt').forEach(b => {
    b.classList.add('disabled');
    const key = b.textContent.trim().charAt(0);
    if (q.answer && key === q.answer) b.classList.add('correct');
    if (chosen && key === chosen && chosen !== q.answer) b.classList.add('wrong');
  });
}

function judgeChoice(chosen, btn) {
  if (D.answered) return;
  const q = currentQ();
  if (!/^[A-G]$/.test(q.answer || '')) {
    /* 无答案或多选：仅记录选择，交给“答对/答错”自评，避免误判 */
    btn.style.borderColor = 'var(--primary)';
    btn.style.background = '#eef4ff';
    return;
  }
  D.answered = true;
  markOptionColors(chosen);
  showAnswer(q);
  recordResult(q, chosen === q.answer, chosen);
}

function manualJudge(right) {
  if (D.answered) return;
  const q = currentQ();
  D.answered = true;
  showAnswer(q);
  recordResult(q, right, null);
}

function recordResult(q, right, chosen) {
  const book = loadWrongBook();
  if (right === true) {
    D.correct++;
    delete book[q.id];
  } else if (right === false) {
    if (!D.sessionWrong.find(x => x.id === q.id)) D.sessionWrong.push(q);
    book[q.id] = { ...q, grade: D.grade, subject: D.subject, chosen: chosen || '' };
  }
  saveWrongBook(book);
  $('drillScore').textContent = `已答对 ${D.correct} 题`;
}

function nextQuestion() {
  if (D.idx < D.qs.length - 1) {
    D.idx++;
    renderQuestion();
  } else {
    finishDrill();
  }
}

function finishDrill() {
  $('drillRun').hidden = true;
  const total = D.qs.length;
  const wrongN = D.sessionWrong.length;
  $('drillResult').hidden = false;
  $('drillResultTitle').textContent = wrongN ? '本组完成，有错题待巩固' : '本组全部答对，很棒！';
  $('drillResultStats').textContent = `共 ${total} 题，答对 ${D.correct} 题，答错 ${wrongN} 题。`;
  const list = $('drillWrongList');
  list.innerHTML = D.sessionWrong.length
    ? D.sessionWrong.map(q => `
      <div class="drill-wrongitem">
        <div class="dw-stem">${escapeHtml(q.no + '. ' + q.stem.join('\n'))}</div>
        <div class="dw-ans">参考答案：${escapeHtml(q.answer || '见原卷')}</div>
      </div>`).join('')
    : '<p class="muted small">这一组没有错题。</p>';
  $('btnDrillWrongOnly').disabled = Object.keys(loadWrongBook()).length === 0;
}

function startFromSetup(onlyWrong) {
  const src = onlyWrong ? 'wrong' : $('dSource').value;
  const grade = $('dGrade').value;
  const subject = $('dSubject').value;
  let qs = [];
  if (src === 'wrong') {
    qs = Object.values(loadWrongBook()).filter(q => q.subject === subject);
    if (!qs.length) { toast('当前科目还没有错题'); return; }
  } else if (src === 'paste') {
    qs = parseDrillQuestions($('dText').value, subject);
  } else {
    const id = $('dExam').value;
    const exam = loadExams().find(e => e.id === id);
    if (!exam) { toast('请先保存试卷，或改用粘贴模式'); return; }
    qs = parseDrillQuestions(exam.content, exam.subject);
  }
  startDrill(qs, subject, grade);
}

/* 速刷事件绑定 */
$('btnDrill').addEventListener('click', () => openDrill());
$('btnDrillBack').addEventListener('click', () => showPage('list'));
$('btnDrillQuit').addEventListener('click', () => openDrill());
$('dSource').addEventListener('change', toggleDrillSource);
$('dSubject').addEventListener('change', refreshWrongInfo);
$('btnDrillStart').addEventListener('click', () => startFromSetup(false));
$('btnDrillReveal').addEventListener('click', () => showAnswer(currentQ()));
$('btnDrillRight').addEventListener('click', () => manualJudge(true));
$('btnDrillWrong').addEventListener('click', () => manualJudge(false));
$('btnDrillNext').addEventListener('click', nextQuestion);
$('btnDrillRetry').addEventListener('click', () => openDrill());
$('btnDrillWrongOnly').addEventListener('click', () => startFromSetup(true));
