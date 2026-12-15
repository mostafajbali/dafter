// MOJITAL Dafter — Environment Configuration (Production vs. Isolated Staging)
// Production ("موجيتال دفتر") remains the untouched default.
// Staging ("دافتر سترنق") can ONLY be activated explicitly on localhost/staging via localStorage
// key "dafter-staging-override" and displays a clear TEST ENV banner to prevent mix-ups.

(function initDafterEnv(globalScope) {
  const PRODUCTION_ENV = Object.freeze({
    name: 'production',
    labelAr: 'الإنتاج · موجيتال دفتر',
    labelEn: 'Production · Mojital Dafter',
    projectRef: 'czqwrwxegpsdkrrlvwyg',
    supabaseUrl: 'https://czqwrwxegpsdkrrlvwyg.supabase.co',
    publishableKey: 'sb_publishable_WMCu91EYvlk402HpJNVq8A_XpwyXfNu',
    vapidPublicKey: 'BH7l46XT6eZuoxyr5sCz4AffYBp4hgCkS6bJQGoboDj1dA3yrk8olNY_yYoKfJsnNZQEsk4F0tTckyD-EtXk62E',
    isStaging: false
  });

  const STAGING_PREVIEW_ENV = Object.freeze({
    name: 'staging',
    labelAr: 'بيئة الاختبار · دافتر سترنق',
    labelEn: 'Staging · Dafter Staging',
    projectRef: 'vlvuaiwtnkristxmitzw',
    supabaseUrl: 'https://vlvuaiwtnkristxmitzw.supabase.co',
    publishableKey: 'sb_publishable_fToqAlCP6V_FZ8StP07VcA_5CEk3QAI',
    vapidPublicKey: '',
    isStaging: true
  });

  function isVercelPreviewHost() {
    if (typeof location === 'undefined') return false;
    return /\.vercel\.app$/i.test(location.hostname);
  }

  function isLocalOrTestHost() {
    if (typeof location === 'undefined') return true;
    const h = location.hostname;
    return ['localhost', '127.0.0.1', '::1', ''].includes(h) ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(h) ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(h);
  }

  function isAllowedClientKey(key) {
    if (typeof key !== 'string' || key.length < 20) return false;
    if (/^sb_secret_/i.test(key)) return false;
    // If legacy JWT key is provided, allow only anon role tokens
    if (key.startsWith('eyJ') && key.split('.').length === 3 && typeof atob === 'function') {
      try {
        const payload = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (payload?.role && payload.role !== 'anon') return false;
      } catch {
        return false;
      }
    }
    return true;
  }

  function readStagingOverride() {
    if (!isLocalOrTestHost()) return null;
    try {
      const raw = localStorage.getItem('dafter-staging-override');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed.supabaseUrl === 'string' &&
        /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(parsed.supabaseUrl) &&
        isAllowedClientKey(parsed.publishableKey) &&
        !parsed.supabaseUrl.includes(PRODUCTION_ENV.projectRef)
      ) {
        return Object.freeze({
          name: 'staging',
          labelAr: 'بيئة الاختبار · دافتر سترنق',
          labelEn: 'Staging · Dafter Staging',
          projectRef: parsed.supabaseUrl.replace(/^https:\/\//i, '').split('.')[0],
          supabaseUrl: parsed.supabaseUrl.replace(/\/+$/, ''),
          publishableKey: parsed.publishableKey,
          vapidPublicKey: typeof parsed.vapidPublicKey === 'string' ? parsed.vapidPublicKey : '',
          isStaging: true
        });
      }
    } catch {
      // Ignore malformed override; fall back safely to production config.
    }
    return null;
  }

  const activeEnv = readStagingOverride() || (isVercelPreviewHost() ? STAGING_PREVIEW_ENV : PRODUCTION_ENV);

  globalScope.DAFTER_ENV = activeEnv;
  globalScope.DAFTER_PRODUCTION_REF = PRODUCTION_ENV.projectRef;
})(typeof window !== 'undefined' ? window : globalThis);
