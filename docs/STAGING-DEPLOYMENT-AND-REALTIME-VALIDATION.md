# تقرير نشر Staging والتحقق الحي وRealtime — MOJITAL DAFTER
**آخر تحديث:** 2026-12-16 12:01 UTC  
**الفرع:** `feature/automatic-cloud-sync` (تم الدفع إلى هذا الفرع فقط؛ لم يُمس `main` ولم يُنشأ Merge أو PR)  
**Commit Hash (النشر الحالي `v38`):** `9c3ea85431d90670bfd2234159212c2b66f4c840` (`9c3ea85`)  
**رسالة Commit:** `fix: preserve email confirmation message`  
**Vercel Project:** `mojital-dafter-staging` (`prj_0koQkzWvVMMarZikdL8Ws6Y4qLP4`)  
**Deployment ID:** `dpl_AcZANQagTC66YkGTd8ghpwvTsBPD` (`READY`)  
**رابط النشر (Staging):** https://mojital-dafter-staging.vercel.app  
**مشروع Supabase المستهدف:** `دافتر سترنق` (`vlvuaiwtnkristxmitzw`)  
**مشروع الإنتاج المحمي (`czqwrwxegpsdkrrlvwyg`):** لم يتم الاتصال به أو كتابة أي بيانات أو تشغيل أي Migration عليه (`prodContactDetected: false`).

---

## الملخص التنفيذي — جميع اختبارات Staging والـ Realtime ناجحة

| المحور | النتيجة | الدليل المختصر |
|---|---|---|
| النشر `v38` واختبارات الوحدة | **PASS** | `dpl_AcZANQagTC66YkGTd8ghpwvTsBPD` (`READY`)، `npm run test:unit`: **10/10 PASS**، بقاء رسالة تأكيد البريد على الرابط الحي. |
| الترويسات الأمنية وHTTP CSP وعزل Staging | **PASS** | `frame-ancestors 'none'` بدون wildcard، `prodContactDetected: false`، `cspViolations: 0`، `onlineConsoleErrors: 0`، `pageErrors: 0`، `onlineFailedRequests: 0`. |
| 1. تسجيل الدخول والخروج على Staging | **PASS** | إغلاق `#authGate` وإزالة `inert`، تسجيل الخروج وإعادة الفتح وتطبيق `inert`، ثم إعادة الدخول بنجاح. |
| 2. اتصال Supabase Realtime WebSocket بين متصفحين | **PASS** | اتصال حي `wss://vlvuaiwtnkristxmitzw.supabase.co/realtime/v1/websocket` في المتصفح الأول والثاني (`b1WsOk: true`, `b2WsOk: true`). |
| 3. إنشاء سجل في B1 وظهوره تلقائياً في B2 | **PASS** | وصل العميل والاشتراك الاصطناعي تلقائياً إلى المتصفح الثاني دون إعادة تحميل خلال **2.71 ثانية (`2708 ms`)**. |
| 4. تعديل السجل في B2 ووصول التعديل تلقائياً إلى B1 | **PASS** | وصل العنوان المعدّل تلقائياً إلى المتصفح الأول دون إعادة تحميل خلال **8.87 ثانية (`8869 ms`)**. |
| 5. اختبار Offline/Online دون فقدان أو تكرار | **PASS** | حُفظ المصروف الاصطناعي أثناء الانقطاع في `sync_outbox` (`pendingWhileOffline: 1`)، وبعد عودة الاتصال ارتفع تلقائياً ووصل للمتصفح الثاني خلال **0.53 ثانية (`530 ms`)** مع `pending: 0` ونسخة واحدة بالضبط في كلا المتصفحين (`B1: 1`, `B2: 1`). |
| إثبات حماية RLS (`allowed_users`) | **PASS** | قبل إدراج الحساب التجريبي في `mojital_private.allowed_users` رُفضت الكتابة بـ `HTTP 403 (42501)`، وبعد إدراجه في Staging فقط نجحت جميع عمليات المزامنة. |

---

## جدول النتائج التفصيلي (PASS / FAIL / NOT VERIFIED)

| # | الاختبار | النتيجة | الدليل الفعلي |
|---|---|---|---|
| 1 | Git Commit + Push (`feature/automatic-cloud-sync` فقط) | **PASS** | Commit `9c3ea85431d90670bfd2234159212c2b66f4c840` (`aa60272..9c3ea85`) دون لمس `main` أو إنشاء Merge/PR. |
| 2 | إعادة النشر على Vercel Staging (`v38`) | **PASS** | `dpl_AcZANQagTC66YkGTd8ghpwvTsBPD` بحالة `READY` على `https://mojital-dafter-staging.vercel.app`. |
| 3 | ظهور النسخة `v38` ونجاح رسالة تأكيد البريد + Unit Tests | **PASS** | تحميل `modules/auth-gate.js?v=38` و`sw.js` (`dafter-shell-v38`)، بقاء رسالة التأكيد و`.success` بعد التبديل إلى `signin`، و**10/10 PASS** في `npm run test:unit`. |
| 4 | الترويسات الأمنية وHTTP CSP وخلو التشغيل من الأخطاء | **PASS** | `cspHeaderOk: true`، `cspViolations: 0`، `onlineConsoleErrors: 0`، `pageErrors: 0`، `onlineFailedRequests: 0`. |
| 5 | خلو النسخة المنشورة من المفاتيح السرية وعزل التشغيل على Staging | **PASS** | **0** مفاتيح سرية (`service_role` / `sb_secret_`)، `stagingOnly: true` (`vlvuaiwtnkristxmitzw`)، `prodContactDetected: false`. |
| 6 | العزل النصي للمعرفات العامة في الملف الثابت `env-config.js` | **FAIL (ملاحظة معمارية موثقة)** | كائن `PRODUCTION_ENV` العام موجود نصياً في `env-config.js` المشترك في المستودع دون تفعيله أو الاتصال به إطلاقاً على Staging. |
| 7 | تسجيل الدخول والخروج على Staging (`dafter.qa.524048@gmail.com`) | **PASS** | دخول → خروج (`inert: true`) → إعادة دخول (`inert: false`) بنجاح على `https://mojital-dafter-staging.vercel.app` (فارق ساعة الجهاز `0.00`). |
| 8 | اتصال Supabase Realtime WebSocket بين متصفحين مستقلين | **PASS** | المتصفح 1 والمتصفح 2 (سياقان مستقلان تماماً) فتحا اتصالاً حياً إلى `wss://vlvuaiwtnkristxmitzw.supabase.co/realtime/v1/websocket`. |
| 9 | إنشاء سجل اصطناعي في المتصفح 1 وظهوره تلقائياً في المتصفح 2 | **PASS** | ظهور تلقائي في المتصفح الثاني بدون Reload خلال **`2708 ms`**. |
| 10 | تعديل السجل من المتصفح 2 ووصول التعديل تلقائياً إلى المتصفح 1 | **PASS** | وصول العنوان المعدّل إلى المتصفح الأول بدون Reload خلال **`8869 ms`**. |
| 11 | اختبار Offline/Online والرفع التلقائي دون فقدان أو تكرار | **PASS** | أثناء الانقطاع: `sync_outbox.pending = 1`. بعد عودة الاتصال: وصول تلقائي إلى المتصفح الثاني خلال **`530 ms`**، وتصفير الـ Outbox (`pending = 0`)، مع تطابق العدد (`matchingExpenses = 1` في B1 و`matchingExpenses = 1` في B2 — صفر فقدان وصفر تكرار). |
| 12 | إثبات عملي لحماية `mojital_private.allowed_users` على قاعدة البيانات | **PASS** | تم إثبات رفض الكتابة (`HTTP 403 / 42501`) قبل إدراج البريد في `allowed_users` ونجاحها بعد الإدراج على Staging فقط. |

---

## ملاحظات متبقية (اختيارية)
- تم تنظيف (حذف ناعم) السجلات الاصطناعية التي أُنشئت أثناء الاختبار حتى يبقى حساب الاختبار مرتباً.
- لا توجد أي أخطاء حرجة أو عالية على Staging. الملاحظة الوحيدة الموثقة هي وجود كائن `PRODUCTION_ENV` العام نصياً في `env-config.js` المشترك (دون أي مفتاح سري ودون أي اتصال بالإنتاج).
- **الإنتاج (`main` / `czqwrwxegpsdkrrlvwyg`)** بقي محمياً ولم يُمس نهائياً؛ أي انتقال مستقبلي للإنتاج يتطلب موافقتك الصريحة.
