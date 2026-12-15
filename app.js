const byId = id => document.getElementById(id);
const storageKey = 'dafter-records-v1';
const form = byId('form');
const fields = form.elements;
const dayMs = 86400000;
const plans = { shared: 'اشتراك مشترك', private: 'اشتراك خاص' };
let records = [];
let suppliersData = [];
let expensesData = [];
let paymentsData = [];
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
  if (record.customer && record.whatsapp) return `${record.customer} · ${record.whatsapp}`;
  return record.customer || record.whatsapp || t('اشتراك سابق بدون رقم');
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
  const selectedExpenses = expensesData.filter(item => !item.deleted_at && (!from || item.expense_date >= from) && (!to || item.expense_date <= to));
  const metrics = window.DafterCore.computeFinancialMetrics({
    sales: selected,
    payments: paymentsData,
    expenses: selectedExpenses,
    todayIso: to || '9999-12-31'
  });
  const totals = metrics.periods.total;
  const rows = Array.from(totals.keys()).sort().map(currency => {
    const row = totals.get(currency);
    return summaryCard(currency, [
      [t('العمليات'), row.count],
      [t('المبيعات'), row.sales],
      [t('تكلفة الشراء'), row.cost],
      [t('الربح'), row.expectedProfit],
      [t('الربح المحقق'), row.realizedProfit],
      [t('المصروفات'), row.expenses],
      [t('صافي الربح'), row.netProfit],
      [t('المقبوض'), row.collected],
      [t('المتبقي'), row.receivables],
      [t('صافي التدفق النقدي'), row.netCashFlow]
    ]);
  });
  renderRows(container, rows, t('ما في عمليات بيع ضمن الفترة.'));

  const breakdowns = window.DafterCore.computeBreakdownReports({ sales: selected, payments: paymentsData });
  const renderBreakdown = (targetId, items, emptyMsg) => {
    const target = byId(targetId);
    if (!target) return;
    const cards = items.map(item => summaryCard(`${item.label}${item.currency ? ' · ' + item.currency : ''}`, [
      [t('العمليات'), item.count],
      [t('المبيعات'), item.sales],
      [t('تكلفة الشراء'), item.cost],
      [t('المقبوض'), item.collected],
      [t('المتبقي'), item.receivables],
      [t('الربح المتوقع'), item.expectedProfit],
      [t('الربح المحقق'), item.realizedProfit]
    ]));
    renderRows(target, cards, emptyMsg);
  };
  renderBreakdown('reportByService', breakdowns.byService, t('ما في بيانات خدمات ضمن الفترة.'));
  renderBreakdown('reportBySupplier', breakdowns.bySupplier, t('ما في بيانات موردين ضمن الفترة.'));
  renderBreakdown('reportByCustomer', breakdowns.byCustomer, t('ما في بيانات عملاء ضمن الفترة.'));
}

function renderProfits(sales) {
  const today = localDateTime().slice(0, 10);
  const month = today.slice(0, 7);
  const metrics = window.DafterCore.computeFinancialMetrics({ sales, payments: paymentsData, expenses: expensesData, todayIso: today });

  byId('profitDayPeriod').textContent = today;
  if (byId('profitWeekPeriod')) byId('profitWeekPeriod').textContent = `${metrics.weekStart} — ${today}`;
  byId('profitMonthPeriod').textContent = new Intl.DateTimeFormat(language(), {
    calendar: 'gregory', month: 'long', year: 'numeric', timeZone: 'UTC'
  }).format(new Date(month + '-01T00:00:00Z'));

  const renderBucket = (elementId, bucket, field, emptyText) => {
    const node = byId(elementId);
    if (!node) return;
    const rows = Array.from(bucket.keys()).sort()
      .filter(cur => {
        const r = bucket.get(cur);
        return field === 'netProfit' ? (r.grossProfit !== 0 || r.expenses !== 0) : r.grossProfit !== 0 || r.count > 0;
      })
      .map(currency => {
        const total = bucket.get(currency)[field];
        const row = element('li', '');
        const value = element('bdi', format.format(Math.abs(total) < 0.000000005 ? 0 : total));
        row.append(value, element('bdi', currency || t('بدون عملة'), 'profit-currency'));
        return row;
      });
    renderRows(node, rows, emptyText);
  };

  renderBucket('profitDay', metrics.periods.day, 'grossProfit', t('ما في أرباح مسجّلة'));
  renderBucket('profitWeek', metrics.periods.week, 'grossProfit', t('ما في أرباح مسجّلة'));
  renderBucket('profitMonth', metrics.periods.month, 'grossProfit', t('ما في أرباح مسجّلة'));
  renderBucket('profitTotal', metrics.periods.total, 'grossProfit', t('ما في أرباح مسجّلة'));
  renderBucket('netProfitMonth', metrics.periods.month, 'netProfit', t('ما في أرباح مسجّلة'));
  renderDashboardChart(metrics.periods.total, sales);
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function renderDashboardChart(totalBucket, sales = []) {
  const chartNode = byId('dashboardChart');
  const rateNode = byId('heroCollectionRate');
  let totalBooked = 0;
  let totalCollected = 0;
  for (const row of totalBucket.values()) {
    totalBooked += row.sales || 0;
    totalCollected += row.collected || 0;
  }
  if (rateNode) {
    rateNode.textContent = totalBooked > 0 ? `${Math.min(100, Math.round((totalCollected / totalBooked) * 100))}%` : '—';
  }
  if (!chartNode) return;

  // Build SVG Donut chart for Subscription Health (Active / Expiring Soon / Expired)
  const renewed = new Set(sales.map(r => r.renewedFrom).filter(Boolean));
  let healthyCount = 0;
  let soonCount = 0;
  let expiredCount = 0;
  for (const r of sales) {
    if (renewed.has(r.id)) continue;
    const tm = timeline(r);
    if (!tm) continue;
    if (tm.ended) expiredCount++;
    else if (tm.started && tm.remaining <= 3) soonCount++;
    else if (tm.started) healthyCount++;
  }
  const donutTotal = healthyCount + soonCount + expiredCount;
  const bentoWrap = element('div', '', 'bento-charts-grid');

  if (donutTotal > 0) {
    const donutCard = element('div', '', 'bento-chart-card donut-card');
    donutCard.append(element('div', t('صحة الاشتراكات'), 'chart-group-title'));
    const donutLayout = element('div', '', 'donut-layout');
    const svg = svgEl('svg', { viewBox: '0 0 120 120', class: 'svg-donut', role: 'img', 'aria-label': t('توزيع حالات الاشتراكات') });
    const radius = 44;
    const circumference = 2 * Math.PI * radius;
    svg.append(svgEl('circle', { cx: 60, cy: 60, r: radius, fill: 'none', stroke: 'var(--line)', 'stroke-width': 14 }));
    const segments = [
      { count: healthyCount, color: '#16a34a', label: t('نشطة سليمة') },
      { count: soonCount, color: '#f59e0b', label: t('تنتهي خلال ٣ أيام') },
      { count: expiredCount, color: '#dc2626', label: t('منتهية') }
    ];
    let offset = 0;
    for (const seg of segments) {
      if (!seg.count) continue;
      const len = (seg.count / donutTotal) * circumference;
      svg.append(svgEl('circle', {
        cx: 60, cy: 60, r: radius, fill: 'none',
        stroke: seg.color, 'stroke-width': 14,
        'stroke-dasharray': `${len} ${circumference - len}`,
        'stroke-dashoffset': -offset,
        transform: 'rotate(-90 60 60)'
      }));
      offset += len;
    }
    const centerNum = svgEl('text', { x: 60, y: 58, 'text-anchor': 'middle', class: 'donut-center-num' });
    centerNum.textContent = format.format(donutTotal);
    const centerLbl = svgEl('text', { x: 60, y: 74, 'text-anchor': 'middle', class: 'donut-center-lbl' });
    centerLbl.textContent = t('اشتراك');
    svg.append(centerNum, centerLbl);

    const legend = element('ul', '', 'donut-legend');
    for (const seg of segments) {
      const li = element('li', '');
      const dot = element('span', '', 'legend-dot');
      dot.style.background = seg.color;
      li.append(dot, element('span', seg.label), element('strong', format.format(seg.count)));
      legend.append(li);
    }
    donutLayout.append(svg, legend);
    donutCard.append(donutLayout);
    bentoWrap.append(donutCard);
  }

  const groups = [];
  for (const currency of Array.from(totalBucket.keys()).sort()) {
    const row = totalBucket.get(currency);
    if (!row || (row.sales === 0 && row.cost === 0 && row.expenses === 0)) continue;
    const maxVal = Math.max(1, row.sales, row.cost, row.collected, row.receivables, Math.abs(row.expectedProfit), Math.abs(row.realizedProfit), Math.abs(row.netProfit));
    const group = element('div', '', 'bento-chart-card chart-group');
    group.append(element('div', `${t('الأداء المالي')} · ${currency || t('بدون عملة')}`, 'chart-group-title'));

    // Professional SVG Vertical Column Chart
    const colItems = [
      { label: t('المبيعات'), val: row.sales, color: '#163e31' },
      { label: t('المقبوض'), val: row.collected, color: '#16a34a' },
      { label: t('التكلفة'), val: row.cost, color: '#b45309' },
      { label: t('المتبقي'), val: row.receivables, color: '#f59e0b' },
      { label: t('ربح متوقع'), val: Math.max(0, row.expectedProfit), color: '#0f766e' },
      { label: t('ربح محقق'), val: Math.max(0, row.realizedProfit), color: '#22c55e' }
    ];
    const colSvg = svgEl('svg', { viewBox: '0 0 360 150', class: 'svg-columns', role: 'img', 'aria-label': currency || 'Financial chart' });
    for (let g = 0; g <= 3; g++) {
      const y = 18 + g * 32;
      colSvg.append(svgEl('line', { x1: 8, x2: 352, y1: y, y2: y, stroke: 'var(--line)', 'stroke-dasharray': '3 3', 'stroke-width': 1 }));
    }
    const barW = 34;
    const step = 56;
    colItems.forEach((item, idx) => {
      const x = 18 + idx * step;
      const h = item.val === 0 ? 3 : Math.max(6, Math.round((item.val / maxVal) * 96));
      const y = 114 - h;
      const rect = svgEl('rect', { x, y, width: barW, height: h, rx: 7, fill: item.color });
      const titleNode = svgEl('title');
      titleNode.textContent = `${item.label}: ${format.format(item.val)} ${currency}`;
      rect.append(titleNode);
      colSvg.append(rect);
      const valTxt = svgEl('text', { x: x + barW / 2, y: y - 5, 'text-anchor': 'middle', class: 'svg-col-val' });
      valTxt.textContent = format.format(Math.round(item.val * 10) / 10);
      const lblTxt = svgEl('text', { x: x + barW / 2, y: 136, 'text-anchor': 'middle', class: 'svg-col-lbl' });
      lblTxt.textContent = item.label;
      colSvg.append(valTxt, lblTxt);
    });
    group.append(colSvg);

    const bars = element('div', '', 'chart-bars');
    const items = [
      [t('المبيعات'), row.sales, ''],
      [t('المقبوض'), row.collected, 'collected'],
      [t('تكلفة الشراء'), row.cost, 'cost'],
      [t('المتبقي'), row.receivables, 'receivables'],
      [t('الربح المتوقع'), row.expectedProfit, row.expectedProfit < 0 ? 'negative' : 'profit'],
      [t('الربح المحقق'), row.realizedProfit, row.realizedProfit < 0 ? 'negative' : 'profit'],
      [t('صافي الربح'), row.netProfit, row.netProfit < 0 ? 'negative' : 'profit']
    ];
    for (const [label, val, cls] of items) {
      const barRow = element('div', '', 'chart-bar-row');
      const track = element('div', '', 'chart-bar-track');
      const fill = element('div', '', 'chart-bar-fill' + (cls ? ' ' + cls : ''));
      const pct = Math.min(100, Math.round((Math.abs(val) / maxVal) * 100));
      fill.style.width = (val === 0 ? 0 : Math.max(4, pct)) + '%';
      track.append(fill);
      barRow.append(element('span', label), track, element('strong', format.format(Math.abs(val) < 0.000000005 ? 0 : val)));
      bars.append(barRow);
    }
    group.append(bars);
    groups.push(group);
  }
  if (!groups.length && !donutTotal) {
    renderRows(chartNode, [], t('أضف مبيعات لعرض الرسم البياني المالي.'));
    return;
  }
  for (const g of groups) bentoWrap.append(g);
  chartNode.replaceChildren(bentoWrap);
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
  if (window.DafterSync?.openV2Database) return window.DafterSync.openV2Database();
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('dafter', 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('records')) {
        const store = request.result.createObjectStore('records', { keyPath: 'id' });
        try {
          const legacy = JSON.parse(localStorage.getItem(storageKey) || '[]');
          for (const value of legacy) {
            try { store.put(normalize(value)); } catch { /* Skip malformed legacy records. */ }
          }
        } catch {
          byId('status').textContent = t('تعذّرت قراءة السجلات السابقة.');
        }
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

async function mirrorRecordsToSyncEngine(changedRecord, deletedId, passphraseOverride) {
  if (!window.DafterSync || !window.DafterCore) return;
  try {
    if (deletedId) {
      const candidateIds = [deletedId];
      if (window.DafterCore && !window.DafterCore.isValidUuid(deletedId)) {
        candidateIds.push(await window.DafterCore.deterministicUuid('record:' + deletedId));
      }
      for (const cid of candidateIds) {
        const existingSub = await window.DafterSync.idbGet('subscriptions', cid);
        if (existingSub) await window.DafterSync.saveEntity('subscriptions', existingSub, { action: 'delete', baseSnapshot: existingSub });
        const existingTask = await window.DafterSync.idbGet('tasks', cid);
        if (existingTask) await window.DafterSync.saveEntity('tasks', existingTask, { action: 'delete', baseSnapshot: existingTask });
      }
      return;
    }
    if (!changedRecord) return;
    const phrase = passphraseOverride || (typeof syncPhrase === 'string' ? syncPhrase : '');
    const migrated = await window.DafterCore.migrateLegacyRecords([changedRecord], { passphrase: phrase });
    for (const c of migrated.customers) {
      const prev = await window.DafterSync.idbGet('customers', c.id);
      const next = prev ? { ...c, version: prev.version } : c;
      await window.DafterSync.saveEntity('customers', next, { baseSnapshot: prev });
    }
    for (const s of migrated.suppliers) {
      const prev = await window.DafterSync.idbGet('suppliers', s.id);
      const next = prev ? { ...s, version: prev.version } : s;
      await window.DafterSync.saveEntity('suppliers', next, { baseSnapshot: prev });
    }
    for (const sub of migrated.subscriptions) {
      const prev = await window.DafterSync.idbGet('subscriptions', sub.id);
      const next = prev
        ? {
            ...sub,
            version: prev.version,
            credentials_encrypted: sub.credentials_encrypted ?? (!phrase ? prev.credentials_encrypted : null)
          }
        : sub;
      await window.DafterSync.saveEntity('subscriptions', next, { baseSnapshot: prev });
    }
    for (const p of migrated.payments) {
      const prev = await window.DafterSync.idbGet('payments', p.id);
      if (!prev) await window.DafterSync.saveEntity('payments', p);
    }
    for (const tsk of migrated.tasks) {
      const prev = await window.DafterSync.idbGet('tasks', tsk.id);
      const next = prev ? { ...tsk, version: prev.version } : tsk;
      await window.DafterSync.saveEntity('tasks', next, { baseSnapshot: prev });
    }
  } catch { /* Keep local save resilient even if relational mirror skips */ }
}

async function save(update, newCustomerId, syncHint) {
  records = await recordTransaction('readwrite', update);
  if (syncHint?.record || syncHint?.deletedId) {
    await mirrorRecordsToSyncEngine(syncHint.record, syncHint.deletedId);
  }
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
  renderSuppliers(sales);
  renderExpenses();
  renderAlertsCenter(sales);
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

const ARCHIVED_CUSTOMERS_KEY = 'dafter-archived-customers-v1';
let activeCustomerFilter = 'all';

function getArchivedCustomersSet() {
  try { return new Set(JSON.parse(localStorage.getItem(ARCHIVED_CUSTOMERS_KEY) || '[]')); }
  catch { return new Set(); }
}
function saveArchivedCustomersSet(set) {
  try { localStorage.setItem(ARCHIVED_CUSTOMERS_KEY, JSON.stringify(Array.from(set))); } catch { /* Ignore */ }
}

function renderCustomerSearch() {
  const search = byId('search').value.trim().toLowerCase();
  const phone = phoneKey(search);
  const archivedSet = getArchivedCustomersSet();
  const rows = [];
  for (const [key, group] of customerGroups.entries()) {
    const isArchived = archivedSet.has(key);
    if (activeCustomerFilter === 'archived' && !isArchived) continue;
    if (activeCustomerFilter !== 'archived' && isArchived) continue;
    if (activeCustomerFilter === 'active' && !group.some(r => { const tm = timeline(r); return tm?.started && !tm.ended; })) continue;
    if (activeCustomerFilter === 'soon' && !group.some(r => { const tm = timeline(r); return tm?.started && !tm.ended && tm.remaining <= 3; })) continue;
    if (activeCustomerFilter === 'expired' && !group.some(r => timeline(r)?.ended)) continue;
    if (activeCustomerFilter === 'unpaid' && !group.some(r => payment(r)?.due > 0)) continue;
    if (!group.some(record => [record.customer, record.whatsapp, record.title, planLabel(record), plans[record.plan] || '', record.supplier]
      .some(value => (value || '').toLowerCase().includes(search)) || (phone && phoneKey(record.whatsapp).includes(phone)))) continue;
    const subtitle = group.length === 1 ? planLabel(group[0]) : t('{count} اشتراكات', { count: format.format(group.length) });
    rows.push(subscriptionRow(group[0], subtitle));
  }
  renderRows(byId('records'), rows, search || activeCustomerFilter !== 'all' ? t('ما في عملاء مطابقين للبحث.') : t('ما في عملاء مسجلين.'));
}

function recordActions(record) {
  const actions = element('div', '', 'actions');
  const remove = element('button', t('حذف'), 'secondary');
  remove.onclick = async () => {
    if (!confirm(t('حذف هذا السجل؟'))) return;
    try {
      await save(store => store.delete(record.id), undefined, { deletedId: record.id });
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
    const headerActions = element('div', '', 'actions');
    headerActions.append(link(t('＋ إضافة اشتراك'), '#new/' + encodeURIComponent(key), 'button primary'));
    const archivedSet = getArchivedCustomersSet();
    const isArchived = archivedSet.has(key);
    const archiveBtn = element('button', isArchived ? t('إلغاء الأرشفة') : t('أرشفة العميل'), 'secondary');
    archiveBtn.onclick = () => {
      const next = getArchivedCustomersSet();
      if (next.has(key)) next.delete(key); else next.add(key);
      saveArchivedCustomersSet(next);
      render();
      showRoute();
      byId('status').textContent = next.has(key) ? t('تمت أرشفة العميل.') : t('تمت استعادة العميل من الأرشيف.');
    };
    headerActions.append(archiveBtn);
    header.append(headerActions);
  }
  if (group.length) {
    const byCur = financialTotals(group);
    const kpiStrip = element('section', '', 'customer-kpi-strip');
    const makeKpi = (label, val) => {
      const box = element('div', '', 'customer-kpi-card');
      box.append(element('small', label), element('strong', val));
      return box;
    };
    kpiStrip.append(makeKpi(t('الاشتراكات'), format.format(group.length)));
    const salesStr = Array.from(byCur, ([c, r]) => money(r.sales, c)).filter(Boolean).join(' · ') || '—';
    const paidStr = Array.from(byCur, ([c, r]) => r.tracked ? money(r.paid, c) : '').filter(Boolean).join(' · ') || '—';
    const dueStr = Array.from(byCur, ([c, r]) => r.tracked ? money(r.due, c) : '').filter(Boolean).join(' · ') || '—';
    kpiStrip.append(
      makeKpi(t('إجمالي المشتريات'), salesStr),
      makeKpi(t('المقبوض'), paidStr),
      makeKpi(t('المتبقي'), dueStr)
    );
    detail.append(kpiStrip);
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
      const subPayments = paymentsData.filter(p => !p.deleted_at && p.subscription_id === record.id);
      if (subPayments.length) {
        const ledgerList = element('div', '', 'payment-ledger-list');
        for (const p of subPayments) {
          const item = element('div', '', 'payment-ledger-item');
          item.append(
            element('strong', money(Number(p.amount), p.currency || record.currency)),
            element('small', [p.paid_at, p.method, p.notes].filter(Boolean).join(' · '))
          );
          ledgerList.append(item);
        }
        paymentPanel.append(ledgerList);
      }
      const balance = payment(record);
      if (balance && balance.due > 0) {
        const payForm = document.createElement('form');
        payForm.className = 'inline-payment-form';
        const amtLabel = element('label', t('مبلغ الدفعة الجديدة'));
        const amtInput = document.createElement('input');
        amtInput.type = 'number';
        amtInput.min = '0.01';
        amtInput.max = String(balance.due);
        amtInput.step = 'any';
        amtInput.required = true;
        amtInput.placeholder = String(balance.due);
        amtLabel.append(amtInput);

        const methodLabel = element('label', t('طريقة الدفع'));
        const methodSelect = document.createElement('select');
        for (const [val, lbl] of [['cash', t('نقداً')], ['transfer', t('تحويل بنكي')], ['cliq', 'CliQ'], ['card', t('بطاقة')]]) {
          const opt = document.createElement('option');
          opt.value = val;
          opt.textContent = lbl;
          methodSelect.append(opt);
        }
        methodLabel.append(methodSelect);

        const payBtn = element('button', t('إضافة دفعة'), 'primary');
        payBtn.type = 'submit';
        payForm.append(amtLabel, methodLabel, payBtn);
        payForm.onsubmit = async ev => {
          ev.preventDefault();
          const addAmt = priceField(amtInput.value);
          if (!addAmt || addAmt <= 0) return;
          const newPaid = Math.min(balance.total, balance.paid + addAmt);
          const payDate = localDateTime().slice(0, 10);
          if (window.DafterSync) {
            await window.DafterSync.saveEntity('payments', {
              subscription_id: record.id,
              amount: addAmt,
              currency: (record.currency || '').trim().toUpperCase(),
              paid_at: payDate,
              method: methodSelect.value,
              notes: '',
              idempotency_key: `pay-${record.id}-${Date.now()}`
            });
          }
          await save(store => {
            const req = store.get(record.id);
            req.onsuccess = () => {
              if (req.result) store.put({ ...req.result, paid: String(newPaid) });
            };
            return req;
          }, undefined, { record: { ...record, paid: String(newPaid) } });
          await loadRelationalCaches();
          render();
          showRoute();
          byId('status').textContent = t('تم تسجيل الدفعة.');
        };
        paymentPanel.append(payForm);
      }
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
  if (route === 'customers' || route === 'tasks' || route === 'reports' || route === 'cloud' || route === 'inventory' || route === 'suppliers' || route === 'expenses') screen = route;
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
    const record = normalize({ ...data, password, renewedFrom: previous?.id || current?.renewedFrom, secret: (current || previous)?.secret, customer: data.customer ?? (current || previous)?.customer ?? '', reference: (current || previous)?.reference, id: current?.id ?? crypto.randomUUID() });
    const newCustomer = record.type === 'sale' && !current && !previous &&
      !records.some(item => item.type === 'sale' && customerKey(item) === customerKey(record));
    await save(store => store.put(record), newCustomer ? record.id : undefined, { record });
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

async function importBackup(backup, passphrase = '') {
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
  // Mirror all imported records into the relational cloud sync engine so they auto-upload to Supabase
  if (window.DafterSync && window.DafterCore && imported.length) {
    try {
      const phrase = passphrase || (typeof syncPhrase === 'string' ? syncPhrase : '');
      const migrated = await window.DafterCore.migrateLegacyRecords(imported, { passphrase: phrase });
      for (const c of migrated.customers) {
        const prev = await window.DafterSync.idbGet('customers', c.id);
        await window.DafterSync.saveEntity('customers', prev ? { ...c, version: prev.version } : c, { baseSnapshot: prev });
      }
      for (const s of migrated.suppliers) {
        const prev = await window.DafterSync.idbGet('suppliers', s.id);
        await window.DafterSync.saveEntity('suppliers', prev ? { ...s, version: prev.version } : s, { baseSnapshot: prev });
      }
      for (const sub of migrated.subscriptions) {
        const prev = await window.DafterSync.idbGet('subscriptions', sub.id);
        const next = prev ? { ...sub, version: prev.version, credentials_encrypted: sub.credentials_encrypted ?? prev.credentials_encrypted } : sub;
        await window.DafterSync.saveEntity('subscriptions', next, { baseSnapshot: prev });
      }
      for (const p of migrated.payments) {
        const prev = await window.DafterSync.idbGet('payments', p.id);
        if (!prev) await window.DafterSync.saveEntity('payments', p);
      }
      for (const tsk of migrated.tasks) {
        const prev = await window.DafterSync.idbGet('tasks', tsk.id);
        await window.DafterSync.saveEntity('tasks', prev ? { ...tsk, version: prev.version } : tsk, { baseSnapshot: prev });
      }
      await loadRelationalCaches();
      render();
      await window.DafterSync.flushOutbox();
      const remaining = await window.DafterSync.idbAll('sync_outbox');
      if (remaining.length === 0) {
        byId('status').textContent = t('السجلات المستوردة — {count}', { count: format.format(added) }) + ' · ' + t('تمت المزامنة السحابية بنجاح.');
      } else {
        byId('status').textContent = t('السجلات المستوردة — {count}', { count: format.format(added) }) + ` · بانتظار رفع (${format.format(remaining.length)}) — افتح المزامنة السحابية للتفاصيل.`;
      }
      if (location.hash.startsWith('#customer/')) showRoute();
      return;
    } catch { /* Keep local import intact even if cloud mirror partially skips */ }
  }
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
      await importBackup(await decryptBackup(imported, passphrase), passphrase);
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
  await loadRelationalCaches();
  render();
  showRoute({ initializeEditor: /^#(?:edit|new|renew)\//.test(location.hash) });
  window.dispatchEvent(new Event('dafter-records-ready'));
  if (window.DafterSync) window.DafterSync.refreshCountsAndStatus().catch(() => {});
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


// === MOJITAL Phase 2: Suppliers, Expenses, Sync Status Badge & Conflict UI ===
async function loadRelationalCaches() {
  if (!window.DafterSync) return;
  try {
    const [sups, exps, pays] = await Promise.all([
      window.DafterSync.idbAll('suppliers'),
      window.DafterSync.idbAll('expenses'),
      window.DafterSync.idbAll('payments')
    ]);
    suppliersData = sups.filter(item => !item.deleted_at);
    expensesData = exps.filter(item => !item.deleted_at);
    paymentsData = pays.filter(item => !item.deleted_at);
  } catch { /* Keep empty caches if stores not yet populated */ }
}

function renderSuppliers(sales = []) {
  const container = byId('suppliersList');
  if (!container) return;
  const merged = new Map();
  for (const sup of suppliersData) {
    merged.set(sup.name.trim().toLowerCase(), {
      id: sup.id, raw: sup, name: sup.name, contact: sup.contact || '', notes: sup.notes || '', count: 0, spend: new Map(), products: new Set()
    });
  }
  for (const rec of sales) {
    const name = (rec.supplier || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (!merged.has(key)) {
      merged.set(key, { id: null, raw: null, name, contact: rec.supplierUrl || '', notes: '', count: 0, spend: new Map(), products: new Set() });
    }
    const entry = merged.get(key);
    entry.count++;
    if (rec.title) entry.products.add(rec.title);
    const cost = priceField(rec.wholesale);
    if (cost !== null) {
      const cur = (rec.currency || '').trim().toUpperCase();
      entry.spend.set(cur, (entry.spend.get(cur) || 0) + cost);
    }
  }
  const rows = Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name)).map(entry => {
    const row = element('article', '', 'list-row');
    const info = element('span', '');
    const spendSummary = Array.from(entry.spend, ([c, v]) => money(v, c)).join(' · ');
    const subParts = [entry.contact, entry.count ? `${format.format(entry.count)} اشتراك` : '', spendSummary, entry.notes].filter(Boolean);
    info.append(element('strong', entry.name), element('small', subParts.join(' · ')));
    if (entry.products.size) {
      const tags = element('div', '', 'supplier-products');
      for (const prod of Array.from(entry.products).slice(0, 6)) {
        tags.append(element('span', prod, 'supplier-tag'));
      }
      info.append(tags);
    }
    row.append(info);
    const actions = element('div', '', 'actions');
    const url = supplierLink(entry.contact);
    if (url) {
      const anchor = link(url.startsWith('tel:') ? entry.contact : t('فتح رابط المورّد'), url, 'button secondary');
      if (!url.startsWith('tel:')) { anchor.target = '_blank'; anchor.rel = 'noopener noreferrer'; }
      actions.append(anchor);
    }
    const editBtn = element('button', t('تعديل'), 'secondary');
    editBtn.onclick = () => {
      if (byId('supplierNameInput')) byId('supplierNameInput').value = entry.name;
      if (byId('supplierContactInput')) byId('supplierContactInput').value = entry.contact || '';
      if (byId('supplierNotesInput')) byId('supplierNotesInput').value = entry.notes || '';
      byId('supplierNameInput')?.focus();
    };
    actions.append(editBtn);
    if (entry.raw && window.DafterSync) {
      const delBtn = element('button', t('حذف'), 'secondary');
      delBtn.onclick = async () => {
        if (!confirm(t('حذف هذا السجل؟'))) return;
        await window.DafterSync.saveEntity('suppliers', entry.raw, { action: 'delete', baseSnapshot: entry.raw });
        await loadRelationalCaches();
        render();
        byId('status').textContent = t('تم حذف المورّد.');
      };
      actions.append(delBtn);
    }
    row.append(actions);
    return row;
  });
  renderRows(container, rows, t('ما في موردين مسجلين.'));
}

let editingExpense = null;

function renderExpenses() {
  const listNode = byId('expensesList');
  const summaryNode = byId('expensesSummary');
  if (!listNode || !summaryNode) return;
  const active = [...expensesData].filter(e => !e.deleted_at)
    .sort((a, b) => String(b.expense_date || '').localeCompare(String(a.expense_date || '')));
  const totals = new Map();
  for (const item of active) {
    const cur = (item.currency || '').trim().toUpperCase();
    totals.set(cur, (totals.get(cur) || 0) + (priceField(item.amount) ?? 0));
  }
  const summaryRows = Array.from(totals, ([cur, val]) => summaryCard(cur, [[t('إجمالي المصروفات'), val]]));
  renderRows(summaryNode, summaryRows, t('ما في مصروفات مسجلة.'));

  const categoryLabels = {
    ads: t('إعلانات وتسويق'),
    tools: t('أدوات واستضافة'),
    refund: t('استرجاعات'),
    general: t('مصروف عام')
  };
  const rows = active.map(item => {
    const row = element('article', '', 'list-row');
    const info = element('span', '');
    info.append(
      element('strong', `${item.title} — ${money(Number(item.amount), item.currency)}`),
      element('small', [item.expense_date, categoryLabels[item.category] || item.category, item.notes].filter(Boolean).join(' · '))
    );
    const actions = element('div', '', 'actions');
    const editBtn = element('button', t('تعديل'), 'secondary');
    editBtn.onclick = () => {
      editingExpense = item;
      byId('expenseTitleInput').value = item.title || '';
      byId('expenseCategoryInput').value = item.category || 'general';
      byId('expenseAmountInput').value = item.amount ?? '';
      byId('expenseCurrencyInput').value = item.currency || '';
      byId('expenseDateInput').value = item.expense_date || localDateTime().slice(0, 10);
      byId('expenseNotesInput').value = item.notes || '';
      byId('expenseTitleInput').focus();
    };
    const remove = element('button', t('حذف'), 'secondary');
    remove.onclick = async () => {
      if (!confirm(t('حذف هذا السجل؟'))) return;
      if (editingExpense?.id === item.id) editingExpense = null;
      await window.DafterSync.saveEntity('expenses', item, { action: 'delete', baseSnapshot: item });
      await loadRelationalCaches();
      render();
      byId('status').textContent = t('تم حذف المصروف.');
    };
    actions.append(editBtn, remove);
    row.append(info, actions);
    return row;
  });
  renderRows(listNode, rows, t('ما في مصروفات مسجلة.'));
}

if (byId('supplierForm')) {
  byId('supplierForm').onsubmit = async event => {
    event.preventDefault();
    const name = byId('supplierNameInput').value.trim();
    const contact = byId('supplierContactInput').value.trim();
    const notes = byId('supplierNotesInput').value.trim();
    if (!name) return;
    const existing = suppliersData.find(s => s.name.trim().toLowerCase() === name.toLowerCase());
    await window.DafterSync.saveEntity('suppliers', {
      ...(existing || {}),
      name,
      contact,
      notes,
      is_active: true
    }, { baseSnapshot: existing || null });
    byId('supplierForm').reset();
    await loadRelationalCaches();
    render();
    byId('status').textContent = t('تم حفظ المورّد.');
  };
}

if (byId('expenseForm')) {
  byId('expenseDateInput').value = localDateTime().slice(0, 10);
  byId('expenseForm').onsubmit = async event => {
    event.preventDefault();
    const title = byId('expenseTitleInput').value.trim();
    const category = byId('expenseCategoryInput').value;
    const amount = priceField(byId('expenseAmountInput').value);
    const currency = byId('expenseCurrencyInput').value.trim().toUpperCase();
    const expense_date = byId('expenseDateInput').value;
    const notes = byId('expenseNotesInput').value.trim();
    if (!title || amount === null || !currency || !expense_date) return;
    const base = editingExpense;
    await window.DafterSync.saveEntity('expenses', {
      ...(base || {}),
      title, category, amount, currency, expense_date, notes
    }, { baseSnapshot: base || null });
    editingExpense = null;
    byId('expenseForm').reset();
    byId('expenseDateInput').value = localDateTime().slice(0, 10);
    await loadRelationalCaches();
    render();
    byId('status').textContent = base ? t('تم تحديث المصروف.') : t('تم حفظ المصروف.');
  };
}

function updateSyncBadge(detail) {
  const pill = byId('syncStatusBadge');
  if (!pill) return;
  const state = detail?.state || 'idle';
  pill.className = 'sync-pill ' + state;
  const pending = detail?.pending || 0;
  const conflicts = detail?.conflicts || 0;
  if (state === 'conflict' || conflicts > 0) {
    pill.textContent = `${t('تعارض مزامنة')} (${format.format(conflicts)})`;
  } else if (state === 'offline') {
    pill.textContent = pending > 0 ? `${t('أوفلاين')} (${format.format(pending)})` : t('أوفلاين');
  } else if (state === 'syncing') {
    pill.textContent = t('جارٍ المزامنة…');
  } else if (state === 'pending' && pending > 0) {
    pill.textContent = `${t('بانتظار المزامنة')} (${format.format(pending)})`;
  } else if (state === 'synced') {
    pill.textContent = t('متزامن');
  } else {
    pill.textContent = t('محلي');
  }
  const banner = byId('cloudConflictsNotice');
  if (banner) {
    banner.hidden = conflicts === 0;
    if (conflicts > 0) byId('cloudConflictsText').textContent = `${t('تعارض مزامنة')}: ${format.format(conflicts)}`;
  }
}

async function openConflictDialog() {
  const dialog = byId('conflictDialog');
  const list = byId('conflictList');
  if (!dialog || !list || !window.DafterSync) return;
  const conflicts = await window.DafterSync.idbAll('sync_conflicts');
  list.replaceChildren(...conflicts.map(c => {
    const card = element('article', '', 'conflict-card');
    card.append(element('strong', `${c.entity} · ${c.recordId.slice(0, 8)}`));
    const fieldsSummary = (c.collidingFields || []).map(f => `${f.field}: ${JSON.stringify(f.localValue)} ↔ ${JSON.stringify(f.remoteValue)}`).join(' | ');
    card.append(element('p', fieldsSummary));
    const actions = element('div', '', 'actions');
    const keepLocal = element('button', t('إبقاء نسخة هذا الجهاز'), 'primary');
    keepLocal.onclick = async () => {
      await window.DafterSync.resolveConflict(c.conflictId, 'local');
      await openConflictDialog();
    };
    const useRemote = element('button', t('اعتماد النسخة السحابية'), 'secondary');
    useRemote.onclick = async () => {
      await window.DafterSync.resolveConflict(c.conflictId, 'remote');
      await openConflictDialog();
    };
    actions.append(keepLocal, useRemote);
    card.append(actions);
    return card;
  }));
  if (!conflicts.length) dialog.close();
  else if (!dialog.open) dialog.showModal();
}

if (byId('openConflictsBtn')) byId('openConflictsBtn').onclick = openConflictDialog;
if (byId('conflictClose')) byId('conflictClose').onclick = () => byId('conflictDialog').close();

// === In-App Deduplicated Expiry Alerts (3-day & Due-Today) with Mark-as-Read ===
const READ_ALERTS_KEY = 'dafter-read-alerts-v1';
function getReadAlertsSet() {
  try { return new Set(JSON.parse(localStorage.getItem(READ_ALERTS_KEY) || '[]')); }
  catch { return new Set(); }
}
function saveReadAlertsSet(set) {
  try { localStorage.setItem(READ_ALERTS_KEY, JSON.stringify(Array.from(set).slice(-500))); } catch { /* Ignore */ }
}

function renderAlertsCenter(sales = []) {
  const listNode = byId('alertsList');
  const badgeNode = byId('alertsUnreadBadge');
  const markAllBtn = byId('markAllAlertsRead');
  if (!listNode) return;
  const readSet = getReadAlertsSet();
  const today = localDateTime().slice(0, 10);
  const renewed = new Set(sales.map(r => r.renewedFrom).filter(Boolean));
  const alerts = [];
  const seenKeys = new Set();

  for (const record of sales) {
    if (renewed.has(record.id)) continue;
    const time = timeline(record);
    const finish = endDate(record);
    if (!time || !finish) continue;
    let alertType = null;
    if (finish === today) alertType = 'due-today';
    else if (time.started && !time.ended && time.remaining <= 3) alertType = 'due-soon';
    if (!alertType) continue;
    const dedupKey = `${record.id}:${finish}:${alertType}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);
    alerts.push({ key: dedupKey, record, finish, alertType, read: readSet.has(dedupKey) });
  }

  const unreadCount = alerts.filter(a => !a.read).length;
  if (badgeNode) badgeNode.textContent = unreadCount ? format.format(unreadCount) : '';
  if (markAllBtn) {
    markAllBtn.hidden = unreadCount === 0;
    markAllBtn.onclick = () => {
      const next = getReadAlertsSet();
      for (const a of alerts) next.add(a.key);
      saveReadAlertsSet(next);
      renderAlertsCenter(sales);
    };
  }

  const rows = alerts.map(a => {
    const row = element('article', '', `alert-row ${a.alertType}${a.read ? '' : ' unread'}`);
    const copy = element('span', '');
    const title = a.alertType === 'due-today'
      ? `${customerLabel(a.record)} — ${planLabel(a.record)} (${t('ينتهي اليوم')})`
      : `${customerLabel(a.record)} — ${planLabel(a.record)} (${t('ينتهي خلال ٣ أيام')}: ${a.finish})`;
    copy.append(element('strong', title));
    const actions = element('div', '', 'actions');
    actions.append(link(t('عرض'), '#customer/' + encodeURIComponent(customerKey(a.record)), 'button secondary'));
    if (!a.read) {
      const readBtn = element('button', t('تمييز كمقروء'), 'secondary');
      readBtn.onclick = () => {
        const next = getReadAlertsSet();
        next.add(a.key);
        saveReadAlertsSet(next);
        renderAlertsCenter(sales);
      };
      actions.append(readBtn);
    }
    row.append(copy, actions);
    return row;
  });
  renderRows(listNode, rows, t('لا توجد تنبيهات اشتراكات حالياً.'));
}

// === Safe Synthetic Demo Data Loader (Localhost / LAN / Staging ONLY — never shown in Production) ===
const hName = location.hostname;
const canShowDemoLoader = ['localhost', '127.0.0.1', '::1', ''].includes(hName) ||
  /^192\.168\.\d{1,3}\.\d{1,3}$/.test(hName) ||
  /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hName) ||
  /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(hName) ||
  Boolean(window.DAFTER_ENV?.isStaging);
if (byId('stagingDemoPanel') && canShowDemoLoader) {
  byId('stagingDemoPanel').hidden = false;
  byId('loadDemoDataBtn').onclick = async () => {
    const today = localDateTime().slice(0, 10);
    const shift = days => {
      const d = new Date(today + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() + days);
      return d.toISOString().slice(0, 10);
    };
    const demoRecords = [
      normalize({
        id: 'demo-sub-1', type: 'sale', customer: 'أحمد العتيبي (تجريبي)', whatsapp: '+962790001001',
        title: 'ChatGPT Plus', plan: 'shared', date: shift(-28), time: '10:00', duration: '30', unit: 'days',
        saleDate: shift(-2), supplier: 'مورد السحابة الرقمية', supplierUrl: 'https://example.com/supplier-a',
        wholesale: '8', salePrice: '20', amount: '20', paid: '10', currency: 'USD', notes: 'دفعة أولى جزئية'
      }),
      normalize({
        id: 'demo-sub-2', type: 'sale', customer: 'سارة منصور (تجريبي)', whatsapp: '+962790001002',
        title: 'Canva Pro', plan: 'private', date: shift(-30), time: '12:00', duration: '30', unit: 'days',
        saleDate: today, supplier: 'مورد السحابة الرقمية', supplierUrl: 'https://example.com/supplier-a',
        wholesale: '5', salePrice: '15', amount: '15', paid: '15', currency: 'USD', notes: 'مدفوع بالكامل - ينتهي اليوم'
      }),
      normalize({
        id: 'demo-sub-3', type: 'sale', customer: 'خالد الحسن (تجريبي)', whatsapp: '+962790001003',
        title: 'Netflix 4K', plan: 'shared', date: shift(-5), time: '14:00', duration: '30', unit: 'days',
        saleDate: shift(-5), supplier: 'منصة الترفيه', supplierUrl: 'https://example.com/supplier-b',
        wholesale: '4', salePrice: '12', amount: '12', paid: '0', currency: 'USD', notes: 'ذمة مستحقة لم تُحصّل بعد'
      })
    ];
    await save(store => {
      for (const r of demoRecords) store.put(r);
      return store.getAll();
    });
    for (const r of demoRecords) await mirrorRecordsToSyncEngine(r);
    if (window.DafterSync && window.DafterCore) {
      const demoExpId = await window.DafterCore.deterministicUuid('demo-exp-1');
      await window.DafterSync.saveEntity('expenses', {
        id: demoExpId, title: 'إعلان تجريبي', category: 'ads', amount: 4, currency: 'USD', expense_date: today, notes: 'بيانات تجريبية'
      });
    }
    await loadRelationalCaches();
    render();
    byId('status').textContent = t('تم تحميل البيانات التجريبية الاصطناعية بنجاح.');
  };
}

// === Customer Filter Pills ===
if (byId('customerFilters')) {
  byId('customerFilters').onclick = event => {
    const btn = event.target.closest('button[data-filter]');
    if (!btn) return;
    activeCustomerFilter = btn.dataset.filter;
    for (const pill of byId('customerFilters').querySelectorAll('button[data-filter]')) {
      pill.classList.toggle('active', pill === btn);
    }
    renderCustomerSearch();
  };
}

// === Report Quick Date Presets & CSV Export ===
if (byId('reportPresets')) {
  byId('reportPresets').onclick = event => {
    const btn = event.target.closest('button[data-preset]');
    if (!btn) return;
    const today = localDateTime().slice(0, 10);
    const preset = btn.dataset.preset;
    const d = new Date(today + 'T00:00:00Z');
    if (preset === 'today') {
      byId('reportFrom').value = today;
      byId('reportTo').value = today;
    } else if (preset === 'week') {
      d.setUTCDate(d.getUTCDate() - 6);
      byId('reportFrom').value = d.toISOString().slice(0, 10);
      byId('reportTo').value = today;
    } else if (preset === 'month') {
      byId('reportFrom').value = today.slice(0, 7) + '-01';
      byId('reportTo').value = today;
    } else {
      byId('reportFrom').value = '';
      byId('reportTo').value = '';
    }
    for (const pill of byId('reportPresets').querySelectorAll('button[data-preset]')) {
      pill.classList.toggle('active', pill === btn);
    }
    renderReports(records.filter(r => r.type === 'sale'));
  };
}

if (byId('exportReportCsv')) {
  byId('exportReportCsv').onclick = () => {
    const from = byId('reportFrom').value;
    const to = byId('reportTo').value;
    const sales = records.filter(r => r.type === 'sale' && (!from || salesDate(r) >= from) && (!to || salesDate(r) <= to));
    const esc = val => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const header = ['التاريخ', 'العميل', 'واتساب', 'الخدمة', 'المورد', 'العملة', 'التكلفة', 'سعر البيع', 'المقبوض', 'المتبقي', 'الربح المتوقع', 'الربح المحقق'];
    const lines = [header.map(esc).join(',')];
    for (const r of sales) {
      const bal = window.DafterCore.computeSubscriptionBalance(r, paymentsData);
      const sp = priceField(r.salePrice) ?? 0;
      const wc = priceField(r.wholesale) ?? 0;
      const paidVal = bal ? bal.paid : 0;
      const dueVal = bal ? bal.due : sp;
      const expProfit = (priceField(r.salePrice) !== null && priceField(r.wholesale) !== null) ? sp - wc : '';
      const realProfit = expProfit !== '' ? Math.max(0, Math.min(paidVal, sp) - wc) : '';
      lines.push([salesDate(r), r.customer || '', r.whatsapp || '', r.title || planLabel(r), r.supplier || '', r.currency || '', wc, sp, paidVal, dueVal, expProfit, realProfit].map(esc).join(','));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = link('', url);
    a.download = `mojital-dafter-report-${localDateTime().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    byId('status').textContent = t('تم تصدير التقرير بصيغة CSV.');
  };
}

// === Live Bidirectional Projection: Relational Sync Stores -> UI Records ===
async function projectRelationalToRecords() {
  if (!window.DafterSync || !database) return;
  try {
    const [custs, sups, subs, pays, tsks] = await Promise.all([
      window.DafterSync.idbAll('customers'),
      window.DafterSync.idbAll('suppliers'),
      window.DafterSync.idbAll('subscriptions'),
      window.DafterSync.idbAll('payments'),
      window.DafterSync.idbAll('tasks')
    ]);
    const custMap = new Map(custs.map(c => [c.id, c]));
    const supMap = new Map(sups.map(s => [s.id, s]));
    const paySumMap = new Map();
    for (const p of pays) {
      if (p.deleted_at || !p.subscription_id) continue;
      paySumMap.set(p.subscription_id, (paySumMap.get(p.subscription_id) || 0) + (Number(p.amount) || 0));
    }
    const phrase = typeof syncPhrase === 'string' ? syncPhrase : '';
    const projected = [];
    const deletedIds = new Set();

    for (const sub of subs) {
      if (sub.deleted_at) { deletedIds.add(sub.id); continue; }
      const cust = custMap.get(sub.customer_id);
      const sup = supMap.get(sub.supplier_id);
      let creds = { email: '', password: '', extra: '', reference: '' };
      if (sub.credentials_encrypted && phrase && window.DafterCore?.decryptCredentials) {
        try { creds = await window.DafterCore.decryptCredentials(sub.credentials_encrypted, phrase); } catch { /* Locked */ }
      }
      const paidVal = paySumMap.has(sub.id) ? String(paySumMap.get(sub.id)) : '';
      try {
        projected.push(normalize({
          id: sub.id,
          type: sub.record_kind === 'stock' ? 'stock' : 'sale',
          customer: cust?.full_name || cust?.name || '',
          whatsapp: cust?.whatsapp_raw || cust?.whatsapp || '',
          title: sub.title || 'اشتراك',
          plan: sub.plan_type || '',
          customPlan: sub.custom_plan || '',
          date: sub.activation_date,
          time: sub.activation_time || '',
          duration: sub.duration_value ? String(sub.duration_value) : '',
          unit: sub.duration_unit || '',
          unitName: sub.custom_unit_name || '',
          unitDays: sub.custom_unit_days ? String(sub.custom_unit_days) : '',
          endDate: sub.end_date || '',
          saleDate: sub.sale_date || sub.activation_date,
          supplier: sup?.name || '',
          supplierUrl: sup?.contact || '',
          currency: sub.currency || '',
          wholesale: sub.wholesale_cost !== null && sub.wholesale_cost !== undefined ? String(sub.wholesale_cost) : '',
          salePrice: sub.sale_price !== null && sub.sale_price !== undefined ? String(sub.sale_price) : '',
          amount: sub.total_amount !== null && sub.total_amount !== undefined ? String(sub.total_amount) : '',
          paid: paidVal,
          renewedFrom: sub.renewed_from_id || '',
          email: creds.email,
          password: creds.password,
          extra: creds.extra,
          reference: creds.reference,
          notes: sub.notes || ''
        }));
      } catch { /* Skip malformed remote row */ }
    }
    for (const tsk of tsks) {
      if (tsk.deleted_at) { deletedIds.add(tsk.id); continue; }
      try {
        projected.push(normalize({
          id: tsk.id,
          type: 'task',
          title: tsk.title || 'مهمة',
          date: tsk.due_date,
          state: tsk.state === 'done' ? 'done' : 'open',
          notes: tsk.notes || ''
        }));
      } catch { /* Skip malformed remote task */ }
    }
    if (projected.length === 0 && deletedIds.size === 0) return;

    records = await recordTransaction('readwrite', store => {
      for (const delId of deletedIds) store.delete(delId);
      for (const rec of projected) store.put(rec);
      return store.getAll();
    });
  } catch { /* Keep existing local records intact */ }
}

window.addEventListener('dafter-sync-status', event => updateSyncBadge(event.detail));
window.addEventListener('dafter-relational-updated', async () => {
  await projectRelationalToRecords();
  await loadRelationalCaches();
  render();
  if (location.hash.startsWith('#customer/')) showRoute();
});
window.addEventListener('dafter-entity-changed', async event => {
  if (!event.detail?.remote) return;
  await projectRelationalToRecords();
  await loadRelationalCaches();
  render();
  if (location.hash.startsWith('#customer/')) showRoute();
});

if (window.DAFTER_ENV) {
  const banner = byId('stagingBanner');
  if (banner) banner.hidden = !window.DAFTER_ENV.isStaging;
  const envBadge = byId('cloudEnvLabel');
  if (envBadge) envBadge.textContent = language() === 'en' ? window.DAFTER_ENV.labelEn : window.DAFTER_ENV.labelAr;
}

// === Light / Executive Dark Mode Toggle ===
const THEME_KEY = 'dafter-theme';
function applyTheme(mode) {
  const isDark = mode === 'dark';
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  const btn = byId('themeToggle');
  if (btn) {
    btn.textContent = isDark ? '☀️' : '🌙';
    btn.setAttribute('aria-pressed', String(isDark));
  }
}
try {
  applyTheme(localStorage.getItem(THEME_KEY) || 'light');
} catch {
  applyTheme('light');
}
if (byId('themeToggle')) {
  byId('themeToggle').onclick = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch { /* Ignore */ }
  };
}

// === Live Sync Diagnostics Card & Mobile Bottom Bar Active State ===
async function renderSyncDiagnostics(statusDetail) {
  const host = byId('syncDiagnosticsCard');
  if (!host || !window.DafterSync) return;
  try {
    const [custs, sups, subs, pays, exps, tsks, outbox, conflicts] = await Promise.all([
      window.DafterSync.idbAll('customers'),
      window.DafterSync.idbAll('suppliers'),
      window.DafterSync.idbAll('subscriptions'),
      window.DafterSync.idbAll('payments'),
      window.DafterSync.idbAll('expenses'),
      window.DafterSync.idbAll('tasks'),
      window.DafterSync.idbAll('sync_outbox'),
      window.DafterSync.idbAll('sync_conflicts')
    ]);
    const st = statusDetail || window.DafterSync.getStatus();
    const envName = window.DAFTER_ENV?.isStaging ? 'Staging (دافتر سترنق)' : 'Production';
    const items = [
      [t('البيئة'), envName],
      [t('الاتصال'), navigator.onLine ? t('متصل') : t('أوفلاين')],
      [t('بانتظار الرفع'), format.format(outbox.length)],
      [t('التعارضات'), format.format(conflicts.length)],
      [t('السجلات المحلية'), format.format(subs.filter(x => !x.deleted_at).length + exps.filter(x => !x.deleted_at).length + tsks.filter(x => !x.deleted_at).length)],
      [t('العملاء / الموردون'), `${format.format(custs.filter(x => !x.deleted_at).length)} / ${format.format(sups.filter(x => !x.deleted_at).length)}`],
      [t('الدفعات'), format.format(pays.filter(x => !x.deleted_at).length)],
      [t('آخر مزامنة'), st.lastSyncedAt ? st.lastSyncedAt.slice(11, 19) : '—']
    ];
    const firstErrorOp = outbox.find(o => o.lastError);
    if (firstErrorOp) {
      items.push([t('آخر خطأ مزامنة'), `${firstErrorOp.entity}: ${firstErrorOp.lastError}`]);
    }
    const nodes = items.map(([lbl, val]) => {
      const box = element('div', '', 'sync-diag-item');
      box.append(element('small', lbl), element('strong', val));
      return box;
    });
    if (outbox.length > 0 && window.DafterSync.retryAllPendingNow) {
      const retryWrap = element('div', '', 'sync-diag-item');
      const retryBtn = element('button', t('إعادة محاولة الرفع الآن'), 'primary');
      retryBtn.onclick = async () => {
        retryBtn.disabled = true;
        await window.DafterSync.retryAllPendingNow();
        await projectRelationalToRecords();
        await loadRelationalCaches();
        render();
        await renderSyncDiagnostics();
      };
      retryWrap.append(retryBtn);
      nodes.push(retryWrap);
    }
    host.replaceChildren(...nodes);
  } catch { /* Ignore if DB not yet open */ }
}

function syncMobileBottomBar() {
  const hash = (location.hash || '#dashboard').replace(/^#/, '').split('/')[0] || 'dashboard';
  for (const a of document.querySelectorAll('.mobile-bottom-bar a[data-mobile-route]')) {
    const route = a.dataset.mobileRoute;
    const isMatch = route === hash || (route === 'customers' && hash === 'customer');
    a.classList.toggle('active', isMatch);
  }
}
window.addEventListener('hashchange', syncMobileBottomBar);
window.addEventListener('dafter-sync-status', e => renderSyncDiagnostics(e.detail));
window.addEventListener('dafter-records-ready', () => { syncMobileBottomBar(); renderSyncDiagnostics(); });
syncMobileBottomBar();

// === Full-Screen SaaS Auth Gate (Auto-Sync on Login, Rich Sign Up, Password Reset & Arabic Errors) ===
(function initAuthGate() {
  const gate = byId('authGate');
  const formEl = byId('authGateForm');
  const tabIn = byId('authTabSignIn');
  const tabUp = byId('authTabSignUp');
  const signUpFields = byId('authSignUpFields');
  const nameInput = byId('authGateName');
  const storeInput = byId('authGateStore');
  const phoneInput = byId('authGatePhone');
  const emailInput = byId('authGateEmail');
  const passInput = byId('authGatePassword');
  const confirmWrap = byId('authConfirmWrap');
  const confirmInput = byId('authGateConfirm');
  const togglePassBtn = byId('authTogglePassword');
  const strengthWrap = byId('authPasswordStrength');
  const strengthFill = byId('authStrengthFill');
  const strengthLabel = byId('authStrengthLabel');
  const signInHelpers = byId('authSignInHelpers');
  const forgotBtn = byId('authForgotBtn');
  const msgEl = byId('authGateMessage');
  const submitBtn = byId('authGateSubmit');
  const signOutBtn = byId('topSignOutBtn');
  const userBadge = byId('topUserBadge');
  if (!gate || !formEl) return;

  let mode = 'signin';
  const requireAuthGate = Boolean(window.DAFTER_ENV?.isStaging);

  function translateAuthError(rawMsg) {
    const m = String(rawMsg || '').toLowerCase();
    if (m.includes('invalid login credentials')) return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
    if (m.includes('user already registered') || m.includes('already been registered')) return 'هذا البريد الإلكتروني مسجّل مسبقاً. انتقل إلى «تسجيل الدخول».';
    if (m.includes('email not confirmed')) return 'لم يتم تأكيد البريد الإلكتروني بعد. افحص بريدك الإلكتروني لتفعيل الحساب.';
    if (m.includes('password should be at least') || m.includes('weak password')) return 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.';
    if (m.includes('invalid email') || m.includes('unable to validate email')) return 'يرجى إدخال بريد إلكتروني صحيح.';
    if (m.includes('rate limit') || m.includes('too many requests')) return 'محاولات كثيرة متتالية. انتظر دقيقة ثم أعد المحاولة.';
    return rawMsg || 'تعذّر إتمام العملية. تحقق من البيانات وحاول مجدداً.';
  }

  function updatePasswordStrength() {
    if (mode !== 'signup' || !strengthWrap) return;
    const val = passInput.value || '';
    if (!val) {
      strengthFill.style.width = '0%';
      strengthLabel.textContent = '';
      return;
    }
    let score = 0;
    if (val.length >= 8) score++;
    if (/[A-Z]/.test(val) && /[a-z]/.test(val)) score++;
    if (/\d/.test(val)) score++;
    if (/[^A-Za-z0-9]/.test(val)) score++;
    const levels = [
      { pct: '25%', color: '#dc2626', text: 'كلمة مرور ضعيفة (استخدم 8 أحرف على الأقل)' },
      { pct: '50%', color: '#f59e0b', text: 'كلمة مرور متوسطة (أضف أرقاماً أو أحرفاً كبيرة)' },
      { pct: '75%', color: '#0f766e', text: 'كلمة مرور جيدة' },
      { pct: '100%', color: '#16a34a', text: 'كلمة مرور قوية' }
    ];
    const lvl = levels[Math.max(0, Math.min(score - 1, 3))];
    strengthFill.style.width = lvl.pct;
    strengthFill.style.background = lvl.color;
    strengthLabel.textContent = lvl.text;
  }

  function setMode(nextMode) {
    mode = nextMode;
    const isUp = mode === 'signup';
    tabIn.classList.toggle('active', !isUp);
    tabUp.classList.toggle('active', isUp);
    tabIn.setAttribute('aria-selected', String(!isUp));
    tabUp.setAttribute('aria-selected', String(isUp));
    if (signUpFields) signUpFields.hidden = !isUp;
    if (confirmWrap) confirmWrap.hidden = !isUp;
    if (strengthWrap) strengthWrap.hidden = !isUp;
    if (signInHelpers) signInHelpers.hidden = isUp;
    for (const el of [nameInput, storeInput, phoneInput, confirmInput]) {
      if (el) el.disabled = !isUp;
    }
    if (nameInput) nameInput.required = isUp;
    if (confirmInput) confirmInput.required = isUp;
    passInput.autocomplete = isUp ? 'new-password' : 'current-password';
    submitBtn.textContent = isUp ? 'إنشاء حسابي الآن' : 'دخول إلى حسابي';
    msgEl.textContent = '';
    msgEl.classList.remove('success');
    updatePasswordStrength();
  }

  tabIn.onclick = () => setMode('signin');
  tabUp.onclick = () => setMode('signup');
  passInput.addEventListener('input', updatePasswordStrength);

  if (togglePassBtn) {
    togglePassBtn.onclick = () => {
      const showing = passInput.type === 'text';
      passInput.type = showing ? 'password' : 'text';
      if (confirmInput) confirmInput.type = showing ? 'password' : 'text';
      togglePassBtn.textContent = showing ? '👁️' : '🙈';
    };
  }

  if (forgotBtn) {
    forgotBtn.onclick = async () => {
      const email = emailInput.value.trim();
      msgEl.classList.remove('success');
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        msgEl.textContent = 'اكتب بريدك الإلكتروني أولاً ثم اضغط «نسيت كلمة المرور؟».';
        emailInput.focus();
        return;
      }
      forgotBtn.disabled = true;
      try {
        await window.DafterSync.resetPassword(email);
        msgEl.classList.add('success');
        msgEl.textContent = 'تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني.';
      } catch (err) {
        msgEl.textContent = translateAuthError(err?.message);
      } finally {
        forgotBtn.disabled = false;
      }
    };
  }

  function applyAuthUser(user) {
    const welcomeP = document.querySelector('.welcome-copy p');
    const legacyCloudSignIn = byId('cloudSignIn');
    if (user) {
      gate.hidden = true;
      if (byId('appSplash')) byId('appSplash').hidden = true;
      if (legacyCloudSignIn) legacyCloudSignIn.hidden = true;
      const meta = user.user_metadata || {};
      const displayName = meta.full_name || user.email?.split('@')[0] || '';
      const storeName = meta.store_name || '';
      if (userBadge) {
        userBadge.hidden = false;
        userBadge.textContent = displayName;
        userBadge.title = [displayName, storeName, user.email].filter(Boolean).join(' · ');
      }
      if (welcomeP && displayName) {
        welcomeP.textContent = storeName
          ? `مرحباً بعودتك، ${displayName} — ${storeName}`
          : `مرحباً بعودتك، ${displayName}`;
      }
      if (signOutBtn) {
        signOutBtn.hidden = false;
        signOutBtn.title = user.email || '';
      }
    } else {
      if (userBadge) userBadge.hidden = true;
      if (signOutBtn) signOutBtn.hidden = true;
      if (legacyCloudSignIn) legacyCloudSignIn.hidden = false;
      if (welcomeP) welcomeP.textContent = t('مرحباً بعودتك');
      if (byId('appSplash')) byId('appSplash').hidden = true;
      if (requireAuthGate) gate.hidden = false;
    }
  }

  formEl.onsubmit = async event => {
    event.preventDefault();
    if (!window.DafterSync) return;
    const email = emailInput.value.trim();
    const password = passInput.value;
    msgEl.textContent = '';
    msgEl.classList.remove('success');

    if (mode === 'signup') {
      const fullName = nameInput?.value.trim() || '';
      if (fullName.length < 2) {
        msgEl.textContent = 'يرجى إدخال اسمك الكامل (حرفين على الأقل).';
        nameInput?.focus();
        return;
      }
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        msgEl.textContent = 'يرجى إدخال بريد إلكتروني صحيح.';
        emailInput.focus();
        return;
      }
      if (password.length < 8) {
        msgEl.textContent = 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.';
        passInput.focus();
        return;
      }
      if (confirmInput && confirmInput.value !== password) {
        msgEl.textContent = 'كلمتا المرور غير متطابقتين.';
        confirmInput.focus();
        return;
      }
    } else {
      if (!email || !password) {
        msgEl.textContent = 'يرجى إدخال البريد الإلكتروني وكلمة المرور.';
        return;
      }
    }

    submitBtn.disabled = true;
    try {
      if (mode === 'signup') {
        const res = await window.DafterSync.signUpWithEmail(email, password, {
          full_name: nameInput?.value.trim() || '',
          store_name: storeInput?.value.trim() || '',
          phone: phoneInput?.value.trim() || ''
        });
        if (res.needsConfirmation) {
          msgEl.classList.add('success');
          msgEl.textContent = 'تم إنشاء حسابك بنجاح! افحص بريدك الإلكتروني لتأكيد الحساب ثم سجّل الدخول.';
          setMode('signin');
        } else {
          applyAuthUser(res.user);
          await projectRelationalToRecords();
          await loadRelationalCaches();
          render();
          byId('status').textContent = 'مرحباً بك! تم إنشاء حسابك وحفظ ملفك الشخصي وتفعيل المزامنة التلقائية.';
        }
      } else {
        const res = await window.DafterSync.signInWithEmail(email, password);
        applyAuthUser(res.user);
        await projectRelationalToRecords();
        await loadRelationalCaches();
        render();
        byId('status').textContent = 'تم تسجيل الدخول وجلب جميع بياناتك تلقائياً.';
      }
    } catch (err) {
      msgEl.textContent = translateAuthError(err?.message);
    } finally {
      submitBtn.disabled = false;
    }
  };

  if (signOutBtn) {
    signOutBtn.onclick = async () => {
      if (!window.DafterSync) return;
      await window.DafterSync.signOutAndClearLocal();
      records = [];
      suppliersData = [];
      expensesData = [];
      paymentsData = [];
      render();
      applyAuthUser(null);
      byId('status').textContent = 'تم تسجيل الخروج بنجاح.';
    };
  }

  window.addEventListener('dafter-auth-changed', async ev => {
    const user = ev.detail?.user || null;
    applyAuthUser(user);
    if (user) {
      await projectRelationalToRecords();
      await loadRelationalCaches();
      render();
    }
  });

  if (requireAuthGate && window.DafterSync) {
    const splash = byId('appSplash');
    if (splash) splash.hidden = false;
    gate.hidden = true;
    window.addEventListener('dafter-records-ready', async () => {
      try {
        const user = await window.DafterSync.restoreAuthSession();
        applyAuthUser(user);
        if (user) {
          await projectRelationalToRecords();
          await loadRelationalCaches();
          render();
        }
      } finally {
        if (splash) splash.hidden = true;
      }
    });
  }
})();
