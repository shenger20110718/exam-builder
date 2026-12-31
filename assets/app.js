/* 试卷整理工坊 v3.7 —— 本地存储 + 六科 AI 原创整卷 + 六科空白可填模板 + 公开网页导入 + 附件 + 答案隐藏 + Word 导出 */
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

// 空白模板占位行：题号后只有【填写提示】、下划线、标点等，视为尚未填写，不计入题量 / 速刷
function isBlankPlaceholder(line) {
  const t = String(line || '').trim();
  if (!t) return true;
  const stripped = t
    .replace(/【[^】]*】|\[[^\]]*\]/g, '')
    .replace(/[\s\d\.\．、\)）\-—_（）()：:；;，,。、]/g, '');
  return stripped === '';
}

function updateQCount() {
  const text = $('content').value;
  const n = text.split(/\n/).filter(l => /^\d{1,3}[\.\．、]\s*\S/.test(l.trim()) && classifyLine(l) !== 'answer' && !isBlankPlaceholder(l)).length;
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
  grade: '高一', subject: '英语', examType: '期末',
  title: '高一英语原创练习卷（简易示例）',
  note: 'AI 原创示例 · 非真题',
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

/* 六科 AI 原创整卷（题目全部原创，非真题；由构建脚本从 exam-content/*.txt 注入） */
/* @@FULL_PACKS_START@@ */
const SUBJECT_PACKS = {
  语文: {
    title: "高一上学期语文原创练习卷（一）",
    note: "AI 原创模拟练习卷 · 非任何学校真题 · 仅供学习练习",
    content: `[现代文阅读Ⅰ]

非遗工坊的兴起，为县域城镇化提供了一种可观察的路径。与单纯建设商业街区不同，工坊把本地技艺、乡村空间和城市消费连接起来：手艺人在熟悉的村落或老街中生产，游客在体验中理解工序，线上订单则把产品送往更远的市场。于是，城镇化不再只是人口向高楼和工业园区聚集，也可以表现为传统手艺在新的生活方式中继续生长。

不过，非遗工坊并非天然具有可持续性。一些地方把“规模化”简单理解为扩大厂房、增加产量，结果是工序被压缩、纹样被复制，产品看似丰富，却失去了原有的材料质感和手工温度。另一些工坊只重视短期流量，直播热度一过，订单便迅速回落。真正的生产性保护，应当把技艺传承、就业增收和市场需求放在同一套机制中考虑：既保留关键工序和传承人经验，也通过设计转化、品牌运营和稳定渠道，让产品拥有持续被购买的理由。

非遗工坊还能重塑县域的公共生活。学徒在学习技艺时获得劳动技能，返乡青年在工坊中找到就近就业的岗位，老人的经验也因教学和展示重新获得尊重。工坊因此不只是生产商品的场所，也是知识传递、邻里协作和地方认同的空间。当技艺与本地物产、节庆、饮食和旅行路线结合，县域便可能形成难以被简单复制的文化标识。

当然，强调文化特色并不意味着拒绝标准化。质量检测、包装规范、合同管理和售后服务，都是工坊走向正规市场的必要条件。关键在于，标准化应服务于品质稳定，而不是把所有独特表达磨成同一副面孔。如何在保护核心技艺与适应现代市场之间保持平衡，仍是各地非遗工坊需要持续探索的课题。

1. 下列关于原文内容的理解，正确的一项是

A. 非遗工坊只要扩大厂房、增加产量，就能实现可持续发展。
B. 非遗工坊可以把本地技艺、乡村空间与城市消费连接起来，为县域城镇化提供路径。
C. 标准化生产会必然消除传统技艺的独特性，因此不应推行质量检测和包装规范。
D. 直播流量决定非遗工坊的长期竞争力，热度越高，订单越稳定。

2. 根据原文，下列说法不正确的一项是

A. 非遗工坊的生产性保护需要兼顾技艺传承、就业增收与市场需求。
B. 学徒、返乡青年和老年传承人都可能在工坊中获得各自的价值。
C. 非遗工坊若与本地物产、节庆和旅行路线结合，可能形成地方文化标识。
D. 非遗工坊的主要问题是产品种类太少，应优先增加纹样和款式的数量。

3. 非遗工坊应如何避免“同质化”和“短期流量依赖”？请结合文本简要概括。

[现代文阅读Ⅱ]

梅雨刚过，巷口的梧桐叶被洗得发亮。老周把修伞铺的木门卸下半扇，门楣上那只铜铃便轻轻响。铺子里堆满旧伞骨、布条、线轴和一只只待修的伞，空气里有桐油和旧木头的气味。

林晚第一次来，是为了修一把祖母留下的蓝布伞。伞面破了两个小口，伞骨也有些歪。她把伞放在柜台上，语气里带着歉意，好像怕这把旧伞不值得修。老周没有立刻报价，只把伞撑开，对着光看了很久，又用手指轻轻试了试伞骨。他说：“伞骨还能扶，布也能补。旧东西不是不能用，是还没人愿意慢慢等它。”

接下来的几天，林晚常看见老周坐在窗边，把断骨一根根接上，再用细铜线缠牢。他补伞面时不用整块新布遮盖，而是把破损处剪成整齐的小菱形，在旁边绣上一枚浅淡的云纹。林晚问他为什么要多做这一步，他说：“补过的地方要让人看见，却不能让人觉得是伤疤。人用伞时，记得的是挡过的雨，不是补丁。”

取伞那天，林晚发现那枚云纹正好落在伞面最显眼的位置，像一小片停住的云。她付钱，老周却只收了材料和工时的成本。他说：“能把旧物修好，它就还能陪人走一段路。钱要赚，但不能让急着用伞的人被价格挡住。”

后来，林晚把这把伞带到外地。每遇雨天，她撑开它，总会想起巷口的铜铃声。她也开始学着修补自己的东西：松动的纽扣重新缝紧，掉落的书脊用布条粘好；遇到不顺心的事，便像老周整理伞骨那样，把纷乱的思绪一点点理顺。那些曾经被匆忙丢掉的小物件，重新有了被珍惜的机会；她心里的褶皱，也在耐心整理中慢慢舒展。

一年后，林晚回故乡，再去看那间铺子。老周的头发更白了，却仍坐在窗边。门口多了一块小木牌，上面写着：“修伞，也修愿意继续走下去的心。”林晚站在雨里，忽然明白，老周修补的不只是一把伞，还有人与旧物之间那份舍不得的情意。

4. 下列对文本相关内容和艺术特色的分析鉴赏，正确的一项是

A. 小说以梅雨过后的巷口开篇，营造出清新湿润的氛围，也为下文修伞的故事提供了自然背景。
B. 老周只收成本，说明他不懂经营，也暗示修伞铺已经难以维持。
C. 林晚“带着歉意”，是因为她认为祖母的旧伞毫无价值，怕老周拒绝修理。
D. 结尾木牌上的文字直白说教，削弱了小说的含蓄意味，是明显的败笔。

5. 下列对小说相关内容的理解，不正确的一项是

A. 老周修伞时先检查伞骨和伞面，体现出他对手艺的认真与尊重。
B. 云纹补丁既遮掩破损，也使旧伞获得新的审美意味。
C. 林晚后来学着修补旧物，说明她已完整继承修伞手艺，最终成为专业修伞人。
D. 小说通过一把旧伞的修复，把日常劳动与情感珍惜联系起来，主题温暖而积极。

6. 小说反复写到“铜铃”，有什么作用？请简要分析。

[古代诗文阅读]

韩讷，字敏叔，清河人也。少孤，好学，家贫，然未尝废书。尝夜读，邻舍火起，烟焰及户，讷犹执卷不辍。或趣之去，讷曰：“书在，吾可无患；若弃书而走，虽免火，心已乱矣。”乡人皆笑其迂。及长，举孝廉，除临汾丞。岁饥，民多流亡，讷不待上报，发常平仓粟以赈之。或惧其擅发，讷曰：“民困而待报，是犹救焚而待议也。吾宁受谴，不忍见民填沟壑。”乃躬行村落，察其疾苦，缓其租赋，民稍归。民有老幼疾困者，遣医视之，给药饵，多所全活，乡里称之。又劝农桑，修陂塘，教民莳麦种蔬，荒田渐辟。县有争田者，累年不决，讷召父老谕以礼让，不复苛责，争者皆愧而退。乃立学舍，延师授业，乡里子弟始知向学。有司或劾其擅发仓粟，郡守察其为民，事得寝。有盗夜入其舍，取钱数千。讷知之，不追，曰：“彼饥寒耳，吾俸尚可给。”盗闻而愧，夜还其钱，自是县中盗窃渐少。后迁郡守，卒于官。民闻其卒，皆巷哭，为立祠。

7. 下列对句中词语的解释，不正确的一项是

A. 或趣之去　　趣：催促。
B. 发常平仓粟以赈之　　发：打开、发放。
C. 缓其租赋　　缓：延缓、放宽。
D. 卒于官　　卒：士兵。

8. 下列对原文有关内容的概括和分析，正确的一项是

A. 韩讷年少时不顾火灾继续读书，说明他迂腐顽固，不懂得保全性命。
B. 韩讷擅自开仓放粮，是为了迎合上级、博取升迁，并非真正体恤百姓。
C. 韩讷面对饥民流亡，先救济再承担责任，并亲自巡访、放宽租赋，体现勤政爱民。
D. 盗贼归还钱财，是因为害怕官府追捕，并非受到韩讷的感化。

9. 把文中画横线的句子“民困而待报，是犹救焚而待议也。吾宁受谴，不忍见民填沟壑”翻译成现代汉语。

阅读下面这首唐诗，完成10～11题。

登高
杜甫

风急天高猿啸哀，渚清沙白鸟飞回。
无边落木萧萧下，不尽长江滚滚来。
万里悲秋常作客，百年多病独登台。
艰难苦恨繁霜鬓，潦倒新停浊酒杯。

10. 下列对这首诗的理解和赏析，不正确的一项是

A. 首联选取风、天、猿、渚、沙、鸟等意象，描绘出萧瑟凄凉的秋江图景。
B. 颔联“无边”“不尽”使落叶与长江的意象更显开阔，也暗含时光流逝、人生短促之感。
C. 颈联“万里”“百年”分别从空间和时间着笔，把漂泊之愁与衰老多病之叹结合起来。
D. 尾联写诗人因饮酒过量而停饮，表现出他对酒的厌恶和对闲适生活的向往。

11. 尾联蕴含了诗人哪些情感？请简要分析。

12. 名篇名句默写。

（1）《沁园春·长沙》中，描绘湘江秋景，远近结合、动静相生的句子是：“______，______；______，______。”

（2）《劝学》中，以行路设喻，说明积累重要性的句子是：“______，______；______，______。”

（3）《赤壁赋》中，以蜉蝣、沧海一粟为喻，感慨人生短暂、个体渺小的句子是：“______，______。______，______。”

[语言文字运用]

城市书房里，书页翻动的声音很轻，却能让匆忙的脚步慢下来。通过读书会、朗读会和手工课堂，使陌生人之间形成共享知识的邻里关系。书房不只提供书籍，还让阅读从个人享受延伸为邻里交往。有人在这里补齐白天工作的遗憾，有人在亲子共读中学会倾听。阅读因此不再是孤立的嗜好，而成为一种可以被共同参与的生活方式。

13. 下列句子中的成语使用恰当的一项是

A. 城市书房的活动丰富多彩，读者可以各取所需，尽享天伦之乐。
B. 书页翻动的声音虽轻，却能让匆忙的脚步慢下来，可谓润物无声。
C. 读书会现场，大家沸反盈天，都沉浸在安静阅读的氛围中。
D. 面对读者的提问，管理员首当其冲，耐心回答每一个问题。

14. 文中画横线的句子“通过读书会、朗读会和手工课堂，使陌生人之间形成共享知识的邻里关系”有语病，下列修改最恰当的一项是

A. 读书会、朗读会和手工课堂，使陌生人之间形成共享知识的邻里关系。
B. 通过读书会、朗读会和手工课堂，使陌生人之间形成共享知识的邻里关系。
C. 通过读书会、朗读会和手工课堂，让陌生人之间形成共享知识的邻里关系。
D. 读书会、朗读会和手工课堂，把陌生人之间连接成共享知识的邻里关系。

校园里的节气文化角，用一块小黑板记录物候变化。立春时画新芽，清明时贴柳叶，冬至时写一句“天时人事日相催”。______。这些活动不追求热闹，而是让学生在观察、记录和讨论中，感受时间与自然的联系。

15. 下列对文段中引号作用的判断，正确的一项是

A. 表示直接引用的完整诗句，句末标点应放在引号内。
B. 表示特殊含义，强调节气变化的神秘。
C. 表示直接引用，引号内是诗句的一部分，句末句号放在引号外。
D. 表示讽刺否定，批评学生不应该引用古诗。

16. 请在文中横线处补写恰当的语句，使整段文字语意完整连贯，内容贴切，逻辑严密。

17. 请概括这段文字的主要内容，不超过30个字。

[写作]

18. 阅读下面的材料，根据要求写作。

一位修理旧钟表的匠人说：“钟表的价值，不只在走得快，更在让等待有了刻度。”也有人认为，在追求效率的时代，慢工容易被淘汰，只有加快节奏才能跟上变化。

以上材料引发了你怎样的联想和思考？请写一篇文章。要求：选准角度，确定立意，明确文体，自拟标题；不要套作，不得抄袭；不得泄露个人信息；不少于800字。

[参考答案]

1. B
2. D
3. ①保留关键工序、材料质感与传承人经验，避免简单复制和过度压缩手工环节。②加强设计转化、品牌运营和稳定渠道建设，使产品拥有持续的市场需求，不只依赖短期直播。③结合本地物产、节庆、饮食、旅游等资源，形成难以复制的地方特色。④以质量检测、包装规范、合同管理和售后服务等保障品质，同时不把独特表达磨成同一副面孔。

4. A
5. C
6. ①铜铃是修伞铺的标志性物件，反复出现使场景更真实，也串联起林晚两次到访的记忆。②门铃声烘托出铺子古朴、安静、温暖的氛围，暗示老周待客的温和。③结尾由铜铃声引出林晚对旧伞和老周的怀念，使情感表达更含蓄，深化“修补情意、珍惜旧物”的主题。

7. D
8. C
9. 百姓已经困苦，却还要等待批复，这就像救火时还在等待商议一样。我宁愿受到责备，也不忍心看着百姓饿死在沟壑之中。

10. D
11. ①“艰难苦恨”包含对国家动荡、身世飘零和壮志难酬的感慨。②“繁霜鬓”写诗人衰老多病、白发日多，凸显暮年潦倒。③“潦倒新停浊酒杯”写诗人本想借酒消愁，却因衰病而不能饮酒，将孤独愁苦推向更深，表现出忧国伤时、孤苦无依的沉郁之情。

12. （1）看万山红遍，层林尽染；漫江碧透，百舸争流。
（2）故不积跬步，无以至千里；不积小流，无以成江海。
（3）寄蜉蝣于天地，渺沧海之一粟。哀吾生之须臾，羡长江之无穷。

13. B
14. A
15. C
16. 示例：黑板上的内容随节气不断更新，也把课堂从书本延伸到日常观察。
17. 校园节气文化角以多样活动引导学生感受自然与时间。

18. 立意提示：
①快与慢并非简单对立。效率提升带来便利，而专注、耐心和匠心则守护品质与价值。②真正的进步不能只追求速度，关键处需要慢下来积累、沉淀和校准方向。③青年应把握时代节奏，既不盲目求快、浮躁速成，也不以“慢”为逃避行动的借口，而应在快节奏中保持定力。
写作提纲：
开头：由钟表匠人“让等待有了刻度”的话引入，提出快与慢应辩证统一的中心论点。
分论点一：快是时代发展的节奏，合理的效率能节省时间、促进协作和社会进步。
分论点二：慢是深度积累与品质打磨的必要条件，匠心、经验和情感都需要时间沉淀。
分论点三：快与慢应因事制宜，在行动上提高效率，在关键处保持耐心。
结尾：联系青年成长，说明既要积极行动、跟上时代，也要守住专注与从容，让人生的“刻度”更有分量。

[解析]

1. 解析：B项概括了非遗工坊连接技艺、空间与消费的作用，符合原文。A项把规模化产量当成可持续发展的充分条件，与原文“并非天然具有可持续性”不符；C项否定标准化的必要作用，与原文“标准化应服务于品质稳定”不符；D项夸大直播流量的作用，原文指出短期流量过后订单可能迅速回落。

2. 解析：D项“主要问题是产品种类太少”无中生有，原文说一些工坊产品看似丰富，却存在工序压缩、纹样复制和缺乏持续市场等问题。A、B、C三项均可在原文中找到依据。

3. 解析：答题时应分别从“避免同质化”和“避免短期流量依赖”两个角度提取信息。前者对应保留核心技艺、材料质感和地方特色，后者对应设计转化、品牌运营、稳定渠道和长期市场机制；标准化只用于保障品质，不能抹掉独特性。

4. 解析：A项对开篇氛围和作用的分析正确。B项错误，老周收成本体现其善良与对旧物的珍惜，不能据此推断铺子难以维持；C项错误，林晚的歉意源于担心旧伞不值得修，并非认为它毫无价值；D项错误，结尾木牌点明主旨，情感真挚，并非明显败笔。

5. 解析：C项“完整继承修伞手艺”“最终成为专业修伞人”属于过度推断。林晚只是从修伞中获得珍惜旧物、整理生活的启发，原文没有写她成为专业修伞人。A、B、D三项均符合小说内容。

6. 解析：铜铃属于反复出现的物象，可从情节串联、环境氛围和情感主旨三方面作答。它既是修伞铺的生活细节，也是林晚记忆的触发点；结尾由铃声收束全文，使老周的善意和小说的主题表达更加含蓄。

7. 解析：D项“卒于官”的“卒”是“死、去世”的意思，不是“士兵”。A、B、C三项解释均正确。

8. 解析：C项概括了韩讷开仓赈灾、承担责任、巡访民情和放宽租赋的行为，符合文意。A项把韩讷专心读书曲解为迂腐顽固；B项把赈灾义举曲解为迎合上级、博取升迁；D项把盗贼归还钱财归因于害怕追捕，与原文“闻而愧”的感化效果不符。

9. 解析：翻译时要落实“困”“待报”“是犹”“焚”“受谴”“填沟壑”等关键词。“是犹……也”为判断句式，应译为“这就像……一样”；“填沟壑”是委婉说法，指饿死在野外。

10. 解析：D项错误。尾联写诗人因衰老多病、停止饮酒，并非“饮酒过量”，也没有表现对酒的厌恶或对闲适生活的向往。诗人借不能饮酒，反衬愁绪无法排遣。A、B、C三项赏析均正确。

11. 解析：尾联应分层理解。“艰难苦恨”兼含家国之痛与个人身世之悲；“繁霜鬓”写衰老；“新停浊酒杯”以欲饮不能的细节强化愁苦。答题时要把“艰难”的时代内涵和“潦倒”的个人处境结合起来。

12. 解析：默写须注意“染、舸、跬、至、渺、粟、须臾、羡”等字的正确书写。第（1）句注意“万山红遍”“层林尽染”“百舸争流”的顺序；第（2）句“无以至千里”的“至”不要写成“致”；第（3）句“沧海之一粟”的“粟”不要写成“栗”。

13. 解析：B项“润物无声”形容声音轻柔、悄然产生影响，使用恰当。A项“天伦之乐”多用于家庭成员之间，不能用于陌生人之间；C项“沸反盈天”形容喧哗吵闹，与安静阅读的语境矛盾；D项“首当其冲”指最先受到攻击或遭到灾难，不能形容主动回答问题。

14. 解析：原句“通过……使……”导致主语残缺。A项直接以“读书会、朗读会和手工课堂”作主语，修改正确。B、C两项仍保留“通过……使/让……”的语病；D项“连接成邻里关系”搭配不当，且“把陌生人之间”语序不够顺畅。

15. 解析：文段引用的“天时人事日相催”是句子的一部分，引号标示直接引用，句末句号属于全句，应放在引号外。A项误以为是完整独立引用；B、D两项对引号作用的判断均不正确。

16. 解析：补写句应承接“小黑板记录物候变化”和具体节气活动，又能引出后文“这些活动”。填写内容应包含黑板随节气更新、活动连接书本与生活等意思，做到语意连贯、句式自然。

17. 解析：概括时应保留核心对象“校园节气文化角”、主要方式“观察、记录、讨论等活动”和目的“感受时间与自然的联系”，同时满足不超过30字的要求。

18. 解析：本题是材料作文，核心是辩证思考“快”与“慢”的关系。写作时不能只肯定一方，应结合时代效率、个人成长、工匠精神和情感价值展开，避免空泛议论。提纲可采用“提出论点—分析快的价值—阐述慢的意义—明确二者关系—联系青年实际”的结构。
`
  },
  数学: {
    title: "高一上学期数学原创练习卷（一）",
    note: "AI 原创模拟练习卷 · 非任何学校真题 · 仅供学习练习",
    content: `[单项选择题]

1. 已知集合 A={1,2,3,4,5}，B={x|x²-3x+2=0}，则 A∩B=（ ）
A. {1}
B. {1,2}
C. {1,2,3}
D. {2,3}

2. “x>2”是“x²>4”的（ ）
A. 充分不必要条件
B. 必要不充分条件
C. 充要条件
D. 既不充分也不必要条件

3. 不等式 x²-5x+6>0 的解集为（ ）
A. (2,3)
B. (-∞,2)∪(3,+∞)
C. [2,3]
D. (-∞,2]∪[3,+∞)

4. 函数 f(x)=√(x-1)+1/(x-3) 的定义域为（ ）
A. [1,+∞)
B. (1,3)∪(3,+∞)
C. [1,3)∪(3,+∞)
D. (3,+∞)

5. 下列函数中，既是奇函数又在 R 上单调递增的是（ ）
A. y=x²
B. y=x³
C. y=|x|
D. y=1/x

6. 已知 a=2^(1/2)，b=log₃2，c=(1/3)^(-1/2)，则 a,b,c 的大小关系为（ ）
A. a<b<c
B. b<a<c
C. b<c<a
D. c<a<b

7. sin(7π/6) 的值为（ ）
A. 1/2
B. -1/2
C. √3/2
D. -√3/2

8. 已知 f(x) 是定义在 R 上的偶函数，且 f(x) 在 [0,+∞) 上单调递减，则（ ）
A. f(-3)<f(1)
B. f(-3)>f(1)
C. f(-3)=f(1)
D. f(-3) 与 f(1) 的大小无法确定

[多项选择题]

本题为多项选择题，每小题给出的四个选项中，有多项符合题目要求。全部选对得满分，部分选对得部分分，有选错或不答的得 0 分。

9. 下列说法正确的是（ ）
A. 集合 {1,2,3} 的子集共有 8 个
B. “x=1”是“x²-3x+2=0”的充分不必要条件
C. 若 A∪B=A，则 B⊆A
D. 空集是任何集合的真子集

10. 已知 f(x) 是定义在 R 上的奇函数，且当 x≥0 时，f(x)=x²-2x，则下列结论正确的是（ ）
A. f(0)=0
B. f(-1)=1
C. f(x) 在 [0,+∞) 上单调递增
D. 不等式 f(x)>0 的解集为 (-2,0)∪(2,+∞)

11. 下列结论正确的是（ ）
A. 函数 y=2^x 的图象恒过点 (0,0)
B. log₃9=2
C. sin(3π/2)=-1
D. 若 a>b>0，则 log_(1/2)a<log_(1/2)b

[填空题]

12. 已知全集 U=R，集合 A={x|-1≤x<3}，B={x|x>2}，则 A∩(∁_U B)=______。

13. 已知函数 f(x)={x²+1，x≥0；2x，x<0}，则 f(f(-1))=______。

14. 计算：(1/4)^(-1/2)+log₂6-log₂(3/2)=______。

[解答题]

15. 已知集合 A={x|x²-3x-10≤0}，B={x|m+1≤x≤2m-1}。
（1）求集合 A；
（2）若 B⊆A，求实数 m 的取值范围。

16. 已知函数 f(x) 是定义在 R 上的奇函数，且当 x≥0 时，f(x)=x²+2x。
（1）求 f(-2) 的值，并求 x<0 时 f(x) 的解析式；
（2）用单调性的定义证明 f(x) 在 R 上单调递增；
（3）求 f(x) 在区间 [-1,2] 上的最大值与最小值。

17. （1）计算：2^(log₂3)+lg200-lg2；
（2）已知函数 f(x)=log₂(x+1)，求不等式 f(x)≥2 的解集；
（3）在（2）的条件下，若 f(a)=3，求实数 a 的值。

18. 已知 α 为第二象限角，且 sin α=(3)/(5)。
（1）求 cos α 与 tan α 的值；
（2）求函数 y=2sin(2x+π/6) 的最小正周期、最大值，以及取得最大值时 x 的集合；
（3）求函数 y=2sin(2x+π/6) 的单调递增区间。

19. 某文具店销售一种文具，每件进价为 30 元。市场调查发现：当每件售价为 x 元（30≤x≤60）时，每天可售出 (120-2x) 件。设每天销售该文具获得的利润为 L 元。
（1）求 L 关于 x 的函数关系式；
（2）当每件售价定为多少元时，每天获得的利润最大？最大利润是多少元？

[参考答案]

1. B
2. A
3. B
4. C
5. B
6. B
7. B
8. A
9. ABC
10. ABD
11. BCD
12. [-1,2]（即 {x|-1≤x≤2}）
13. -4
14. 4
15. （1）A=[-2,5]。（2）m 的取值范围是 (-∞,3]。
16. （1）f(-2)=-8；当 x<0 时，f(x)=-x²+2x。（2）f(x) 在 R 上单调递增。（3）最小值为 f(-1)=-3，最大值为 f(2)=8。
17. （1）5。（2）解集为 [3,+∞)。（3）a=7。
18. （1）cos α=-(4)/(5)，tan α=-(3)/(4)。（2）最小正周期 T=π，最大值为 2，取得最大值时 x 的集合为 {x|x=π/6+kπ，k∈Z}。（3）单调递增区间为 [kπ-π/3,kπ+π/6]，k∈Z。
19. （1）L=(x-30)(120-2x)=-2x²+180x-3600，30≤x≤60。（2）当售价定为 45 元/件时利润最大，最大利润为 450 元。

[解析]

1. 由 x²-3x+2=0 得 x=1 或 x=2，故 B={1,2}，A∩B={1,2}。
2. 由 x>2 可推出 x²>4；但 x²>4 时 x>2 或 x<-2，不能推出 x>2，故为充分不必要条件。
3. x²-5x+6=(x-2)(x-3)，方程两根为 2,3，二次函数开口向上，大于 0 取两根之外，即 x<2 或 x>3。
4. 需满足 x-1≥0 且 x-3≠0，即 x≥1 且 x≠3，故定义域为 [1,3)∪(3,+∞)。
5. y=x³ 是奇函数且在 R 上单调递增；y=x²、y=|x| 为偶函数；y=1/x 是奇函数，但在 R 上不单调，且定义域不含 0。
6. b=log₃2<log₃3=1；a=√2，故 1<a<2；c=(1/3)^(-1/2)=√3，且 √3>√2=a，所以 b<a<c。
7. sin(7π/6)=sin(π+π/6)=-sin(π/6)=-1/2。
8. 因为 f(x) 为偶函数，所以 f(-3)=f(3)；又 f 在 [0,+∞) 上递减且 3>1，故 f(3)<f(1)，即 f(-3)<f(1)。
9. A 正确，含 n 个元素的集合有 2ⁿ 个子集，2³=8；B 正确，x=1 时方程成立，而方程的根还可以是 x=2，故充分不必要；C 正确，A∪B=A 等价于 B⊆A；D 错误，空集是任何非空集合的真子集，不是自身的真子集。
10. A：奇函数在 x=0 有定义时 f(0)=0；B：f(1)=1-2=-1，故 f(-1)=-f(1)=1；C：x²-2x=(x-1)²-1 在 [0,1] 上递减、在 [1,+∞) 上递增，并非在 [0,+∞) 上递增；D：x≥0 时 x²-2x>0 得 x>2，x<0 时 f(x)=-x²-2x>0 得 -2<x<0，合并为 (-2,0)∪(2,+∞)。
11. A 错误，y=2^x 恒过点 (0,1)；B 正确，log₃9=2；C 正确，sin(3π/2)=-1；D 正确，底数 (1/2)∈(0,1)，对数函数递减，a>b>0 时 log_(1/2)a<log_(1/2)b。
12. ∁_U B={x|x≤2}，与 A=[-1,3) 取交集，得 [-1,2]。
13. 因 -1<0，f(-1)=2×(-1)=-2；又 -2<0，f(-2)=2×(-2)=-4，故 f(f(-1))=-4。
14. (1/4)^(-1/2)=4^(1/2)=2；log₂6-log₂(3/2)=log₂(6÷(3/2))=log₂4=2，故原式=2+2=4。
15. （1）x²-3x-10=(x-5)(x+2)≤0，解得 -2≤x≤5，故 A=[-2,5]。（2）当 m<2 时，m+1>2m-1，B=∅，满足 B⊆A；当 m≥2 时 B≠∅，由 B⊆A 得 m+1≥-2 且 2m-1≤5，解得 m≥-3 且 m≤3，结合 m≥2 得 2≤m≤3。合并两种情况，m≤3，即 m∈(-∞,3]。
16. （1）当 x<0 时，-x>0，f(-x)=(-x)²+2(-x)=x²-2x，由奇函数 f(x)=-f(-x)=-x²+2x；f(-2)=-(-2)²+2×(-2)=-8。（2）任取 x₁<x₂。当 0≤x₁<x₂ 时，f(x₂)-f(x₁)=(x₂-x₁)(x₁+x₂+2)>0；当 x₁<x₂<0 时，f(x₂)-f(x₁)=(x₂-x₁)(2-x₁-x₂)>0；当 x₁<0≤x₂ 时，f(x₂)≥0 而 f(x₁)<0，故 f(x₂)-f(x₁)>0。综上 f(x) 在 R 上单调递增。（3）f 在 [-1,2] 上递增，故最小值为 f(-1)=-1+2×(-1)=-3，最大值为 f(2)=4+4=8。
17. （1）2^(log₂3)=3，lg200-lg2=lg(200/2)=lg100=2，原式=3+2=5。（2）f(x) 的定义域为 x>-1；f(x)≥2 即 log₂(x+1)≥log₂4，由对数函数递增得 x+1≥4，故 x≥3，解集为 [3,+∞)。（3）f(a)=3 即 log₂(a+1)=3，所以 a+1=2³=8，a=7，且满足 a>-1。
18. （1）α 为第二象限角，cos α<0，cos α=-√(1-sin²α)=-√(1-9/25)=-(4)/(5)，tan α=sin α/cos α=(3/5)/(-4/5)=-(3)/(4)。（2）最小正周期 T=2π/2=π；当 2x+π/6=π/2+2kπ（k∈Z），即 x=π/6+kπ 时，sin 取最大值 1，函数最大值为 2。（3）令 -π/2+2kπ≤2x+π/6≤π/2+2kπ，各边减去 π/6 再除以 2，得 -π/3+kπ≤x≤π/6+kπ（k∈Z）。
19. （1）每件利润为 (x-30) 元，日销量为 (120-2x) 件，故 L=(x-30)(120-2x)=-2x²+180x-3600，其中 30≤x≤60。（2）该二次函数开口向下，对称轴为 x=-180/[2×(-2)]=45，且 45∈[30,60]，故当 x=45 时 L 取得最大值，Lmax=(45-30)(120-2×45)=15×30=450 元，此时日销量为 30 件。
`
  },
  英语: {
    title: "高一上学期英语原创练习卷（一）",
    note: "AI 原创模拟练习卷 · 非任何学校真题 · 仅供学习练习",
    content: `[听力]
本部分为原创听力文本，无音频。
1. W: Did you finish the science report last night?
M: I wrote most of it, but I still need to check the data.
What are the speakers mainly talking about?
A. A science report.
B. A chemistry experiment.
C. A weekend plan.
2. M: You look tired. Did you stay up late again?
W: No, I got up at five to catch the early bus.
Why does the woman look tired?
A. She stayed up late.
B. She got up early.
C. She missed the bus.
3. M: Would you like to join the reading club on Friday?
W: I would love to, but I have a piano lesson after school. Maybe next week.
What will the woman do on Friday?
A. Join the reading club.
B. Watch a piano show.
C. Have a piano lesson.
4. W: The notice said the art show was in Room 203, but I cannot find it.
M: It was moved to the school hall because more students wanted to visit it.
Where is the art show now?
A. In Room 203.
B. In the school hall.
C. In the library.
5. M: Hello, everyone. The school trip will start at eight at the east gate. Please bring a bottle of water and wear comfortable shoes. If it rains, we will visit the science museum instead. The bus will return at four thirty.
What should the students bring?
A. A bottle of water.
B. An umbrella.
C. A packed lunch.
[阅读理解]
阅读下列短文，从每题所给的 A、B、C、D 四个选项中选出最佳选项。
Passage 1
Last Monday, our school started a three-day Green Week. At first, many students thought it would be just another poster activity. However, when the class competition began, everyone found practical ways to protect the environment.
In the classroom, students collected used paper and turned it into notebooks. The Science Club set up a small recycling corner and showed how empty bottles could become flower pots. On the second day, the school kitchen invited a cook to explain food waste. Students learned that some vegetables were still safe to eat if stored properly.
The most popular event was the No-car Morning. On Wednesday, teachers and students walked or rode to school. The school gate was less crowded, and the air seemed fresher. Li Hua, a Grade 10 student, said, "I used to think one person could not make a difference. Now I know that small choices, repeated by many people, can change a lot."
After the event, many students said they had learned that environmental protection was not only about recycling. It also meant small daily choices, such as turning off lights and bringing cloth bags. The class competition helped students work together, and the winners said they would continue their experiments at home.
At the closing ceremony, the class that collected the most waste received a small tree. It will be planted near the playground. The organizers said Green Week would become a monthly event because environmental protection should not last only three days.
6. What did many students think Green Week would be at first?
A. It would last only three days.
B. It would be mainly poster activities.
C. It would be too difficult to join.
D. It would be held only for teachers.
7. What did the Science Club do during Green Week?
A. It sold new notebooks to students.
B. It cooked vegetables for the school kitchen.
C. It showed how to reuse empty bottles.
D. It planted a tree near the playground.
8. What can we learn from Li Hua's words?
A. Many small choices can create a big change.
B. Walking to school is the only way to reduce waste.
C. He wants to become a member of the Science Club.
D. One person can solve all environmental problems.
Passage 2
A new mobile app called Study Circle is becoming popular among Senior One students. It allows users to make study plans, share notes and join online discussion groups. Unlike many entertainment apps, it does not use short videos to keep users scrolling. Instead, it sends reminders only when a task is due.
The app's designer is a young teacher. He says the idea came from watching students copy homework without understanding it. "A plan is useless if it is too strict," he explained. "We let students set their own deadlines and adjust them when something unexpected happens."
Some parents worry that students may share too much personal information. The app therefore keeps profiles private by default and asks for permission before location is used. Teachers can see only class tasks, not students' private chats.
The app also gives users a weekly report, showing how many tasks they completed and where they spent most of their time. However, the designers say the report is not meant to shame anyone. Its purpose is to help students notice their habits and make a realistic plan. Many users report that breaking a large task into small steps makes it easier to start.
However, experts remind users that technology cannot replace self-discipline. A student who installs many apps but never opens the task list will still fall behind. The app is only a tool. The real progress comes from regular review and honest self-checking.
9. What can students do with Study Circle?
A. Make plans, share notes and discuss online.
B. Watch short videos all day.
C. Read other students' private chats.
D. Buy homework answers.
10. Why did the designer create the app?
A. To make students spend more time on phones.
B. To help students understand their homework better.
C. To control students' sleep time.
D. To provide more online games.
11. What does the word "adjust" probably mean?
A. Ignore.
B. Refuse.
C. Change.
D. Repeat.
Passage 3
Dear students,
The fifth Cultural Exchange Day will be held in the school hall on Saturday, January 10. This year, each class is asked to introduce one traditional festival from a different region. You may choose a short speech, a photo show, a song or a small performance. Each presentation should last no more than five minutes.
If your class would like to take part, please send a one-page introduction to the Student Union before Friday, January 2. The introduction should include the festival's time, customs and one reason why it is still meaningful today. Classes may also bring food that represents the festival, but all food must be homemade and clearly labeled with its ingredients.
During the event, visitors will vote for the most creative presentation. The results will be announced at four thirty in the afternoon. Please arrive twenty minutes early so that your class can prepare the stage. Microphones and a projector will be provided.
The Student Union will provide tables for food displays, but each class should prepare its own tablecloth and labels. Visitors are encouraged to ask questions politely and learn about the stories behind each festival. The event is not only a competition; it is also a chance for students from different classes to exchange ideas and build friendship.
If you have questions, contact the Student Union office during lunch break. We hope the day will help us understand different cultures and make new friends.
Yours,
Student Union
12. When must classes send their introductions?
A. Before January 10.
B. Before January 2.
C. Before January 20.
D. Before Saturday morning.
13. What is required for the food brought to the event?
A. It must be homemade and clearly labeled.
B. It must be bought from a restaurant.
C. It must contain no vegetables.
D. It must be served only to teachers.
14. What is the main purpose of the notice?
A. To introduce a popular traditional festival.
B. To explain the arrangements for Cultural Exchange Day.
C. To invite students to join a cooking competition.
D. To report the results of a photo show.
[七选五]
阅读下面短文，从短文后的选项中选出可以填入空白处的最佳选项。选项中有两项为多余选项。
Starting a reading habit is not as difficult as it seems.
15. __ For example, if you enjoy stories, begin with short novels rather than thick textbooks.
16. __ Even fifteen minutes a day can add up to several books in a year.
17. __ When you read, write down questions or surprising facts. This keeps your mind active and helps you remember more.
18. __ Reading should feel like a reward, not a punishment.
19. __ Talking about a book can make the experience more enjoyable and encourage you to read more.
A. Choose books that match your interests.
B. You can discuss it with friends or join a reading club.
C. A good reading habit requires several hours every day.
D. Try reading at the same time each day, such as before bed.
E. If a book does not interest you, it is okay to put it aside.
F. Taking notes is another useful method.
G. Always choose the longest book in the library.
[完形填空]
阅读下面短文，从每题所给的 A、B、C、D 四个选项中选出可以填入空白处的最佳选项。
20. Last winter, our class visited a community center. I was __ because I thought such activities would be boring.
A. excited
B. bored
C. frightened
D. surprised
21. Then I met Grandma Li, who was teaching several children to make paper flowers. The table was covered with colored paper and small scissors. My hands were __, but she smiled and showed me again.
A. dirty
B. cold
C. shaky
D. busy
22. When the flower was finished, she said, "You have a __ for this." Her voice was soft, and the other children stopped talking to listen. I felt proud and decided to stay.
A. gift
B. reason
C. problem
D. language
23. During the next hour, I helped children cut paper and answer their __. Some were about the folds, and others were about the colors.
A. letters
B. questions
C. speeches
D. orders
24. One little girl was afraid that her flower would look __, so I told her that every flower could be different. I remembered my own first paper flower, which had looked crooked too.
A. ugly
B. colorful
C. complete
D. familiar
25. When the activity ended, Grandma Li gave me a small paper flower and thanked me for my __. She said the flower was small, but it carried the warm feeling of trying.
A. help
B. money
C. trouble
D. homework
26. I realized that helping others did not make me lose time. Instead, it made me feel __, and the cold afternoon seemed less cold.
A. tired
B. lonely
C. angry
D. warm
27. On the way home, I thought about my old idea that volunteer work was a __ task. I had imagined it as a tiring duty that wasted my time.
A. waste
B. pleasure
C. success
D. secret
28. Now I know that a small act of __ can bring warmth to both the giver and the receiver, and it can make an ordinary day meaningful.
A. sadness
B. kindness
C. business
D. illness
29. Next month, the center will hold another paper-flower class. I hope I can __ more such activities in the future.
A. avoid
B. forget
C. join
D. refuse
[语法填空]
阅读下面短文，在空白处填入 1 个适当的单词或括号内单词的正确形式。
Last Friday, our school held its autumn sports meeting. The weather was sunny, and the playground was filled with cheers and colorful flags. Many parents and teachers watched from the side.
30. The 800-meter race __ (win) by Li Ming from Class 3, and all the students cheered loudly.
31. Before the race, he __ (train) for two months, so he was well prepared and confident.
32. Four runners __ (choose) to represent our class.
33. I was lucky __ (be) one of them.
34. When the baton was passed to me, I could hear shouts __ my classmates, so I tried my best to run faster. My face turned red, but I kept going until I crossed the finish line.
35. Although our class only got second place, nobody felt disappointed because we had done __ (we) best. They said the relay had taught them how to trust one another.
36. The sports meeting also taught me __ important lesson: success is not only about winning.
37. It is also about __ (work) together as a team.
38. __ made me happiest was the smiles on my friends' faces.
39. I think the spirit __ helped us keep going is worth remembering, and I am looking forward to more school events. It was a day filled with effort, friendship and laughter.
[书面表达]
40. 假设你是李华。你的学校将于本周五下午举办英语演讲比赛，请你给英国朋友 Peter 写一封邮件，邀请他到场观看并给出建议。内容须包括：
（1）比赛的时间和地点；
（2）比赛主题与每位选手的演讲时长；
（3）邀请 Peter 观看，并请他就语音和肢体语言提出建议。
注意：
（1）词数 80 左右（邮件开头和结尾已为你写好，不计入总词数）；
（2）可适当增加细节，以使行文连贯；
（3）邮件中不得出现真实的人名、校名等相关信息。
Dear Peter,
Yours,
Li Hua
[参考答案]
1. A
2. B
3. C
4. B
5. A
6. B
7. C
8. A
9. A
10. B
11. C
12. B
13. A
14. B
15. A
16. D
17. F
18. E
19. B
20. B
21. C
22. A
23. B
24. A
25. A
26. D
27. A
28. B
29. C
30. was won
31. had trained
32. were chosen
33. to be
34. from
35. our
36. an
37. working
38. What
39. that/which
40. 参考范文：
Dear Peter,
How is everything going? Our school will hold an English speech contest in the school hall at 3 p.m. this Friday. The topic is My Dream Job, and each speaker will have five minutes. Many classmates will attend, and I would like to invite you to watch it. After the contest, I hope you can give me some advice on pronunciation and body language. If you can come, please let me know before Thursday.
Yours,
Li Hua
要点说明：邮件包含比赛时间、地点、主题、时长和邀请建议；开头与结尾完整，语气自然，词数约 80 词。
[解析]
1. 听力文本提到 speakers 正在讨论 science report，故选 A。
2. 女士说自己五点起床赶早班车，因此看起来累，故选 B。
3. 女士周五放学后有钢琴课，不能参加阅读俱乐部，故选 C。
4. 通知中的艺术展已从 Room 203 移到 school hall，故选 B。
5. 独白明确要求学生带一瓶水，故选 A。
6. 由第一段 "many students thought it would be just another poster activity" 可知，学生起初认为活动主要是海报宣传，故选 B。
7. 由第二段 "The Science Club... showed how empty bottles could become flower pots" 可知，科学俱乐部展示了空瓶再利用，故选 C。
8. 李华认为一个人的小选择被很多人重复后能带来巨大改变，故选 A。
9. 由第二段第一句可知，Study Circle 可用于制定计划、分享笔记和在线讨论，故选 A。
10. 设计师说灵感来自看到学生不理解内容却抄作业，因此应用旨在帮助学生更好理解作业，故选 B。
11. 前文说计划不能太严格，后文说学生可以自己设定截止日期并在意外发生时调整，adjust 在此意为“调整、改变”，故选 C。
12. 通知要求在 January 2 前把一页介绍发给学生会，故选 B。
13. 通知要求自带食物必须是 homemade 且清楚标注配料，故选 A。
14. 全文是学生会发布的文化交流日安排通知，主要目的是说明活动安排，故选 B。
15. 前文说养成阅读习惯并不难，后文举例从感兴趣的短篇开始，A 项“选择符合兴趣的书”承上启下。
16. 本段讲固定阅读时间，D 项“每天在同一时间阅读，例如睡前”符合段落主旨。
17. 本段讲阅读时记笔记、记录问题和有趣事实，F 项“记笔记是另一个有用方法”概括全段。
18. 前文说不必强迫自己读完无聊的书，E 项“如果一本书不吸引你，把它放在一边也可以”衔接自然。
19. 本段讲分享阅读，B 项“可以和朋友讨论或加入读书俱乐部”符合语境。
20. 由后文 thought activities would be boring 可知，作者最初感到无聊，选 B。
21. 作者初次叠纸花时有些紧张，手在发抖，shaky 符合语境，选 C。
22. 祖母夸奖作者有这方面的天赋，have a gift for 意为“在……方面有天赋”，选 A。
23. 作者帮助孩子们剪纸并回答他们的问题，questions 符合上下文，选 B。
24. 小女孩担心自己的花看起来丑，ugly 与 afraid 及后文“每朵花可以不同”呼应，选 A。
25. 祖母把纸花送给作者，感谢他的帮助，for your help 符合语境，选 A。
26. 作者意识到帮助别人不会浪费时间，反而让人感到温暖，选 D。
27. 作者过去认为志愿工作是浪费时间的任务，waste 与后文“建立联系的机会”形成对比，选 A。
28. 小小的善举能给给予者和接受者带来温暖，kindness 符合主旨，选 B。
29. 作者希望将来参加更多这样的活动，join 符合语境，选 C。
30. race 与 win 是被动关系，且时间为 Last Friday，用一般过去时被动语态 was won。
31. train 的动作发生在过去的比赛之前，即“过去的过去”，用过去完成时 had trained。
32. runners 与 choose 是被动关系，且事情发生在过去，用一般过去时被动语态 were chosen。
33. be lucky to do sth. 意为“有幸做某事”，用不定式 to be。
34. shouts from sb. 表示“来自某人的呼喊”，故填介词 from。
35. 修饰名词 best 时应用形容词性物主代词，we 的形容词性物主代词为 our。
36. important 以元音音素开头，且 lesson 为单数可数名词，故填不定冠词 an。
37. 介词 about 后接动名词，work 的动名词形式为 working。
38. 所填词引导主语从句并在从句中作主语，意为“使我最开心的是……”，故填 What。
39. 先行词 spirit 为事物，关系词在定语从句中作主语，故填 that 或 which。
40. 评分要点：内容完整，覆盖时间、地点、主题、时长及邀请建议；邮件格式正确，时态和人称准确；语言连贯，约 80 词；可使用 invite sb. to do sth.、give advice on、look forward to 等表达。
`
  },
  物理: {
    title: "高一上学期物理原创练习卷（一）",
    note: "AI 原创模拟练习卷 · 非任何学校真题 · 仅供学习练习",
    content: `[单项选择题]

1. 下列关于质点、位移和路程的说法，正确的是
A. 研究地球自转时，可以把地球看成质点
B. 位移是矢量，位移的大小一定等于路程
C. 物体沿圆周运动一周，其位移为零而路程不为零
D. 路程是矢量，位移是标量

2. 关于速度和加速度，下列说法正确的是
A. 物体速度变化量越大，加速度一定越大
B. 物体速度越大，加速度一定越大
C. 加速度方向与速度方向相同时，物体的速度一定增大
D. 加速度为负值时，物体的速度一定减小

3. 某物体做匀变速直线运动，t=0时速度为2 m/s，4 s末速度为10 m/s。下列判断正确的是
A. 加速度为2 m/s²，4 s内位移为24 m
B. 加速度为2 m/s²，4 s内位移为20 m
C. 加速度为3 m/s²，4 s内位移为24 m
D. 加速度为3 m/s²，4 s内位移为20 m

4. 汽车以20 m/s的速度在平直公路上匀速行驶，刹车后做匀减速直线运动，加速度大小为5 m/s²。汽车开始刹车后3 s内的位移为
A. 37.5 m
B. 40 m
C. 30 m
D. 22.5 m

5. 水平地面上的物体受到一个与水平方向成θ角斜向上的拉力F，物体保持静止。下列说法正确的是
A. 物体受到重力、拉力、支持力和摩擦力共四个力作用
B. 地面对物体的支持力大小等于物体的重力
C. 物体所受摩擦力方向与拉力水平分量的方向相同
D. 拉力F增大时，地面对物体的支持力随之增大

6. 质量为2 kg的物体放在水平桌面上，在10 N水平推力作用下恰好做匀速直线运动，g取10 m/s²。物体与桌面间的动摩擦因数为
A. 0.25
B. 0.50
C. 1.00
D. 2.00

7. 用细线将质量为m的小球A悬挂在天花板上，A的下方用轻质弹簧连接质量也为m的物块B，系统处于静止状态。剪断细线的瞬间，下列说法正确的是
A. A、B的加速度均为g，方向均竖直向下
B. A的加速度为2g、方向竖直向下，B的加速度为零
C. A的加速度为2g、方向竖直向下，B的加速度为g、方向竖直向下
D. A的加速度为g、方向竖直向下，B的加速度为g、方向竖直向上

[多项选择题]

多项选择题（8-10题）：每小题有多个选项符合题意，全部选对得满分，选对但不全得部分分，有错选或不选不得分。

8. 物体做匀加速直线运动，初速度v₀=4 m/s，加速度a=2 m/s²。下列说法正确的是
A. 第2 s末的速度为8 m/s
B. 前2 s内的位移为12 m
C. 第2 s内的位移为6 m
D. 前2 s内的平均速度为6 m/s

9. 两个共点力F₁=3 N、F₂=4 N同时作用于同一物体，下列说法正确的是
A. 两力方向相同时，合力大小为7 N
B. 两力方向垂直时，合力大小为5 N
C. 两力方向相反时，合力大小为1 N，方向与较大的力相同
D. 无论两力夹角多大，合力大小都可能为8 N

10. 人站在电梯内的体重计上，随电梯一起运动。下列说法正确的是
A. 电梯向上加速时，体重计的示数大于人的重力
B. 电梯向下加速时，体重计的示数小于人的重力
C. 电梯匀速上升时，体重计的示数等于人的重力
D. 电梯向下减速时，人处于失重状态

[实验题]

11. 某同学用图示装置“探究加速度与力、质量的关系”：打点计时器固定在长木板一端，小车由细线绕过定滑轮与钩码相连，纸带穿过打点计时器并与小车相连。

（1）实验中测量小车质量所用的仪器是____；若使用电磁打点计时器，它应接约____V的低压交流电源；电源频率为50 Hz时，纸带上相邻两点的时间间隔为____s。

（2）实验中每5个点取一个计数点，相邻计数点间的时间间隔T=0.10 s。测得相邻计数点间的距离依次为x₁=2.00 cm、x₂=3.00 cm、x₃=4.00 cm、x₄=5.00 cm、x₅=6.00 cm。则计数点3对应的小车速度v₃=____m/s；用逐差法求得小车的加速度a=____m/s²。

（3）保持小车质量不变，改变钩码质量，作出a-F图象。若图线在F轴正半轴上有截距，其原因是____；若F较大时图线明显向F轴弯曲，其原因是____。

[计算题]

12. 在平直公路上，甲车以v₁=10 m/s的速度匀速行驶。甲车经过某一路标时，乙车恰好从该路标处由静止开始沿同一方向做匀加速直线运动，加速度a=2 m/s²。求：

（1）乙车追上甲车所需的时间，以及追上时乙车的速度；

（2）追上之前两车间的最大距离。

13. 质量m=2 kg的物块放在倾角θ=37°的固定斜面上，物块与斜面间的最大静摩擦力等于滑动摩擦力，动摩擦因数μ=0.5。取sin37°=0.6，cos37°=0.8，g=10 m/s²。现用沿斜面向上的恒力F推物块。求：

（1）使物块保持静止时F的取值范围；

（2）当F=15 N时，物块所受摩擦力的大小和方向。

14. 光滑水平面上有质量M=4 kg的木块A和质量m=2 kg的木块B，二者用轻绳相连，绳始终保持水平，在A上施加水平恒力F=12 N，使二者一起运动。求：

（1）F水平向右时，系统的加速度大小和绳的拉力大小；

（2）若F改为与水平方向成37°角斜向上拉A（F的大小仍为12 N），系统的加速度大小和绳的拉力大小。

[参考答案]

1. C
2. C
3. A
4. A
5. A
6. B
7. B
8. ABD
9. ABC
10. ABC
11. （1）天平；8（约8 V）；0.02 （2）0.45 m/s；1.00 m/s² （3）没有平衡摩擦力（或平衡摩擦力不足）；钩码质量没有远小于小车质量（或未满足m≪M的条件）
12. （1）t=10 s，v乙=20 m/s （2）Δxmax=25 m
13. （1）4 N≤F≤20 N （2）f=3 N，方向沿斜面向下
14. （1）a=2 m/s²，T=4 N （2）a=1.6 m/s²，T=3.2 N

[解析]

1. 研究地球自转时地球的大小和形状不能忽略，不能视为质点，A错误；只有在单向直线运动中，位移大小才等于路程，B错误；物体绕圆周运动一周后初末位置相同，位移为零而路程等于周长，C正确；路程是标量，位移是矢量，D错误。故选C。

2. 加速度由速度变化量和发生这一变化所用时间共同决定，速度变化量大或速度大，加速度都不一定大，A、B错误；加速度与速度同向时速度增大，C正确；加速度为负而速度也为负时，二者同向，速度仍然增大，D错误。故选C。

3. 由a=(v-v₀)/t=(10-2)/4 m/s²=2 m/s²；4 s内位移x=(v₀+v)t/2=(2+10)×4/2 m=24 m。故选A。

4. 汽车停止所需时间t₀=v₀/a=20/5 s=4 s，故刹车后3 s内汽车尚未停止。x=v₀t-½at²=20×3-½×5×3²=37.5 m。故选A。

5. 拉力有水平分量，物体静止时必受静摩擦力平衡，故物体受重力、拉力、支持力、摩擦力共四个力，A正确；竖直方向N+Fsinθ=mg，N=mg-Fsinθ<mg，B错误；静摩擦力与拉力水平分量方向相反，C错误；F增大时N减小，D错误。故选A。

6. 物体匀速运动，水平方向二力平衡，f=F=10 N；竖直方向N=mg=20 N，故μ=f/N=10/20=0.50。故选B。

7. 剪断细线瞬间弹簧形变来不及改变，弹力仍为mg。对B：弹簧弹力与重力平衡，a_B=0；对A：受重力mg和弹簧向下的拉力mg，合力为2mg，故a_A=2g，方向竖直向下。故选B。

8. 第2 s末速度v=v₀+at=4+2×2=8 m/s，A正确；前2 s位移x=v₀t+½at²=4×2+½×2×2²=12 m，B正确；第1 s末速度为6 m/s，第2 s内位移为(6+8)/2×1=7 m，C错误；前2 s平均速度为(4+8)/2=6 m/s，D正确。故选ABD。

9. 同向时合力F=3+4=7 N，A正确；垂直时F=√(3²+4²)=5 N，B正确；反向时F=4-3=1 N，方向与较大的力相同，C正确；两力合力的最大值为7 N，不可能为8 N，D错误。故选ABC。

10. 电梯向上加速或向下减速时加速度向上，人处于超重状态，体重计示数大于重力；电梯向下加速时加速度向下，人处于失重状态，示数小于重力；匀速运动时示数等于重力。故A、B、C正确，D错误。故选ABC。

11. （1）小车质量用天平测量；电磁打点计时器使用约8 V的低压交流电源，频率50 Hz时相邻点时间间隔为1/50 s=0.02 s。（2）计数点3的速度v₃=(x₃+x₄)/(2T)=(4.00+5.00)×10⁻²/(2×0.10)=0.45 m/s；由逐差法a=[(x₄+x₅)-(x₁+x₂)]/(6T²)=[(5.00+6.00)-(2.00+3.00)]×10⁻²/(6×0.10²)=1.00 m/s²。（3）a-F图线在F轴正半轴有截距，说明F较小时加速度为零，即未平衡摩擦力或平衡摩擦力不足；F较大时图线弯曲，是因为钩码质量不再远小于小车质量，近似认为绳拉力等于钩码重力的条件不再成立。

12. （1）追上时两车位移相等：v₁t=½at²，代入数据得10t=t²，解得t=10 s（t=0为初始相遇，舍去）；此时乙车速度v乙=at=2×10=20 m/s。（2）两车速度相等时距离最大，由at=v₁得t=5 s；最大距离Δx=v₁t-½at²=10×5-½×2×5²=25 m。

13. 重力沿斜面向下的分力Gx=mgsinθ=2×10×0.6=12 N；最大静摩擦力fmax=μmgcosθ=0.5×2×10×0.8=8 N。（1）F最大时物块有上滑趋势，静摩擦力沿斜面向下，Fmax=Gx+fmax=20 N；F最小时物块有下滑趋势，静摩擦力沿斜面向上，Fmin=Gx-fmax=4 N，故4 N≤F≤20 N。（2）F=15 N>Gx，物块有上滑趋势，静摩擦力沿斜面向下，由平衡条件F=Gx+f，得f=15-12=3 N。

14. （1）对A、B整体，由牛顿第二定律F=(M+m)a，得a=12/(4+2)=2 m/s²；对B，水平方向只有绳的拉力，T=ma=2×2=4 N。（2）F的水平分量为Fcos37°=12×0.8=9.6 N，整体加速度a=Fcos37°/(M+m)=9.6/6=1.6 m/s²；对B仍有T=ma=2×1.6=3.2 N。
`
  },
  化学: {
    title: "高一上学期化学原创练习卷（一）",
    note: "AI 原创模拟练习卷 · 非任何学校真题 · 仅供学习练习",
    content: `[选择题]

1. 下列物质的分类正确的是
A. 纯碱属于碱
B. 碘酒属于纯净物
C. 豆浆属于胶体
D. 冰水混合物属于混合物

2. 下列关于电解质的说法正确的是
A. 铜能导电，所以铜是电解质
B. 蔗糖水溶液不能导电，蔗糖属于非电解质
C. 硫酸钡难溶于水，所以硫酸钡属于非电解质
D. 二氧化碳水溶液能导电，所以二氧化碳是电解质

3. 在无色透明的酸性溶液中，下列离子能大量共存的是
A. Na⁺、K⁺、MnO₄⁻、SO₄²⁻
B. Na⁺、Ba²⁺、Cl⁻、SO₄²⁻
C. K⁺、Na⁺、NO₃⁻、Cl⁻
D. Ca²⁺、Na⁺、CO₃²⁻、Cl⁻

4. 下列离子方程式书写正确的是
A. 铁与稀盐酸反应：2Fe+6H⁺=2Fe³⁺+3H₂↑
B. 碳酸钙与稀盐酸反应：CO₃²⁻+2H⁺=H₂O+CO₂↑
C. 氢氧化钡溶液与硫酸反应：Ba²⁺+OH⁻+H⁺+SO₄²⁻=BaSO₄↓+H₂O
D. 碳酸钠溶液与足量盐酸反应：CO₃²⁻+2H⁺=H₂O+CO₂↑

5. 关于反应2Na₂O₂+2CO₂=2Na₂CO₃+O₂↑的说法正确的是
A. Na₂O₂只作氧化剂
B. CO₂是还原剂
C. 每生成1 mol O₂，转移2 mol电子
D. 反应中氧元素全部被氧化

6. 下列关于钠的叙述正确的是
A. 钠在空气中燃烧生成白色固体Na₂O
B. 钠投入水中熔成光亮小球，说明钠的熔点较低且反应放热
C. 钠投入硫酸铜溶液中，可观察到红色固体析出
D. 金属钠着火时可用水浇灭

7. 下列关于Na₂CO₃和NaHCO₃的说法正确的是
A. NaHCO₃的热稳定性强于Na₂CO₃
B. 等质量的Na₂CO₃和NaHCO₃分别与足量盐酸反应，Na₂CO₃产生的CO₂更多
C. 除去Na₂CO₃固体中混有的少量NaHCO₃，可用加热的方法
D. 向Na₂CO₃溶液中滴加少量盐酸，立即产生大量气泡

8. 下列关于氯气的说法正确的是
A. 氯气有毒，不能用于自来水消毒
B. 铁丝在氯气中燃烧生成FeCl₂
C. 氯气能使湿润的有色布条褪色，说明氯气本身具有漂白性
D. 氯气密度大于空气，可用向上排空气法收集

9. 实验室用MnO₂与浓盐酸制取氯气，下列说法正确的是
A. MnO₂在反应中作还原剂
B. 浓盐酸只表现酸性
C. 每生成1 mol Cl₂，被氧化的HCl为2 mol
D. 可用排水法直接收集氯气

10. 下列物质之间的转化不能一步实现的是
A. Fe→FeCl₃
B. Fe₂O₃→Fe(OH)₃
C. FeCl₃→FeCl₂
D. Fe(OH)₃→Fe₂O₃

11. 设N_A为阿伏加德罗常数的值，下列说法正确的是
A. 标准状况下，22.4 L H₂O所含分子数为N_A
B. 1 mol O₂所含氧原子数为2N_A
C. 1 mol/L NaCl溶液中所含Na⁺数为N_A
D. 1 mol Fe与足量盐酸反应，失去3N_A个电子

12. 下列说法正确的是
A. 标准状况下，1 mol任何物质的体积都约为22.4 L
B. 1 mol H₂和1 mol O₂的体积一定相同
C. 标准状况下，11.2 L Cl₂所含原子数为N_A
D. 22.4 L CO₂的质量一定为44 g

13. 配制100 mL 1.00 mol/L NaCl溶液，下列操作正确的是
A. 用托盘天平称取约5.9 g NaCl
B. 容量瓶用蒸馏水洗净后必须烘干才能使用
C. 定容时俯视刻度线，会使所配溶液浓度偏低
D. 溶解后未冷却至室温就转移并定容，会使所配溶液浓度偏低

14. 已知：
①2Fe³⁺+2I⁻=2Fe²⁺+I₂
②Cl₂+2Fe²⁺=2Cl⁻+2Fe³⁺
下列判断正确的是
A. 氧化性：Cl₂＞Fe³⁺＞I₂
B. 还原性：I⁻＜Fe²⁺＜Cl⁻
C. Fe³⁺与I⁻能在溶液中大量共存
D. Cl₂不能氧化I⁻

15. 将5.85 g NaCl溶于水配成500 mL溶液，取出20 mL，加水稀释至100 mL。稀释后溶液中Na⁺的物质的量浓度为
A. 0.0400 mol/L
B. 0.100 mol/L
C. 0.200 mol/L
D. 0.400 mol/L

[非选择题]

16. 某无色溶液中可能含有Na⁺、K⁺、Mg²⁺、Ba²⁺、Cl⁻、SO₄²⁻、CO₃²⁻、OH⁻中的若干种。为确定其组成，进行如下实验：

①取少量溶液，滴加酚酞溶液，溶液变红。

②另取少量溶液，加入足量BaCl₂溶液，产生白色沉淀；再加入足量稀盐酸，沉淀部分溶解，同时有无色无味气体产生。

③另取少量原溶液，加入稀硝酸酸化的AgNO₃溶液，产生白色沉淀。

请回答：

（1）原溶液中一定存在的离子是______；一定不存在的离子是______；可能存在的离子是______。

（2）写出实验②中发生反应的离子方程式：______、______、______。

（3）若要进一步确定可能存在的阳离子，可采用的实验方法及现象是______。

17. 氧化还原反应在生产和实验中应用广泛。

（1）实验室常用高锰酸钾与浓盐酸反应制取氯气：

2KMnO₄+16HCl(浓)=2KCl+2MnCl₂+5Cl₂↑+8H₂O

该反应中，氧化剂是______，还原剂是______；被氧化的元素是______，被还原的元素是______。

（2）用双线桥法分析上述反应时，Mn元素由+7价变为+2价，每个Mn原子得到______个电子；Cl元素由-1价变为0价，生成5 mol Cl₂时共失去______mol电子。

（3）若有0.400 mol KMnO₄参加反应，则生成标准状况下的Cl₂的物质的量为______mol，转移电子的物质的量为______mol，消耗HCl的物质的量为______mol。

（4）将SO₂通入Na₂O₂固体中，SO₂中的硫由+4价升高到+6价，Na₂O₂中的氧由-1价降低到-2价。推断生成的含硫产物为______，反应的化学方程式为______；1.00 mol SO₂参加反应时转移电子______mol。

18. 元素推断与物质转化是化学学习的重要内容。

（1）金属A的焰色试验呈黄色。A在氯气中燃烧生成白色固体B；B溶于水后加入稀硝酸酸化的AgNO₃溶液，生成白色沉淀。A与水反应生成C和可燃性气体；C与少量CO₂反应生成D，D与盐酸反应又生成B。

写出下列物质的化学式：A______，B______，C______，D______。

写出下列反应的化学方程式：

A与水反应：______。

A在氯气中燃烧：______。

C与少量CO₂反应：______。

D与足量盐酸反应：______。

（2）铁及其化合物之间存在如下转化：Fe在Cl₂中燃烧生成H；H的溶液与NaOH溶液反应生成红褐色沉淀I；I加热分解生成红棕色固体J；J在高温下被CO还原为Fe；H的溶液中加入铁粉可生成K，K的溶液遇Cl₂又生成H。

写出H、I、J、K的化学式：H______，I______，J______，K______。

写出下列反应的化学方程式：

Fe在Cl₂中燃烧：______。

H与NaOH溶液反应：______。

I加热分解：______。

J在高温下被CO还原：______。

H与Fe反应生成K：______。

K遇Cl₂生成H：______。

19. 某化学实验小组需要配制250 mL 0.500 mol/L的稀盐酸，并利用该稀盐酸与Na₂CO₃固体反应。已知所用浓盐酸的密度为1.19 g/mL，溶质质量分数为36.5%。

（1）该浓盐酸的物质的量浓度为______mol/L。

（2）配制250 mL 0.500 mol/L稀盐酸，需要量取该浓盐酸的体积为______mL。

（3）取所配稀盐酸50.0 mL，加入1.06 g Na₂CO₃固体，充分反应。假设反应前后溶液体积均按50.0 mL计算，忽略CO₂在溶液中的溶解。求：

①标准状况下生成CO₂的体积；

②反应后所得溶液中NaCl的物质的量浓度；

③反应后溶液中剩余HCl的物质的量浓度。

[参考答案]

1. C

2. B

3. C

4. D

5. C

6. B

7. C

8. D

9. C

10. B

11. B

12. C

13. A

14. A

15. A

16. （1）一定存在：OH⁻、SO₄²⁻、CO₃²⁻、Cl⁻。一定不存在：Mg²⁺、Ba²⁺。可能存在：Na⁺、K⁺；其中Na⁺和K⁺至少有一种存在，否则溶液中没有阳离子。

（2）Ba²⁺+CO₃²⁻=BaCO₃↓

Ba²⁺+SO₄²⁻=BaSO₄↓

BaCO₃+2H⁺=Ba²⁺+CO₂↑+H₂O

Ag⁺+Cl⁻=AgCl↓

（3）进行焰色试验：若火焰呈黄色，说明含有Na⁺；若透过蓝色钴玻璃观察到紫色火焰，说明含有K⁺。若黄色火焰掩盖紫色，可借助蓝色钴玻璃确认K⁺。

17. （1）氧化剂：KMnO₄；还原剂：HCl；被氧化的元素：Cl；被还原的元素：Mn。

（2）5；10。

（3）1.00；2.00；3.20。

（4）Na₂SO₄；Na₂O₂+SO₂=Na₂SO₄；2.00。

18. （1）A：Na；B：NaCl；C：NaOH；D：Na₂CO₃。

2Na+2H₂O=2NaOH+H₂↑

2Na+Cl₂=点燃2NaCl

2NaOH+CO₂=Na₂CO₃+H₂O

Na₂CO₃+2HCl=2NaCl+H₂O+CO₂↑

（2）H：FeCl₃；I：Fe(OH)₃；J：Fe₂O₃；K：FeCl₂。

2Fe+3Cl₂=点燃2FeCl₃

FeCl₃+3NaOH=Fe(OH)₃↓+3NaCl

2Fe(OH)₃=加热Fe₂O₃+3H₂O

Fe₂O₃+3CO=高温2Fe+3CO₂

2FeCl₃+Fe=3FeCl₂

2FeCl₂+Cl₂=2FeCl₃

19. （1）11.9

（2）10.5

（3）①n(HCl)=0.0500 L×0.500 mol/L=0.0250 mol

n(Na₂CO₃)=1.06 g÷106 g/mol=0.0100 mol

由Na₂CO₃+2HCl=2NaCl+H₂O+CO₂↑可知，0.0100 mol Na₂CO₃消耗0.0200 mol HCl，HCl过量。

n(CO₂)=0.0100 mol

V(CO₂)=0.0100 mol×22.4 L/mol=0.224 L，即224 mL。

②n(NaCl)=2n(Na₂CO₃)=0.0200 mol

c(NaCl)=0.0200 mol÷0.0500 L=0.400 mol/L

③剩余n(HCl)=0.0250 mol-0.0200 mol=0.00500 mol

c(HCl)=0.00500 mol÷0.0500 L=0.100 mol/L

[解析]

1. 纯碱是Na₂CO₃，属于盐；碘酒是碘的酒精溶液，属于混合物；豆浆中的分散质粒子直径在1 nm～100 nm之间，属于胶体；冰水混合物只含H₂O一种物质，属于纯净物。

2. 铜是单质，既不是电解质也不是非电解质；蔗糖在水溶液和熔融状态下均不导电，属于非电解质；BaSO₄难溶但熔融状态能导电，属于强电解质；CO₂自身不能电离，其水溶液导电是因为生成了H₂CO₃，故CO₂属于非电解质。

3. MnO₄⁻呈紫色，不符合无色溶液要求；Ba²⁺与SO₄²⁻生成BaSO₄沉淀；Ca²⁺与CO₃²⁻生成CaCO₃沉淀，且CO₃²⁻在酸性溶液中不能大量存在；K⁺、Na⁺、NO₃⁻、Cl⁻之间不反应，且均无色，可大量共存。

4. 铁与稀盐酸反应生成Fe²⁺，正确写法为Fe+2H⁺=Fe²⁺+H₂↑；CaCO₃难溶，不能拆成CO₃²⁻；氢氧化钡与硫酸反应时，Ba²⁺、OH⁻、H⁺、SO₄²⁻的化学计量数应为1∶2∶2∶1；碳酸钠与足量盐酸反应生成CO₂和H₂O，D正确。

5. 反应中Na₂O₂里的氧元素一部分由-1价升至0价，一部分降至-2价，因此Na₂O₂既是氧化剂又是还原剂；CO₂中碳、氧元素化合价均未改变；2 mol Na₂O₂反应生成1 mol O₂，转移2 mol电子，故C正确。

6. 钠在空气中燃烧生成淡黄色Na₂O₂；钠熔成小球说明反应放热且钠熔点低；钠投入CuSO₄溶液时先与水反应生成NaOH和H₂，NaOH再与Cu²⁺生成Cu(OH)₂蓝色沉淀，不能直接置换出铜；钠着火应用干燥沙土盖灭。

7. NaHCO₃受热易分解，Na₂CO₃较稳定；等质量时NaHCO₃的物质的量更大，与足量盐酸反应生成的CO₂更多；加热可使NaHCO₃转化为Na₂CO₃：2NaHCO₃=加热Na₂CO₃+H₂O+CO₂↑；向Na₂CO₃溶液中滴加少量盐酸时先发生CO₃²⁻+H⁺=HCO₃⁻，不会立即产生大量气泡。

8. 氯气可用于自来水杀菌消毒；铁丝在氯气中燃烧生成FeCl₃；使湿润有色布条褪色的是Cl₂与水反应生成的HClO，不是Cl₂本身；氯气密度大于空气，可用向上排空气法收集。

9. MnO₂中Mn由+4价降为+2价，作氧化剂；浓盐酸中的Cl⁻被氧化，同时生成MnCl₂，表现酸性和还原性；由方程式可知，每生成1 mol Cl₂，有2 mol HCl被氧化；氯气能溶于水并与水反应，不宜直接用排水法收集，通常用饱和食盐水或向上排空气法收集。

10. Fe与Cl₂反应可生成FeCl₃；Fe₂O₃难溶于水且不与水直接反应，不能一步生成Fe(OH)₃；FeCl₃与Fe反应可生成FeCl₂；Fe(OH)₃加热分解生成Fe₂O₃。

11. 标准状况下H₂O不是气体，不能用22.4 L/mol计算；1 mol O₂含2 mol氧原子，即2N_A个；未给出NaCl溶液体积，无法计算Na⁺数目；Fe与盐酸反应生成Fe²⁺，1 mol Fe失去2N_A个电子。

12. 22.4 L/mol只适用于标准状况下的气体；未指明温度和压强，1 mol H₂与1 mol O₂的体积不能比较；标准状况下11.2 L Cl₂为0.5 mol，含1 mol氯原子，即N_A个；未注明标准状况，22.4 L CO₂的物质的量不一定是1 mol。

13. 配制100 mL 1.00 mol/L NaCl需NaCl约5.85 g，托盘天平精度通常为0.1 g，故称取约5.9 g；容量瓶洗净后残留的蒸馏水不影响溶质物质的量和定容体积，无需烘干；定容时俯视刻度线会使最终体积偏小，浓度偏高；未冷却就转移，冷却后溶液体积偏小，浓度偏高。

14. 由反应①可知氧化性Fe³⁺＞I₂，还原性I⁻＞Fe²⁺；由反应②可知氧化性Cl₂＞Fe³⁺，还原性Fe²⁺＞Cl⁻，故氧化性Cl₂＞Fe³⁺＞I₂，A正确；Fe³⁺与I⁻会发生氧化还原反应，不能大量共存；Cl₂能氧化I⁻。

15. 5.85 g NaCl为0.100 mol，原溶液中c(Na⁺)=0.100 mol÷0.500 L=0.200 mol/L；取出的20 mL中n(Na⁺)=0.200 mol/L×0.020 L=0.00400 mol，稀释至100 mL后c(Na⁺)=0.00400 mol÷0.100 L=0.0400 mol/L。

16. 酚酞变红说明溶液呈碱性，存在OH⁻；OH⁻与Mg²⁺生成Mg(OH)₂沉淀，故Mg²⁺一定不存在。加BaCl₂生成的白色沉淀部分溶于盐酸，说明同时有BaCO₃和BaSO₄，即存在CO₃²⁻和SO₄²⁻；CO₃²⁻、SO₄²⁻均与Ba²⁺生成沉淀，故Ba²⁺一定不存在。稀硝酸酸化的AgNO₃生成AgCl沉淀，说明存在Cl⁻。Na⁺、K⁺不能由上述实验确定，但由电荷守恒可知二者至少有一种存在。焰色试验可鉴别Na⁺和K⁺。

17. KMnO₄中Mn化合价降低，作氧化剂；HCl中部分Cl化合价升高，作还原剂。Mn由+7价降至+2价，每个Mn得到5个电子；生成5 mol Cl₂时有10 mol Cl⁻被氧化，失去10 mol电子。0.400 mol KMnO₄反应时，按方程式比例生成1.00 mol Cl₂，转移2.00 mol电子，消耗3.20 mol HCl。SO₂被Na₂O₂氧化，硫由+4价升至+6价，生成Na₂SO₄；每1 mol SO₂失去2 mol电子。

18. 焰色试验呈黄色说明A为Na；Na在Cl₂中燃烧生成NaCl，NaCl与AgNO₃反应生成AgCl白色沉淀；Na与水生成NaOH和H₂，NaOH与少量CO₂生成Na₂CO₃。铁在Cl₂中燃烧生成FeCl₃，FeCl₃与NaOH生成红褐色Fe(OH)₃；Fe(OH)₃加热分解为红棕色Fe₂O₃，Fe₂O₃被CO还原为Fe；Fe³⁺可被Fe还原为Fe²⁺，Fe²⁺又可被Cl₂氧化为Fe³⁺。

19. 浓盐酸浓度按c=1000ρω/M计算，得11.9 mol/L；稀释前后HCl物质的量不变，V浓=250 mL×0.500 mol/L÷11.9 mol/L≈10.5 mL。反应中HCl为0.0250 mol，Na₂CO₃为0.0100 mol，按1∶2反应后HCl剩余0.00500 mol；生成CO₂ 0.0100 mol，标准状况下体积为0.224 L。生成NaCl 0.0200 mol，故c(NaCl)=0.400 mol/L；剩余HCl为0.00500 mol，故c(HCl)=0.100 mol/L。
`
  },
  生物: {
    title: "高一上学期生物原创练习卷（一）",
    note: "AI 原创模拟练习卷 · 非任何学校真题 · 仅供学习练习",
    content: `[选择题]

1. 下列关于细胞学说的叙述，正确的是
A. 细胞学说认为一切生物都由细胞构成
B. 新细胞是由已存在的细胞分裂产生的
C. 细胞学说揭示了动植物细胞的全部差异
D. 细胞学说认为所有细胞都具有成形的细胞核

2. 下列生物中，细胞结构与其他三种差异最大的是
A. 蓝细菌
B. 大肠杆菌
C. 支原体
D. 酵母菌

3. 下列关于组成细胞的元素的叙述，正确的是
A. 组成细胞的元素大多以离子形式存在
B. 碳是构成细胞的最基本元素
C. 细胞干重中含量最多的元素是氧
D. 铁属于组成细胞的大量元素

4. 下列关于细胞中水和无机盐的叙述，正确的是
A. 自由水是细胞结构的重要组成成分
B. 自由水含量越高，植物的抗逆性一定越强
C. 细胞中的无机盐大多以化合物形式存在
D. 哺乳动物血液中钙离子含量过低时会出现抽搐

5. 下列关于糖类和脂质的叙述，正确的是
A. 葡萄糖和麦芽糖都属于还原糖
B. 淀粉、纤维素和糖原都是细胞内的储能物质
C. 植物细胞壁的主要成分是磷脂和蛋白质
D. 脂肪的组成元素是碳、氢、氧、氮、磷

6. 下列关于蛋白质的叙述，正确的是
A. 高温使蛋白质的空间结构破坏，肽键也会大量断裂
B. 氨基酸脱水缩合产生的水中，氢只来自氨基
C. 蛋白质具有催化、运输、免疫、调节和构成细胞结构等功能
D. 一条多肽链中的氧原子数一定等于其氨基酸数

7. 下列关于核酸的叙述，正确的是
A. DNA和RNA的五碳糖种类相同
B. 真核细胞中的DNA只分布在细胞核内
C. 核酸是细胞内携带遗传信息的物质
D. 观察DNA和RNA在细胞中的分布时，常用健那绿染液染色

8. 下列关于细胞膜结构的叙述，正确的是
A. 细胞膜的主要成分是纤维素和果胶
B. 磷脂分子可以运动，而膜上的蛋白质都不能运动
C. 细胞膜两侧的脂质和蛋白质分布完全对称
D. 磷脂双分子层是细胞膜的基本支架

9. 下列关于细胞器的叙述，正确的是
A. 叶绿体普遍存在于动物细胞中
B. 高尔基体是蛋白质合成和加工的主要场所
C. 线粒体是有氧呼吸的主要场所，具有双层膜
D. 液泡中的色素可以吸收光能并用于光合作用

10. 下列关于细胞核的叙述，正确的是
A. DNA可以通过核孔自由进出细胞核
B. 核仁与某种RNA的合成以及核糖体的形成有关
C. 染色质和染色体是两种不同的物质
D. 细胞核是细胞代谢的主要场所

11. 下列物质进出细胞的方式，属于自由扩散的是
A. 氧气、甘油通过细胞膜
B. 葡萄糖进入红细胞
C. 氨基酸进入小肠上皮细胞
D. 钠离子通过通道蛋白进入神经细胞

12. （多选）下列关于酶的叙述，正确的是
A. 酶能为化学反应提供活化能，从而加快反应速率
B. 酶具有高效性、专一性，且作用条件较温和
C. 高温、过酸、过碱都会破坏酶的空间结构，使酶失活
D. 酶在催化反应完成后，其结构和数量会发生改变

13. 下列关于ATP的叙述，正确的是
A. ATP中的“A”代表腺嘌呤，分子中含有三个高能磷酸键
B. ATP在细胞内含量很高，可长期大量储存
C. ATP水解时，远离腺苷的高能磷酸键容易断裂并释放能量
D. ATP与ADP相互转化所需的酶相同，能量来源也完全相同

14. 下列关于光合作用的叙述，正确的是
A. 光反应在叶绿体基质中进行，产物只有氧气
B. 光反应产生的ATP和NADPH可用于暗反应中C₃的还原
C. 暗反应只能在黑暗条件下进行，光照停止后暗反应立即停止
D. 光合作用释放的氧气中的氧全部来自二氧化碳

15. （多选）下列关于有氧呼吸的叙述，正确的是
A. 第一阶段在细胞质基质中进行，产生丙酮酸和少量NADH
B. 第二阶段在线粒体基质中进行，消耗水并产生二氧化碳
C. 第三阶段在线粒体内膜上进行，NADH与氧气结合生成水
D. 无氧呼吸的两个阶段都发生在线粒体基质中

[非选择题]

16. 某同学用文字和箭头表示分泌蛋白的合成、加工与运输过程：①为核糖体，②为内质网，③为高尔基体，④为线粒体，⑤为细胞核。请回答下列问题：

（1）胰岛素是一种分泌蛋白。它首先在①________中合成，随后进入②________进行加工，再进入③________进一步加工、分类和包装，最后通过囊泡与细胞膜融合，以________方式分泌到细胞外；该过程所需能量主要由④________提供。

（2）细胞膜的主要组成成分是________和蛋白质，还有少量糖类。细胞膜的结构特点是具有一定的________，功能特性是具有________。

（3）⑤细胞核是遗传信息库，是细胞________的控制中心。细胞核中的________实现核质之间的物质交换和信息交流；________与某种RNA的合成以及核糖体的形成有关。

17. 某实验小组用生理状态相同的紫色洋葱鳞片叶外表皮细胞进行渗透作用实验。甲组置于0.3 g/mL的蔗糖溶液中，一段时间后用清水处理；乙组置于0.5 g/mL的蔗糖溶液中，一段时间后用清水处理；丙组置于适宜浓度的KNO₃溶液中。请回答：

（1）洋葱鳞片叶外表皮细胞的原生质层由细胞膜、________以及两层膜之间的细胞质组成，它相当于一层________；植物细胞的细胞壁具有________性。

（2）甲组细胞最初发生质壁分离，是因为外界蔗糖溶液浓度________细胞液浓度，细胞________。用清水处理后，细胞吸水，原生质层恢复原状，说明细胞仍保持活性。乙组用清水处理后未能复原，最可能的原因是________。

（3）丙组细胞先发生质壁分离，随后又自动复原。原因是K⁺和NO₃⁻可通过________进入细胞，使细胞液浓度逐渐升高，细胞重新吸水。

（4）若在一定范围内继续提高外界蔗糖溶液浓度，质壁分离程度通常会________；但浓度过高或处理时间过长时，细胞可能因失水过多而死亡，不能再发生质壁分离复原。

18. 某小组为探究pH对过氧化氢酶活性的影响，在37℃条件下进行实验，各组过氧化氢溶液浓度、酶浓度和反应时间均相同，结果如下：

组别 温度 pH 气泡产生情况
1 37℃ 7 大量气泡
2 0℃ 7 几乎无气泡
3 100℃ 7 无气泡
4 37℃ 1.5 几乎无气泡

请回答：

（1）实验中酶活性可通过单位时间内________的产生量来反映。第2组几乎无气泡，说明低温使酶活性降低，但酶的空间结构________；第3组和第4组几乎无气泡，说明高温、过酸使酶的________被破坏，导致酶永久失活。

（2）若要探究酶的专一性，可选用淀粉、蔗糖、淀粉酶和斐林试剂进行实验。实验中应控制温度、pH等条件相同且适宜。检测结果时，________（填“能”或“不能”）用碘液检验蔗糖是否被水解，理由是________。

（3）ATP的结构简式可表示为________。ATP水解的反应式为________。ATP水解释放的能量可用于________（写出一项即可）。

19. 某同学在适宜温度、其他条件相同且适宜的情况下，测定某植物叶片在不同光照强度下的净氧气释放速率，结果如下：

光照强度（klx） 0 2 4 6 8 10
净O₂释放速率（mL·h⁻¹） -4 -2 0 2 4 4

请回答：

（1）光合作用光反应的场所是叶绿体的________，该阶段发生水的光解，产生O₂、NADPH和ATP；暗反应的场所是叶绿体基质，包括CO₂的固定和________两个过程。

（2）光照强度为0时，叶片只进行呼吸作用，其氧气吸收速率为________mL·h⁻¹。光照强度为4 klx时，净氧气释放速率为0，此时叶片的总光合速率________（填“大于”“等于”或“小于”）呼吸速率，该光照强度称为________。光照强度为8 klx时，叶片的总光合速率为________mL·h⁻¹。

（3）若其他条件不变，突然降低CO₂浓度，短时间内叶绿体中C₃的含量将________，C₅的含量将________，ATP和NADPH的含量将________。若突然停止光照，短时间内C₃的含量将________，C₅的含量将________。

（4）另一条件下，该叶片只进行有氧呼吸。若每小时消耗O₂ 30 mmol，则每小时消耗葡萄糖________mmol，产生CO₂________mmol。

（5）根据上述结果，在农业生产中可通过适当提高光照强度、增加CO₂浓度和控制适宜温度等措施提高光合速率；夜间适当降低温度，可降低________，减少有机物消耗。

[参考答案]

1. B
2. D
3. B
4. D
5. A
6. C
7. C
8. D
9. C
10. B
11. A
12. BC
13. C
14. B
15. ABC

16. （1）核糖体；内质网；高尔基体；胞吐（外排）；线粒体
（2）脂质（磷脂）；流动性；选择透过性
（3）代谢和遗传；核孔；核仁

17. （1）液泡膜；半透膜；全透
（2）高于（大于）；失水；高浓度蔗糖溶液使细胞失水过多而死亡，原生质层失去选择透过性
（3）主动运输
（4）增大（加深）

18. （1）氧气（气泡）；没有被破坏（保持相对稳定）；空间结构
（2）不能；碘液只能检测淀粉是否存在，不能检测蔗糖是否被水解
（3）A—P～P～P；ATP→ADP＋Pi＋能量；主动运输（或胞吐、细胞分裂、肌肉收缩等，合理即可）

19. （1）类囊体薄膜；C₃的还原
（2）4；等于；光补偿点；8
（3）减少；增加；增加；增加；减少
（4）5；30
（5）呼吸作用强度（细胞呼吸速率）

[解析]

1. 细胞学说认为一切动植物都由细胞发育而来，并由细胞和细胞产物构成，但病毒没有细胞结构，A错误。新细胞是由已存在的细胞分裂产生的，B正确。细胞学说揭示了动植物的统一性，而不是全部差异，C错误。原核细胞和成熟红细胞等没有成形的细胞核，D错误。

2. 蓝细菌、大肠杆菌和支原体都属于原核生物，都没有以核膜为界限的细胞核；酵母菌属于真核生物，具有成形的细胞核，因此结构差异最大。

3. 组成细胞的元素大多以化合物形式存在，A错误。碳是构成细胞的最基本元素，生物大分子以碳链为骨架，B正确。细胞干重中含量最多的元素是碳，C错误。铁属于微量元素，D错误。

4. 结合水是细胞结构的重要组成成分，A错误。自由水含量高时细胞代谢旺盛，但抗逆性不一定强，B错误。细胞中的无机盐大多以离子形式存在，C错误。哺乳动物血液中钙离子含量过低会引起抽搐，D正确。

5. 葡萄糖和麦芽糖都具有还原性，均属于还原糖，A正确。纤维素是植物细胞壁的组成成分，不是储能物质，B错误。植物细胞壁的主要成分是纤维素和果胶，C错误。脂肪的组成元素只有C、H、O，D错误。

6. 高温会破坏蛋白质的空间结构，但一般不会使肽键大量断裂，A错误。脱水缩合产生的水中，氢分别来自氨基和羧基，B错误。蛋白质具有催化、运输、免疫、调节和构成细胞结构等功能，C正确。一条多肽链中的氧原子数还受R基中氧原子数影响，不一定等于氨基酸数，D错误。

7. DNA中的五碳糖是脱氧核糖，RNA中的五碳糖是核糖，A错误。真核细胞的DNA主要分布在细胞核，线粒体和叶绿体中也有少量分布，B错误。核酸是细胞内携带遗传信息的物质，C正确。观察DNA和RNA在细胞中的分布应使用甲基绿吡罗红染色剂，健那绿用于染线粒体，D错误。

8. 植物细胞壁的主要成分是纤维素和果胶，A错误。膜上的大多数蛋白质是可以运动的，B错误。细胞膜两侧的成分分布不对称，C错误。磷脂双分子层是细胞膜的基本支架，D正确。

9. 叶绿体主要存在于植物叶肉细胞等进行光合作用的细胞中，动物细胞没有叶绿体，A错误。高尔基体主要对来自内质网的蛋白质进行加工、分类和包装，蛋白质合成的主要场所是核糖体，B错误。线粒体是双层膜细胞器，是有氧呼吸的主要场所，C正确。液泡中的色素不能用于光合作用，光合色素位于叶绿体的类囊体薄膜上，D错误。

10. 核孔具有选择性，DNA不能随意通过核孔进出细胞核，A错误。核仁与某种RNA的合成以及核糖体的形成有关，B正确。染色质和染色体是同一物质在细胞不同时期的两种存在状态，C错误。细胞代谢的主要场所是细胞质基质，D错误。

11. 氧气和甘油都是小分子脂溶性物质，可通过自由扩散顺浓度梯度进出细胞，不需要载体和能量，A正确。葡萄糖进入红细胞属于协助扩散，B错误。氨基酸进入小肠上皮细胞属于主动运输，需要载体和ATP，C错误。钠离子通过通道蛋白进入神经细胞属于协助扩散，D错误。

12. 酶通过降低化学反应的活化能加快反应速率，而不是提供活化能，A错误。酶具有高效性、专一性，且作用条件较温和，B正确。高温、过酸、过碱会破坏酶的空间结构，使酶永久失活，C正确。酶作为生物催化剂，反应前后自身的结构、性质和数量不变，D错误。

13. ATP中的“A”代表腺苷，由腺嘌呤和核糖组成；ATP含有两个高能磷酸键，A错误。ATP在细胞内含量很少，但ATP与ADP的转化十分迅速，B错误。ATP水解时，远离腺苷的高能磷酸键容易断裂，释放大量能量，C正确。ATP合成与水解所需的酶不同，能量来源和去向也不同，D错误。

14. 光反应发生在叶绿体的类囊体薄膜上，产物有O₂、NADPH和ATP，A错误。光反应产生的ATP和NADPH可用于暗反应中C₃的还原，B正确。暗反应包括CO₂固定和C₃还原，需要光反应提供的ATP和NADPH，但“只能在黑暗条件下进行”的表述错误，C错误。光合作用释放的O₂来自水，而不是CO₂，D错误。

15. 有氧呼吸第一阶段在细胞质基质中进行，葡萄糖分解为丙酮酸和少量NADH，A正确。第二阶段在线粒体基质中进行，丙酮酸与水反应生成CO₂和NADH，B正确。第三阶段在线粒体内膜上进行，NADH与O₂结合生成水，并释放大量能量，C正确。无氧呼吸的两个阶段都在细胞质基质中进行，D错误。

16. 分泌蛋白在附着于内质网的核糖体上合成，进入内质网加工后通过囊泡进入高尔基体，再经囊泡与细胞膜融合以胞吐方式分泌，全过程需要线粒体提供能量。细胞膜主要由脂质和蛋白质组成，其结构特点是具有一定的流动性，功能特性是选择透过性。细胞核是遗传信息库，是细胞代谢和遗传的控制中心；核孔负责核质之间的物质交换和信息交流，核仁与某种RNA合成及核糖体形成有关。

17. 原生质层由细胞膜、液泡膜和两层膜之间的细胞质组成，相当于半透膜；细胞壁是全透性的。当外界溶液浓度高于细胞液浓度时，细胞失水，发生质壁分离；清水处理后细胞吸水，若细胞仍有活性则可复原。乙组外界溶液浓度过高，细胞失水过多而死亡，原生质层失去选择透过性，因此不能复原。K⁺和NO₃⁻可通过主动运输进入细胞，使细胞液浓度升高，细胞吸水，从而发生自动复原。在一定范围内，外界溶液浓度越高，质壁分离程度越大；超过细胞耐受范围后细胞死亡。

18. 气泡产生量可反映过氧化氢分解速率，即酶活性。低温只抑制酶活性，一般不破坏空间结构，温度恢复后活性可恢复；高温、过酸、过碱会破坏酶的空间结构，使酶失活。探究专一性时，可用淀粉酶分别催化淀粉和蔗糖，再用斐林试剂检测是否生成还原糖；碘液只能检测淀粉，不能检测蔗糖是否水解。ATP的结构简式为A—P～P～P，水解生成ADP和Pi并释放能量，能量可用于主动运输、胞吐、细胞分裂等生命活动。

19. 光反应在类囊体薄膜上进行，暗反应在叶绿体基质中进行，包括CO₂固定和C₃还原。光照为0时，净氧气释放速率为-4 mL·h⁻¹，说明呼吸速率为4 mL·h⁻¹。光照为4 klx时净光合速率为0，总光合速率等于呼吸速率，该点为光补偿点。光照为8 klx时净光合速率为4 mL·h⁻¹，总光合速率＝净光合速率＋呼吸速率＝4＋4＝8 mL·h⁻¹。突然降低CO₂浓度时，C₃生成减少、还原仍在进行，故C₃减少，C₅积累，ATP和NADPH消耗减少而含量增加；突然停止光照时，ATP和NADPH减少，C₃还原减慢，C₃增多、C₅减少。有氧呼吸中葡萄糖与O₂的物质的量之比为1∶6，因此消耗30 mmol O₂时消耗葡萄糖5 mmol，生成CO₂ 30 mmol。夜间适当降温可降低呼吸作用强度，减少有机物消耗。
`
  }
};
/* @@FULL_PACKS_END@@ */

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

/* ---------- 六科空白可填模板（题号 / 选项 / 作答区 / 答案 / 解析占位） ---------- */
function blankTail(nums, labels) {
  labels = labels || {};
  const ans = nums.map(n => `${n}. ${labels[n] || '【答案】'}`).join('\n');
  const exp = nums.map(n => `${n}. ${labels[n + '_e'] || '【解析：解题依据、推导过程或易错提醒】'}`).join('\n');
  return `[参考答案]\n${ans}\n\n[解析]\n${exp}`;
}
const CHOICE_SLOT = (n, opts) => `${n}. 【题干：请填写第${n}题】
A. 【选项A】
B. 【选项B】
C. 【选项C】
D. 【选项D】`;
const SUBJECTIVE_SLOT = (n, hint) => `${n}. 【题干 / 设问：请填写第${n}题】
${hint || '【作答区域：】'}`;

const BLANK_TEMPLATES = {
  语文: {
    content: `[现代文阅读]
一、现代文阅读（本题共3小题，共15分）
阅读下面的文字，完成1～3题。
【在此粘贴或撰写阅读文本（论述类 / 实用类 / 文学类）】

${CHOICE_SLOT(1)}

${SUBJECTIVE_SLOT(2, '【作答区域：】')}

${SUBJECTIVE_SLOT(3, '【作答区域：】')}
（如需增加小题，复制上一小题整块并修改题号即可）

[古代诗文阅读]
二、古代诗文阅读（本题共4小题，共35分）
（一）文言文阅读（本题共4小题，共19分）
阅读下面的文言文，完成4～7题。
【在此粘贴文言文选段】

${CHOICE_SLOT(4)}

${CHOICE_SLOT(5)}

${SUBJECTIVE_SLOT(6, '【作答区域：】')}

7. 把文中画横线的句子翻译成现代汉语。
【作答区域：】

（二）古代诗歌阅读（本题共2小题，共9分）
阅读下面这首唐诗（或宋词），完成8～9题。
【在此粘贴诗歌原文】

${SUBJECTIVE_SLOT(8, '【作答区域：】')}

9. 【题干：诗歌鉴赏选择题或简答】
A. 【选项A】
B. 【选项B】
C. 【选项C】
D. 【选项D】

（三）名篇名句默写（本题共1小题，共6分）
10. 补写出下列句子中的空缺部分。
（1）【上句】，【下句】。
（2）【上句】，【下句】。
（3）【上句】，【下句】。

[语言文字运用]
三、语言文字运用（本题共5小题，共20分）
阅读下面的文字，完成11～15题。
【在此粘贴语言文字运用语料】

${CHOICE_SLOT(11)}

${SUBJECTIVE_SLOT(12, '【作答区域：如修改病句、补写句子、概括要点等】')}

${SUBJECTIVE_SLOT(13, '【作答区域：】')}

[写作]
四、写作（60分）
14. 阅读下面的材料，根据要求写作。
【在此粘贴作文材料 / 任务情境】
要求：选准角度，确定立意，明确文体，自拟标题；不要套作，不得抄袭；不得泄露个人信息；不少于800字。
【作文正文写在此处，建议分段书写】

${blankTail(['1','2','3','4','5','6','7','8','9','10','11','12','13','14'], {
  2: '【参考答案 / 答题要点】', 3: '【参考答案 / 答题要点】', 6: '【参考答案 / 翻译要点】',
  7: '【参考译文与得分点】', 8: '【参考答案 / 答题要点】', 10: '【默写答案】',
  12: '【参考答案】', 13: '【参考答案】', 14: '【参考立意、写作提纲与评分要点】',
  '14_e': '【审题立意说明、结构建议与评分标准】'
})}`
  },
  数学: {
    content: `[单项选择题]
一、单项选择题（本题共8小题，每小题5分，共40分。每小题只有一项是符合题目要求的）

${CHOICE_SLOT(1)}

${CHOICE_SLOT(2)}
（如需增加第3～8题，复制上一小题整块并修改题号）

[多项选择题]
二、多项选择题（本题共3小题，每小题6分，共18分。每小题有多项符合题目要求，全部选对得6分，部分选对得部分分，有选错的得0分）

${CHOICE_SLOT(9)}

[填空题]
三、填空题（本题共5小题，每小题5分，共25分）

12. 【题干：请填写第12题】
【作答区域：直接填写结果】

13. 【题干：请填写第13题】
【作答区域：】

[解答题]
四、解答题（本题共5小题，共77分。解答应写出文字说明、证明过程或演算步骤）

17. 【题干：请填写第17题】
【解答过程：】

18. 【题干：请填写第18题】
【解答过程：】
（如需增加第19～22题，复制本题块并修改题号与分值）

${blankTail(['1','2','3','4','5','6','7','8','9','10','11','12','13','14','15','16','17','18','19','20','21','22'], {
  12: '【填空答案】', 13: '【填空答案】', 14: '【填空答案】', 15: '【填空答案】', 16: '【填空答案】',
  17: '【参考答案与评分步骤】', 18: '【参考答案与评分步骤】', 19: '【参考答案与评分步骤】',
  20: '【参考答案与评分步骤】', 21: '【参考答案与评分步骤】', 22: '【参考答案与评分步骤】',
  '17_e': '【关键公式、推导步骤与得分点】', '18_e': '【关键公式、推导步骤与得分点】'
})}`
  },
  英语: {
    content: `[听力原文]
第一节（共5小题；每小题1.5分，共7.5分）
听下面5段对话。每段对话后有一个小题，从题中所给的 A、B、C 三个选项中选出最佳选项。
【听力音频需自行合法取得后通过下方“补充附件”上传；此处可粘贴听力原文（可选）】

1. 【题干：请填写听力第1题，如 What are the speakers talking about?】
A. 【选项A】
B. 【选项B】
C. 【选项C】

[阅读理解]
第二节（共15小题；每小题2.5分，共37.5分）
阅读下列短文，从每题所给的 A、B、C、D 四个选项中选出最佳选项。

21. 【题干：请填写第21题】
A. 【选项A】
B. 【选项B】
C. 【选项C】
D. 【选项D】

22. 【题干：请填写第22题】
A. 【选项A】
B. 【选项B】
C. 【选项C】
D. 【选项D】

[七选五]
第三节（共5小题；每小题2.5分，共12.5分）
根据短文内容，从短文后的选项中选出能填入空白处的最佳选项。选项中有两项为多余选项。

32. 【题干 / 空格位置说明】
A. 【选项A】
B. 【选项B】
C. 【选项C】
D. 【选项D】
E. 【选项E】
F. 【选项F】
G. 【选项G】

[完形填空]
第四节（共15小题；每小题1分，共15分）
阅读下面短文，从每题所给的 A、B、C、D 四个选项中选出可以填入空白处的最佳选项。

36. 【题干：请填写第36题（文中挖空处）】
A. 【选项A】
B. 【选项B】
C. 【选项C】
D. 【选项D】

[语法填空]
第五节（共10小题；每小题1.5分，共15分）
阅读下面短文，在空白处填入1个适当的单词或括号内单词的正确形式。

56. 【题干 / 空白处：如 The meeting ____ (hold) yesterday.】
【作答区域：填写答案】

[书面表达]
第六节（共2小题；共40分）
66. 【应用文写作题干：请填写写作情境、要点与要求】
【作文正文写在此处】

67. 【读后续写题干（如适用）：请填写原文与两段首句】
【续写正文写在此处】

${blankTail(['1','21','22','32','36','56','66','67'], {
  56: '【语法填空答案】', 66: '【参考范文与评分要点】', 67: '【参考范文与评分要点】',
  '66_e': '【审题要点、时态人称、要点覆盖与范文】', '67_e': '【情节衔接、语言要点与范文】'
})}`
  },
  物理: {
    content: `[单项选择题]
一、单项选择题（本题共7小题，每小题4分，共28分。每小题只有一项符合题意）

${CHOICE_SLOT(1)}

${CHOICE_SLOT(2)}

[多项选择题]
二、多项选择题（本题共3小题，每小题5分，共15分。全部选对得5分，选对但不全得3分，有错选得0分）

8. 【题干：请填写第8题】
A. 【选项A】
B. 【选项B】
C. 【选项C】
D. 【选项D】

[实验题]
三、实验题（本题共2小题，共16分）

11. 【题干：请填写第11题（实验原理、器材、步骤、数据处理）】
【作答区域：】

12. 【题干：请填写第12题】
【作答区域：】

[计算题]
四、计算题（本题共3小题，共41分。要求写出必要的文字说明、方程式和演算步骤）

13. 【题干：请填写第13题】
【解答过程：】

14. 【题干：请填写第14题】
【解答过程：】

15. 【题干：请填写第15题】
【解答过程：】

${blankTail(['1','2','3','4','5','6','7','8','9','10','11','12','13','14','15'], {
  11: '【参考答案与实验数据处理结果】', 12: '【参考答案】',
  13: '【参考答案与解题步骤】', 14: '【参考答案与解题步骤】', 15: '【参考答案与解题步骤】',
  '13_e': '【受力 / 运动 / 能量分析、关键方程与得分点】', '14_e': '【关键方程、单位与有效数字】', '15_e': '【物理过程分析与推导】'
})}`
  },
  化学: {
    content: `[选择题]
一、选择题（本题共15小题，每小题3分，共45分。每小题只有一项符合题意）

${CHOICE_SLOT(1)}

${CHOICE_SLOT(2)}

[非选择题]
二、非选择题（本题共4小题，共55分）

16. 【题干：请填写第16题（无机推断 / 元素化合物）】
【作答区域：方程式、现象、结论等】

17. 【题干：请填写第17题（化学反应原理：速率、平衡、电化学等）】
【作答区域：】

18. 【题干：请填写第18题（化学实验）】
【作答区域：】

19. 【题干：请填写第19题（有机化学基础 / 结构化学，按实际选考内容调整）】
【作答区域：】

${blankTail(['1','2','3','4','5','6','7','8','9','10','11','12','13','14','15','16','17','18','19'], {
  16: '【参考答案：方程式 / 化学式 / 现象】', 17: '【参考答案与计算过程】',
  18: '【参考答案：操作、现象与结论】', 19: '【参考答案：结构、方程式与合成路线】',
  '17_e': '【平衡常数、速率计算与关键推导】', '19_e': '【官能团转化与反应类型说明】'
})}`
  },
  生物: {
    content: `[选择题]
一、选择题（本题共15小题，每小题2分，共30分。每小题只有一项符合题意）

${CHOICE_SLOT(1)}

${CHOICE_SLOT(2)}

[非选择题]
二、非选择题（本题共5小题，共70分）

16. 【题干：请填写第16题（细胞结构 / 代谢等）】
【作答区域：】

17. 【题干：请填写第17题（生命活动调节）】
【作答区域：】

18. 【题干：请填写第18题（遗传与进化）】
【作答区域：】

19. 【题干：请填写第19题（生态 / 生物技术等）】
【作答区域：】

20. 【题干：请填写第20题（实验探究 / 选考模块，按实际调整）】
【作答区域：】

${blankTail(['1','2','3','4','5','6','7','8','9','10','11','12','13','14','15','16','17','18','19','20'], {
  16: '【参考答案】', 17: '【参考答案】', 18: '【参考答案：基因型 / 遗传图解等】',
  19: '【参考答案】', 20: '【参考答案与实验结论】',
  '18_e': '【遗传规律推导与概率计算】', '20_e': '【实验设计思路、结果与结论】'
})}`
  }
};

$('btnTemplate').addEventListener('click', () => {
  if (formDirty && $('content').value.trim() && !confirm('当前编辑内容尚未保存，填入空白模板会覆盖现有内容，确定继续吗？')) return;
  const grade = $('grade').value || '高一';
  const subj = $('subject').value || '语文';
  const tpl = BLANK_TEMPLATES[subj] || BLANK_TEMPLATES['语文'];
  const curTitle = $('title').value.trim();
  if (!curTitle || /(练习卷|原创|示例|模板)/.test(curTitle)) {
    $('title').value = `${grade}${subj}练习卷（空白填写模板）`;
  }
  $('note').value = 'AI 空白填写模板 · 题号 / 选项 / 答案与解析位置已排好，替换【】内容即可 · 非真题';
  $('content').value = tpl.content;
  formDirty = true;
  updateQCount();
  saveDraft();
  const ta = $('content');
  ta.focus();
  ta.scrollTop = 0;
  toast(`${subj}空白模板已填入：直接替换【】提示，即可填写、保存或导出 Word`);
});

$('btnSample').addEventListener('click', () => {
  if (formDirty && $('content').value.trim() && !confirm('当前编辑内容尚未保存，填入原创整卷会覆盖现有内容，确定继续吗？')) return;
  const grade = $('grade').value || '高一';
  const subj = $('subject').value || '语文';
  const pack = SUBJECT_PACKS[subj] || SAMPLE_EXAM;
  $('examType').value = '期末';
  $('title').value = pack.title || `${grade}上学期${subj}原创练习卷（一）`;
  $('note').value = pack.note || 'AI 原创模拟练习卷 · 非任何真题 · 仅供学习练习';
  $('content').value = pack.content;
  formDirty = true;
  updateQCount();
  saveDraft();
  const ta0 = $('content');
  ta0.focus();
  ta0.scrollTop = 0;
  toast(`${subj}原创整卷已填入，可直接保存或导出 Word`);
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
  alert('使用说明\n\n1. 点击底部「＋ 生成试卷」：可点「填入空白填写模板」按科目题型骨架直接填写，也可点「填入完整示例卷」参考六科 AI 原创整卷；选择年级、科目、考试类型并填写标题。\n2. 可先在「免费真题来源」里打开官方平台或用搜索模板找题；有公开网页链接时，也可在「从公开网页导入」粘贴网址抓取正文（仅限无需登录的公开页面，失败可手动复制）；还能导入 TXT/MD 文件。\n3. 用快捷模板或方括号标题分区：[听力原文] [阅读理解] [参考答案] [解析] 等；答案行会自动标红。\n4. 导出时可选「学生刷题版」，自动隐藏参考答案与解析分区。\n5. 可上传 PDF / 图片 / 听力音频等附件，保存在本机浏览器；听力音频在预览页可直接在线播放，也可下载，音频需自行合法取得。\n6. 列表支持搜索、科目筛选、复制试卷；点卡片「速刷」或顶部「⚡小题速刷」可逐题练习、自动收录错题。\n7. 语数英物化生六科均内置 AI 原创模拟整卷与空白填写模板，点「填入完整示例卷」或「填入空白填写模板」即可使用；题目为原创练习内容、非任何学校真题，可自行编辑增删；未保存内容刷新前会提醒。\n\n说明：本应用在本机浏览器保存记录与附件；不抓取需要登录、付费或受版权保护的真题与听力音频。');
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
  return qs.filter(q => {
    const joined = q.stem.join('')
      .replace(/【[^】]*】|\[[^\]]*\]/g, '')
      .replace(/[\s_\-（）()]/g, '');
    return joined.length > 0;
  });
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
