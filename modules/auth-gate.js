// MOJITAL Dafter — Modular SaaS Auth Gate Controller (Vanilla JS)
// Handles Sign In / Sign Up, Focus Trap + inert, Password Strength, Reset, Arabic Errors & Splash Loader.

(function initDafterAuthGateModule(globalScope) {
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

  function initAuthGate(ctx) {
    const { byId, t, onSignedIn, onSignedOut } = ctx;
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
    const requireAuthGate = Boolean(globalScope.DAFTER_ENV?.isStaging);
    const appShell = document.querySelector('.app-shell');
    let previousFocusEl = null;

    // Enforce allowed_users / no public self-signup on Production
    if (!globalScope.DAFTER_ENV?.isStaging && tabUp) {
      tabUp.hidden = true;
    }

    function getGateFocusable() {
      return Array.from(gate.querySelectorAll('button:not([disabled]):not([hidden]), input:not([disabled]):not([hidden]), a[href]'))
        .filter(el => el.offsetParent !== null);
    }

    function onGateKeydown(e) {
      if (e.key !== 'Tab' || gate.hidden) return;
      const focusable = getGateFocusable();
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    function openGateModal() {
      if (!gate.hidden) return;
      previousFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      gate.hidden = false;
      if (appShell) appShell.inert = true;
      document.addEventListener('keydown', onGateKeydown);
      const focusTarget = (mode === 'signup' && nameInput && !nameInput.disabled) ? nameInput : emailInput;
      if (focusTarget) setTimeout(() => focusTarget.focus(), 0);
    }

    function closeGateModal() {
      if (gate.hidden && (!appShell || !appShell.inert)) return;
      gate.hidden = true;
      if (appShell) appShell.inert = false;
      document.removeEventListener('keydown', onGateKeydown);
      if (previousFocusEl && document.contains(previousFocusEl)) {
        previousFocusEl.focus();
      } else {
        byId('main-content')?.focus();
      }
      previousFocusEl = null;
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
          await globalScope.DafterSync.resetPassword(email);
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
        closeGateModal();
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
        if (requireAuthGate) openGateModal();
      }
    }

    formEl.onsubmit = async event => {
      event.preventDefault();
      if (!globalScope.DafterSync) return;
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
      } else if (!email || !password) {
        msgEl.textContent = 'يرجى إدخال البريد الإلكتروني وكلمة المرور.';
        return;
      }

      submitBtn.disabled = true;
      try {
        if (mode === 'signup') {
          const res = await globalScope.DafterSync.signUpWithEmail(email, password, {
            full_name: nameInput?.value.trim() || '',
            store_name: storeInput?.value.trim() || '',
            phone: phoneInput?.value.trim() || ''
          });
          if (res.needsConfirmation) {
            setMode('signin');
            msgEl.classList.add('success');
            msgEl.textContent = 'تم إنشاء حسابك بنجاح! افحص بريدك الإلكتروني لتأكيد الحساب ثم سجّل الدخول.';
          } else {
            applyAuthUser(res.user);
            await onSignedIn(res.user);
            byId('status').textContent = 'مرحباً بك! تم إنشاء حسابك وحفظ ملفك الشخصي وتفعيل المزامنة التلقائية.';
          }
        } else {
          const res = await globalScope.DafterSync.signInWithEmail(email, password);
          applyAuthUser(res.user);
          await onSignedIn(res.user);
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
        if (!globalScope.DafterSync) return;
        await globalScope.DafterSync.signOutAndClearLocal();
        await onSignedOut();
        applyAuthUser(null);
        byId('status').textContent = 'تم تسجيل الخروج بنجاح.';
      };
    }

    globalScope.addEventListener('dafter-auth-changed', async ev => {
      const user = ev.detail?.user || null;
      applyAuthUser(user);
      if (user) await onSignedIn(user);
    });

    if (requireAuthGate && globalScope.DafterSync) {
      const splash = byId('appSplash');
      if (splash) splash.hidden = false;
      gate.hidden = true;
      globalScope.addEventListener('dafter-records-ready', async () => {
        try {
          const user = await globalScope.DafterSync.restoreAuthSession();
          applyAuthUser(user);
          if (user) await onSignedIn(user);
        } finally {
          if (splash) splash.hidden = true;
        }
      });
    }
  }

  globalScope.DafterAuthGate = {
    initAuthGate,
    translateAuthError
  };
})(typeof window !== 'undefined' ? window : globalThis);
