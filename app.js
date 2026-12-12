const byId = id => document.getElementById(id);
const storageKey = 'dafter-records-v1';
const form = byId('form');
const fields = form.elements;
const dayMs = 86400000;
const plans = { shared: 'اشتراك مشترك', private: 'اشتراك خاص' };
let records = [];
let customerGroups = new Map();
let editing;
let renewalSource;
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
  return record.whatsapp || t('اشتراك سابق بدون رقم');
}

function planLabel(record) {
  return plans[record.plan] ? t(plans[record.plan]) : record.customPlan || record.title;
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

function salesDate(record) {
  return record.saleDate || record.date;
}

function priceField(value) {
  if (value === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function payment(record) {
  const total = priceField(record.amount || record.salePrice);
  const paid = priceField(record.paid);
  if (total === null || paid === null) return null;
  return { total, paid, due: Math.max(0, total - paid) };
}

function financialTotals(sales) {
  const totals = new Map();
  for (const record of sales) {
    const currency = record.currency.trim().toUpperCase();
    const row = totals.get(currency) || { count: 0, sales: 0, cost: 0, profit: 0, paid: 0, due: 0, tracked: 0, withProfit: 0 };
    const margin = profit(record);
    const amounts = payment(record);
    row.count++;
    row.sales += priceField(record.salePrice) ?? 0;
    row.cost += priceField(record.wholesale) ?? 0;
    if (margin !== null) {
      row.profit += margin;
      row.withProfit++;
    }
    if (amounts) {
      row.paid += amounts.paid;
      row.due += amounts.due;
      row.tracked++;
    }
    totals.set(currency, row);
  }
  return totals;
}

function summaryCard(currency, facts) {
  const card = element('article', '', 'list-row financial-row');
  card.append(element('strong', currency || t('بدون عملة')));
  const list = element('dl', '', 'facts');
  for (const [label, value] of facts) {
    const fact = element('div', '');
    fact.append(element('dt', label), element('dd', value === null ? '—' : format.format(value)));
    list.append(fact);
  }
  card.append(list);
  return card;
}

function renderReports(sales) {
  const from = byId('reportFrom').value;
  const to = byId('reportTo').value;
  const container = byId('reportResults');
  if (from && to && from > to) {
    renderRows(container, [], t('تاريخ البداية لازم يكون قبل تاريخ النهاية.'));
    return;
  }
  const selected = sales.filter(record => (!from || salesDate(record) >= from) && (!to || salesDate(record) <= to));
  const rows = Array.from(financialTotals(selected), ([currency, row]) => summaryCard(currency, [
    [t('العمليات'), row.count], [t('المبيعات'), row.sales], [t('تكلفة الشراء'), row.cost],
    [t('الربح'), row.withProfit ? row.profit : null], [t('المقبوض'), row.tracked ? row.paid : null],
    [t('المتبقي'), row.tracked ? row.due : null]
  ]));
  renderRows(container, rows, t('ما في عمليات بيع ضمن الفترة.'));
}

function renderProfits(sales) {
  const today = localDateTime().slice(0, 10);
  const month = today.slice(0, 7);
  const periods = { profitDay: new Map(), profitMonth: new Map(), profitTotal: new Map() };
  const add = (period, currency, margin) => period.set(currency, (period.get(currency) || 0) + margin);

  for (const record of sales) {
    const margin = profit(record);
    const date = salesDate(record);
    if (date > today || margin === null) continue;
    const currency = record.currency.trim().toUpperCase();
    add(periods.profitTotal, currency, margin);
    if (date.startsWith(month)) add(periods.profitMonth, currency, margin);
    if (date === today) add(periods.profitDay, currency, margin);
  }

  byId('profitDayPeriod').textContent = today;
  byId('profitMonthPeriod').textContent = new Intl.DateTimeFormat(language(), {
    calendar: 'gregory', month: 'long', year: 'numeric', timeZone: 'UTC'
  }).format(new Date(month + '-01T00:00:00Z'));

  for (const [id, totals] of Object.entries(periods)) {
    const rows = Array.from(totals.keys()).sort().map(currency => {
      const total = totals.get(currency);
      const row = element('li', '');
      const value = element('bdi', format.format(Math.abs(total) < 0.000000005 ? 0 : total));
      row.append(value, element('bdi', currency || t('بدون عملة'), 'profit-currency'));
      return row;
    });
    renderRows(byId(id), rows, t('ما في أرباح مسجّلة'));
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
  if (!value || !['sale', 'stock', 'task'].includes(value.type) ||
      typeof value.id !== 'string' || !value.id ||
      typeof value.title !== 'string' || !value.title.trim() ||
      typeof value.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.date) ||
      !Number.isFinite(Date.parse(value.date))) {
    throw new Error('Invalid record');
  }
  const { id, type, date, title } = value;
  const record = { id, type, date, title };
  const keys = type !== 'task' ? ['customer', 'email', 'amount', 'currency', 'reference', 'whatsapp', 'time', 'supplier', 'duration', 'unit', 'plan', 'customPlan', 'endDate', 'supplierUrl', 'extra', 'wholesale', 'salePrice', 'password', 'saleDate', 'paid', 'renewedFrom'] : ['state'];
  for (const key of [...keys, 'notes']) {
    record[key] = typeof value[key] === 'string' ? value[key] : '';
  }
  if (type !== 'task' && record.unit === 'days' && typeof value.unitName === 'string' && value.unitName.trim() &&
      typeof value.unitDays === 'string' && Number.isInteger(Number(value.unitDays)) &&
      Number(value.unitDays) > 0 && Number.isInteger(Number(record.duration) / Number(value.unitDays))) {
    record.unitName = value.unitName.trim().slice(0, 60);
    record.unitDays = value.unitDays;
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
        byId('status').textContent = t('تعذّرت قراءة السجلات السابقة.');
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
    let result;
    const readRecords = () => { result = store.getAll(); };
    const request = update?.(store);
    if (request) request.addEventListener('success', readRecords);
    else readRecords();
    transaction.oncomplete = () => resolve(result.result.map(normalize));
    transaction.onabort = () => reject(transaction.error);
  });
}

async function save(update, newCustomerId) {
  records = await recordTransaction('readwrite', update);
  render();
  window.dispatchEvent(new CustomEvent('dafter-records-saved', { detail: { newCustomerId } }));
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
  if (!time) return element('span', t('المدة غير محددة'), 'badge');
  if (time.ended) return element('span', t('منتهي'), 'badge ended');
  if (!time.started) return element('span', t('لم يبدأ'), 'badge');
  return element('span', t('متبقي {count} يوم', { count: format.format(time.remaining) }),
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

function reminderAction(record) {
  const phone = phoneKey(record.whatsapp);
  const button = element('button', t('رسالة واتساب'), 'secondary');
  if (!phone) return null;
  button.onclick = () => {
    let recipient = phone;
    if (!/^(?:\+|00)/.test(record.whatsapp)) {
      const input = prompt(t('تأكد من رقم واتساب الدولي مع رمز الدولة.'), record.whatsapp);
      if (!input) return;
      recipient = phoneKey(input);
      if (!/^(?:\+|00)/.test(input.trim()) || !/^[1-9]\d{6,14}$/.test(recipient)) {
        byId('status').textContent = t('اكتب رقم واتساب بصيغة دولية تبدأ بـ + أو 00.');
        return;
      }
    }
    if (!/^[1-9]\d{6,14}$/.test(recipient)) {
      byId('status').textContent = t('راجع رقم واتساب الدولي.');
      return;
    }
    const message = t(timeline(record)?.ended ?
      'مرحباً، معك موجيتال. اشتراكك ({plan}) انتهى بتاريخ {date}. إذا بتحب تجدّده تواصل معنا.' :
      'مرحباً، معك موجيتال. اشتراكك ({plan}) ينتهي بتاريخ {date}. إذا بتحب تجدّده تواصل معنا.',
    { plan: planLabel(record), date: endDate(record) });
    window.open('https://wa.me/' + recipient + '?text=' + encodeURIComponent(message), '_blank', 'noopener,noreferrer');
  };
  return button;
}

function followUpRow(record) {
  const row = element('article', '', 'follow-up-row');
  const actions = element('div', '', 'actions');
  actions.append(link(t('جدّد الاشتراك'), '#renew/' + encodeURIComponent(record.id), 'button secondary'));
  const message = reminderAction(record);
  if (message) actions.append(message);
  row.append(subscriptionRow(record, planLabel(record) + ' · ' + endDate(record)), actions);
  return row;
}

function settlePaymentButton(record) {
  const button = element('button', t('تم الدفع'), 'primary');
  button.onclick = async () => {
    if (!confirm(t('تأكيد تسديد كامل المبلغ المتبقي؟'))) return;
    button.disabled = true;
    try {
      await save(store => {
        const request = store.get(record.id);
        request.onsuccess = () => {
          const current = request.result;
          if (!current || current.type !== 'sale') return;
          const amounts = payment(current);
          if (amounts?.due > 0) store.put({ ...current, paid: String(amounts.total) });
        };
        return request;
      });
      byId('status').textContent = t('تم حفظ السداد الكامل.');
    } catch {
      byId('status').textContent = t('تعذّر حفظ السداد.');
    } finally {
      button.disabled = false;
    }
  };
  return button;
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
  renderReports(sales);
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
  byId('done').textContent = format.format(tasks.filter(task => task.state === 'done').length);
  const renewed = new Set(sales.map(record => record.renewedFrom).filter(Boolean));
  const pending = due.filter(record => !renewed.has(record.id));
  byId('dueCount').textContent = format.format(pending.length);
  const today = localDateTime().slice(0, 10);
  const dueToday = pending.filter(record => endDate(record) === today);
  const upcoming = pending.filter(record => endDate(record) !== today);
  const expired = sales.filter(record => timeline(record)?.ended && !renewed.has(record.id));
  byId('dueTodayGroup').hidden = dueToday.length === 0;
  byId('upcomingGroup').hidden = upcoming.length === 0;
  byId('renewalsEmpty').hidden = pending.length + expired.length > 0;
  byId('expiredList').parentElement.hidden = expired.length === 0;
  byId('expiredCount').textContent = format.format(expired.length);
  renderRows(byId('dueToday'), dueToday.map(followUpRow), '');
  renderRows(byId('reminderList'), upcoming.map(followUpRow), '');
  renderRows(byId('expiredList'), expired.map(followUpRow), '');
  const balances = Array.from(financialTotals(sales), ([currency, row]) => row.tracked ?
    summaryCard(currency, [[t('المقبوض'), row.paid], [t('المتبقي'), row.due]]) : null).filter(Boolean);
  renderRows(byId('paymentSummary'), balances, t('ما في دفعات مسجّلة.'));
  const unpaid = sales.filter(record => payment(record)?.due > 0);
  byId('paymentDueGroup').hidden = unpaid.length === 0;
  renderRows(byId('paymentList'), unpaid.map(record => {
    const row = element('article', '', 'follow-up-row');
    const actions = element('div', '', 'actions');
    actions.append(settlePaymentButton(record),
      link(t('تسجيل دفعة'), '#edit/' + encodeURIComponent(record.id), 'button secondary'));
    row.append(subscriptionRow(record, t('المتبقي {amount}', { amount: money(payment(record).due, record.currency) })), actions);
    return row;
  }), t('ما في دفعات مستحقة مسجّلة.'));
  renderRows(byId('recentList'), sales.slice(0, 5).map(record => subscriptionRow(record)), t('أضف أول عميل عشان يظهر اشتراكه هون.'));

  customerGroups = groups;
  renderCustomerSearch();
  renderReuseOptions();
  renderRows(byId('inventoryList'), records.filter(record => record.type === 'stock').map(record => {
    const row = element('article', '', 'list-row');
    const info = element('span', '');
    info.append(element('strong', record.title),
      element('small', [planLabel(record), record.supplier, endDate(record)].filter(Boolean).join(' · ')));
    row.append(info, recordActions(record));
    return row;
  }), t('ما في حسابات بالمخزون.'));
  renderRows(byId('taskList'), tasks.map(record => {
    const row = element('article', '', 'list-row');
    const info = element('span', '');
    info.append(element('strong', record.title), element('small', [record.date, record.state === 'done' ? t('منجزة') : t('قيد التنفيذ'), record.notes].filter(Boolean).join(' · ')));
    row.append(info, recordActions(record));
    return row;
  }), t('ما في مهام مسجلة.'));
}

function renderCustomerSearch() {
  const search = byId('search').value.trim().toLowerCase();
  const phone = phoneKey(search);
  const rows = [];
  for (const group of customerGroups.values()) {
    if (!group.some(record => [record.whatsapp, record.title, planLabel(record), plans[record.plan] || '', record.supplier]
      .some(value => value.toLowerCase().includes(search)) || (phone && phoneKey(record.whatsapp).includes(phone)))) continue;
    const subtitle = group.length === 1 ? planLabel(group[0]) : t('{count} اشتراكات', { count: format.format(group.length) });
    rows.push(subscriptionRow(group[0], subtitle));
  }
  renderRows(byId('records'), rows, search ? t('ما في عملاء مطابقين للبحث.') : t('ما في عملاء مسجلين.'));
}

function recordActions(record) {
  const actions = element('div', '', 'actions');
  const remove = element('button', t('حذف'), 'secondary');
  remove.onclick = async () => {
    if (!confirm(t('حذف هذا السجل؟'))) return;
    try {
      await save(store => store.delete(record.id));
      if (record.type === 'sale') {
        if (records.some(item => item.type === 'sale' && customerKey(item) === customerKey(record))) showRoute();
        else location.hash = '#customers';
      }
      byId('status').textContent = t('تم حذف السجل.');
    } catch {
      byId('status').textContent = t('تعذّر حذف السجل.');
    }
  };
  if (record.type === 'sale') {
    actions.append(link(t('جدّد الاشتراك'), '#renew/' + encodeURIComponent(record.id), 'button primary'));
    if (endDate(record)) {
      const message = reminderAction(record);
      if (message) actions.append(message);
    }
  }
  actions.append(link(t('تعديل'), '#edit/' + encodeURIComponent(record.id), 'button secondary'), remove);
  return actions;
}

function renderCustomer(key) {
  const group = records.filter(record => record.type === 'sale' && customerKey(record) === key)
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  const detail = byId('detailContent');
  const heading = element('h1', group.length ? customerLabel(group[0]) : t('العميل غير موجود'));
  heading.id = 'detailTitle';
  heading.dir = 'auto';
  const header = element('header', '', group.length ? 'page-heading detail-heading' : 'page-heading');
  header.append(heading);
  detail.replaceChildren(header);
  if (group[0]?.whatsapp) {
    header.append(link(t('＋ إضافة اشتراك'), '#new/' + encodeURIComponent(key), 'button primary'));
  }
  for (const record of group) {
    const card = element('article', '', 'panel detail-card');
    const facts = element('dl', '', 'facts');
    const paymentFacts = element('dl', '', 'facts');
    const time = timeline(record);
    const url = supplierLink(record.supplierUrl);
    let supplier = record.supplier;
    if (url.startsWith('tel:')) {
      const phone = link(record.supplierUrl, url);
      phone.dir = 'ltr';
      supplier = element('span', record.supplier ? record.supplier + ' · ' : '');
      supplier.append(phone);
    } else if (url) {
      supplier = link(record.supplier || t('فتح رابط المورّد'), url);
      supplier.target = '_blank';
      supplier.rel = 'noopener noreferrer';
    }
    for (const [label, value, destination = facts] of [
      [t('الخدمة'), record.title === (plans[record.plan] || record.customPlan || record.title) ? '' : record.title],
      [t('تاريخ البيع'), salesDate(record)], [t('تاريخ التفعيل'), record.date], [t('وقت التفعيل'), record.time],
      [t('تاريخ الانتهاء'), time?.end], [t('مدّة الاشتراك'), time && t('{count} يوم', { count: format.format(time.total) })],
      [t('المدة المستهلكة'), time && t('{count} يوم', { count: format.format(time.consumed) })],
      [t('المورّد أو المنصّة'), supplier], [t('إيميل التفعيل'), record.email],
      [t('كلمة المرور'), record.password || (record.secret ? t('أعد إدخال كلمة المرور من شاشة التعديل لعرضها.') : '')],
      [t('مرجع كلمة المرور'), record.reference], [t('البيانات الإضافية'), record.extra], [t('ملاحظات'), record.notes],
      [t('سعر الشراء من المورّد (جملة)'), money(record.wholesale, record.currency), paymentFacts], [t('العملة'), record.currency, paymentFacts],
      [t('سعر البيع'), money(record.salePrice, record.currency), paymentFacts],
      [t('الربح'), money(profit(record), record.currency), paymentFacts],
      [t('المبلغ الإجمالي'), money(record.amount, record.currency), paymentFacts],
      [t('المبلغ المقبوض'), money(payment(record)?.paid ?? null, record.currency), paymentFacts],
      [t('المبلغ المتبقي'), money(payment(record)?.due ?? null, record.currency), paymentFacts],
      [t('حالة الدفع'), payment(record) ? payment(record).due <= 0 ? t('مدفوع') : payment(record).paid > 0 ? t('مدفوع جزئياً') : t('غير مدفوع') : t('دفعة غير مسجّلة'), paymentFacts]
    ]) {
      if (!value) continue;
      const fact = element('div', '');
      const description = element('dd', '');
      description.dir = 'auto';
      description.append(value);
      fact.append(element('dt', label), description);
      destination.append(fact);
    }
    const summary = element('div', '', 'subscription-heading');
    summary.append(element('h2', planLabel(record)), remainingBadge(record));
    card.append(summary, recordActions(record));
    if (paymentFacts.childElementCount) {
      const paymentPanel = element('section', '', 'detail-payments');
      paymentPanel.append(element('h3', t('الدفعات')), paymentFacts);
      card.append(paymentPanel);
    }
    card.append(facts);
    detail.append(card);
  }
}

function durationFromForm() {
  const { duration, unit, unitDays, unitName } = fields;
  if (unit.value !== 'custom') return { duration: duration.value, unit: unit.value };
  const days = Number(unitDays.value);
  const count = Number(duration.value);
  if (!unitName.value.trim() || !Number.isInteger(days) || days < 1 ||
      !Number.isInteger(count) || count < 1) return { duration: '', unit: 'days' };
  return { duration: String(count * days), unit: 'days' };
}

function restoreCustomUnit(record) {
  fields.unitName.value = record.unitName || '';
  fields.unitDays.value = record.unitDays || '';
  if (record.unitName && record.unitDays) {
    fields.unit.value = 'custom';
    fields.duration.value = Number(record.duration) / Number(record.unitDays);
  }
}

function updateFields() {
  const sale = fields.type.value === 'sale';
  const calendar = fields.term.value === 'calendar';
  const stock = fields.type.value === 'stock';
  const subscription = sale || stock;
  const custom = subscription && fields.plan.value === 'custom';
  byId('saleFields').hidden = !subscription;
  byId('identityFields').hidden = !subscription;
  byId('customerPhoneField').hidden = !sale;
  byId('saleDateField').hidden = !sale;
  byId('paymentFields').hidden = !sale;
  byId('salePriceField').hidden = !sale;
  byId('timeField').hidden = !subscription;
  byId('taskFields').hidden = subscription;
  for (const field of form.querySelectorAll('#saleFields input, #saleFields select, #saleFields textarea, #identityFields input, #identityFields select')) {
    field.disabled = !subscription || (!sale && field.closest('#customerPhoneField, #saleDateField, #salePriceField, #paymentFields'));
  }
  fields.time.disabled = !subscription;
  fields.whatsapp.required = sale;
  fields.saleDate.required = sale;
  fields.title.required = !subscription;
  fields.state.disabled = subscription;
  byId('customPlanField').hidden = !custom;
  fields.customPlan.disabled = !custom;
  fields.customPlan.required = custom;
  byId('durationFields').hidden = calendar;
  byId('endDateField').hidden = !calendar;
  fields.duration.disabled = !subscription || calendar;
  fields.duration.required = subscription && !calendar;
  fields.unit.disabled = !subscription || calendar;
  const customUnit = subscription && !calendar && fields.unit.value === 'custom';
  byId('customUnitFields').hidden = !customUnit;
  fields.unitName.disabled = fields.unitDays.disabled = !customUnit;
  fields.unitName.required = fields.unitDays.required = customUnit;
  fields.endDate.disabled = !subscription || !calendar;
  fields.endDate.required = subscription && calendar;
  fields.endDate.min = fields.date.value;
  byId('titleLabel').textContent = subscription ? t('اسم الخدمة (اختياري)') : t('عنوان المهمة');
  byId('dateLabel').textContent = subscription ? t('تاريخ التفعيل') : t('تاريخ المهمة');
  const end = subscription && endDate({
    date: fields.date.value, endDate: calendar ? fields.endDate.value : '',
    ...durationFromForm()
  });
  byId('expiryPreview').textContent = end && end > fields.date.value ? t('ينتهي في {date}', { date: end }) : '';
  byId('pricingTitle').textContent = stock ? t('تكلفة الشراء') : t('البيع والدفعات');
  const margin = profit({ salePrice: fields.salePrice.value, wholesale: fields.wholesale.value });
  byId('profitPreview').textContent = money(margin, fields.currency.value.trim()) || '—';
  const amounts = payment({ amount: fields.amount.value, salePrice: fields.salePrice.value, paid: fields.paid.value });
  byId('duePreview').textContent = amounts ? money(amounts.due, fields.currency.value.trim()) : '—';
}

function openEditor(record, type, groupKey, renewal) {
  editing = renewal ? undefined : record;
  renewalSource = renewal ? record : undefined;
  form.reset();
  byId('reuseSubscription').value = '';
  const now = localDateTime();
  fields.type.value = type;
  fields.date.value = now.slice(0, 10);
  fields.time.value = now.slice(11, 16);
  fields.saleDate.value = now.slice(0, 10);
  if (record) {
    for (const [name, value] of Object.entries(record)) {
      if (fields.namedItem(name) && value !== '') fields[name].value = value;
    }
    if (record.type !== 'task') {
      fields.saleDate.value = salesDate(record);
      fields.term.value = record.endDate ? 'calendar' : 'duration';
      restoreCustomUnit(record);
      if (!record.plan) {
        fields.plan.value = 'custom';
        fields.customPlan.value = record.title;
      }
    }
  } else if (groupKey) {
    fields.whatsapp.value = records.find(item => item.type === 'sale' && customerKey(item) === groupKey)?.whatsapp || '';
  }
  if (renewal) {
    const finish = endDate(record);
    const next = finish && finish + 'T' + (record.time || '00:00');
    const start = next && next > now.slice(0, 16) ? next : now.slice(0, 16);
    fields.date.value = start.slice(0, 10);
    fields.time.value = start.slice(11, 16);
    fields.saleDate.value = now.slice(0, 10);
    fields.paid.value = '';
    if (record.endDate) {
      const days = (Date.parse(record.endDate) - Date.parse(record.date)) / dayMs;
      fields.term.value = 'duration';
      fields.duration.value = Number.isFinite(days) && days > 0 ? days : 1;
      fields.unit.value = 'days';
      fields.endDate.value = '';
    }
  }
  renderReuseOptions();
  byId('entryHeading').textContent = type === 'stock' ? t('بيانات الحساب المخزّن') : type === 'sale' ? t('العميل والتفعيل') : t('بيانات المهمة');
  byId('formTitle').textContent = renewal ? t('تجديد الاشتراك') : record ? t('تعديل السجل') : type === 'task' ? t('إضافة مهمة') : type === 'stock' ? t('إضافة حساب للمخزون') : groupKey ? t('إضافة اشتراك') : t('إضافة عميل واشتراك');
  byId('cancel').href = type === 'task' ? '#tasks' : type === 'stock' ? '#inventory' : record || groupKey ? '#customer/' + encodeURIComponent(groupKey || customerKey(record)) : '#customers';
  byId('legacyPasswordHint').hidden = !record?.secret;
  byId('formError').textContent = '';
  updateFields();
}

function renderReuseOptions() {
  const reuse = byId('reuseSubscription');
  const reusable = !editing && !renewalSource && fields.type.value !== 'task' ? records.filter(item => item.type === 'sale' || item.type === 'stock')
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30) : [];
  const selected = reuse.value;
  reuse.replaceChildren(new Option(t('اختر اشتراكاً سابقاً'), ''),
    ...reusable.map(item => new Option([item.title, item.supplier, item.date].filter(Boolean).join(' · '), item.id)));
  if (reusable.some(item => item.id === selected)) reuse.value = selected;
  byId('reuseField').hidden = reusable.length === 0;
}

byId('reuseSubscription').onchange = event => {
  const source = records.find(item => item.id === event.target.value);
  if (!source) return;
  for (const name of ['title', 'plan', 'customPlan', 'supplier', 'supplierUrl', 'currency', 'wholesale', 'duration', 'unit']) {
    fields[name].value = source[name] || fields[name].defaultValue || '';
  }
  fields.plan.value ||= 'shared';
  fields.unit.value ||= 'months';
  restoreCustomUnit(source);
  if (fields.type.value === 'sale') fields.salePrice.value = source.salePrice || '';
  fields.term.value = 'duration';
  fields.endDate.value = '';
  if (source.endDate) {
    const days = (Date.parse(source.endDate) - Date.parse(source.date)) / dayMs;
    fields.duration.value = days > 0 ? days : '';
    fields.unit.value = 'days';
  }
  updateFields();
};

function renderWorkspaceTitle(section) {
  byId('workspaceTitle').textContent = section.id === 'detail'
    ? t('تفاصيل العميل')
    : byId(section.getAttribute('aria-labelledby')).textContent;
}

function showRoute({ initializeEditor = false, focus = false } = {}) {
  const [route, encoded] = location.hash.slice(1).split('/');
  let id;
  try { id = decodeURIComponent(encoded || ''); } catch { id = ''; }
  const record = (route === 'edit' || route === 'renew') && records.find(item => item.id === id);
  let screen = 'dashboard';
  if (route === 'customers' || route === 'tasks' || route === 'reports' || route === 'cloud' || route === 'inventory') screen = route;
  if (route === 'customer') screen = 'detail';
  if (route === 'new' || route === 'new-task' || route === 'new-stock' || record) {
    screen = 'editor';
    if (initializeEditor) openEditor(record || undefined, record?.type || (route === 'new-task' ? 'task' : route === 'new-stock' ? 'stock' : 'sale'), route === 'new' ? id : '', route === 'renew');
  }
  for (const section of document.querySelectorAll('.screen')) section.hidden = section.id !== screen;
  if (screen === 'detail') renderCustomer(id);
  renderWorkspaceTitle(byId(screen));
  const nav = screen === 'detail' || (screen === 'editor' && fields.type.value === 'sale') ? 'customers'
    : screen === 'editor' ? fields.type.value === 'stock' ? 'inventory' : 'tasks' : screen;
  for (const anchor of document.querySelectorAll('nav a')) {
    if (anchor.hash === '#' + nav) anchor.setAttribute('aria-current', 'page');
    else anchor.removeAttribute('aria-current');
  }
  const cloudLink = document.querySelector('.cloud-link');
  if (screen === 'cloud') cloudLink.setAttribute('aria-current', 'page');
  else cloudLink.removeAttribute('aria-current');
  if (initializeEditor) {
    document.querySelector('.data-menu').open = false;
    window.scrollTo(0, 0);
    if (route === 'reminder-list') byId('reminders').scrollIntoView({ block: 'start' });
  }
  if (focus) {
    const heading = route === 'reminder-list' ? byId('reminders').querySelector('h2') : byId(screen).querySelector('h1');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }
}

window.addEventListener('hashchange', () => showRoute({ initializeEditor: true, focus: true }));
document.querySelector('.skip-link').addEventListener('click', event => {
  event.preventDefault();
  byId('main-content').focus();
});
document.addEventListener('dafter-language-changed', event => {
  for (const id of ['status', 'formError', 'formTitle', 'entryHeading', 'backupTitle', 'backupSubmit', 'backupError']) {
    const node = byId(id);
    node.textContent = translateUiNotice(node.textContent, event.detail.previous);
  }
  if (!byId('editor').hidden) updateFields();
  render();
  if (location.hash.startsWith('#customer/')) showRoute();
  else renderWorkspaceTitle(document.querySelector('.screen:not([hidden])'));
});
form.addEventListener('input', updateFields);
form.onsubmit = async event => {
  event.preventDefault();
  const submit = event.submitter || form.querySelector('[type=submit]');
  if (submit.disabled) return;
  const current = editing;
  const previous = renewalSource;
  const route = location.hash;
  const { password, ...data } = Object.fromEntries(new FormData(form));
  for (const key of Object.keys(data)) data[key] = data[key].trim();
  if (data.type !== 'task') {
    const sale = data.type === 'sale';
    if (data.unit === 'custom') Object.assign(data, durationFromForm());
    const end = endDate(data);
    if ((sale && phoneKey(data.whatsapp).length < 7) || !end || end <= data.date ||
        (data.plan === 'custom' && !data.customPlan)) {
      byId('formError').textContent = sale ? t('راجع رقم واتساب العميل ونوع الاشتراك ومدّته.') : t('راجع نوع الاشتراك ومدّته.');
      return;
    }
    if (data.supplierUrl && !supplierLink(data.supplierUrl)) {
      byId('formError').textContent = t('أدخل رقم جوال المورّد أو رابط موقع أو واتساب صالح.');
      return;
    }
    const amounts = payment(data);
    if (sale && data.paid !== '' && (!amounts || amounts.paid > amounts.total)) {
      byId('formError').textContent = t('أضف المبلغ الإجمالي أو سعر البيع، وتأكد إن المقبوض ما بيتجاوز الإجمالي.');
      return;
    }
    data.title ||= plans[data.plan] || data.customPlan;
    if (sale) data.whatsapp = data.whatsapp.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) % 16));
    delete data.term;
  }
  if (!data.title) {
    byId('formError').textContent = t('اكتب عنوان المهمة.');
    return;
  }
  submit.disabled = true;
  try {
    const record = normalize({ ...data, password, renewedFrom: previous?.id || current?.renewedFrom, secret: (current || previous)?.secret, customer: (current || previous)?.customer, reference: (current || previous)?.reference, id: current?.id ?? crypto.randomUUID() });
    const newCustomer = record.type === 'sale' && !current && !previous &&
      !records.some(item => item.type === 'sale' && customerKey(item) === customerKey(record));
    await save(store => store.put(record), newCustomer ? record.id : undefined);
    if (location.hash === route) {
      byId('status').textContent = t('تم حفظ السجل.');
      location.hash = record.type === 'task' ? '#tasks' : record.type === 'stock' ? '#inventory' : '#customer/' + encodeURIComponent(customerKey(record));
    }
  } catch {
    byId('formError').textContent = t('تعذّر حفظ السجل. تأكد من فتح التطبيق عبر الرابط الآمن.');
  } finally {
    submit.disabled = false;
  }
};

byId('search').oninput = renderCustomerSearch;
byId('reportFrom').oninput = render;
byId('reportTo').oninput = render;
const backupDialog = byId('backupDialog');
let encryptedImport;

function openBackupDialog(file) {
  encryptedImport = file;
  byId('backupTitle').textContent = file ? t('فتح النسخة المشفّرة') : t('تنزيل نسخة مشفّرة');
  byId('backupSubmit').textContent = file ? t('استيراد') : t('تنزيل');
  byId('backupPassphrase').minLength = file ? 0 : 12;
  byId('backupError').textContent = '';
  byId('backupForm').reset();
  backupDialog.showModal();
}

async function importBackup(backup) {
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
  byId('status').textContent = t('السجلات المستوردة — {count}', { count: format.format(added) });
  if (location.hash.startsWith('#customer/')) showRoute();
}

byId('backup').onclick = () => openBackupDialog();
byId('backupCancel').onclick = () => backupDialog.close();
backupDialog.addEventListener('close', () => {
  encryptedImport = undefined;
  byId('backupForm').reset();
});
byId('backupForm').onsubmit = async event => {
  event.preventDefault();
  const passphrase = byId('backupPassphrase').value;
  const submit = byId('backupSubmit');
  if (submit.disabled) return;
  submit.disabled = true;
  byId('backupCancel').disabled = true;
  byId('backupError').textContent = '';
  const imported = encryptedImport;
  try {
    if (imported) {
      await importBackup(await decryptBackup(imported, passphrase));
    } else {
      const backup = await encryptBackup(records, passphrase);
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }));
      const download = link('', url);
      download.download = 'dafter-encrypted-backup.json';
      download.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    backupDialog.close();
  } catch {
    byId('backupError').textContent = imported ? t('تعذّر فتح النسخة. تأكد من عبارة الحماية.') : t('تعذّر تجهيز النسخة المشفّرة.');
  } finally {
    submit.disabled = false;
    byId('backupCancel').disabled = false;
  }
};
byId('restore').onclick = () => byId('file').click();
byId('file').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    const backup = JSON.parse(await file.text());
    if (backup.version === 2) openBackupDialog(backup);
    else await importBackup(backup);
  } catch {
    byId('status').textContent = t('تعذّر استيراد النسخة. اختر ملف نسخة احتياطية من دفتر الشغل.');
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
  showRoute({ initializeEditor: /^#(?:edit|new|renew)\//.test(location.hash) });
  window.dispatchEvent(new Event('dafter-records-ready'));
}).catch(() => {
  byId('status').textContent = t('تعذّر فتح قاعدة البيانات المحلية. تأكد من سماح المتصفح بالتخزين.');
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshCounts();
});
function refreshCounts() {
  render();
  if (location.hash.startsWith('#customer/')) showRoute();
}
setInterval(refreshCounts, 60000);
