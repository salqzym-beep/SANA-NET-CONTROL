# ربط MikroTik RB1100 بـ SANA NET Cloud (RouterOS 6.49.x)

هذا الإصدار الأول يثبت اتصالاً صادراً من الراوتر إلى الكلاود عبر HTTPS. لا يحتاج IP عاماً ولا فتح منفذ 8728 من الإنترنت.

## ما يفعله هذا الإصدار
- تسجيل الراوتر من API المدير.
- إنشاء رمز عشوائي خاص بالراوتر (يعرض مرة واحدة).
- حفظ بصمة الرمز فقط في Firestore.
- استقبال heartbeat من الراوتر والتحقق من الرمز وتسجيل آخر ظهور وإصدار RouterOS.
- لا ينفذ أوامر على الراوتر حتى الآن؛ لا تعتبر الاتصال الكامل أو التحكم عن بعد جاهزاً.

## عنوان الكلاود وحماية Vercel
عنوان API المعتمد هو `https://sana-net-control.vercel.app/api/router-agent/heartbeat`. مشروع Vercel عليه Deployment Protection، لذلك أُنشئ مفتاح Automation Bypass خاصاً بالوكيل. يرسل السكربت هذا المفتاح في ترويسة `x-vercel-protection-bypass`، ثم يتحقق API مرة أخرى من رمز الراوتر المستقل. لا تضع مفتاح التجاوز أو رمز الراوتر في GitHub أو تشاركه مع أحد.

## 1) تسجيل الراوتر
من جلسة مدير مصادق عليها في Firebase، أرسل POST إلى:
`/api/admin/routers/register`
مع Authorization: Bearer FIREBASE_ID_TOKEN وجسم:
`{"routerId":"rb1100-main","name":"RB1100 Main"}`

الاستجابة تتضمن `routerToken` مرة واحدة فقط. احفظه في مكان آمن ولا ترسله في محادثة أو تضعه في GitHub.

## 2) إعداد TLS
على الراوتر يجب أن تكون ساعة النظام صحيحة، وأن تكون شهادة الجذر اللازمة للتحقق من شهادة نطاق الموقع موجودة في مخزن شهادات RouterOS. السكربت يستخدم `check-certificate=yes` عمداً؛ لا تعطّل التحقق لتجاوز أخطاء TLS.

## 3) تثبيت السكربت
افتح `mikrotik/sana-cloud-heartbeat.rsc` واستبدل:
- YOUR-SANA-NET-DOMAIN بنطاق موقع SANA NET المنشور.
- YOUR_ROUTER_ID بالمعرّف المسجل نفسه.
- PASTE_ONE_TIME_ROUTER_TOKEN_HERE بالرمز الذي ظهر عند التسجيل.
- PASTE_VERCEL_BYPASS_SECRET_HERE بمفتاح تجاوز حماية Vercel الذي يُسلّم للمدير بشكل خاص.

من Winbox افتح System → Scripts → Add، واجعل الاسم `sana-cloud-heartbeat`، ثم الصق محتوى الملف في خانة Source واحفظ. لا تستورد الملف مباشرة كأوامر Terminal لأنه محتوى سكربت وليس ملف إعدادات كامل. بعد ذلك أضف Scheduler لتشغيله كل دقيقة:
`/system scheduler add name=sana-cloud-heartbeat interval=1m on-event="/system script run sana-cloud-heartbeat"`

## 4) التحقق
- نفّذ السكربت يدوياً مرة.
- افحص سجل الراوتر بحثاً عن رسالة SANA NET.
- استدعِ `GET /api/admin/routers` من جلسة المدير وتأكد أن `connectionStatus` أصبحت online وأن `lastVersion` تطابق إصدار الراوتر.

## حدود المرحلة
هذه قناة heartbeat صادرة فقط. تنفيذ أوامر مثل إضافة/تعطيل مستخدم Hotspot يحتاج بروتوكول أوامر مستقل بقائمة سماح، وتأكيداً واختبارات على RouterOS 6.49.20 قبل تفعيله. لا تستخدم تنزيل ملف RSC عشوائي وتنفيذه من الكلاود، ولا تفتح API 8728 للعامة.
