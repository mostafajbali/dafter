# التقييم العملي الميداني للمهارات الخمس الجديدة على مشروع MOJITAL DAFTER

**التاريخ:** 2026-12-15  
**النطاق:** فحص عملي للقراءة فقط (Read-Only Practical Validation) على الفرع `feature/automatic-cloud-sync` (`D:\MOJITAL-DEV\03-Software-Projects\Dafter`)  
**التزامات السلامة:** لم يتم تعديل أي ملف كود، ولم تُنفّذ أي استعلامات SQL أو Migrations، ولم يتم أي اتصال بقاعدة بيانات الإنتاج (`czqwrwxegpsdkrrlvwyg`).

---

## 1. الملخص التنفيذي — هل عملت المهارات فعلياً؟

| # | المهارة (Skill) | الحالة العملية | القيمة الفعلية المضافة لمشروع Dafter | ملاءمتها للبنية الحالية (Vanilla JS PWA + Supabase) |
| :-: | :--- | :---: | :--- | :---: |
| 1 | **`frontend-design`** | ✅ عملت بالكامل | كشفت «نمطية البطاقات الموحّدة» وفرص تحسين الهرمية البصرية ولغة الواجهة | **عالية جداً** |
| 2 | **`web-design-guidelines`** | ✅ عملت بالكامل | رصدت فجوات دقيقة في إمكانية الوصول (Focus Trap / `inert` للمودال)، `theme-color` في الوضع الداكن، و`touch-action` للجوال | **عالية جداً** |
| 3 | **`vercel-composition-patterns`** | ⚠️ عملت جزئياً (مبادئ معمارية فقط) | كشفت تضخّم `app.js` (2,275 سطراً) وتضاعف الأعلام المنطقية في `updateFields()`؛ لكن قواعد React 19 لا تنطبق حالياً | **متوسطة الآن / عالية عند الانتقال لـ React** |
| 4 | **`security-best-practices`** | ✅ عملت بالكامل | أكّدت خلو الكود من ثغرات DOM XSS (`0` استخدامات لـ `innerHTML`/`eval`)، ورصدت 4 نقاط تقوية حقيقية (CSP Header، حقن صيغ CSV، حد حجم الملفات) | **عالية جداً** |
| 5 | **`security-threat-model`** | ✅ عملت بالكامل | أنتجت نموذج تهديدات مبنياً على المستودع (حدود الثقة، الأصول الحساسة، ومسارات الهجوم ذات الأولوية) | **عالية جداً** |

---

## 2. نتائج الاختبار العملي لكل مهارة (مع الأدلة من الكود)

### أ) اختبار `frontend-design` (الهوية البصرية وتجربة التصميم)
* **ما يعمل بقوة حالياً:**
  * هوية **MOJITAL** الزمردية-العاجية متماسكة مع خط **`IBM Plex Sans Arabic`** المحلي (8 ملفات `.woff2`) ووضع داكن متكامل (`style.css:1-64, 1130-1182`).
  * شاشة التحميل الخاصة بالعلامة (`#appSplash`) ورسوم SVG الحلقية والأعمدة بدون اعتماديات خارجية.
* **الفرص والمشكلات المرصودة:**
  * **[Medium] `style.css:768-890` — تجانس مفرط في نمط البطاقات (SaaS-Card Kit Uniformity):** معظم البطاقات (المؤشرات، الأرباح، اللوحات، الرسوم البيانية) تشترك في نفس `border-radius: 18px` ونفس الظل `--panel-shadow`؛ توصي المهارة بتركيز الجرأة البصرية في عنصر محوري واحد أو اثنين (بطاقة الترحيب + لوحة التدفق المالي) وجعل البطاقات الثانوية أهدأ وأكثر تبايناً في الهرمية.
  * **[Low] `style.css:777, 815` — تشتّت حركات الـ Hover:** تكرار `transform: translateY(-2px / -3px)` على كل البطاقات والأزرار؛ الأفضل قصرها على العناصر التفاعلية الأساسية.
  * **[Low] `index.html:100-103, 186` — لغة الواجهة (Microcopy):** دمج النسخ الاحتياطي وتثبيت التطبيق تحت «النسخ والإعدادات»، وزر «متابعة» العام في نموذج السحابة القديم بدلاً من أفعال مباشرة واضحة.

---

### ب) اختبار `web-design-guidelines` (تجربة المستخدم، الجوال، وإمكانية الوصول)
* **نقاط القوة المثبتة بالفحص الثابت (`index.html`, `style.css`):**
  * صفر مخالفات لـ `outline: none` أو `transition: all` أو `user-scalable=no`.
  * جميع الصور (`icon-192.png`, `whatsapp.png`) تملك أبعاد `width` و`height` صريحة لمنع CLS.
  * احترام كامل لـ `prefers-reduced-motion`، ودعم `env(safe-area-inset-bottom)` في الشريط السفلي للجوال، و`color-scheme: dark` في الوضع الداكن، ووجود `skip-link`.
* **المشكلات المرصودة بصيغة `file:line`:**
  * **[High] `index.html:36` + `app.js:2070-2215` — غياب حصر التركيز (`Focus Trap` / `inert`) في `#authGate`:** رغم وجود `role="dialog" aria-modal="true"` على نافذة الدخول، لا يتم تعيين خاصية `inert` على `.app-shell` أثناء فتحها؛ ما يسمح لمستخدم لوحة المفاتيح بالانتقال بـ `Tab` إلى عناصر مخفية خلف الشاشة.
  * **[Medium] `index.html:8` + `app.js:1915-1935` — `<meta name="theme-color">` ثابت على `#163e31`:** لا يتحدث تلقائياً إلى `#091310` عند تفعيل الوضع الداكن، مما يجعل شريط المتصفح العلوي على Android/iOS مختلف اللون عن خلفية الوضع الداكن.
  * **[Medium] `index.html:57` — غياب `spellcheck="false"` على حقول البريد:** يُفضّل تعطيل التدقيق الإملائي على `#authGateEmail` وحقول الإيميل لمنع الخطوط الحمراء المزعجة.
  * **[Medium] `style.css:41-52, 1340` — تحسينات لمس الجوال والمودال:** إضافة `touch-action: manipulation` على الأزرار والروابط، وإضافة `overscroll-behavior: contain` على `#authGate` و`<dialog>` لمنع تمرير الصفحة الخلفية على الجوال.
  * **[Low] `index.html:101-103` — غياب `type="button"` الصريح:** على أزرار `#backup` و`#restore` و`#install`.
  * **[Low] `style.css:82` + `index.html:14`:** إضافة `text-wrap: balance` و`scroll-margin-top: 80px` للعناوين والمراسي، وإضافة `<link rel="preload" as="font" crossorigin>` لأوزان `IBM Plex Sans Arabic` الأساسية (`400`, `700`).
  * **[Low] `app.js:710`:** حالة فلتر العملاء (`activeCustomerFilter`) محفوظة في الذاكرة فقط ولا تنعكس في رابط الصفحة (تُفقد عند إعادة التحميل).

---

### ج) اختبار `vercel-composition-patterns` (بنية المكونات والهندسة)
* **ملاحظة التوافق التقني:** المهارة مصممة أساساً لتطبيقات **React / React 19** (`compound components`, `context providers`, `use()`, `no-forwardref`). نظراً لأن **MOJITAL DAFTER** مبني حالياً بـ **Vanilla JS بدون Build Step** (وفق [AGENTS.md](file:///D:/MOJITAL-DEV/03-Software-Projects/Dafter/AGENTS.md))، فإن قواعد React 19 لا تنطبق حالياً، لكن المبادئ المعمارية الثلاثة الأساسية كشفت فرص تحسين مهمة جداً:
  * **[High] `app.js:1-2275` — التضخم الأحادي (`Monolithic Script`):** تجميع التوجيه، واجهة لوحة التحكم، الرسوم البيانية، العملاء، الموردين، المصروفات، التقارير، التنبيهات، المصادقة، وإسقاط المزامنة في ملف واحد بطول **2,275 سطراً**.
  * **[Medium] `app.js:951-1040` (`updateFields` & `openEditor`) — تضاعف الأعلام المنطقية (`Boolean Flag Proliferation`):** دالة واحدة تتحكم بـ 7 حالات منطقية متداخلة (`sale`, `stock`, `calendar`, `subscription`, `custom`, `customUnit`, `renewal`) لتعديل أكثر من 25 خاصية DOM (`hidden`/`disabled`/`required`). تطبيق مبدأ `patterns-explicit-variants` عبر فصل محرر البيع عن المخزون وعن المهام سيزيل الهشاشة.
  * **[Medium] `app.js:1316-1935` — اقتران الواجهة المباشر بمخازن التخزين (`state-decouple-implementation`):** استدعاءات `localStorage` و`window.DafterSync` مبعثرة داخل معالجات الأحداث بدلاً من طبقة حالة موحدة (`store`).

---

### د) اختبار `security-best-practices` (المراجعة الأمنية وفق معايير OWASP)
* **ضوابط أمنية قوية تم التحقق منها فعلياً في الكود:**
  * ✅ **خلو تام من ثغرات DOM XSS (`JS-XSS-001`):** صفر استخدامات لـ `innerHTML` أو `outerHTML` أو `insertAdjacentHTML` أو `document.write` أو `eval` أو `new Function` عبر جميع ملفات JS التسعة؛ كل بناء DOM يتم بأمان عبر `textContent` و`document.createElement`.
  * ✅ **عدم وجود أي مفاتيح `service_role` أو أسرار** في الواجهة الأمامية (ومغطى باختبار آلي في `tests/unit.test.cjs`).
  * ✅ **تشفير هجين سليم** (`AES-GCM-256` مع `PBKDF2-SHA256` بـ `600,000` دورة، و`salt` 16 بايت، و`iv` 12 بايت عشوائيين).
  * ✅ **حماية الروابط الخارجية:** التحقق من البروتوكول في `supplierLink()` (`http:`/`https:`/`tel:` فقط) واستخدام `noopener,noreferrer` في `window.open` (`app.js:588`).
* **الملاحظات الأمنية المرصودة:**
  * **`SBP-01` [Medium] `index.html:5` + `vercel.json:1-24` — سياسة CSP عبر `<meta>` فقط مع نطاق عام `*.supabase.co`:**
    * *الأثر:* سياسة `<meta http-equiv="Content-Security-Policy">` لا تدعم `frame-ancestors` ولا `report-uri`، والسماح بـ `https://*.supabase.co` يتيح لأي سكربت محقون (في حال حدوث XSS مستقبلاً) تسريب البيانات إلى أي مشروع Supabase خارجي يملكه مهاجم.
    * *التوصية:* نقل CSP إلى ترويسة HTTP داخل `vercel.json` مع `frame-ancestors 'none'`، وتقييد `connect-src` بنطاق المشروع المحدد فقط (`vlvuaiwtnkristxmitzw.supabase.co` في Staging، و`czqwrwxegpsdkrrlvwyg.supabase.co` في الإنتاج).
  * **`SBP-02` [Medium] `app.js:1726-1748` — حقن صيغ الجداول في تصدير CSV (`CSV / Formula Injection`):**
    * *الأثر:* دالة `exportReportCsv` تحيط القيم بعلامات اقتباس `"..."` لكنها لا تُبطل الحقول التي تبدأ بـ `=` أو `+` أو `-` أو `@` (بما فيها أرقام واتساب التي تبدأ بـ `+962...` أو أسماء عملاء قد تحتوي صيغ Excel خبيثة).
    * *التوصية:* إضافة بادئة `'` (أو مسافة آمنة) لأي خلية تبدأ بـ `/^[=+\-@\t\r]/` قبل التصدير.
  * **`SBP-03` [Medium] `sync-engine.js:526` + `cloud.js:41` — تخزين جلسات JWT في `localStorage`/`sessionStorage`:**
    * *الأثر:* سلوك قياسي لتطبيقات SPA الثابتة، لكنه يعني أن أي ثغرة XSS قد تمكّن من سرقة رمز الجلسة.
    * *التخفيف:* الحفاظ الصارم على منع `innerHTML` + تشديد CSP Header (`SBP-01`) + ضبط عمر قصير لرموز الوصول في Supabase Auth.
  * **`SBP-04` [Low] `app.js:1266-1275` — غياب حد أقصى لحجم ملف النسخة المستوردة:**
    * *الأثر:* قراءة ملف JSON ضخم جداً عبر `await file.text()` قد تجمّد المتصفح.
    * *التوصية:* فحص `file.size <= 10 * 1024 * 1024` (10 MB) قبل التحليل.

---

### هـ) اختبار `security-threat-model` (نموذج التهديدات الأمنية للمشروع)

#### 1. الأصول الحساسة (High-Value Assets)
1. **بيانات العملاء الشخصية (PII):** الأسماء وأرقام الواتساب.
2. **السجلات المالية:** أسعار الجملة، المبيعات، الأرباح، الذمم، والمصروفات.
3. **بيانات دخول الاشتراكات (`credentials_encrypted`):** مشفّرة من طرف العميل بـ `AES-GCM-256`.
4. **رموز المصادقة (Supabase Auth JWTs)** وعزل بيئة الإنتاج (`czqwrwxegpsdkrrlvwyg`) عن الاختبار (`vlvuaiwtnkristxmitzw`).

#### 2. حدود الثقة (Trust Boundaries)
* **TB-1:** إدخال المستخدم / ملفات النسخ الاحتياطي المستوردة ← محرك التحقق (`normalize`) وIndexedDB وDOM.
* **TB-2:** تطبيق المتصفح (PWA) ← خوادم Supabase (`Auth` / `PostgREST` / `Realtime`) عبر `HTTPS`/`WSS` + `JWT` + `RLS`.
* **TB-3:** نطاق الاستضافة (`*.vercel.app` / `localhost` مقابل نطاق الإنتاج) ← `env-config.js` لعزل Staging عن Production.
* **TB-4:** الجهاز المحلي (كمبيوتر/جوال قد يكون مشتركاً) ← `localStorage` + `IndexedDB`.

#### 3. أهم مسارات الهجوم والتهديدات المصنفة
| المعرّف | التهديد ومسار الاستغلال | الاحتمال × الأثر | الأولوية | الضوابط الحالية | التخفيف الموصى به |
| :--- | :--- | :---: | :---: | :--- | :--- |
| **`TM-01`** | **تسرب صلاحية التسجيل المفتوح إلى الإنتاج:** تطبيق ملف `20261215133000_saas_self_signup_rls.sql` على الإنتاج (`موجيتال دفتر`) دون تخطيط متعدد المستأجرين قد يسمح لأي شخص بإنشاء حساب على قاعدة الإنتاج | متوسط × عالٍ | **High** | الإنتاج لم يُلمس وما زال محمياً بـ `allowed_users` | إبقاء `allowed_users` أو تعطيل Sign-up العام في مشروع الإنتاج حتى تقرر إطلاق SaaS عام رسمياً |
| **`TM-02`** | **استغلال ترويسة CSP الواسعة مع `localStorage` JWT:** في حال ظهور ثغرة XSS مستقبلية، يمكن سرقة التوكن أو تسريب بيانات لنطاق `*.supabase.co` آخر | منخفض × عالٍ | **Medium** | صفر `innerHTML` + `textContent` فقط + `vendor/supabase.js` محلي | نقل CSP إلى HTTP Header في `vercel.json` وتقييد `connect-src` بمشروع واحد فقط (`SBP-01`) |
| **`TM-03`** | **حقن صيغ Excel عبر تصدير CSV (`CSV Injection`):** إدخال نص يبدأ بـ `=` أو `+` في اسم عميل أو ملاحظة ثم فتح ملف CSV في Excel | متوسط × متوسط | **Medium** | اقتباس الحقول بـ `"..."` | تحييد البادئات `/^[=+\-@\t\r]/` في `exportReportCsv` (`SBP-02`) |
| **`TM-04`** | **بقاء الجلسة مفتوحة على جهاز مشترك:** `persistSession: true` يُبقي الحساب مفتوحاً بعد إغلاق المتصفح | متوسط × متوسط | **Medium** | زر «تسجيل الخروج» ينظف `IndexedDB` بالكامل (`clearAllLocalStores`) | إضافة خيار «تذكّر دخولي على هذا الجهاز» أو تنبيه واضح عند الاستخدام على أجهزة عامة |
| **`TM-05`** | **تعليق الواجهة عبر ملف استيراد ضخم أو عاصفة إعادة محاولة في `sync_outbox`:** | منخفض × منخفض | **Low** | `Exponential Backoff` (2s–120s) + `navigator.locks` | إضافة حد `10 MB` لحجم ملف الاستيراد (`SBP-04`) |

---

## 3. فحص التضارب والتكامل مع المهارات السابقة

| الزوج المقارن | هل يوجد تضارب؟ | التوجيه العملي المعتمد |
| :--- | :---: | :--- |
| `frontend-design` + `web-design-guidelines` + `a11y-debugging` | ❌ لا تضارب (تكامل تام) | `frontend-design` للاتجاه البصري، `web-design-guidelines` لمراجعة الكود، و`a11y-debugging` لفحص Chrome DevTools الحي |
| `vercel-composition-patterns` مقابل `AGENTS.md` (Vanilla JS) | ⚠️ **تداخل تقني جزئي** | تتبع تعليمات `AGENTS.md` دائماً (إبقاء الواجهة Vanilla JS)؛ تُستخدم من `vercel-composition-patterns` مبادئ فصل الحالة وتقليل الأعلام المنطقية فقط، وتُتجاهل قواعد React 19 ما لم ينتقل المشروع لـ React/Next.js |
| `security-best-practices` + `security-threat-model` مقابل `code-review` + `release-readiness` | ❌ لا تضارب (تكامل تام) | تعمل المهارات الأمنية عند الطلب الصريح فقط دون إثقال المهام العادية، وتدعم الوكيل المستقل `independent-reviewer` |

---

## 4. خارطة التحسينات المقترحة لاحقاً حسب الأولوية

### Critical (لا يوجد)
* لا توجد أي ثغرات حرجة (Critical) حالياً؛ جميع الجداول محمية بـ RLS، ولا توجد مفاتيح سرية أو ثغرات XSS أو مساس بالإنتاج.

### High (تستحق التنفيذ أولاً)
1. **إضافة `Focus Trap` وخاصية `inert`** على `.app-shell` أثناء فتح `#authGate` (`index.html:36`, `app.js`).
2. **تقسيم `app.js` (2,275 سطراً) إلى وحدات ES Modules نظيفة** (`auth`, `dashboard`, `customers`, `suppliers-expenses`, `reports`, `alerts`, `editor`) مع تفكيك `updateFields()` لتقليل التعقيد.
3. **إبقاء سياسة `allowed_users` على مشروع الإنتاج** (`TM-01`) عند أي انتقال إنتاجي لاحق.

### Medium (الجولة الثانية)
4. **تشديد CSP كـ HTTP Header في `vercel.json`** مع `frame-ancestors 'none'` وتقييد `connect-src` بنطاق المشروع المحدد (`SBP-01`).
5. **تحييد حقن صيغ CSV** في `exportReportCsv` (`SBP-02`).
6. **تحديث `<meta name="theme-color">` ديناميكياً** مع الوضع الداكن + إضافة `touch-action: manipulation` و`overscroll-behavior: contain` و`spellcheck="false"` على حقول البريد.

### Low (تحسينات صقل لاحقة)
7. إضافة حد `10 MB` لحجم ملف الاستيراد (`SBP-04`).
8. إضافة `<link rel="preload" as="font">` للخطوط الأساسية، و`text-wrap: balance`، و`scroll-margin-top`، وتخفيف تشابه الظلال بين البطاقات الثانوية والأساسية.
9. حفظ حالة فلتر العملاء في رابط URL لتثبيتها بعد إعادة التحميل.
