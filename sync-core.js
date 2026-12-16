// MOJITAL Dafter — Pure Sync, Financial, Migration, and Hybrid Encryption Core
// Works directly in browser (window.DafterCore) and Node.js (module.exports) with zero build step.

(function initDafterCore(globalScope) {
  const SYNC_ENTITIES = Object.freeze([
    'customers',
    'suppliers',
    'subscriptions',
    'payments',
    'expenses',
    'tasks'
  ]);

  const BACKOFF_SCHEDULE_MS = Object.freeze([2000, 5000, 15000, 45000, 120000]);

  const META_FIELDS = new Set([
    'id', 'owner_id', 'version', 'created_at', 'updated_at', 'deleted_at', 'last_modified_by_device'
  ]);

  function normalizePhoneKey(phone) {
    return String(phone || '')
      .replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) % 16))
      .replace(/[^0-9]/g, '')
      .replace(/^00/, '');
  }

  function normalizeCurrency(currency) {
    return String(currency || '').trim().toUpperCase();
  }

  function toNumberOrNull(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  function normalizeTimeHHMM(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const m = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (!m) return '';
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return '';
    return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
  }

  function toPositiveIntOrNull(value, max = 36500) {
    const n = toNumberOrNull(value);
    if (n === null) return null;
    const rounded = Math.round(n);
    return rounded >= 1 && rounded <= max ? rounded : null;
  }

  function toMoneyOrNull(value) {
    const n = toNumberOrNull(value);
    return n === null ? null : Math.round(n * 100) / 100;
  }

  function computeBackoffMs(retries) {
    const idx = Math.max(0, Math.min(Number(retries) || 0, BACKOFF_SCHEDULE_MS.length - 1));
    return BACKOFF_SCHEDULE_MS[idx];
  }

  // Deterministic UUID v5-like generator from namespace + seed (for idempotent legacy migration)
  async function deterministicUuid(seed, subtleCrypto) {
    const subtle = subtleCrypto || globalScope.crypto?.subtle;
    const bytes = new TextEncoder().encode('mojital-dafter-v2:' + String(seed));
    const hash = new Uint8Array(await subtle.digest('SHA-256', bytes));
    hash[6] = (hash[6] & 0x0f) | 0x40;
    hash[8] = (hash[8] & 0x3f) | 0x80;
    const hex = Array.from(hash.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  }

  function isValidUuid(value) {
    return typeof value === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  }

  // Hybrid client-side AES-GCM-256 encryption for subscription credentials (compatible with backup.js v2)
  function bytesToBase64(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 8192) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    }
    return btoa(chunks.join(''));
  }

  function base64ToBytes(encoded) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(encoded, 'base64'));
    return Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
  }

  async function deriveAesKey(passphrase, salt, iterations = 600000) {
    const subtle = globalScope.crypto.subtle;
    const material = await subtle.importKey(
      'raw',
      new TextEncoder().encode(String(passphrase).normalize('NFC')),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptCredentials(credentials, passphrase, { iterations = 600000 } = {}) {
    if (!credentials || (!credentials.email && !credentials.password && !credentials.extra && !credentials.reference)) {
      return null;
    }
    if (!passphrase || String(passphrase).length < 8) {
      throw new Error('Passphrase required for credential encryption');
    }
    const salt = globalScope.crypto.getRandomValues(new Uint8Array(16));
    const iv = globalScope.crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(passphrase, salt, iterations);
    const plaintext = new TextEncoder().encode(JSON.stringify({
      email: String(credentials.email || ''),
      password: String(credentials.password || ''),
      extra: String(credentials.extra || ''),
      reference: String(credentials.reference || '')
    }));
    const ciphertext = await globalScope.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
    return {
      version: 2,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(ciphertext))
    };
  }

  async function decryptCredentials(blob, passphrase, { iterations = 600000 } = {}) {
    if (!blob) return { email: '', password: '', extra: '', reference: '' };
    if (blob.version !== 2 || !blob.salt || !blob.iv || !blob.ciphertext) {
      throw new Error('Invalid encrypted credentials envelope');
    }
    const salt = base64ToBytes(blob.salt);
    const iv = base64ToBytes(blob.iv);
    if (salt.length !== 16 || iv.length !== 12) throw new Error('Invalid salt/iv length');
    const key = await deriveAesKey(passphrase, salt, iterations);
    const plaintext = await globalScope.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      base64ToBytes(blob.ciphertext)
    );
    return JSON.parse(new TextDecoder().decode(plaintext));
  }

  // Deterministic, idempotent migration from legacy flat IndexedDB records -> relational entities
  async function migrateLegacyRecords(legacyRecords, { passphrase = '', iterations = 600000 } = {}) {
    const customersByKey = new Map();
    const suppliersByKey = new Map();
    const subscriptions = [];
    const payments = [];
    const tasks = [];

    const validRecordIds = new Set();
    for (const raw of legacyRecords || []) {
      if (!raw || !raw.id || (raw.type !== 'sale' && raw.type !== 'stock')) continue;
      validRecordIds.add(isValidUuid(raw.id) ? raw.id : await deterministicUuid('record:' + raw.id));
    }

    for (const raw of legacyRecords || []) {
      if (!raw || !raw.id || !raw.type) continue;
      const stableId = isValidUuid(raw.id) ? raw.id : await deterministicUuid('record:' + raw.id);

      if (raw.type === 'task') {
        tasks.push({
          id: stableId,
          title: String(raw.title || '').trim() || 'مهمة',
          due_date: raw.date,
          state: raw.state === 'done' ? 'done' : 'open',
          notes: String(raw.notes || ''),
          version: 1,
          deleted_at: null
        });
        continue;
      }

      if (raw.type !== 'sale' && raw.type !== 'stock') continue;

      let customerId = null;
      if (raw.type === 'sale') {
        const phone = normalizePhoneKey(raw.whatsapp);
        const custKey = phone ? 'phone:' + phone : 'legacy-record:' + stableId;
        if (!customersByKey.has(custKey)) {
          const cid = await deterministicUuid('customer:' + custKey);
          customersByKey.set(custKey, {
            id: cid,
            full_name: String(raw.customer || '').trim(),
            whatsapp_raw: String(raw.whatsapp || '').trim(),
            whatsapp_normalized: phone,
            notes: '',
            tags: [],
            version: 1,
            deleted_at: null
          });
        } else if (raw.customer && !customersByKey.get(custKey).full_name) {
          customersByKey.get(custKey).full_name = String(raw.customer).trim();
        }
        customerId = customersByKey.get(custKey).id;
      }

      let supplierId = null;
      const supplierName = String(raw.supplier || '').trim();
      if (supplierName) {
        const supKey = supplierName.toLowerCase();
        if (!suppliersByKey.has(supKey)) {
          const sid = await deterministicUuid('supplier:' + supKey);
          suppliersByKey.set(supKey, {
            id: sid,
            name: supplierName,
            contact: String(raw.supplierUrl || '').trim(),
            notes: '',
            is_active: true,
            version: 1,
            deleted_at: null
          });
        } else if (raw.supplierUrl && !suppliersByKey.get(supKey).contact) {
          suppliersByKey.get(supKey).contact = String(raw.supplierUrl).trim();
        }
        supplierId = suppliersByKey.get(supKey).id;
      }

      const creds = {
        email: raw.email || '',
        password: raw.password || '',
        extra: raw.extra || '',
        reference: raw.reference || ''
      };
      const hasCreds = Boolean(creds.email || creds.password || creds.extra || creds.reference);
      const credentialsEncrypted = hasCreds && passphrase
        ? await encryptCredentials(creds, passphrase, { iterations })
        : null;

      const rawRenewedFromId = raw.renewedFrom
        ? (isValidUuid(raw.renewedFrom) ? raw.renewedFrom : await deterministicUuid('record:' + raw.renewedFrom))
        : null;
      const renewedFromId = rawRenewedFromId && validRecordIds.has(rawRenewedFromId) && rawRenewedFromId !== stableId
        ? rawRenewedFromId
        : null;

      subscriptions.push({
        id: stableId,
        customer_id: customerId,
        supplier_id: supplierId,
        record_kind: raw.type,
        title: (String(raw.title || raw.customPlan || 'اشتراك').trim() || 'اشتراك').slice(0, 200),
        plan_type: ['shared', 'private', 'custom'].includes(raw.plan) ? raw.plan : '',
        custom_plan: String(raw.customPlan || '').trim().slice(0, 120),
        activation_date: raw.date,
        activation_time: normalizeTimeHHMM(raw.time),
        duration_value: toPositiveIntOrNull(raw.duration),
        duration_unit: ['days', 'months', 'years'].includes(raw.unit) ? raw.unit : '',
        custom_unit_name: String(raw.unitName || '').trim().slice(0, 60),
        custom_unit_days: toPositiveIntOrNull(raw.unitDays),
        end_date: raw.endDate || null,
        sale_date: raw.type === 'sale' ? (raw.saleDate || raw.date) : null,
        currency: normalizeCurrency(raw.currency).slice(0, 20),
        wholesale_cost: toMoneyOrNull(raw.wholesale),
        sale_price: toMoneyOrNull(raw.salePrice),
        total_amount: toMoneyOrNull(raw.amount || raw.salePrice),
        renewed_from_id: renewedFromId,
        credentials_encrypted: credentialsEncrypted,
        notes: String(raw.notes || '').slice(0, 4000),
        version: 1,
        deleted_at: null
      });

      const paidVal = toNumberOrNull(raw.paid);
      if (raw.type === 'sale' && paidVal !== null && paidVal > 0) {
        const idempotencyKey = 'legacy-paid-' + stableId;
        const payId = await deterministicUuid('payment:' + idempotencyKey);
        payments.push({
          id: payId,
          subscription_id: stableId,
          amount: paidVal,
          currency: normalizeCurrency(raw.currency),
          paid_at: raw.saleDate || raw.date,
          method: 'legacy',
          notes: 'دفعة مرحّلة من السجل السابق',
          idempotency_key: idempotencyKey,
          version: 1,
          deleted_at: null
        });
      }
    }

    return {
      customers: Array.from(customersByKey.values()),
      suppliers: Array.from(suppliersByKey.values()),
      subscriptions,
      payments,
      tasks
    };
  }

  // Field-level 3-way conflict merger:
  // Auto-merges when local and remote edited DIFFERENT fields; flags conflict ONLY on colliding fields.
  function mergeEntityConflict(base, local, remote) {
    const merged = { ...remote };
    const collidingFields = [];
    const keys = new Set([
      ...Object.keys(base || {}),
      ...Object.keys(local || {}),
      ...Object.keys(remote || {})
    ]);

    for (const key of keys) {
      if (META_FIELDS.has(key)) continue;
      const baseVal = JSON.stringify(base ? base[key] : undefined);
      const localVal = JSON.stringify(local ? local[key] : undefined);
      const remoteVal = JSON.stringify(remote ? remote[key] : undefined);

      if (localVal === remoteVal) {
        merged[key] = remote[key];
      } else if (localVal === baseVal) {
        merged[key] = remote[key];
      } else if (remoteVal === baseVal) {
        merged[key] = local[key];
      } else {
        collidingFields.push({ field: key, localValue: local[key], remoteValue: remote[key] });
      }
    }

    if (collidingFields.length > 0) {
      return { status: 'conflict', collidingFields, merged: null };
    }
    return { status: 'merged', collidingFields: [], merged };
  }

  // Financial engine: Daily, Weekly (last 7 days inclusive), Monthly, Cumulative Gross & Net Profit
  function shiftIsoDate(isoDate, deltaDays) {
    const d = new Date(isoDate + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + deltaDays);
    return d.toISOString().slice(0, 10);
  }

  function computeFinancialMetrics({ sales = [], payments = [], expenses = [], todayIso }) {
    const today = todayIso || new Date().toISOString().slice(0, 10);
    const weekStart = shiftIsoDate(today, -6);
    const monthPrefix = today.slice(0, 7);

    const makeBucket = () => new Map();
    const periods = {
      day: makeBucket(),
      week: makeBucket(),
      month: makeBucket(),
      total: makeBucket()
    };

    const getRow = (bucket, currency) => {
      const key = normalizeCurrency(currency);
      if (!bucket.has(key)) {
        bucket.set(key, {
          sales: 0,
          cost: 0,
          grossProfit: 0,
          expectedProfit: 0,
          collected: 0,
          receivables: 0,
          realizedProfitGross: 0,
          realizedProfit: 0,
          netCashFlow: 0,
          expenses: 0,
          netProfit: 0,
          count: 0
        });
      }
      return bucket.get(key);
    };

    for (const s of sales) {
      if (s.deleted_at) continue;
      const date = s.saleDate || s.sale_date || s.date || s.activation_date;
      if (!date || date > today) continue;
      const salePrice = toNumberOrNull(s.salePrice ?? s.sale_price);
      const wholesale = toNumberOrNull(s.wholesale ?? s.wholesale_cost);
      const margin = salePrice !== null && wholesale !== null ? salePrice - wholesale : null;
      const balance = computeSubscriptionBalance(s, payments);
      const paidVal = balance ? balance.paid : 0;
      const dueVal = balance ? balance.due : (salePrice ?? 0);
      // Realized profit only counts profit actually covered by collected cash (never uncollected debt)
      const realizedGross = (salePrice !== null && wholesale !== null)
        ? Math.max(0, Math.min(paidVal, salePrice) - wholesale)
        : 0;

      const targets = [periods.total];
      if (date.startsWith(monthPrefix)) targets.push(periods.month);
      if (date >= weekStart && date <= today) targets.push(periods.week);
      if (date === today) targets.push(periods.day);

      for (const bucket of targets) {
        const row = getRow(bucket, s.currency);
        row.count++;
        row.sales += salePrice ?? 0;
        row.cost += wholesale ?? 0;
        if (margin !== null) {
          row.grossProfit += margin;
          row.expectedProfit += margin;
        }
        row.collected += paidVal;
        row.receivables += dueVal;
        row.realizedProfitGross += realizedGross;
      }
    }

    for (const e of expenses) {
      if (e.deleted_at) continue;
      const date = e.expense_date || e.date;
      const amount = toNumberOrNull(e.amount);
      if (!date || date > today || amount === null) continue;
      const targets = [periods.total];
      if (date.startsWith(monthPrefix)) targets.push(periods.month);
      if (date >= weekStart && date <= today) targets.push(periods.week);
      if (date === today) targets.push(periods.day);

      for (const bucket of targets) {
        const row = getRow(bucket, e.currency);
        row.expenses += amount;
      }
    }

    for (const bucket of Object.values(periods)) {
      for (const row of bucket.values()) {
        row.netProfit = row.grossProfit - row.expenses;
        row.realizedProfit = row.realizedProfitGross - row.expenses;
        row.netCashFlow = row.collected - row.cost - row.expenses;
      }
    }

    return { today, weekStart, monthPrefix, periods };
  }

  function computeBreakdownReports({ sales = [], payments = [] }) {
    const accumulate = (map, label, currency, sale, balance) => {
      const cleanLabel = String(label || '').trim() || 'غير محدد';
      const cur = normalizeCurrency(currency);
      const key = `${cleanLabel.toLowerCase()}::${cur}`;
      if (!map.has(key)) {
        map.set(key, {
          label: cleanLabel,
          currency: cur,
          count: 0,
          sales: 0,
          cost: 0,
          collected: 0,
          receivables: 0,
          expectedProfit: 0,
          realizedProfit: 0
        });
      }
      const row = map.get(key);
      const salePrice = toNumberOrNull(sale.salePrice ?? sale.sale_price);
      const wholesale = toNumberOrNull(sale.wholesale ?? sale.wholesale_cost);
      const paidVal = balance ? balance.paid : 0;
      const dueVal = balance ? balance.due : (salePrice ?? 0);
      row.count++;
      row.sales += salePrice ?? 0;
      row.cost += wholesale ?? 0;
      row.collected += paidVal;
      row.receivables += dueVal;
      if (salePrice !== null && wholesale !== null) {
        row.expectedProfit += salePrice - wholesale;
        row.realizedProfit += Math.max(0, Math.min(paidVal, salePrice) - wholesale);
      }
    };

    const byService = new Map();
    const bySupplier = new Map();
    const byCustomer = new Map();

    for (const s of sales) {
      if (s.deleted_at) continue;
      const balance = computeSubscriptionBalance(s, payments);
      const serviceName = s.title || s.customPlan || s.plan || 'اشتراك';
      const supplierName = s.supplier || 'بدون مورد';
      const customerName = s.customer || s.whatsapp || 'عميل غير مسمّى';
      accumulate(byService, serviceName, s.currency, s, balance);
      accumulate(bySupplier, supplierName, s.currency, s, balance);
      accumulate(byCustomer, customerName, s.currency, s, balance);
    }

    const toSorted = map => Array.from(map.values()).sort((a, b) => b.sales - a.sales || b.count - a.count);
    return {
      byService: toSorted(byService),
      bySupplier: toSorted(bySupplier),
      byCustomer: toSorted(byCustomer)
    };
  }

  // Payment ledger calculator per subscription (prevents duplicate payment inflation)
  function computeSubscriptionBalance(subscription, paymentsList = []) {
    const total = toNumberOrNull(subscription.total_amount ?? subscription.amount ?? subscription.sale_price ?? subscription.salePrice);
    const activePayments = (paymentsList || []).filter(p => !p.deleted_at && p.subscription_id === subscription.id);
    if (total === null) return null;
    if (activePayments.length === 0) {
      const legacyPaid = toNumberOrNull(subscription.paid);
      if (legacyPaid === null) return null;
      return { total, paid: legacyPaid, due: Math.max(0, total - legacyPaid), entries: [] };
    }
    const paid = activePayments.reduce((sum, p) => sum + (toNumberOrNull(p.amount) ?? 0), 0);
    return { total, paid, due: Math.max(0, total - paid), entries: activePayments };
  }

  // OWASP CSV Formula Injection defense: neutralize formula-leading characters in strings without corrupting numbers
  function sanitizeCsvCell(val) {
    if (val === null || val === undefined) return '""';
    if (typeof val === 'number') {
      return Number.isFinite(val) ? `"${String(val)}"` : '""';
    }
    let str = String(val);
    if (/^[=+\-@\t\r]/.test(str)) {
      str = "'" + str;
    }
    return `"${str.replace(/"/g, '""')}"`;
  }

  const api = {
    SYNC_ENTITIES,
    BACKOFF_SCHEDULE_MS,
    normalizePhoneKey,
    normalizeCurrency,
    toNumberOrNull,
    sanitizeCsvCell,
    computeBackoffMs,
    deterministicUuid,
    isValidUuid,
    encryptCredentials,
    decryptCredentials,
    migrateLegacyRecords,
    mergeEntityConflict,
    computeFinancialMetrics,
    computeBreakdownReports,
    computeSubscriptionBalance
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  globalScope.DafterCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
