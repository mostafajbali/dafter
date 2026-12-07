const byId = id => document.getElementById(id);
const storageKey = 'dafter-records-v1';
const form = byId('form');
const fields = form.elements;
const editor = byId('editor');
const format = new Intl.NumberFormat('ar');
let records = [];
let editing;
let installPrompt;
let database;
let unlockedRecord;

function localDateTime() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString();
}

function expiration(date, duration, unit) {
  const count = Number(duration);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(count) || count < 1 || count > 36500) return '';
  const result = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(result.getTime())) return '';
  if (unit === 'days') {
    result.setUTCDate(result.getUTCDate() + count);
  } else if (unit === 'months' || unit === 'years') {
    const day = result.getUTCDate();
    result.setUTCDate(1);
    result.setUTCMonth(result.getUTCMonth() + count * (unit === 'years' ? 12 : 1));
    const end = new Date(result);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    result.setUTCDate(Math.min(day, end.getUTCDate()));
  } else {
    return '';
  }
  if (result.getUTCFullYear() > 9999) return '';
  return result.toISOString().slice(0, 10);
}

function renderReminders() {
  const today = Date.parse(localDateTime().slice(0, 10));
  const list = byId('reminderList');
  list.replaceChildren();
  for (const record of records) {
    const end = expiration(record.date, record.duration, record.unit);
    const days = (Date.parse(end) - today) / 86400000;
    if (!(days >= 0 && days <= 3)) continue;
    const remaining = days === 0 ? 'ينتهي اليوم' : days === 1 ? 'باقي يوم واحد' : days === 2 ? 'باقي يومين' : 'باقي ٣ أيام';
    list.append(element('p', [record.customer, record.title, remaining, end].filter(Boolean).join(' · ')));
  }
  byId('reminders').hidden = !list.childElementCount;
}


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
  const keys = type === 'sale' ? ['customer', 'email', 'amount', 'currency', 'reference', 'whatsapp', 'time', 'supplier', 'duration', 'unit'] : ['state'];
  for (const key of [...keys, 'notes']) {
    record[key] = typeof value[key] === 'string' ? value[key] : '';
  }
  const secret = value.secret;
  if (type === 'sale' && secret && ['salt', 'iv', 'ciphertext'].every(key =>
    typeof secret[key] === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(secret[key]) && secret[key].length <= 4096
  )) {
    record.secret = { salt: secret.salt, iv: secret.iv, ciphertext: secret.ciphertext };
  }
  return record;
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('dafter', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('records', { keyPath: 'id' });
      try {
        const legacy = JSON.parse(localStorage.getItem(storageKey) || '[]');
        for (const value of legacy) {
          try { store.put(normalize(value)); } catch { /* Skip malformed legacy records. */ }
        }
      } catch {
        byId('status').textContent = 'تعذّرت قراءة السجلات السابقة.';
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function recordTransaction(mode, update) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('records', mode);
    const store = transaction.objectStore('records');
    update?.(store);
    const result = store.getAll();
    transaction.oncomplete = () => resolve(result.result.map(normalize));
    transaction.onabort = () => reject(transaction.error);
  });
}

async function save(update) {
  records = await recordTransaction('readwrite', update);
  render();
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function render() {
  renderReminders();
  byId('sales').textContent = format.format(records.filter(record => record.type === 'sale').length);
  byId('done').textContent = format.format(records.filter(record => record.state === 'done').length);
  const search = byId('search').value.trim().toLowerCase();
  const filter = byId('filter').value;
  const visible = records.filter(record =>
    (!filter || filter === record.type) &&
    [record.title, record.customer, record.email, record.whatsapp, record.supplier, record.notes, record.date].some(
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
    card.append(element('h3', record.customer || record.title), date);
    const detail = record.type === 'sale'
      ? [record.customer ? record.title : 'بيع خدمة', record.email, [record.amount, record.currency].filter(Boolean).join(' ')]
      : ['مهمة', record.state === 'done' ? 'منجزة' : 'قيد التنفيذ'];
    card.append(element('p', detail.filter(Boolean).join(' · ')));
    if (record.type === 'sale') {
      const end = expiration(record.date, record.duration, record.unit);
      if (record.time) card.append(element('p', 'وقت التفعيل — ' + record.time));
      if (record.whatsapp) card.append(element('p', 'واتساب — ' + record.whatsapp));
      if (record.supplier) card.append(element('p', 'مصدر الاشتراك — ' + record.supplier));
      if (end) {
        const unit = { days: 'يوم', months: 'شهر', years: 'سنة' }[record.unit];
        card.append(element('p', 'مدة الاشتراك — ' + format.format(record.duration) + ' ' + unit));
        card.append(element('p', 'تاريخ الانتهاء — ' + end));
      }
    }
    if (record.reference) card.append(element('p', 'مرجع كلمة المرور — ' + record.reference));
    if (record.notes) card.append(element('p', record.notes));
    const actions = element('div', '', 'actions');
    const edit = element('button', 'تعديل', 'secondary');
    edit.onclick = () => openEditor(record);
    const remove = element('button', 'حذف', 'secondary');
    remove.onclick = async () => {
      if (!confirm('حذف هذا السجل؟')) return;
      try {
        await save(store => store.delete(record.id));
        byId('status').textContent = 'تم حذف السجل.';
      } catch {
        byId('status').textContent = 'تعذّر حذف السجل.';
      }
    };
    actions.append(edit, remove);
    if (record.secret) {
      const showPassword = element('button', 'عرض كلمة السر', 'secondary');
      showPassword.onclick = () => {
        unlockedRecord = record;
        byId('unlock').showModal();
      };
      actions.append(showPassword);
    }
    card.append(actions);
    list.append(card);
  }
}

function updateFields() {
  const sale = fields.type.value === 'sale';
  byId('saleFields').hidden = !sale;
  byId('taskFields').hidden = sale;
  for (const field of byId('saleFields').querySelectorAll('input,select')) field.disabled = !sale;
  for (const name of ['customer', 'duration']) fields[name].required = sale;
  fields.state.disabled = sale;
  const protect = sale && fields.password.value !== '';
  byId('protection').hidden = !protect;
  fields.passphrase.disabled = !protect;
  fields.passphrase.required = protect;
  byId('titleLabel').textContent = sale ? 'الخدمة أو الاشتراك' : 'عنوان المهمة';
  byId('dateLabel').textContent = sale ? 'تاريخ التفعيل' : 'تاريخ المهمة';
  byId('formTitle').textContent = editing ? 'تعديل السجل' : sale ? 'إضافة عميل واشتراك' : 'إضافة مهمة';
  const end = sale && expiration(fields.date.value, fields.duration.value, fields.unit.value);
  byId('expiryPreview').textContent = end ? 'تاريخ الانتهاء — ' + end : '';
}

function openEditor(record, focus = true) {
  editing = record;
  form.reset();
  const now = localDateTime();
  fields.date.value = now.slice(0, 10);
  fields.time.value = now.slice(11, 16);
  if (record) {
    for (const [name, value] of Object.entries(record)) {
      if (fields.namedItem(name)) fields[name].value = value;
    }
    if (record.type === 'sale' && !record.duration) {
      fields.duration.value = '1';
      fields.unit.value = 'months';
    }
  }
  fields.password.placeholder = record?.secret ? 'اتركها فاضية للاحتفاظ بكلمة السر الحالية' : '';
  byId('formError').textContent = '';
  updateFields();
  if (focus) {
    editor.scrollIntoView({ block: 'start' });
    (fields.type.value === 'sale' ? fields.customer : fields.title).focus({ preventScroll: true });
  }
}

byId('add').onclick = () => openEditor();
byId('cancel').onclick = () => openEditor(undefined, false);
form.addEventListener('input', updateFields);
form.onsubmit = async event => {
  event.preventDefault();
  const submit = event.submitter || form.querySelector('[type=submit]');
  if (submit.disabled) return;
  const current = editing;
  const { password, passphrase, ...data } = Object.fromEntries(new FormData(form));
  for (const key of Object.keys(data)) data[key] = data[key].trim();
  if (!data.title || (data.type === 'sale' && (!data.customer || !expiration(data.date, data.duration, data.unit)))) {
    byId('formError').textContent = 'راجع اسم العميل والخدمة وتاريخ التفعيل ومدّة الاشتراك.';
    return;
  }
  const protection = passphrase?.normalize('NFC');
  if (password && (!protection || protection.trim().length < 12)) {
    byId('formError').textContent = 'اكتب عبارة حماية من ١٢ حرفاً على الأقل.';
    return;
  }
  submit.disabled = true;
  try {
    const secret = password ? await encryptPassword(password, protection) : current?.secret;
    const record = normalize({ ...data, secret, id: current?.id ?? crypto.randomUUID() });
    await save(store => store.put(record));
    byId('status').textContent = 'تم حفظ السجل.';
    if (editing === current) openEditor(undefined, false);
    byId('status').scrollIntoView({ block: 'nearest' });
  } catch {
    byId('formError').textContent = 'تعذّر حفظ السجل. تأكد من فتح التطبيق عبر الرابط الآمن.';
  } finally {
    submit.disabled = false;
  }
};

const unlock = byId('unlock');
const unlockForm = byId('unlockForm');
byId('closeUnlock').onclick = () => unlock.close();
unlock.addEventListener('close', () => {
  unlockedRecord = undefined;
  unlockForm.reset();
  byId('passwordResult').textContent = '';
});
unlockForm.onsubmit = async event => {
  event.preventDefault();
  const record = unlockedRecord;
  const result = byId('passwordResult');
  const passphrase = unlockForm.elements.passphrase;
  result.textContent = '';
  try {
    const password = await decryptPassword(record.secret, passphrase.value.normalize('NFC'));
    if (unlock.open && unlockedRecord === record) result.textContent = password;
  } catch {
    if (unlock.open && unlockedRecord === record) result.textContent = 'تعذّر فتح كلمة السر. تحقق من عبارة الحماية.';
  } finally {
    if (unlockedRecord === record) passphrase.value = '';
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
    const imported = backup.records.map(normalize);
    let added = 0;
    await save(store => {
      for (const record of imported) {
        const request = store.add(record);
        request.onsuccess = () => { added++; };
        request.onerror = event => {
          if (request.error.name !== 'ConstraintError') return;
          event.preventDefault();
          event.stopPropagation();
        };
      }
    });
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
openEditor(undefined, false);
openDatabase().then(async connection => {
  database = connection;
  records = await recordTransaction('readonly');
  render();
}).catch(() => {
  byId('status').textContent = 'تعذّر فتح قاعدة البيانات المحلية. تأكد من سماح المتصفح بالتخزين.';
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) renderReminders();
});
setInterval(renderReminders, 60000);
