const byId = id => document.getElementById(id);
const storageKey = 'dafter-records-v1';
const form = byId('form');
const fields = form.elements;
const dialog = byId('editor');
const format = new Intl.NumberFormat('ar');
let records = [];
let editing;
let installPrompt;

function normalize(value) {
  if (!value || !['sale', 'task'].includes(value.type) ||
      typeof value.id !== 'string' || !value.id ||
      typeof value.title !== 'string' || !value.title.trim() ||
      typeof value.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.date) ||
      !Number.isFinite(Date.parse(value.date))) {
    throw new Error('Invalid record');
  }
  const { id, type, date, title } = value;
  const record = { id, type, date, title };
  const keys = type === 'sale' ? ['customer', 'email', 'amount', 'currency', 'reference'] : ['state'];
  for (const key of [...keys, 'notes']) {
    record[key] = typeof value[key] === 'string' ? value[key] : '';
  }
  return record;
}

try {
  records = JSON.parse(localStorage.getItem(storageKey) || '[]').map(normalize);
} catch {
  byId('status').textContent = 'تعذّرت قراءة البيانات المحلية.';
}

function save(next) {
  localStorage.setItem(storageKey, JSON.stringify(next));
  records = next;
  render();
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function render() {
  byId('sales').textContent = format.format(records.filter(record => record.type === 'sale').length);
  byId('done').textContent = format.format(records.filter(record => record.state === 'done').length);
  const search = byId('search').value.trim().toLowerCase();
  const filter = byId('filter').value;
  const visible = records.filter(record =>
    (!filter || filter === record.type) &&
    [record.title, record.customer, record.email, record.notes, record.date].some(
      value => value?.toLowerCase().includes(search)
    )
  ).sort((a, b) => b.date.localeCompare(a.date));
  const list = byId('records');
  list.replaceChildren();
  if (!visible.length) {
    list.append(element('p', records.length ? 'ما في سجلات مطابقة للبحث.' : 'ما في سجلات لسه. أضف أول عملية بيع أو مهمة.', 'empty'));
    return;
  }
  for (const record of visible) {
    const card = element('article', '');
    const date = element('time', record.date);
    date.dateTime = record.date;
    card.append(element('h3', record.title), date);
    const detail = record.type === 'sale'
      ? ['بيع خدمة', record.customer, record.email, [record.amount, record.currency].filter(Boolean).join(' ')]
      : ['مهمة', record.state === 'done' ? 'منجزة' : 'قيد التنفيذ'];
    card.append(element('p', detail.filter(Boolean).join(' · ')));
    if (record.reference) card.append(element('p', 'مرجع كلمة المرور — ' + record.reference));
    if (record.notes) card.append(element('p', record.notes));
    const actions = element('div', '', 'actions');
    const edit = element('button', 'تعديل', 'secondary');
    edit.onclick = () => openEditor(record);
    const remove = element('button', 'حذف', 'secondary');
    remove.onclick = () => {
      if (!confirm('حذف هذا السجل؟')) return;
      try {
        save(records.filter(item => item.id !== record.id));
        byId('status').textContent = 'تم حذف السجل.';
      } catch {
        byId('status').textContent = 'تعذّر حذف السجل.';
      }
    };
    actions.append(edit, remove);
    card.append(actions);
    list.append(card);
  }
}

function updateFields() {
  const sale = fields.type.value === 'sale';
  byId('saleFields').hidden = !sale;
  byId('taskFields').hidden = sale;
  for (const name of ['customer', 'email', 'amount', 'currency', 'reference']) fields[name].disabled = !sale;
  fields.state.disabled = sale;
  byId('titleLabel').textContent = sale ? 'الخدمة' : 'عنوان المهمة';
}

function openEditor(record) {
  editing = record;
  form.reset();
  const today = new Date();
  today.setMinutes(today.getMinutes() - today.getTimezoneOffset());
  fields.date.value = today.toISOString().slice(0, 10);
  if (record) {
    for (const [name, value] of Object.entries(record)) {
      if (fields.namedItem(name)) fields[name].value = value;
    }
  }
  byId('formTitle').textContent = record ? 'تعديل السجل' : 'سجل جديد';
  byId('formError').textContent = '';
  updateFields();
  dialog.showModal();
}

byId('add').onclick = () => openEditor();
byId('cancel').onclick = () => dialog.close();
fields.type.onchange = updateFields;
form.onsubmit = event => {
  event.preventDefault();
  try {
    const data = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
    if (!data.title) {
      byId('formError').textContent = 'اكتب اسم الخدمة أو عنوان المهمة.';
      return;
    }
    const record = normalize({ ...data, id: editing?.id ?? crypto.randomUUID() });
    save(editing ? records.map(item => item.id === editing.id ? record : item) : [record, ...records]);
    byId('status').textContent = 'تم حفظ السجل.';
    dialog.close();
  } catch {
    byId('formError').textContent = 'تعذّر حفظ السجل على الجهاز.';
  }
};

byId('search').oninput = render;
byId('filter').onchange = render;
byId('backup').onclick = () => {
  const blob = new Blob([JSON.stringify({ version: 1, records }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = element('a', '');
  link.href = url;
  link.download = 'dafter-backup.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
byId('restore').onclick = () => byId('file').click();
byId('file').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    const backup = JSON.parse(await file.text());
    if (backup.version !== 1 || !Array.isArray(backup.records)) throw new Error('Invalid backup');
    const merged = new Map(records.map(record => [record.id, record]));
    let added = 0;
    for (const record of backup.records.map(normalize)) {
      if (merged.has(record.id)) continue;
      merged.set(record.id, record);
      added++;
    }
    save([...merged.values()]);
    byId('status').textContent = 'السجلات المستوردة — ' + format.format(added);
  } catch {
    byId('status').textContent = 'تعذّر استيراد النسخة. اختر ملف نسخة احتياطية من دفتر الشغل.';
  }
};

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  byId('install').hidden = false;
});
byId('install').onclick = async () => {
  if (!installPrompt) return;
  const prompt = installPrompt;
  installPrompt = undefined;
  byId('install').hidden = true;
  await prompt.prompt();
};

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(console.error);
render();
