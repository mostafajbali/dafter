// MOJITAL Dafter — Dashboard SVG Charts & Deduplicated Alerts Center (Vanilla JS Module)

(function initDafterDashboardWidgets(globalScope) {
  const READ_ALERTS_KEY = 'dafter-read-alerts-v1';

  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  }

  function getReadAlertsSet() {
    try { return new Set(JSON.parse(localStorage.getItem(READ_ALERTS_KEY) || '[]')); }
    catch { return new Set(); }
  }

  function saveReadAlertsSet(set) {
    try { localStorage.setItem(READ_ALERTS_KEY, JSON.stringify(Array.from(set).slice(-500))); }
    catch { /* Ignore storage quota errors */ }
  }

  function renderDashboardChart(totalBucket, sales = [], ctx) {
    const { byId, element, renderRows, timeline, format, t } = ctx;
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

  function renderAlertsCenter(sales = [], ctx) {
    const { byId, element, link, renderRows, localDateTime, timeline, endDate, customerLabel, customerKey, planLabel, format, t } = ctx;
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
        renderAlertsCenter(sales, ctx);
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
          renderAlertsCenter(sales, ctx);
        };
        actions.append(readBtn);
      }
      row.append(copy, actions);
      return row;
    });
    renderRows(listNode, rows, t('لا توجد تنبيهات اشتراكات حالياً.'));
  }

  globalScope.DafterDashboardWidgets = {
    renderDashboardChart,
    renderAlertsCenter
  };
})(typeof window !== 'undefined' ? window : globalThis);
