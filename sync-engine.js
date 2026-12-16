// MOJITAL Dafter — Offline-First Relational Sync Engine (IndexedDB v2 + Outbox + Supabase Realtime)
// Coexists safely with legacy cloud.js without removing legacy encrypted backup support.

(function initDafterSync(globalScope) {
  const DB_NAME = 'dafter';
  const DB_VERSION = 2;
  const STORES = ['records', 'customers', 'suppliers', 'subscriptions', 'payments', 'expenses', 'tasks', 'sync_outbox', 'sync_meta', 'sync_conflicts'];
  const RELATIONAL_STORES = ['customers', 'suppliers', 'subscriptions', 'payments', 'expenses', 'tasks'];
  const ENTITY_FLUSH_ORDER = { customers: 0, suppliers: 1, subscriptions: 2, payments: 3, expenses: 4, tasks: 5 };

  let dbPromise;
  let supabaseClient = null;
  let realtimeChannel = null;
  let flushTimer = null;
  let flushPromise = null;
  let currentStatus = { state: 'idle', pending: 0, conflicts: 0, lastSyncedAt: null, message: '' };

  function getDeviceId() {
    try {
      let id = localStorage.getItem('dafter-device-id');
      if (!id) {
        id = 'dev-' + crypto.randomUUID();
        localStorage.setItem('dafter-device-id', id);
      }
      return id;
    } catch {
      return 'dev-ephemeral';
    }
  }

  function openV2Database() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = event => {
        const db = request.result;
        if (!db.objectStoreNames.contains('records')) {
          const legacyStore = db.createObjectStore('records', { keyPath: 'id' });
          try {
            const legacy = JSON.parse(localStorage.getItem('dafter-records-v1') || '[]');
            for (const value of legacy) {
              try {
                if (typeof normalize === 'function') legacyStore.put(normalize(value));
                else if (value?.id) legacyStore.put(value);
              } catch { /* Skip malformed legacy item */ }
            }
          } catch { /* Ignore */ }
        }
        for (const name of RELATIONAL_STORES) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: 'id' });
          }
        }
        if (!db.objectStoreNames.contains('sync_outbox')) {
          db.createObjectStore('sync_outbox', { keyPath: 'opId' });
        }
        if (!db.objectStoreNames.contains('sync_meta')) {
          db.createObjectStore('sync_meta', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('sync_conflicts')) {
          db.createObjectStore('sync_conflicts', { keyPath: 'conflictId' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return dbPromise;
  }

  async function idbAll(storeName) {
    const db = await openV2Database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      tx.oncomplete = () => resolve(req.result || []);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function idbGet(storeName, key) {
    const db = await openV2Database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      tx.oncomplete = () => resolve(req.result ?? null);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function idbPut(storeName, value) {
    const db = await openV2Database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function idbDelete(storeName, key) {
    const db = await openV2Database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  }

  function emitStatus(partial) {
    currentStatus = { ...currentStatus, ...partial };
    window.dispatchEvent(new CustomEvent('dafter-sync-status', { detail: { ...currentStatus } }));
  }

  async function refreshCountsAndStatus(stateOverride, messageOverride) {
    const [outbox, conflicts, meta] = await Promise.all([
      idbAll('sync_outbox'),
      idbAll('sync_conflicts'),
      idbGet('sync_meta', 'lastSyncedAt')
    ]);
    const state = stateOverride || (
      conflicts.length > 0 ? 'conflict' :
      !navigator.onLine ? 'offline' :
      outbox.length > 0 ? 'pending' :
      supabaseClient ? 'synced' : 'idle'
    );
    emitStatus({
      state,
      pending: outbox.length,
      conflicts: conflicts.length,
      lastSyncedAt: meta?.value || currentStatus.lastSyncedAt,
      message: messageOverride !== undefined ? messageOverride : currentStatus.message
    });
  }

  // Atomic local write + Outbox enqueue (Offline-First!)
  async function saveEntity(entity, item, { action = 'upsert', baseSnapshot = null } = {}) {
    if (!RELATIONAL_STORES.includes(entity)) throw new Error('Unknown entity: ' + entity);
    const db = await openV2Database();
    const nowIso = new Date().toISOString();
    const record = {
      ...item,
      id: item.id || crypto.randomUUID(),
      version: Number(item.version) || 1,
      updated_at: nowIso,
      created_at: item.created_at || nowIso,
      deleted_at: action === 'delete' ? nowIso : (item.deleted_at ?? null),
      last_modified_by_device: getDeviceId()
    };

    const opId = `${entity}:${record.id}`;

    await new Promise((resolve, reject) => {
      const tx = db.transaction([entity, 'sync_outbox'], 'readwrite');
      const entityStore = tx.objectStore(entity);
      const outboxStore = tx.objectStore('sync_outbox');
      entityStore.put(record);
      const existingReq = outboxStore.get(opId);
      existingReq.onsuccess = () => {
        const existingOp = existingReq.result;
        const preservedBase = existingOp ? existingOp.baseSnapshot : (baseSnapshot || null);
        const preservedBaseVersion = existingOp
          ? existingOp.baseVersion
          : (Number(baseSnapshot?.version ?? record.version) || 1);
        const op = {
          opId,
          entity,
          recordId: record.id,
          action,
          payload: record,
          baseSnapshot: preservedBase,
          baseVersion: preservedBaseVersion,
          retries: 0,
          nextRetryAt: 0,
          createdAt: existingOp?.createdAt || nowIso
        };
        outboxStore.put(op);
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });

    await refreshCountsAndStatus();
    scheduleFlush(250);
    window.dispatchEvent(new CustomEvent('dafter-entity-changed', { detail: { entity, record } }));
    return record;
  }

  function scheduleFlush(delayMs = 250) {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushOutbox().catch(() => {});
    }, delayMs);
  }

  async function initSupabaseClient(session) {
    const env = globalScope.DAFTER_ENV;
    if (!env || !globalScope.supabase?.createClient) return null;
    if (!supabaseClient) {
      supabaseClient = globalScope.supabase.createClient(env.supabaseUrl, env.publishableKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        realtime: { params: { eventsPerSecond: 5 } }
      });
    }
    if (session?.access_token && session?.refresh_token) {
      let accessToken = session.access_token;
      const nowSec = Math.floor(Date.now() / 1000);
      if (session.expires_at && session.expires_at <= nowSec + 60 && typeof globalScope.cloudAccessToken === 'function') {
        try {
          accessToken = await globalScope.cloudAccessToken();
        } catch { /* Fall back to provided token */ }
      }
      try {
        await supabaseClient.auth.setSession({
          access_token: accessToken,
          refresh_token: session.refresh_token
        });
        subscribeRealtime();
      } catch { /* Keep offline-first mode intact */ }
    }
    return supabaseClient;
  }

  function disconnectRealtime() {
    if (realtimeChannel && supabaseClient) {
      supabaseClient.removeChannel(realtimeChannel).catch(() => {});
      realtimeChannel = null;
    }
    if (supabaseClient) {
      const clientToClose = supabaseClient;
      supabaseClient = null;
      clientToClose.auth?.signOut?.({ scope: 'local' }).catch(() => {});
    }
  }

  function subscribeRealtime() {
    if (!supabaseClient || realtimeChannel) return;
    const channel = supabaseClient.channel('dafter-realtime-sync');
    for (const entity of RELATIONAL_STORES) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: entity },
        async payload => {
          const row = payload.new;
          if (!row?.id || row.last_modified_by_device === getDeviceId()) return;
          const pendingOp = await idbGet('sync_outbox', `${entity}:${row.id}`);
          if (pendingOp) {
            const mergedResult = globalScope.DafterCore.mergeEntityConflict(
              pendingOp.baseSnapshot,
              pendingOp.payload,
              row
            );
            if (mergedResult.status === 'conflict') {
              await idbPut('sync_conflicts', {
                conflictId: `${entity}:${row.id}`,
                entity,
                recordId: row.id,
                localRecord: pendingOp.payload,
                remoteRecord: row,
                collidingFields: mergedResult.collidingFields,
                detectedAt: new Date().toISOString()
              });
              await idbDelete('sync_outbox', pendingOp.opId);
              await refreshCountsAndStatus('conflict');
              return;
            }
            // Non-overlapping auto-merge: preserve merged local+remote fields and re-queue against remote version
            await idbPut(entity, mergedResult.merged);
            await idbPut('sync_outbox', {
              ...pendingOp,
              payload: mergedResult.merged,
              baseSnapshot: row,
              baseVersion: Number(row.version) || 1
            });
            // Do NOT advance cursor:<entity> from unordered Realtime events; only deltaPullAll advances cursors contiguously
            window.dispatchEvent(new CustomEvent('dafter-entity-changed', { detail: { entity, record: mergedResult.merged, remote: true } }));
            await refreshCountsAndStatus();
            scheduleFlush(250);
            return;
          }
          await idbPut(entity, row);
          window.dispatchEvent(new CustomEvent('dafter-entity-changed', { detail: { entity, record: row, remote: true } }));
          await refreshCountsAndStatus();
        }
      );
    }
    channel.subscribe(status => {
      if (status === 'SUBSCRIBED') {
        refreshCountsAndStatus().then(() => deltaPullAll()).catch(() => {});
      }
    });
    realtimeChannel = channel;
  }

  async function pushSingleOp(op) {
    const client = supabaseClient;
    if (!client) return false;
    const { entity, payload, baseSnapshot, baseVersion } = op;

    // Strip client-only fields if any
    const cleanPayload = { ...payload };
    delete cleanPayload.owner_id; // Let DB default auth.uid() / trigger enforce ownership

    if (!baseSnapshot) {
      // Insert or idempotent upsert on PK id
      let { data, error } = await client
        .from(entity)
        .upsert(cleanPayload, { onConflict: 'id' })
        .select()
        .single();
      // If a legacy subscription references a deleted parent renewed_from_id, retry safely with null
      if (error && entity === 'subscriptions' && cleanPayload.renewed_from_id && String(error.code) === '23503') {
        const retryPayload = { ...cleanPayload, renewed_from_id: null };
        const retryRes = await client.from(entity).upsert(retryPayload, { onConflict: 'id' }).select().single();
        data = retryRes.data;
        error = retryRes.error;
      }
      if (error) throw error;
      await idbPut(entity, data);
      return true;
    }

    // Optimistic concurrency check on UPDATE
    const { data, error } = await client
      .from(entity)
      .update(cleanPayload)
      .eq('id', payload.id)
      .eq('version', baseVersion)
      .select();

    if (error) throw error;
    if (Array.isArray(data) && data.length === 1) {
      await idbPut(entity, data[0]);
      return true;
    }

    // Version mismatch: fetch latest remote and attempt field-level merge
    const { data: remoteRow, error: fetchError } = await client
      .from(entity)
      .select('*')
      .eq('id', payload.id)
      .maybeSingle();
    if (fetchError) throw fetchError;

    if (!remoteRow) {
      const { data: inserted, error: insErr } = await client
        .from(entity)
        .upsert(cleanPayload, { onConflict: 'id' })
        .select()
        .single();
      if (insErr) throw insErr;
      await idbPut(entity, inserted);
      return true;
    }

    const mergeRes = globalScope.DafterCore.mergeEntityConflict(baseSnapshot, payload, remoteRow);
    if (mergeRes.status === 'merged') {
      const mergedClean = { ...mergeRes.merged };
      delete mergedClean.owner_id;
      const { data: saved, error: saveErr } = await client
        .from(entity)
        .update(mergedClean)
        .eq('id', payload.id)
        .eq('version', remoteRow.version)
        .select()
        .single();
      if (saveErr) throw saveErr;
      await idbPut(entity, saved);
      return true;
    }

    // Unresolvable same-field conflict: isolate this record only so other ops continue
    await idbPut('sync_conflicts', {
      conflictId: `${entity}:${payload.id}`,
      entity,
      recordId: payload.id,
      localRecord: payload,
      remoteRecord: remoteRow,
      collidingFields: mergeRes.collidingFields,
      detectedAt: new Date().toISOString()
    });
    return true;
  }

  async function flushOutbox() {
    if (flushPromise) return flushPromise;
    if (!supabaseClient || !navigator.onLine) {
      await refreshCountsAndStatus();
      return;
    }
    const run = async () => {
      try {
        const outbox = await idbAll('sync_outbox');
        if (outbox.length === 0) {
          await refreshCountsAndStatus();
          return;
        }
        // Flush in PostgreSQL FK topological order, parent subscriptions before renewals, then chronologically
        outbox.sort((a, b) => {
          const rankDiff = (ENTITY_FLUSH_ORDER[a.entity] ?? 99) - (ENTITY_FLUSH_ORDER[b.entity] ?? 99);
          if (rankDiff !== 0) return rankDiff;
          if (a.entity === 'subscriptions' && b.entity === 'subscriptions') {
            const aRen = a.payload?.renewed_from_id ? 1 : 0;
            const bRen = b.payload?.renewed_from_id ? 1 : 0;
            if (aRen !== bRen) return aRen - bRen;
          }
          return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
        });
        emitStatus({ state: 'syncing', pending: outbox.length });
        const now = Date.now();
        let earliestRetry = Infinity;

        for (const op of outbox) {
          if (op.nextRetryAt && op.nextRetryAt > now) {
            earliestRetry = Math.min(earliestRetry, op.nextRetryAt - now);
            continue;
          }
          try {
            const done = await pushSingleOp(op);
            if (done) await idbDelete('sync_outbox', op.opId);
          } catch (err) {
            const nextRetries = (op.retries || 0) + 1;
            const delay = globalScope.DafterCore.computeBackoffMs(nextRetries - 1);
            await idbPut('sync_outbox', {
              ...op,
              retries: nextRetries,
              nextRetryAt: Date.now() + delay,
              lastError: err?.message || 'Sync error'
            });
            earliestRetry = Math.min(earliestRetry, delay);
          }
        }

        await idbPut('sync_meta', { key: 'lastSyncedAt', value: new Date().toISOString() });
        await refreshCountsAndStatus();
        if (Number.isFinite(earliestRetry)) scheduleFlush(earliestRetry);
      } finally {
        flushPromise = null;
      }
    };
    flushPromise = navigator.locks ? navigator.locks.request('dafter-outbox-flush', run) : run();
    return flushPromise;
  }

  async function deltaPullAll({ full = false } = {}) {
    if (!supabaseClient || !navigator.onLine) return;
    emitStatus({ state: 'syncing' });
    let changedAny = false;
    const pageSize = 500;

    await Promise.all(RELATIONAL_STORES.map(async entity => {
      const cursorEntry = full ? null : await idbGet('sync_meta', 'cursor:' + entity);
      const savedCursor = cursorEntry?.value || '';
      const parsedMs = savedCursor ? Date.parse(savedCursor) : NaN;
      let cursor = Number.isFinite(parsedMs) ? new Date(Math.max(0, parsedMs - 5000)).toISOString() : '';
      let safeCursor = savedCursor;
      let hitSkipped = false;

      for (let page = 0; page < 20; page++) {
        let query = supabaseClient.from(entity).select('*').order('updated_at', { ascending: true }).limit(pageSize);
        if (cursor) query = query.gte('updated_at', cursor);
        const { data, error } = await query;
        if (error || !Array.isArray(data) || data.length === 0) break;

        let pageMax = cursor;
        for (const row of data) {
          const pendingOp = await idbGet('sync_outbox', `${entity}:${row.id}`);
          if (!pendingOp) {
            await idbPut(entity, row);
            changedAny = true;
            if (!hitSkipped && (!safeCursor || row.updated_at > safeCursor)) {
              safeCursor = row.updated_at;
            }
          } else {
            hitSkipped = true;
          }
          if (!pageMax || row.updated_at > pageMax) pageMax = row.updated_at;
        }

        if (data.length < pageSize || pageMax === cursor) break;
        cursor = pageMax;
      }

      if (safeCursor && safeCursor !== (cursorEntry?.value || '')) {
        await idbPut('sync_meta', { key: 'cursor:' + entity, value: safeCursor });
      }
    }));

    await idbPut('sync_meta', { key: 'lastSyncedAt', value: new Date().toISOString() });
    await refreshCountsAndStatus();
    if (changedAny) {
      window.dispatchEvent(new CustomEvent('dafter-relational-updated'));
    }
  }

  async function resolveConflict(conflictId, resolution) {
    const conflict = await idbGet('sync_conflicts', conflictId);
    if (!conflict) return;
    if (resolution === 'remote') {
      await idbPut(conflict.entity, conflict.remoteRecord);
    } else if (resolution === 'local') {
      await saveEntity(
        conflict.entity,
        { ...conflict.localRecord, version: conflict.remoteRecord.version },
        { action: conflict.localRecord.deleted_at ? 'delete' : 'upsert', baseSnapshot: conflict.remoteRecord }
      );
    }
    await idbDelete('sync_conflicts', conflictId);
    await refreshCountsAndStatus();
    window.dispatchEvent(new CustomEvent('dafter-relational-updated'));
  }

  window.addEventListener('online', () => {
    refreshCountsAndStatus().then(() => flushOutbox()).then(() => deltaPullAll()).catch(() => {});
  });
  window.addEventListener('offline', () => {
    refreshCountsAndStatus('offline').catch(() => {});
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && supabaseClient && navigator.onLine) {
      flushOutbox().then(() => deltaPullAll()).catch(() => {});
    }
  });

  function ensureAuthClient() {
    const env = globalScope.DAFTER_ENV;
    if (!env || !globalScope.supabase?.createClient) return null;
    if (!supabaseClient) {
      supabaseClient = globalScope.supabase.createClient(env.supabaseUrl, env.publishableKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'dafter-sb-auth-' + env.projectRef },
        realtime: { params: { eventsPerSecond: 5 } }
      });
    }
    return supabaseClient;
  }

  async function clearAllLocalStores() {
    const db = await openV2Database();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORES, 'readwrite');
      for (const name of STORES) tx.objectStore(name).clear();
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  }

  async function activateSignedInSession(session, { backgroundSync = false } = {}) {
    if (!session?.user) return null;
    const prevUserId = (await idbGet('sync_meta', 'activeUserId'))?.value;
    const switchedUser = Boolean(prevUserId && prevUserId !== session.user.id);
    if (switchedUser) {
      await clearAllLocalStores();
    }
    await idbPut('sync_meta', { key: 'activeUserId', value: session.user.id });
    subscribeRealtime();
    const syncWork = () => flushOutbox().then(() => deltaPullAll({ full: true })).catch(() => {});
    if (backgroundSync && !switchedUser) {
      // Unblock UI immediately using local IndexedDB cache; sync silently in background
      syncWork();
    } else {
      await syncWork();
    }
    window.dispatchEvent(new CustomEvent('dafter-auth-changed', { detail: { user: session.user } }));
    return session.user;
  }

  async function restoreAuthSession() {
    const client = ensureAuthClient();
    if (!client) return null;
    try {
      const { data, error } = await client.auth.getSession();
      if (error || !data?.session?.user) return null;
      return await activateSignedInSession(data.session, { backgroundSync: true });
    } catch {
      return null;
    }
  }

  async function signInWithEmail(email, password) {
    const client = ensureAuthClient();
    if (!client) throw new Error('Supabase client unavailable');
    const { data, error } = await client.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
    const user = await activateSignedInSession(data.session);
    return { user, session: data.session };
  }

  async function signUpWithEmail(email, password, profile = {}) {
    const client = ensureAuthClient();
    if (!client) throw new Error('Supabase client unavailable');
    const cleanProfile = {
      full_name: String(profile.full_name || '').trim(),
      store_name: String(profile.store_name || '').trim(),
      phone: String(profile.phone || '').trim()
    };
    const { data, error } = await client.auth.signUp({
      email: email.trim(),
      password,
      options: { data: cleanProfile }
    });
    if (error) throw error;
    if (data?.session?.user) {
      const user = await activateSignedInSession(data.session);
      return { user, session: data.session, needsConfirmation: false };
    }
    return { user: data?.user || null, session: null, needsConfirmation: true };
  }

  async function resetPassword(email) {
    const client = ensureAuthClient();
    if (!client) throw new Error('Supabase client unavailable');
    const redirectTo = typeof location !== 'undefined' ? location.origin + location.pathname : undefined;
    const { error } = await client.auth.resetPasswordForEmail(email.trim(), redirectTo ? { redirectTo } : undefined);
    if (error) throw error;
    return true;
  }

  async function signOutAndClearLocal() {
    if (realtimeChannel && supabaseClient) {
      await supabaseClient.removeChannel(realtimeChannel).catch(() => {});
      realtimeChannel = null;
    }
    if (supabaseClient) {
      await supabaseClient.auth.signOut().catch(() => {});
      supabaseClient = null;
    }
    await clearAllLocalStores();
    await refreshCountsAndStatus('idle');
    window.dispatchEvent(new CustomEvent('dafter-auth-changed', { detail: { user: null } }));
  }

  async function retryAllPendingNow() {
    const outbox = await idbAll('sync_outbox');
    for (const op of outbox) {
      await idbPut('sync_outbox', { ...op, nextRetryAt: 0 });
    }
    await flushOutbox();
    await deltaPullAll();
  }

  globalScope.DafterSync = {
    DB_NAME,
    DB_VERSION,
    STORES,
    RELATIONAL_STORES,
    openV2Database,
    idbAll,
    idbGet,
    idbPut,
    idbDelete,
    saveEntity,
    initSupabaseClient,
    disconnectRealtime,
    flushOutbox,
    retryAllPendingNow,
    deltaPullAll,
    resolveConflict,
    refreshCountsAndStatus,
    restoreAuthSession,
    signInWithEmail,
    signUpWithEmail,
    resetPassword,
    signOutAndClearLocal,
    getStatus: () => ({ ...currentStatus })
  };
})(typeof window !== 'undefined' ? window : globalThis);
