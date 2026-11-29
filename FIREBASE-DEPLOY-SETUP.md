# إعداد نشر SANA NET على Firebase

المستودع يجهّز نشر Cloud Functions وقواعد Firestore من GitHub Actions.

## متطلبات النشر مرة واحدة

1. افتح مشروع Firebase باسم `sana-net-hotsopt`.
2. تأكد أن خطة المشروع **Blaze** ومربوط بحساب فوترة؛ نشر Cloud Functions يتطلب خطة Blaze حتى لو كان الاستخدام ضمن الحصص المجانية.
3. أنشئ مفتاح Service Account مخصصاً للنشر، وامنحه الصلاحيات اللازمة لنشر Cloud Functions وإدارة قواعد Firestore، بما فيها Cloud Functions Admin وService Account User وFirebase Rules Admin والصلاحيات المطلوبة على المشروع.
4. في GitHub افتح **Settings → Secrets and variables → Actions**.
5. أضف Repository Secret بالاسم التالي حرفياً:

   `FIREBASE_SERVICE_ACCOUNT_SANA_NET_HOTSOPT`

6. ضع محتوى ملف JSON كاملاً في قيمة السر. لا ترفع ملف المفتاح إلى المستودع ولا ترسله في المحادثات.

## النشر التلقائي

بعد إضافة السر وتفعيل الفوترة، أي تغيير على `functions/**` أو `firestore.rules` أو `firebase.json` أو `.firebaserc` في فرع `main` يشغّل فحص JavaScript ثم ينشر:

```sh
firebase deploy --project sana-net-hotsopt --only functions,firestore:rules
```

يمكن تشغيله يدوياً من **GitHub → Actions → Deploy SANA NET Backend and Firestore Rules → Run workflow**.

## ما هو جاهز وما لم يكتمل

- `health`: فحص حالة الخادم.
- `api`: واجهة إدارية محمية بهوية Firebase UID المحدد.
- إدارة مخزون الكروت من جهة الخادم: عرض الملخص، عرض الكروت، وإضافة دفعات مع منع التكرار.
- لا يوجد اتصال بميكروتيك في هذه المرحلة.
- المحفظة والحصالة والولاء والعجلة وربط عمليات الشراء الفعلية لم تكتمل بعد، ولا ينبغي اعتبار بيانات الاختبار رصيداً حقيقياً.
- قبل تشغيل وظائف العملاء، يجب إضافة تحقق مستخدم وصلاحيات مستقلة لكل عميل وعدم الاعتماد على رقم الهاتف وحده.

## فحص الخدمة

بعد نجاح النشر، افتح رابط دالة `health` في منطقة `me-central1` من صفحة Firebase Functions. يجب أن يرجع JSON يحتوي `ok: true` و`routerIntegration: not-configured` إلى أن نربط الراوتر لاحقاً.
