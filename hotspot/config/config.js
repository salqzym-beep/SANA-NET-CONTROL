Config({
    "network-name": " سنا نت",
    "service-number": "772823973",
    "popup-adv-time": 5,
    "popup-adv-img-type": true,
    "popup-adv-repeat-after": 120,
    "login-type": "user",
    "news-line": "...::::نبرأ إلى الله من سوء الإستخدام للإنترنت::::...",
    "input-type": "text",
    "input-autocomplete": "on",
    "input-rm-white-spaces": 1,
    "input-to-lower": 0,
    "input-to-upper": 0,
    "input-to-arabic-numbers": 1,
    "input-only-numbers": 0,
    "input-no-numbers": 0,
    "input-only-alphanumeric": 0,
    "input-to-tel-type-when": 0,
    "enable-hot-cookie": 1,
    "enable-hot-blocker": 1,
    "clear-router-cookie": 1,
    "clear-hot-cookie": 1,
    "block-time": 3,
    "try-count": 7,
    "warn-when": 6,
    "warn-message": "تحذير !! عدد محاولاتك الخاطئة اصبح {{tryCounter}} محاولات, عدد المحاولات المسموح بها هي {{tryCount}} محاولات فقط, عدد محاولاتك المتبقية {{restTryCount}} محاولات, سيتم حظرك لمدة {{blockTime}} دقائق اذا تجاوزت العدد المسموح للمحاولات",
    "price-button": true,
    "sell-point-button": true,
    "app-store-status-button": false,
    "show-date-field": true,
    "loan-button": true,
    "redirect-to-esterahah": "",// orWithProtocol: ex, https://google.com leave it blank if dont need esterahah button
    "redirect-to-mobasher": "",// orWithProtocol: ex, https://google.com leave it blank if dont need mobasher button
    "app-store-base-url": "",// orWithProtocol: ex, http://192.168.10.10/app/ // leave it blank if locally
    "profiles": [
        {
            "validity": "2 أيام",
            "transfer": "1 قيقا",
            "price": "200 ريال",
        },
        {
            "validity": "5 أيام",
            "transfer": "2 قيقا",
            "price": "300 ريال",
        },
        {
            "validity": "10 أيام",
            "transfer": "5 قيقا",
            "price": "500 ريال",
        },
        {
            "validity": "30 يوم",
            "transfer": "11 قيقا",
            "price": "1000 ريال",
        },
        {
            "validity": "30  يوم",
            "transfer": "16 GB",
            "price": "1500 ريال",
        },
        {
            "validity": "30  يوم",
            "transfer": "25 GB",
            "price": "2000 ريال",
        },
        {
            "validity": "30  يوم",
            "transfer": "50 GB",
            "price": "4000 ريال",
        }

    ],
    "sell-points": [
        { "name": "   بقالة باشول " },
        { "name": "   انور باصمد  " },

    ],
    "sana-external": {
        "api-base-url": "https://YOUR-SERVER-DOMAIN.com/api",
        "api-key": "SANA-SECRET-KEY-2026",
        "test-mode": false,
        "pages": {
            "login": {
                "greetingMorning": "صباح الخير والبركة • لا إله إلا أنت سبحانك إني كنت من الظالمين",
                "greetingEvening": "مساء الخير والبركة • لا إله إلا أنت سبحانك إني كنت من الظالمين",
                "emergencyMinutes": 3,
                "emergencyResetHours": 24
            },
            "status": {
                "showPiggyBank": true,
                "showLoyalty": true,
                "showLuckyWheel": true,
                "showSpeedControl": true,
                "showUpdateBlocker": true
            },
            "logout": {
                "goodbyeTitle": "تم تسجيل الخروج بنجاح",
                "goodbyeMessage": "شكراً لاستخدامك شبكة سنا نت، نتمنى لك وقتاً سعيداً",
                "showWalletReminder": true
            }
        },
        "features": {
            "greeting": true,
            "barcode": true,
            "wallet": true,
            "emergency": true,
            "piggyBank": true,
            "loyalty": true,
            "luckyWheel": true,
            "speedControl": true,
            "updateBlocker": true
        },
        "maxWalletCards": 2,
        "wheel": { "winRate": 20, "maxDailyWinners": 10 },
        "piggyTiers": [
            { "id": "piggy_1gb", "label": "1 قيقا", "mb": 1024 },
            { "id": "piggy_3gb", "label": "3 قيقا", "mb": 3072 }
        ],
        "loyaltyPackages": [
            { "id": "pkg_500", "name": "باقة 500 ريال", "piggyAddMB": 150, "targetCount": 6, "wheelEligible": true },
            { "id": "pkg_1000", "name": "باقة 1000 ريال", "piggyAddMB": 300, "targetCount": 5, "wheelEligible": true }
        ],
        "speeds": [
            { "id": "eco", "label": "جيدة", "limit": "512k/1M" },
            { "id": "med", "label": "متوسطة", "limit": "1M/3M" },
            { "id": "max", "label": "قوة القوة", "limit": "2M/8M" }
        ]
    }

});

window.SANA_EXT_DEFAULT = (typeof hotspotConfig !== 'undefined' && hotspotConfig['sana-external']) ? hotspotConfig['sana-external'] : null;
