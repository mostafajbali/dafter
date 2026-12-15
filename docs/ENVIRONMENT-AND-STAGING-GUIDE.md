# دليل ربط بيئة الاختبار (`دافتر سترنق`) وفصلها عن الإنتاج (`موجيتال دفتر`)

> **قاعدة ذهبية**: لا تطبّق أي Migration ولا تجرّب أي ترحيل بيانات على مشروع الإنتاج **`موجيتال دفتر`** (`czqwrwxegpsdkrrlvwyg`) قبل اجتياز الاختبار الكامل على مشروع الاختبار **`دافتر سترنق`** والحصول على موافقة صريحة.

---

## 1. تعريف البيئتين

| البيئة | اسم المشروع في Supabase | Project Reference | الاستخدام |
| :--- | :--- | :--- | :--- |
| **الإنتاج (Production)** | **موجيتال دفتر** | `czqwrwxegpsdkrrlvwyg` | البيانات الحقيقية للعملاء والمبيعات (الافتراضي في `env-config.js`) |
| **الاختبار (Staging)** | **دافتر سترنق** | *(يُجلب من Supabase Dashboard ← Project Settings ← General)* | اختبار الترحيلات، RLS، المزامنة الفورية، والترحيل ببيانات وهمية فقط |

---

## 2. تطبيق الترحيلات على بيئة الاختبار (`دافتر سترنق`) فقط

### الخيار أ: عبر Supabase Dashboard (SQL Editor)
1. افتح لوحة تحكم Supabase وتأكد في الأعلى أنك داخل مشروع **`دافتر سترنق`** (تحقق من عدم وجود `czqwrwxegpsdkrrlvwyg` في رابط المتصفح!).
2. تأكد من تطبيق الترحيلات التأسيسية السابقة أولاً (إن لم تكن مطبّقة في `دافتر سترنق`):
   - `supabase/migrations/20261208161500_cloud.sql`
   - `supabase/migrations/20261208170000_push.sql`
   - `supabase/migrations/20261208180000_backup_history.sql`
3. طبّق الترحيلات الجديدة للمرحلة الثانية بالترتيب:
   - `supabase/migrations/20261214140000_relational_sync_schema.sql`
   - `supabase/migrations/20261214141000_relational_reminders.sql`
4. أضف بريد حساب الاختبار إلى قائمة المصرح لهم في `دافتر سترنق`:
   ```sql
   insert into mojital_private.allowed_users (email)
   values ('your-test-email@example.com')
   on conflict do nothing;
   ```

### الخيار ب: عبر Supabase CLI (بعد تثبيته وتسجيل الدخول)
```powershell
supabase login
supabase link --project-ref <STAGING_PROJECT_REF>
supabase db push
```
*(تحقق دائماً من أن `<STAGING_PROJECT_REF>` **ليس** `czqwrwxegpsdkrrlvwyg`).*

---

## 3. تشغيل الواجهة محلياً وربطها بـ `دافتر سترنق` دون لمس الإنتاج

1. شغّل خادماً محلياً من مجلد المشروع:
   ```powershell
   python -m http.server 3000 --bind 127.0.0.1
   ```
2. افتح `http://127.0.0.1:3000/` في المتصفح.
3. لتوجيه النسخة المحلية مؤقتاً إلى **`دافتر سترنق`** (لا يعمل هذا الخيار إلا على `localhost` / `127.0.0.1` ويرفض تلقائياً أي محاولة لإدخال مرجع الإنتاج):
   افتح DevTools Console ونفّذ مرة واحدة:
   ```js
   localStorage.setItem('dafter-staging-override', JSON.stringify({
     supabaseUrl: 'https://<STAGING_PROJECT_REF>.supabase.co',
     publishableKey: '<STAGING_PUBLISHABLE_KEY>'
   }));
   location.reload();
   ```
4. ستظهر فوراً شارة حمراء واضحة في أعلى التطبيق:
   **`بيئة اختبار معزولة (دافتر سترنق) — لا تؤثر على بيانات الإنتاج`**
5. للعودة إلى الإعداد الافتراضي في أي وقت:
   ```js
   localStorage.removeItem('dafter-staging-override');
   location.reload();
   ```

---

## 4. قائمة فحص الأمان قبل أي انتقال لاحق للإنتاج (المرحلة القادمة)
- [ ] نجاح `npm run test:unit` و`npm test` (Playwright) بدون أي أخطاء.
- [ ] التحقق في `دافتر سترنق` من رفض وصول `anon` لجميع الجداول الستة.
- [ ] التحقق من المزامنة الفورية بين متصفحين/جهازين + اختبار انقطاع الإنترنت وعودة الاتصال وتفريغ `sync_outbox`.
- [ ] أخذ نسخة احتياطية مشفّرة حديثة من بيانات `موجيتال دفتر` الحقيقية قبل أي خطوة إنتاجية.
- [ ] موافقة المالك الصريحة قبل تنفيذ أي Migration على `موجيتال دفتر`.
