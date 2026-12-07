const byId = id => document.getElementById(id);
const storageKey = 'dafter-records-v1';
const form = byId('form');
const fields = form.elements;
const format = new Intl.NumberFormat('ar', { maximumFractionDigits: 8 });
const dayMs = 86400000;
const plans = { shared: 'اشتراك شهري مشترك', private: 'اشتراك شهري خاص' };
let records = [];
let editing;
let installPrompt;
let database;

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

function endDate(record) {
  return record.endDate || expiration(record.date, record.duration, record.unit);
}

function timeline(record) {
  const end = endDate(record);
  if (!end) return null;
  const clock = record.time || '00:00';
  const start = Date.parse(record.date + 'T' + clock + ':00Z');
  const finish = Date.parse(end + 'T' + clock + ':00Z');
  const now = Date.parse(localDateTime());
  if (!(finish > start)) return null;
  return {
    end,
    started: now >= start,
    ended: now >= finish,
    consumed: Math.max(0, Math.floor((Math.min(now, finish) - start) / dayMs)),
    remaining: Math.max(0, Math.ceil((finish - Math.max(now, start)) / dayMs)),
    total: Math.round((finish - start) / dayMs)
  };
}

function phoneKey(phone) {
  return phone.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) % 16))
    .replace(/[^0-9]/g, '').replace(/^00/, '');
}

function customerKey(record) {
  const phone = phoneKey(record.whatsapp);
  return phone ? 'phone-' + phone : 'record-' + record.id;
}

function customerLabel(record) {
  return record.whatsapp || 'اشتراك سابق بدون رقم';
}

function planLabel(record) {
  return plans[record.plan] || record.customPlan || record.title;
}

function profit(record) {
  if (!record.salePrice || !record.wholesale) return null;
  const value = Number(record.salePrice) - Number(record.wholesale);
  return Number.isFinite(value) ? value : null;
}

function money(value, currency) {
  if (value === null || value === '') return '';
  return [typeof value === 'number' ? format.format(value) : value, currency].filter(Boolean).join(' ');
}

function renderProfits(sales) {
  const today = localDateTime().slice(0, 10);
  const month = today.slice(0, 7);
  const periods = { profitDay: new Map(), profitMonth: new Map(), profitTotal: new Map() };
  const add = (period, currency, margin) => period.set(currency, (period.get(currency) || 0) + margin);

  for (const record of sales) {
    const margin = profit(record);
    if (record.date > today || margin === null) continue;
    const currency = record.currency.trim().toUpperCase();
    add(periods.profitTotal, currency, margin);
    if (record.date.startsWith(month)) add(periods.profitMonth, currency, margin);
    if (record.date === today) add(periods.profitDay, currency, margin);
  }

  byId('profitDayPeriod').textContent = today;
  byId('profitMonthPeriod').textContent = new Intl.DateTimeFormat('ar', {
    calendar: 'gregory', month: 'long', year: 'numeric', timeZone: 'UTC'
  }).format(new Date(month + '-01T00:00:00Z'));

  for (const [id, totals] of Object.entries(periods)) {
    const rows = Array.from(totals.keys()).sort().map(currency => {
      const total = totals.get(currency);
      const row = element('li', '');
      const value = element('bdi', format.format(Math.abs(total) < 0.000000005 ? 0 : total));
      row.append(value, element('bdi', currency || 'بدون عملة', 'profit-currency'));
      return row;
    });
    renderRows(byId(id), rows, 'ما في أرباح مسجّلة');
  }
}

function supplierLink(value) {
  const contact = value.trim();
  if (/^\+?[0-9٠-٩۰-۹][0-9٠-٩۰-۹ ().-]*$/.test(contact)) {
    const digits = contact.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) % 16)).replace(/[^0-9]/g, '');
    if (digits.length >= 7 && digits.length <= 17) {
      return 'tel:' + (contact.startsWith('+') ? '+' : '') + digits;
    }
  }
  try {
    const url = new URL(contact);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* Empty or invalid URL. */ }
  return '';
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
  const keys = type === 'sale' ? ['customer', 'email', 'amount', 'currency', 'reference', 'whatsapp', 'time', 'supplier', 'duration', 'unit', 'plan', 'customPlan', 'endDate', 'supplierUrl', 'extra', 'wholesale', 'salePrice', 'password'] : ['state'];
  for (const key of [...keys, 'notes']) {
    record[key] = typeof value[key] === 'string' ? value[key] : '';
  }
  const secret = value.secret;
  if (type === 'sale' && !record.password && secret && ['salt', 'iv', 'ciphertext'].every(key =>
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

function link(text, href, className) {
  const anchor = element('a', text, className);
  anchor.href = href;
  return anchor;
}

function remainingBadge(record) {
  const time = timeline(record);
  if (!time) return element('span', 'المدة غير محددة', 'badge');
  if (time.ended) return element('span', 'منتهي', 'badge ended');
  if (!time.started) return element('span', 'لم يبدأ', 'badge');
  return element('span', 'متبقي ' + format.format(time.remaining) + ' يوم',
    time.remaining <= 3 ? 'badge soon' : 'badge');
}

function subscriptionRow(record, subtitle = planLabel(record)) {
  const row = link('', '#customer/' + encodeURIComponent(customerKey(record)), 'list-row');
  const label = element('span', '');
  const phone = element('bdi', customerLabel(record));
  label.append(phone, element('small', subtitle));
  row.append(label, remainingBadge(record));
  return row;
}

function renderRows(container, rows, emptyMessage) {
  container.replaceChildren(...(rows.length ? rows : [element('p', emptyMessage, 'empty')]));
}

function render() {
  const sales = records.filter(record => record.type === 'sale')
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  const tasks = records.filter(record => record.type === 'task')
    .sort((a, b) => b.date.localeCompare(a.date));
  renderProfits(sales);
  const groups = new Map();
  for (const record of sales) {
    const key = customerKey(record);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  const active = sales.filter(record => {
    const time = timeline(record);
    return time?.started && !time.ended;
  });
  const due = active.filter(record => timeline(record).remaining <= 3)
    .sort((a, b) => endDate(a).localeCompare(endDate(b)));
  byId('customersCount').textContent = format.format(groups.size);
  byId('activeCount').textContent = format.format(active.length);
  byId('dueCount').textContent = format.format(due.length);
  byId('done').textContent = format.format(tasks.filter(task => task.state === 'done').length);
  renderRows(byId('reminderList'), due.map(record => subscriptionRow(record,
    planLabel(record) + ' · ' + endDate(record))), 'ما في اشتراكات بتنتهي خلال ٣ أيام.');
  renderRows(byId('recentList'), sales.slice(0, 5).map(record => subscriptionRow(record)), 'أضف أول عميل عشان يظهر اشتراكه هون.');

  const search = byId('search').value.trim().toLowerCase();
  const phone = phoneKey(search);
  const rows = [];
  for (const group of groups.values()) {
    if (!group.some(record => [record.whatsapp, record.title, planLabel(record), record.supplier]
      .some(value => value.toLowerCase().includes(search)) || (phone && phoneKey(record.whatsapp).includes(phone)))) continue;
    const subtitle = group.length === 1 ? planLabel(group[0]) : format.format(group.length) + ' اشتراكات';
    rows.push(subscriptionRow(group[0], subtitle));
  }
  renderRows(byId('records'), rows, search ? 'ما في عملاء مطابقين للبحث.' : 'ما في عملاء مسجلين.');
  renderRows(byId('taskList'), tasks.map(record => {
    const row = element('article', '', 'list-row');
    const info = element('span', '');
    info.append(element('strong', record.title), element('small', [record.date, record.state === 'done' ? 'منجزة' : 'قيد التنفيذ', record.notes].filter(Boolean).join(' · ')));
    row.append(info, recordActions(record));
    return row;
  }), 'ما في مهام مسجلة.');
}

function recordActions(record) {
  const actions = element('div', '', 'actions');
  const remove = element('button', 'حذف', 'secondary');
  remove.onclick = async () => {
    if (!confirm('حذف هذا السجل؟')) return;
    try {
      await save(store => store.delete(record.id));
      if (record.type === 'sale') {
        if (records.some(item => item.type === 'sale' && customerKey(item) === customerKey(record))) showRoute();
        else location.hash = '#customers';
      }
      byId('status').textContent = 'تم حذف السجل.';
    } catch {
      byId('status').textContent = 'تعذّر حذف السجل.';
    }
  };
  actions.append(link('تعديل', '#edit/' + encodeURIComponent(record.id), 'button secondary'), remove);
  return actions;
}

function renderCustomer(key) {
  const group = records.filter(record => record.type === 'sale' && customerKey(record) === key)
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  const detail = byId('detailContent');
  const heading = element('h1', group.length ? customerLabel(group[0]) : 'العميل غير موجود');
  heading.id = 'detailTitle';
  heading.dir = 'auto';
  const header = element('header', '', 'page-heading');
  header.append(heading);
  detail.replaceChildren(header);
  if (group[0]?.whatsapp) {
    header.append(link('＋ إضافة اشتراك', '#new/' + encodeURIComponent(key), 'button primary'));
  }
  for (const record of group) {
    const card = element('article', '', 'panel detail-card');
    const facts = element('dl', '', 'facts');
    const time = timeline(record);
    const url = supplierLink(record.supplierUrl);
    let supplier = record.supplier;
    if (url.startsWith('tel:')) {
      const phone = link(record.supplierUrl, url);
      phone.dir = 'ltr';
      supplier = element('span', record.supplier ? record.supplier + ' · ' : '');
      supplier.append(phone);
    } else if (url) {
      supplier = link(record.supplier || 'فتح رابط المورّد', url);
      supplier.target = '_blank';
      supplier.rel = 'noopener noreferrer';
    }
    for (const [label, value] of [
      ['الخدمة', record.title === planLabel(record) ? '' : record.title],
      ['تاريخ التفعيل', record.date], ['وقت التفعيل', record.time],
      ['تاريخ الانتهاء', time?.end], ['مدّة الاشتراك', time && format.format(time.total) + ' يوم'],
      ['المدة المستهلكة', time && format.format(time.consumed) + ' يوم'],
      ['المورّد أو المنصّة', supplier], ['إيميل التفعيل', record.email],
      ['كلمة المرور', record.password || (record.secret ? 'أعد إدخال كلمة المرور من شاشة التعديل لعرضها.' : '')],
      ['مرجع كلمة المرور', record.reference], ['البيانات الإضافية', record.extra], ['ملاحظات', record.notes],
      ['سعر الشراء من المورّد (جملة)', money(record.wholesale, record.currency)], ['العملة', record.currency],
      ['سعر البيع', money(record.salePrice, record.currency)],
      ['الربح', money(profit(record), record.currency)],
      ['المبلغ الإجمالي', money(record.amount, record.currency)]
    ]) {
      if (!value) continue;
      const fact = element('div', '');
      const description = element('dd', '');
      description.dir = 'auto';
      description.append(value);
      fact.append(element('dt', label), description);
      facts.append(fact);
    }
    card.append(element('h2', planLabel(record)), remainingBadge(record), facts, recordActions(record));
    detail.append(card);
  }
}

function updateFields() {
  const sale = fields.type.value === 'sale';
  const calendar = fields.term.value === 'calendar';
  const custom = sale && fields.plan.value === 'custom';
  byId('saleFields').hidden = !sale;
  byId('identityFields').hidden = !sale;
  byId('timeField').hidden = !sale;
  byId('taskFields').hidden = sale;
  for (const field of form.querySelectorAll('#saleFields input, #saleFields select, #saleFields textarea, #identityFields input, #identityFields select')) {
    field.disabled = !sale;
  }
  fields.time.disabled = !sale;
  fields.whatsapp.required = sale;
  fields.title.required = !sale;
  fields.state.disabled = sale;
  byId('customPlanField').hidden = !custom;
  fields.customPlan.disabled = !custom;
  fields.customPlan.required = custom;
  byId('durationFields').hidden = calendar;
  byId('endDateField').hidden = !calendar;
  fields.duration.disabled = !sale || calendar;
  fields.duration.required = sale && !calendar;
  fields.unit.disabled = !sale || calendar;
  fields.endDate.disabled = !sale || !calendar;
  fields.endDate.required = sale && calendar;
  fields.endDate.min = fields.date.value;
  byId('titleLabel').textContent = sale ? 'اسم الخدمة (اختياري)' : 'عنوان المهمة';
  byId('dateLabel').textContent = sale ? 'تاريخ التفعيل' : 'تاريخ المهمة';
  const end = sale && endDate({
    date: fields.date.value, endDate: calendar ? fields.endDate.value : '',
    duration: calendar ? '' : fields.duration.value, unit: fields.unit.value
  });
  byId('expiryPreview').textContent = end && end > fields.date.value ? 'ينتهي في ' + end : '';
  const margin = profit({ salePrice: fields.salePrice.value, wholesale: fields.wholesale.value });
  byId('profitPreview').textContent = money(margin, fields.currency.value.trim()) || '—';
}

function openEditor(record, type, groupKey) {
  editing = record;
  form.reset();
  const now = localDateTime();
  fields.type.value = type;
  fields.date.value = now.slice(0, 10);
  fields.time.value = now.slice(11, 16);
  if (record) {
    for (const [name, value] of Object.entries(record)) {
      if (fields.namedItem(name) && value !== '') fields[name].value = value;
    }
    if (record.type === 'sale') {
      fields.term.value = record.endDate ? 'calendar' : 'duration';
      if (!record.plan) {
        fields.plan.value = 'custom';
        fields.customPlan.value = record.title;
      }
    }
  } else if (groupKey) {
    fields.whatsapp.value = records.find(item => item.type === 'sale' && customerKey(item) === groupKey)?.whatsapp || '';
  }
  byId('entryHeading').textContent = type === 'sale' ? 'العميل والتفعيل' : 'بيانات المهمة';
  byId('formTitle').textContent = record ? 'تعديل السجل' : type === 'task' ? 'إضافة مهمة' : groupKey ? 'إضافة اشتراك' : 'إضافة عميل واشتراك';
  byId('cancel').href = type === 'task' ? '#tasks' : record || groupKey ? '#customer/' + encodeURIComponent(groupKey || customerKey(record)) : '#customers';
  byId('legacyPasswordHint').hidden = !record?.secret;
  byId('formError').textContent = '';
  updateFields();
}

function showRoute({ initializeEditor = false } = {}) {
  const [route, encoded] = location.hash.slice(1).split('/');
  let id;
  try { id = decodeURIComponent(encoded || ''); } catch { id = ''; }
  const record = route === 'edit' && records.find(item => item.id === id);
  let screen = 'dashboard';
  if (route === 'customers' || route === 'tasks') screen = route;
  if (route === 'customer') screen = 'detail';
  if (route === 'new' || route === 'new-task' || record) {
    screen = 'editor';
    if (initializeEditor) openEditor(record || undefined, record?.type || (route === 'new-task' ? 'task' : 'sale'), route === 'new' ? id : '');
  }
  for (const section of document.querySelectorAll('.screen')) section.hidden = section.id !== screen;
  if (screen === 'detail') renderCustomer(id);
  const nav = screen === 'detail' || (screen === 'editor' && fields.type.value === 'sale') ? 'customers'
    : screen === 'editor' ? 'tasks' : screen;
  for (const anchor of document.querySelectorAll('nav a')) {
    if (anchor.hash === '#' + nav) anchor.setAttribute('aria-current', 'page');
    else anchor.removeAttribute('aria-current');
  }
  if (initializeEditor) {
    window.scrollTo(0, 0);
    if (route === 'reminder-list') byId('reminders').scrollIntoView({ block: 'start' });
  }
}

window.addEventListener('hashchange', () => showRoute({ initializeEditor: true }));
form.addEventListener('input', updateFields);
form.onsubmit = async event => {
  event.preventDefault();
  const submit = event.submitter || form.querySelector('[type=submit]');
  if (submit.disabled) return;
  const current = editing;
  const route = location.hash;
  const { password, ...data } = Object.fromEntries(new FormData(form));
  for (const key of Object.keys(data)) data[key] = data[key].trim();
  if (data.type === 'sale') {
    const end = endDate(data);
    if (phoneKey(data.whatsapp).length < 7 || !end || end <= data.date ||
        (data.plan === 'custom' && !data.customPlan)) {
      byId('formError').textContent = 'راجع رقم واتساب العميل ونوع الاشتراك ومدّته.';
      return;
    }
    if (data.supplierUrl && !supplierLink(data.supplierUrl)) {
      byId('formError').textContent = 'أدخل رقم جوال المورّد أو رابط موقع أو واتساب صالح.';
      return;
    }
    data.title ||= planLabel(data);
    data.whatsapp = data.whatsapp.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) % 16));
    delete data.term;
  }
  if (!data.title) {
    byId('formError').textContent = 'اكتب عنوان المهمة.';
    return;
  }
  submit.disabled = true;
  try {
    const record = normalize({ ...data, password, secret: current?.secret, customer: current?.customer, reference: current?.reference, id: current?.id ?? crypto.randomUUID() });
    await save(store => store.put(record));
    if (location.hash === route) {
      byId('status').textContent = 'تم حفظ السجل.';
      location.hash = record.type === 'task' ? '#tasks' : '#customer/' + encodeURIComponent(customerKey(record));
    }
  } catch {
    byId('formError').textContent = 'تعذّر حفظ السجل. تأكد من فتح التطبيق عبر الرابط الآمن.';
  } finally {
    submit.disabled = false;
  }
};

byId('search').oninput = render;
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
showRoute({ initializeEditor: true });
openDatabase().then(async connection => {
  database = connection;
  records = await recordTransaction('readonly');
  render();
  showRoute({ initializeEditor: location.hash.startsWith('#edit/') || location.hash.startsWith('#new/') });
}).catch(() => {
  byId('status').textContent = 'تعذّر فتح قاعدة البيانات المحلية. تأكد من سماح المتصفح بالتخزين.';
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshCounts();
});
function refreshCounts() {
  render();
  if (location.hash.startsWith('#customer/')) showRoute();
}
setInterval(refreshCounts, 60000);
