const cloudPublishableKey = window.DAFTER_ENV?.publishableKey || "sb_publishable_WMCu91EYvlk402HpJNVq8A_XpwyXfNu";
const cloudBase = window.DAFTER_ENV?.supabaseUrl || 'https://czqwrwxegpsdkrrlvwyg.supabase.co';
const cloudVapidPublic = window.DAFTER_ENV?.vapidPublicKey ?? "BH7l46XT6eZuoxyr5sCz4AffYBp4hgCkS6bJQGoboDj1dA3yrk8olNY_yYoKfJsnNZQEsk4F0tTckyD-EtXk62E";
const cloudSessionKey = 'dafter-cloud-session';
const cloudTable = '/rest/v1/dafter_cloud_backups';
const cloudStatus = byId('cloudStatus');
let cloudSession;
let cloudBusy = false;
let syncPhrase;
let rememberedCloud = false;
let pendingCloudSync = false;

async function cloudRequest(path, { method = 'GET', body, authorized = false, prefer } = {}) {
  const headers = { apikey: cloudPublishableKey };
  if (authorized) headers.Authorization = 'Bearer ' + await cloudAccessToken();
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;
  const response = await fetch(cloudBase + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store'
  });
  if (!response.ok) {
    const error = new Error('Cloud request failed');
    error.status = response.status;
    throw error;
  }
  const result = await response.text();
  return result ? JSON.parse(result) : null;
}

function setCloudSession(session) {
  cloudSession = session;
  if (!session) {
    syncPhrase = undefined;
    rememberedCloud = false;
    byId('cloudForget').hidden = true;
    pendingCloudSync = false;
    byId('cloudAutoStatus').hidden = true;
    byId('cloudHistoryList').replaceChildren();
  }
  try {
    if (session) sessionStorage.setItem(cloudSessionKey, JSON.stringify(session));
    else sessionStorage.removeItem(cloudSessionKey);
  } catch { /* The current session can still run in memory. */ }
  byId('cloudSignIn').hidden = Boolean(session);
  byId('cloudAccount').hidden = !session;
  if (window.DafterSync) {
    if (session) {
      Promise.resolve(window.DafterSync.initSupabaseClient(session))
        .then(() => window.DafterSync.flushOutbox())
        .then(() => window.DafterSync.deltaPullAll())
        .catch(() => {});
    } else {
      window.DafterSync.disconnectRealtime();
      window.DafterSync.refreshCountsAndStatus('idle').catch(() => {});
    }
  }
}

function acceptCloudTokens(tokens) {
  if (!tokens.access_token || !tokens.refresh_token) throw new Error('Invalid sign-in session');
  setCloudSession({
    access_token: tokens.access_token, refresh_token: tokens.refresh_token,
    expires_at: Number(tokens.expires_at) || Math.floor(Date.now() / 1000) + (Number(tokens.expires_in) || 3600)
  });
}

async function cloudAccessToken() {
  if (!cloudSession) throw new Error('Sign-in required');
  if (cloudSession.expires_at > Math.floor(Date.now() / 1000) + 30) return cloudSession.access_token;
  const refresh = async () => {
    try {
      if (rememberedCloud) {
        const saved = await readCloudDevice();
        if (!saved) {
          setCloudSession(undefined);
          throw cloudError(t('المزامنة توقفت على هالجهاز. سجّل الدخول مرة ثانية.'));
        }
        setCloudSession(saved.session);
        if (cloudSession.expires_at > Math.floor(Date.now() / 1000) + 30) return cloudSession.access_token;
      }
      const tokens = await cloudRequest('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST', body: { refresh_token: cloudSession.refresh_token }
      });
      acceptCloudTokens(tokens);
      if (rememberedCloud) await storeCloudDevice(syncPhrase, cloudSession);
      return cloudSession.access_token;
    } catch (error) {
      if (error.status === 400 || error.status === 401) {
        await removeCloudDevice().catch(() => {});
        setCloudSession(undefined);
      }
      throw error;
    }
  };
  return navigator.locks ? navigator.locks.request('dafter-cloud-refresh', refresh) : refresh();
}

async function cloudOperation(form, action) {
  if (cloudBusy) return;
  cloudBusy = true;
  const buttons = form.querySelectorAll('button');
  for (const button of buttons) button.disabled = true;
  cloudStatus.textContent = t('جارٍ التنفيذ…');
  try {
    await action();
  } catch (error) {
    cloudStatus.textContent = error.display || t('تعذّر الاتصال أو تنفيذ العملية. تحقق من البيانات والاتصال، ثم أعد المحاولة.');
  } finally {
    cloudBusy = false;
    for (const button of buttons) button.disabled = false;
    if (pendingCloudSync && syncPhrase) queueMicrotask(runPendingCloudSync);
  }
}

function cloudError(display) {
  return Object.assign(new Error(display), { display });
}

byId('cloudSignIn').onsubmit = event => {
  event.preventDefault();
  const email = byId('cloudEmail').value.trim();
  const password = byId('cloudLoginPassword');
  const value = password.value;
  password.value = '';
  cloudOperation(event.currentTarget, async () => {
    if (value) {
      acceptCloudTokens(await cloudRequest('/auth/v1/token?grant_type=password', {
        method: 'POST', body: { email, password: value }
      }));
      cloudStatus.textContent = t('تم تسجيل الدخول.');
      return;
    }
    const redirect = new URL('./', location.href).href;
    await cloudRequest('/auth/v1/otp?redirect_to=' + encodeURIComponent(redirect), {
      method: 'POST', body: { email, create_user: false }
    });
    cloudStatus.textContent = t('راجع بريدك وافتح رابط الدخول. إذا فتح في Safari، بتقدر بعدها تضبط كلمة مرور للدخول من التطبيق المثبّت.');
  });
};

byId('cloudPasswordForm').onsubmit = event => {
  event.preventDefault();
  const field = byId('cloudNewPassword');
  const password = field.value;
  field.value = '';
  cloudOperation(event.currentTarget, async () => {
    await cloudRequest('/auth/v1/user', { method: 'PUT', authorized: true, body: { password } });
    cloudStatus.textContent = t('انحفظت كلمة مرور الحساب. بتقدر تستخدمها للدخول من الجهاز الثاني.');
  });
};

byId('cloudSignOut').onclick = event => cloudOperation(event.currentTarget.form, async () => {
  await removeCloudDevice();
  rememberedCloud = false;
  try {
    if (navigator.onLine) await cloudRequest('/auth/v1/logout?scope=local', { method: 'POST', authorized: true });
  } finally {
    setCloudSession(undefined);
    byId('cloudPassphrase').value = '';
    cloudStatus.textContent = t('تم تسجيل الخروج من المزامنة.');
  }
});

byId('cloudForget').onclick = event => cloudOperation(event.currentTarget.form, async () => {
  await removeCloudDevice();
  rememberedCloud = false;
  byId('cloudForget').hidden = true;
  byId('cloudRemember').checked = false;
  cloudStatus.textContent = t('توقّف التذكّر. المزامنة بتضل مفعّلة خلال هالجلسة.');
});

async function cloudHashes(items) {
  return new Map(await Promise.all(items.map(async record => {
    const bytes = new TextEncoder().encode(JSON.stringify(record));
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return [record.id, backupBase64(hash)];
  })));
}

function mergeCloudRecords(local, remote, localHashes, remoteHashes, baseline) {
  const combined = new Map(local.map(record => [record.id, record]));
  const remoteRecords = new Map(remote.map(record => [record.id, record]));
  for (const id of new Set([...localHashes.keys(), ...remoteHashes.keys()])) {
    const localValue = localHashes.get(id);
    const remoteValue = remoteHashes.get(id);
    if (localValue === remoteValue) continue;
    const previous = baseline.get(id);
    if (localValue === previous) {
      if (remoteValue) combined.set(id, remoteRecords.get(id));
      else combined.delete(id);
    } else if (remoteValue !== previous) {
      throw cloudError(t('نفس السجل تغيّر على جهازين. احتفظ بنسخة مشفّرة من الجهازين وطابق التعديلات قبل إعادة المزامنة.'));
    }
  }
  return Array.from(combined.values());
}

function replaceCloudLocal(expected, next) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('records', 'readwrite');
    const store = transaction.objectStore('records');
    const request = store.getAll();
    let changed = false;
    request.onsuccess = () => {
      changed = JSON.stringify(request.result.map(normalize)) !== JSON.stringify(expected);
      if (changed) {
        transaction.abort();
        return;
      }
      store.clear();
      for (const record of next) store.put(record);
    };
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(changed ?
      cloudError(t('السجلات تغيّرت أثناء المزامنة. أعد المحاولة.')) : transaction.error);
  });
}

async function syncCloud(passphrase) {
  if (!database) throw cloudError(t('انتظر تحميل السجلات المحلية وجرب مرة ثانية.'));
  const user = await cloudRequest('/auth/v1/user', { authorized: true });
  const baselineKey = 'dafter-cloud-baseline-' + user.id;
  const baseline = new Map(JSON.parse(localStorage.getItem(baselineKey) || '[]'));
  const [current] = await cloudRequest(cloudTable + '?select=revision,payload,reminder_dates&limit=1', { authorized: true });
  const local = await recordTransaction('readonly');
  if (!current && local.length === 0) {
    throw cloudError(t('ما في سجلات بهالنسخة لرفعها، وما في نسخة سحابية محفوظة. افتح موجيتال من الجهاز أو المتصفح اللي تظهر فيه بياناتك، أو استورد نسخة احتياطية.'));
  }
  let remote = [];
  if (current) {
    try {
      remote = (await decryptBackup(current.payload, passphrase)).records.map(normalize);
    } catch {
      throw cloudError(t('عبارة تشفير السجلات ما فتحت النسخة السحابية. استخدم نفس العبارة من الجهاز الأول.'));
    }
  }
  const [localHashes, remoteHashes] = await Promise.all([cloudHashes(local), cloudHashes(remote)]);
  const combined = mergeCloudRecords(local, remote, localHashes, remoteHashes, baseline);
  const hashes = await cloudHashes(combined);
  const needsUpload = hashes.size !== remoteHashes.size || [...hashes].some(([id, hash]) => hash !== remoteHashes.get(id));
  const renewed = new Set(combined.map(record => record.renewedFrom).filter(Boolean));
  const reminderDates = Array.from(new Set(combined
    .filter(record => record.type === 'sale' && !renewed.has(record.id))
    .map(endDate).filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date)))).sort();
  const datesChanged = JSON.stringify(current?.reminder_dates || []) !== JSON.stringify(reminderDates);
  if (needsUpload || datesChanged) {
    const payload = needsUpload ? await encryptBackup(combined, passphrase) : current.payload;
    const revision = crypto.randomUUID();
    if (current) {
      const updated = await cloudRequest(cloudTable + '?revision=eq.' + current.revision, {
        method: 'PATCH', body: { payload, revision, reminder_dates: reminderDates }, authorized: true, prefer: 'return=representation'
      });
      if (!updated.length) throw cloudError(t('وصل تحديث من جهاز ثاني. اضغط «زامن الآن» مرة ثانية.'));
    } else {
      await cloudRequest(cloudTable, { method: 'POST', body: { payload, revision, reminder_dates: reminderDates }, authorized: true });
    }
  }
  const needsDownload = hashes.size !== localHashes.size || [...hashes].some(([id, hash]) => hash !== localHashes.get(id));
  if (needsDownload) await replaceCloudLocal(local, combined);
  localStorage.setItem(baselineKey, JSON.stringify([...hashes]));
  records = await recordTransaction('readonly');
  render();
  cloudStatus.textContent = t('تمت المزامنة — {count} سجل.', { count: format.format(records.length) });
  announceSyncedCustomers(hashes);
}

const customerUploadPrefix = 'dafter-pending-customer:';

function announceSyncedCustomers(confirmed) {
  let count = 0;
  try {
    const keys = Object.keys(localStorage).filter(key => key.startsWith(customerUploadPrefix));
    for (const key of keys) {
      if (!confirmed.has(key.slice(customerUploadPrefix.length))) continue;
      localStorage.removeItem(key);
      count++;
    }
  } catch { /* The sync is already complete if notification storage is unavailable. */ }
  if (!count) return;
  const message = count === 1 ? t('تم حفظ العميل الجديد بالسحابة.') :
    t('تم حفظ {count} عملاء جدد بالسحابة.', { count: format.format(count) });
  byId('status').textContent = message;
  if ('Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.ready.then(worker => worker.showNotification(t('موجيتال'), {
      body: message, icon: './icon-192.png', data: { newCustomer: true }
    })).catch(() => {});
  }
}

function syncOnDevice(phrase) {
  return navigator.locks ? navigator.locks.request('dafter-cloud-sync', () => syncCloud(phrase)) : syncCloud(phrase);
}

byId('cloudSyncForm').onsubmit = event => {
  event.preventDefault();
  const input = byId('cloudPassphrase');
  const passphrase = input.value;
  input.value = '';
  cloudOperation(event.currentTarget, async () => {
    pendingCloudSync = false;
    await syncOnDevice(passphrase);
    syncPhrase = passphrase;
    const status = byId('cloudAutoStatus');
    status.hidden = false;
    status.textContent = t('المزامنة مفعّلة لهالجلسة.');
    if (byId('cloudRemember').checked) {
      await storeCloudDevice(passphrase, cloudSession);
      rememberedCloud = true;
      byId('cloudForget').hidden = false;
      status.textContent = t('المزامنة التلقائية مفعّلة على هالجهاز.');
    } else if (rememberedCloud) {
      await removeCloudDevice();
      rememberedCloud = false;
      byId('cloudForget').hidden = true;
    }
  });
};

async function runPendingCloudSync() {
  if (!database || !syncPhrase || !pendingCloudSync || cloudBusy) return;
  const status = byId('cloudAutoStatus');
  if (!navigator.onLine) {
    status.textContent = t('انحفظت التعديلات على الجهاز. رح تتزامن لما يرجع الاتصال.');
    return;
  }
  pendingCloudSync = false;
  await cloudOperation(byId('cloudSyncForm'), async () => {
    try {
      await syncOnDevice(syncPhrase);
      status.textContent = t('السجلات متزامنة مع السحابة.');
    } catch (error) {
      status.hidden = false;
      status.textContent = t('السجلات على الجهاز. راجع المزامنة السحابية.');
      throw error;
    }
  });
}

function requestCloudSync() {
  pendingCloudSync = true;
  runPendingCloudSync();
}

window.addEventListener('dafter-records-saved', event => {
  const id = event.detail?.newCustomerId;
  if (id) {
    try { localStorage.setItem(customerUploadPrefix + id, 'pending'); } catch { /* Local records are already saved. */ }
  }
  requestCloudSync();
});
window.addEventListener('online', requestCloudSync);
window.addEventListener('dafter-records-ready', runPendingCloudSync);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && rememberedCloud) requestCloudSync();
});
setInterval(() => {
  if (!document.hidden && rememberedCloud) requestCloudSync();
}, 60000);

byId('cloudHistory').onclick = () => cloudOperation(byId('cloudAccount'), async () => {
  const path = '/rest/v1/dafter_backup_history';
  const history = await cloudRequest(path + '?select=revision,saved_at&order=saved_at.desc&limit=30', { authorized: true });
  renderRows(byId('cloudHistoryList'), history.map(entry => {
    const date = new Date(entry.saved_at);
    const row = element('div', '', 'list-row');
    const button = element('button', t('تنزيل النسخة المشفّرة'), 'secondary');
    button.onclick = () => cloudOperation(byId('cloudAccount'), async () => {
      const [version] = await cloudRequest(path + '?select=payload&revision=eq.' + encodeURIComponent(entry.revision), { authorized: true });
      if (!version) throw cloudError(t('النسخة المطلوبة غير متاحة.'));
      const url = URL.createObjectURL(new Blob([JSON.stringify(version.payload)], { type: 'application/json' }));
      const download = link('', url);
      download.download = 'mojital-backup-' + date.toISOString().slice(0, 10) + '.json';
      download.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      cloudStatus.textContent = t('تم تجهيز تنزيل النسخة المشفّرة.');
    });
    const time = element('time', date.toLocaleString(language()));
    time.dateTime = date.toISOString();
    row.append(time, button);
    return row;
  }), t('ما في نسخ سابقة محفوظة.'));
  cloudStatus.textContent = '';
});

const cloudPushTable = '/rest/v1/dafter_push_devices';

function browserPushReady() {
  if (window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return;
  throw cloudError(t('الإشعارات غير متاحة من هالمتصفح. على الآيفون، ثبّت موجيتال من Safari وافتحه من الشاشة الرئيسية.'));
}

byId('cloudPushOn').onclick = () => cloudOperation(byId('cloudAccount'), async () => {
  browserPushReady();
  if (await Notification.requestPermission() !== 'granted') {
    throw cloudError(t('اسمح بإشعارات موجيتال من إعدادات الجهاز حتى نقدر نفعّلها.'));
  }
  const worker = await navigator.serviceWorker.ready;
  const key = cloudVapidPublic.replace(/-/g, '+').replace(/_/g, '/');
  const subscription = await worker.pushManager.getSubscription() || await worker.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey: backupBytes(key)
  });
  await cloudRequest(cloudPushTable + '?on_conflict=owner,endpoint', {
    method: 'POST', authorized: true, prefer: 'resolution=merge-duplicates',
    body: { endpoint: subscription.endpoint, subscription: subscription.toJSON() }
  });
  cloudStatus.textContent = t('تفعّلت الإشعارات لهالجهاز.');
});

byId('cloudPushOff').onclick = () => cloudOperation(byId('cloudAccount'), async () => {
  browserPushReady();
  const worker = await navigator.serviceWorker.ready;
  const subscription = await worker.pushManager.getSubscription();
  if (subscription) {
    const filter = new URLSearchParams({ endpoint: 'eq.' + subscription.endpoint });
    await cloudRequest(cloudPushTable + '?' + filter, { method: 'DELETE', authorized: true });
    await subscription.unsubscribe();
  }
  cloudStatus.textContent = t('تم إيقاف الإشعارات لهالجهاز.');
});

const cloudCallback = new URLSearchParams(location.hash.slice(1));
if (cloudCallback.has('access_token')) {
  history.replaceState(null, '', location.pathname + location.search + '#cloud');
  try {
    acceptCloudTokens(Object.fromEntries(cloudCallback));
    cloudStatus.textContent = t('تم تسجيل الدخول.');
  } catch {
    cloudStatus.textContent = t('رابط الدخول غير صالح. اطلب رابطاً جديداً.');
  }
  showRoute({ initializeEditor: true });
} else {
  try { setCloudSession(JSON.parse(sessionStorage.getItem(cloudSessionKey) || 'null')); } catch { setCloudSession(undefined); }
  readCloudDevice().then(saved => {
    if (!saved) return;
    setCloudSession(saved.session);
    syncPhrase = saved.phrase;
    rememberedCloud = true;
    byId('cloudForget').hidden = false;
    const status = byId('cloudAutoStatus');
    status.hidden = false;
    status.textContent = t('المزامنة التلقائية مفعّلة على هالجهاز.');
    requestCloudSync();
  }).catch(() => {});
}

document.addEventListener('dafter-language-changed', event => {
  for (const id of ['cloudStatus', 'cloudAutoStatus']) {
    const node = byId(id);
    node.textContent = translateUiNotice(node.textContent, event.detail.previous);
  }
  for (const element of byId('cloudHistoryList').querySelectorAll('button, time, .empty')) {
    element.textContent = element.matches('time') ? new Date(element.dateTime).toLocaleString(language()) :
      translateUiNotice(element.textContent, event.detail.previous);
  }
});
