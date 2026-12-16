# تقرير نشر Staging والتحقق الحي وRealtime — MOJITAL DAFTER
**آخر تحديث:** 2026-12-16  
**الفرع:** `feature/automatic-cloud-sync` (لم يُمس `main` ولم يُنشأ Merge أو PR)  
**آخر Commit منشور على Staging:** `aa60272ee4df04be6b461b2d4e0da0f84d4b8889` (`aa60272`)  
**التعديلات المحلية الجديدة (غير مُلتزم بها بعد — بانتظار موافقتك):** إصلاح رسالة تأكيد البريد في `modules/auth-gate.js` + تحديث الكاش `v38` (`index.html`, `sw.js`) + اختبار منع التكرار في `tests/unit.test.cjs` (**10/10 PASS**).  
**Vercel Project:** `mojital-dafter-staging` (`prj_0koQkzWvVMMarZikdL8Ws6Y4qLP4`)  
**Deployment ID:** `dpl_FNFuBLL1RM8faN4tWp8URfXrFCG3` (`READY`)  
**رابط النشر (Staging):** https://mojital-dafter-staging.vercel.app  
**مشروع Supabase المستهدف:** `دافتر سترنق` (`vlvuaiwtnkristxmitzw`)  
**مشروع الإنتاج المحمي (`czqwrwxegpsdkrrlvwyg`):** لم يتم الاتصال به أو كتابة أي بيانات عليه (`prodContactDetected: false`).

---

## الملخص التنفيذي

1. **إصلاح خلل رسالة تأكيد البريد (`modules/auth-gate.js`) + اختبار منع التكرار:** **PASS (محلياً — بانتظار موافقتك على Commit/Push/Redeploy)**
   - تم نقل استدعاء `setMode('signin')` قبل ضبط `msgEl.classList.add('success')` و`msgEl.textContent` بحيث تبقى رسالة تأكيد البريد ظاهرة بعد التبديل التلقائي إلى تبويب تسجيل الدخول.
   - تم تحديث إصدار الملف والكاش إلى `v38` في `index.html` و`sw.js` (`dafter-shell-v38`) لضمان وصول الإصلاح فوراً عند إعادة النشر.
   - أُضيف اختبار سلوكي في `tests/unit.test.cjs` يحاكي `needsConfirmation: true` ويتحقق من بقاء الرسالة ووسم `.success` بعد التبديل إلى `signin` — نجحت جميع اختبارات الوحدة (**10/10 PASS**).
2. **تدقيق `envs: []` ومصدر إعدادات النسخة المنشورة على Staging:**
   - **سبب ظهور `envs: []` في Vercel:** المشروع تطبيق Vanilla JS ثابت (Static PWA بدون خطوة Build أو Serverless Functions)، ولذلك لا تحقن Vercel متغيرات البيئة في الملفات الثابتة، بل يقرأ التطبيق إعداداته العامة من `env-config.js`.
   - **التشغيل الفعلي على `https://mojital-dafter-staging.vercel.app` (`PASS`):** دالة `isVercelPreviewHost()` تطابق `*.vercel.app`، فيعمل `window.DAFTER_ENV` حصرياً على `vlvuaiwtnkristxmitzw` (`isStaging: true`) ولا يحدث أي اتصال بالإنتاج (`prodContactDetected: false`).
   - **خلو الواجهة من المفاتيح السرية (`PASS`):** فُحصت جميع الملفات المنشورة (`env-config.js`, `index.html`, `app.js`, `cloud.js`, `sync-engine.js`, `modules/auth-gate.js`) وتبين وجود **0** مفاتيح سرية (`service_role` أو `sb_secret_...`).
   - **ملاحظة شفافة حول الإعدادات العامة في الملف الثابت (`ATTENTION`):** لأن `env-config.js` ملف ثابت مشترك في المستودع بين الإنتاج وStaging (ويؤكد `tests/unit.test.cjs` الحفاظ على مرجع الإنتاج)، فإن كائن `PRODUCTION_ENV` العام (`czqwrwxegpsdkrrlvwyg` + المفتاح العام `sb_publishable_...` + `vapidPublicKey`) ما زال موجوداً نصياً داخل `env-config.js` المنشور (وكذلك مرجع `czqwrwxegpsdkrrlvwyg` في `cloud.js` الاحتياطي و`CSP` بملفي `index.html` و`vercel.json`)، **لكنه غير مُفعّل ولا يُتصل به إطلاقاً على Staging**. إن رغبت بعزل نصي كامل حتى للمعرفات العامة في نسخة Staging، يمكن إضافة سكربت توليد بسيط أثناء البناء يعتمد على متغيرات بيئة Vercel لـ Staging فقط.
3. **الاختبارات الحية (المصادقة، Realtime بين متصفحين، Offline/Online على Staging):** **NOT VERIFIED (بانتظار تأكيد الحساب التجريبي من المستخدم)**
   - وفق شرطك، **لا يُعد Realtime ناجحاً** حتى يُثبت عملياً انتقال تغيير حقيقي بين متصفحين متصلين ببيئة Staging.

---

## جدول نتائج الاختبارات (PASS / FAIL / NOT VERIFIED)

| # | الاختبار | النتيجة | الدليل الفعلي |
|---|---|---|---|
| 1 | إصلاح رسالة تأكيد البريد في `modules/auth-gate.js` + اختبار منع التكرار | **PASS** | `npm run test:unit`: **10/10 PASS** (بما فيها `auth-gate preserves email confirmation success message after switching to sign-in mode`)، وفحص `node --check` ناجح على `modules/auth-gate.js` و`sw.js`. *(محلياً على `feature/automatic-cloud-sync` بانتظار موافقتك على Commit/Push).* |
| 2 | مراجعة سبب `envs: []` ومصدر إعدادات Staging | **PASS** | تطبيق Static PWA بدون Build؛ مصدر الإعدادات هو `env-config.js` ويوجه `*.vercel.app` حصراً إلى `vlvuaiwtnkristxmitzw` (`DAFTER_ENV.isStaging === true`). |
| 3 | خلو النسخة المنشورة من أي مفاتيح سرية (`service_role` / `sb_secret_`) | **PASS** | تدقيق مباشر لملفات `https://mojital-dafter-staging.vercel.app`: **0** مفاتيح سرية (`realSecret: false` في جميع الملفات الـ 6). |
| 4 | خلو الملفات الثابتة المنشورة من أي معرفات عامة للإنتاج | **FAIL (إفصاح شفاف)** | `env-config.js` و`index.html` و`cloud.js` المنشورة تحتوي نصياً على المعرف العام `czqwrwxegpsdkrrlvwyg` ومفتاح النشر العام `sb_publishable_...` كإعداد احتياطي للملف المشترك، مع عدم تفعيله أو الاتصال به نهائياً على Staging (`prodContactDetected: false`). |
| 5 | الترويسات الأمنية وHTTP CSP على الرابط الحي | **PASS** | `Content-Security-Policy` يتضمن `frame-ancestors 'none'` و`https/wss://vlvuaiwtnkristxmitzw.supabase.co` دون wildcard؛ `X-Frame-Options: DENY`؛ `X-Content-Type-Options: nosniff`؛ `Referrer-Policy: no-referrer`. |
| 6 | تحميل جميع الوحدات وملفات CSS وService Worker وPWA | **PASS** | جميع الأصول والوحدات الثلاث محمّلة بـ HTTP 200، `sw.js` نشط، `manifest.webmanifest` متصل، و**0** أخطاء Console / Network / CSP. |
| 7 | تسجيل الدخول والخروج بحساب تجريبي مؤكد على Staging | **NOT VERIFIED** | بانتظار تأكيد المستخدم بأن الحساب التجريبي أصبح مؤكداً في مشروع `دافتر سترنق`. |
| 8 | إنشاء سجل تجريبي وتعديله على Staging | **NOT VERIFIED** | بانتظار تأكيد الحساب التجريبي. |
| 9 | Supabase Realtime عبر WebSocket بين متصفحين على Staging | **NOT VERIFIED** | بانتظار تأكيد الحساب التجريبي لإثبات الانتقال التلقائي في الاتجاهين (`B1 → B2` و`B2 → B1`). |
| 10 | اختبار Offline ثم Online واستكمال المزامنة دون فقدان أو تكرار | **NOT VERIFIED** | بانتظار تأكيد الحساب التجريبي. |

---

## الخطوة التالية (بانتظار تأكيدك)
1. **لتنفيذ الاختبارات الحية وRealtime بين متصفحين الآن:** أخبرني بالبريد وكلمة المرور للحساب التجريبي المؤكد على مشروع Staging (`vlvuaiwtnkristxmitzw`) — أو أكّد أنك أوقفت `Confirm email` مؤقتاً على Staging — وسأشغّل اختبارات المتصفحين وOffline/Online فوراً وأحدّث هذا التقرير بالأدلة الحية.
2. **لاختيارك بشأن `env-config.js` والـ Commit:** أخبرني إن كنت تكتفي ببقاء `env-config.js` كملف مشترك (لأنه لا يحتوي مفاتيح سرية ولا يتصل بالإنتاج على Staging) أو ترغب بفصل إعدادات Staging عبر متغيرات بيئة Vercel، وهل توافق على عمل `Commit + Push + Staging Redeploy` لإصلاح `modules/auth-gate.js` (`v38`).
