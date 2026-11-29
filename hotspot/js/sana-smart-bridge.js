/**
 * Sana Net Smart Bridge (v6.0)
 * يدمج جميع الميزات الذكية + مفتاح الربط الخارجي داخل تصميمك الأصلي (index.html)
 * يتحكم في صفحات الدخول، الحالة، والخروج مباشرة من لوحة التحكم.
 */
(function () {
    const DEFAULT_EXT = {
        "api-base-url": "https://YOUR-SERVER-DOMAIN.com/api",
        "api-key": "",
        "test-mode": true,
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
            "greeting": true, "barcode": true, "wallet": true, "emergency": true,
            "piggyBank": true, "loyalty": true, "luckyWheel": true, "speedControl": true, "updateBlocker": true
        },
        "maxWalletCards": 2,
        "piggyTiers": [
            { "id": "piggy_1gb", "label": "1 قيقا", "mb": 1024 },
            { "id": "piggy_3gb", "label": "3 قيقا", "mb": 3072 }
        ],
        "loyaltyPackages": [
            { "id": "pkg_500", "name": "باقة 500 ريال", "piggyAddMB": 150, "targetCount": 6, "wheelEligible": true },
            { "id": "pkg_1000", "name": "باقة 1000 ريال", "piggyAddMB": 300, "targetCount": 4, "wheelEligible": true }
        ],
        "speeds": [
            { "id": "eco", "label": "جيدة", "limit": "512k/1M" },
            { "id": "med", "label": "متوسطة", "limit": "1M/3M" },
            { "id": "max", "label": "قوة القوة", "limit": "2M/8M" }
        ]
    };

    let EXT = Object.assign({}, DEFAULT_EXT, window.SANA_EXT_DEFAULT || {});

    async function loadSettings() {
        try {
            const localSaved = localStorage.getItem("sana_admin_settings");
            if (localSaved) EXT = Object.assign({}, EXT, JSON.parse(localSaved));
        } catch (e) {}

        // Public settings are published by the authenticated admin panel.
        try {
            if (window.firebase && firebase.apps && firebase.apps.length) {
                const snap = await firebase.firestore().collection("sanaNet").doc("publicSettings").get();
                if (snap.exists) EXT = Object.assign({}, EXT, snap.data().settings || {});
            }
        } catch (e) {
            console.warn("تعذر تحميل إعدادات سنا نت المنشورة:", e);
        }

        if (!EXT["test-mode"] && EXT["api-base-url"] && !EXT["api-base-url"].includes("YOUR-SERVER")) {
            try {
                const res = await fetch(`${EXT["api-base-url"]}/config/public`, {
                    headers: { "x-api-key": EXT["api-key"] || "" }
                });
                if (res.ok) EXT = Object.assign({}, EXT, await res.json());
            } catch (e) {}
        }
        return EXT;
    }

    const SanaAPI = {
        async request(endpoint, payload = {}) {
            if (EXT["test-mode"]) throw new Error("وضع التجربة متوقف. اربط الخدمة بسيرفر فعلي من لوحة الإدارة.");
            if (!EXT["api-base-url"] || EXT["api-base-url"].includes("YOUR-SERVER")) throw new Error("هذه الخدمة غير مربوطة بسيرفر فعلي حالياً؛ لم يتم تنفيذ أي عملية وهمية.");
            const session = localStorage.getItem("sana_customer_session") || "";
            if (!session) throw new Error("لم يتم ربط جلسة كرتك المشحون بالخدمات بعد. لا يوجد رصيد وهمي أو صرف قبل التحقق.");
            const base = (EXT["api-base-url"] || "/api").replace(/\\/+$/, "");
            const res = await fetch(`${base}${endpoint}`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": "Bearer " + session
                },
                body: JSON.stringify(payload)
            });
            if (!res.ok) { let detail = ""; try { const body = await res.json(); detail = body.message || body.error || ""; } catch (e) {} throw new Error(detail || "فشل الاتصال بالسيرفر الخارجي (" + res.status + ")"); }
            return await res.json();
        },
        getDashboard: () => SanaAPI.request("/customer", { action: "dashboard" }),
        saveWallet: () => Promise.reject(new Error("المحفظة لم تُفعّل بعد على الخادم.")),
        claimWallet: () => Promise.reject(new Error("المحفظة لم تُفعّل بعد على الخادم.")),
        removeWallet: () => Promise.reject(new Error("المحفظة لم تُفعّل بعد على الخادم.")),
        piggyClaim: (tierId) => SanaAPI.request("/customer", { action: "piggy-claim", tierId, requestId: (crypto.randomUUID ? crypto.randomUUID() : "claim_" + Date.now() + "_" + Math.random().toString(36).slice(2)) }),
        spinWheel: () => Promise.reject(new Error("عجلة الحظ لم تُفعّل بعد على الخادم.")),
        setSpeed: (speedId, limit) => SanaAPI.request("/mikrotik/speed", { speedId, limit }),
        toggleUpdates: (block) => SanaAPI.request("/mikrotik/updates-block", { block }),

        async mock(endpoint, payload) {
            await new Promise(r => setTimeout(r, 200));
            const getCards = () => { try { return JSON.parse(localStorage.getItem("sana_wallet_cards") || "[]"); } catch { return []; } };
            const setCards = (c) => localStorage.setItem("sana_wallet_cards", JSON.stringify(c));

            if (endpoint === "/user/dashboard") {
                const tiers = (EXT.piggyTiers || []).sort((a, b) => a.mb - b.mb);
                const pkgs = EXT.loyaltyPackages || [];
                return {
                    walletCards: getCards(),
                    piggyBank: { currentMB: 0, tiers },
                    loyalty: pkgs.map(p => ({ id: p.id, name: p.name, current: 0, target: p.targetCount })),
                    wheel: { eligible: false, spunForCurrentCard: false },
                    currentSpeed: localStorage.getItem("sana_mock_speed") || "max",
                    updatesBlocked: localStorage.getItem("sana_mock_upd") === "true"
                };
            }
            if (endpoint === "/wallet/save") {
                const cards = getCards();
                const max = EXT.maxWalletCards || 2;
                if (cards.length >= max) return { success: false, message: `المحفظة ممتلئة (الحد الأقصى ${max} كروت)` };
                if (cards.includes(payload.cardCode)) return { success: false, message: "هذا الكرت محفوظ مسبقاً" };
                cards.push(payload.cardCode);
                setCards(cards);
                return { success: true, message: "تم حفظ الكرت في المحفظة بنجاح" };
            }
            if (endpoint === "/wallet/claim") {
                const cards = getCards();
                const card = cards.splice(payload.index || 0, 1)[0];
                setCards(cards);
                return { success: !!card, cardCode: card || "" };
            }
            if (endpoint === "/wallet/remove") {
                const cards = getCards();
                cards.splice(payload.index, 1);
                setCards(cards);
                return { success: true };
            }
            if (endpoint === "/piggy-bank/claim") {
                return { success: true, cardCode: `PIGGY-${payload.tierId.toUpperCase()}-8841` };
            }
            if (endpoint === "/wheel/spin") {
                const win = Math.random() > 0.4;
                return win ? { win: true, prizeLabel: "كرت 500 ميجا", cardCode: "WIN-500M-4421" } : { win: false, prizeLabel: "حظ أوفر المرة القادمة" };
            }
            if (endpoint === "/mikrotik/speed") {
                localStorage.setItem("sana_mock_speed", payload.speedId);
                return { success: true };
            }
            if (endpoint === "/mikrotik/updates-block") {
                localStorage.setItem("sana_mock_upd", String(payload.block));
                return { success: true, blocked: payload.block };
            }
        }
    };

    const getPhone = () => {
        let p = localStorage.getItem("sana_user_phone");
        if (!p) {
            p = prompt("أدخل رقم جوالك لحفظ رصيد الحصالة والمحفظة والولاء:");
            if (p) localStorage.setItem("sana_user_phone", p.trim());
        }
        return p || "";
    };

    function injectBridgeUI() {
        const style = document.createElement("style");
        style.textContent = `
            .sana-smart-fab { position: fixed; bottom: 14px; left: 50%; transform: translateX(-50%); z-index: 9998; display: flex; gap: 8px; background: rgba(11, 18, 34, 0.92); padding: 7px 12px; border-radius: 999px; border: 1px solid rgba(34, 211, 238, 0.35); box-shadow: 0 8px 24px rgba(0,0,0,0.45); backdrop-filter: blur(8px); font-family: 'Almarai', sans-serif; direction: rtl; }
            .sana-fab-btn { border: none; border-radius: 999px; padding: 8px 14px; font-size: 12.5px; font-weight: bold; cursor: pointer; color: #fff; font-family: inherit; white-space: nowrap; }
            .sana-fab-cyan { background: linear-gradient(135deg, #0ea5e9, #2563eb); }
            .sana-fab-red { background: linear-gradient(135deg, #ef4444, #b91c1c); }
            .sana-modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.82); z-index: 99999; display: none; align-items: center; justify-content: center; padding: 14px; direction: rtl; font-family: 'Almarai', sans-serif; }
            .sana-modal-card { background: #0f172a; color: #f8fafc; width: 100%; max-width: 420px; border-radius: 18px; padding: 18px; max-height: 88vh; overflow-y: auto; border: 1px solid rgba(34, 211, 238, 0.3); }
            .sana-box { background: #172033; border: 1px solid rgba(148,163,184,0.18); border-radius: 12px; padding: 12px; margin-bottom: 10px; }
            .sana-box h4 { margin: 0 0 8px; font-size: 13.5px; color: #38bdf8; display: flex; justify-content: space-between; }
            .sana-b { border: none; border-radius: 8px; padding: 7px 12px; font-size: 12px; font-weight: bold; cursor: pointer; color: #fff; font-family: inherit; }
            .sana-b-g { background: #10b981; } .sana-b-r { background: #ef4444; } .sana-b-b { background: #2563eb; } .sana-b-w { background: #f59e0b; }
        `;
        document.head.appendChild(style);

        const fab = document.createElement("div");
        fab.className = "sana-smart-fab";
        fab.id = "sana-smart-fab";
        fab.style.display = "none";
        fab.innerHTML = `
            <button type="button" class="sana-fab-btn sana-fab-cyan" id="sana-open-hub-btn">⭐ المحفظة والحصالة والعجلة</button>
            <button type="button" class="sana-fab-btn sana-fab-red" id="sana-em-fab-btn">⚡ طوارئ</button>
        `;
        document.body.appendChild(fab);

        const modal = document.createElement("div");
        modal.className = "sana-modal-overlay";
        modal.id = "sana-bridge-modal";
        modal.innerHTML = `
            <div class="sana-modal-card">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
                    <h3 style="margin:0;font-size:15px;color:#38bdf8;">⭐ خدمات شبكة سنا نت الذكية</h3>
                    <button type="button" id="sana-close-hub-btn" style="border:none;background:#334155;color:#fff;border-radius:50%;width:28px;height:28px;cursor:pointer;">✕</button>
                </div>
                <div id="sana-bridge-body"></div>
            </div>
        `;
        document.body.appendChild(modal);

        document.getElementById("sana-open-hub-btn").onclick = openHub;
        document.getElementById("sana-close-hub-btn").onclick = () => (modal.style.display = "none");
        document.getElementById("sana-em-fab-btn").style.display = "none";
        const emergencyLoginButton = document.querySelector("[data-loan-button]");
        if (emergencyLoginButton) emergencyLoginButton.style.display = "none";
        document.getElementById("sana-em-fab-btn").onclick = () => {
            const mins = (EXT.pages && EXT.pages.login && EXT.pages.login.emergencyMinutes) || 3;
            if (confirm(`هل تريد تفعيل إنترنت الطوارئ لمدة ${mins} دقائق مجاناً؟`)) {
                const trialBtn = document.querySelector('[data-action="trial"], .trial-btn');
                if (trialBtn) trialBtn.click();
                else window.location.href = "/login?username=T-trial";
            }
        };

        // Hook existing google-updates checkbox in original index.html to external API
        const gUpd = document.getElementById("google-updates");
        if (gUpd) {
            gUpd.addEventListener("change", () => {
                SanaAPI.toggleUpdates(gUpd.checked).catch(() => {});
            });
        }
    }

    async function openHub() {
        await loadSettings();
        const modal = document.getElementById("sana-bridge-modal");
        const body = document.getElementById("sana-bridge-body");
        modal.style.display = "flex";
        body.innerHTML = "<p style='text-align:center'>جاري تحميل بياناتك...</p>";

        try {
            const data = await SanaAPI.getDashboard();
            const f = EXT.features || {};
            let html = "";

            if (f.wallet) {
                const max = EXT.maxWalletCards || 2;
                const cards = data.walletCards || [];
                html += `<div class="sana-box">
                    <h4>💼 المحفظة <span>${cards.length}/${max}</span></h4>
                    ${cards.map((c, i) => `
                        <div style="display:flex;justify-content:space-between;align-items:center;background:#0f172a;padding:8px;border-radius:8px;margin-bottom:6px;font-size:13px;">
                            <span>كرت #${i + 1}: <b>${c}</b></span>
                            <div style="display:flex;gap:4px;">
                                <button class="sana-b sana-b-g" onclick="SanaBridge.useWallet(${i})">تفعيل</button>
                                <button class="sana-b sana-b-r" onclick="SanaBridge.delWallet(${i})">حذف</button>
                            </div>
                        </div>
                    `).join("")}
                    ${cards.length < max
                        ? `<input id="sb-w-inp" style="width:100%;padding:8px;border-radius:8px;border:1px solid #475569;background:#0f172a;color:#fff;margin-bottom:6px;text-align:center;" placeholder="أدخل رقم الكرت الاحتياطي">
                           <button class="sana-b sana-b-b" style="width:100%" onclick="SanaBridge.saveWallet()">حفظ في المحفظة</button>`
                        : `<small style="color:#10b981;">المحفظة ممتلئة (${max} كروت محفوظة)</small>`}
                </div>`;
            }

            if (f.piggyBank && data.piggyBank && data.piggyBank.tiers.length) {
                const cur = data.piggyBank.currentMB;
                const tiers = data.piggyBank.tiers;
                const nextTier = tiers.find(t => t.mb > cur) || tiers[tiers.length - 1];
                const claimable = tiers.filter(t => cur >= t.mb);
                const pct = Math.min(100, Math.round((cur / nextTier.mb) * 100));
                html += `<div class="sana-box">
                    <h4>🪙 الحصالة <span>${cur} MB</span></h4>
                    <div style="height:8px;background:#334155;border-radius:6px;overflow:hidden;margin-bottom:8px;">
                        <div style="height:100%;width:${pct}%;background:#10b981;"></div>
                    </div>
                    ${claimable.length
                        ? `<div style="display:flex;flex-wrap:wrap;gap:6px;">
                               ${claimable.map(t => `<button class="sana-b sana-b-g" onclick="SanaBridge.claimPiggy('${t.id}','${t.label}')">استلام ${t.label}</button>`).join("")}
                               ${nextTier.mb > cur ? `<small style="color:#fbbf24;align-self:center;">أو استمر لـ ${nextTier.label}</small>` : ""}
                           </div>`
                        : `<small>الهدف القادم: ${nextTier.label} (${nextTier.mb} MB)</small>`}
                </div>`;
            }

            if (f.loyalty && data.loyalty && data.loyalty.length) {
                html += `<div class="sana-box">
                    <h4>🎁 الكرت المجاني (الولاء)</h4>
                    ${data.loyalty.map(l => `
                        <div style="margin-bottom:6px;font-size:12px;">
                            <div style="display:flex;justify-content:space-between;"><span>${l.name}</span><b>${l.current}/${l.target}</b></div>
                            <div style="height:6px;background:#334155;border-radius:4px;overflow:hidden;margin-top:3px;">
                                <div style="height:100%;width:${Math.min(100, Math.round((l.current / l.target) * 100))}%;background:#0ea5e9;"></div>
                            </div>
                        </div>
                    `).join("")}
                </div>`;
            }

            if (f.luckyWheel) {
                html += `<div class="sana-box" style="text-align:center;">
                    <h4>🎡 عجلة الحظ</h4>
                    ${data.wheel.eligible && !data.wheel.spunForCurrentCard
                        ? `<div id="sb-wheel" style="width:86px;height:86px;border-radius:50%;margin:8px auto;border:4px solid #f59e0b;background:conic-gradient(#ef4444 0 90deg,#3b82f6 90deg 180deg,#10b981 180deg 270deg,#f59e0b 270deg 360deg);transition:transform 3s;"></div>
                           <button id="sb-spin-btn" class="sana-b sana-b-w" onclick="SanaBridge.spin()">تدوير العجلة</button>`
                        : `<small>غير متاحة للباقة الحالية أو تم استخدامها</small>`}
                </div>`;
            }

            body.innerHTML = html || "<p style='text-align:center'>لا توجد خدمات مفعلة</p>";
        } catch (e) {
            body.innerHTML = `<p style="color:#ef4444;text-align:center;">${e.message}</p>`;
        }
    }

    window.SanaBridge = {
        async saveWallet() {
            const code = document.getElementById("sb-w-inp").value.trim();
            if (!code) return alert("أدخل رقم الكرت");
            const res = await SanaAPI.saveWallet(code);
            alert(res.message);
            openHub();
        },
        async useWallet(idx) {
            const res = await SanaAPI.claimWallet(idx);
            if (res.cardCode) {
                const inp = document.querySelector('input[name="username"], #uname');
                if (inp) { inp.value = res.cardCode; inp.focus(); }
                alert("تم لصق كرت المحفظة: " + res.cardCode);
                document.getElementById("sana-bridge-modal").style.display = "none";
            }
        },
        async delWallet(idx) {
            if (!confirm("حذف الكرت من المحفظة؟")) return;
            await SanaAPI.removeWallet(idx);
            openHub();
        },
        async claimPiggy(tierId, label) {
            if (!confirm(`استلام كرت الحصالة (${label})؟`)) return;
            const res = await SanaAPI.piggyClaim(tierId);
            alert("تم صرف كرت الحصالة: " + res.card);
            openHub();
        },
        async spin() {
            const btn = document.getElementById("sb-spin-btn");
            btn.disabled = true;
            document.getElementById("sb-wheel").style.transform = `rotate(${1440 + Math.floor(Math.random() * 360)}deg)`;
            const res = await SanaAPI.spinWheel();
            setTimeout(() => {
                alert(res.win ? `مبروك! ربحت ${res.prizeLabel}\nالكرت: ${res.cardCode}` : res.prizeLabel);
                openHub();
            }, 3100);
        }
    };



    function applyTimeGreeting() {
        const hour = new Date().getHours();
        const morning = hour >= 5 && hour < 18;
        const loginGreeting = document.querySelector("#login .hero-greeting");
        const statusGreeting = document.querySelector("#status .hero-greeting");
        const greeting = morning ? "صباح الخير والبركة" : "مساء الخير والبركة";
        [loginGreeting, statusGreeting].forEach(function (node) {
            if (!node) return;
            const first = node.querySelector("span");
            if (first) first.textContent = greeting;
            else node.textContent = greeting + " • والله أكبر";
        });
    }

    window.addEventListener("DOMContentLoaded", async () => {
        await loadSettings();
        injectBridgeUI();
        applyTimeGreeting();
        setInterval(applyTimeGreeting, 60000);

        // Show emergency only after a card-expiry/zero-balance response.
        const originalLoginError = window.onLoginError;
        window.onLoginError = function (payload) {
            if (typeof originalLoginError === "function") originalLoginError(payload);
            const message = String(payload && payload.error || "").toLowerCase();
            const expired = /uptime limit|traffic limit|transfer limit|no valid profile|expired|limit reached|انتهى|انتهاء/.test(message);
            const enabled = !!(EXT.features && EXT.features.emergency);
            const fabButton = document.getElementById("sana-em-fab-btn");
            const loginButton = document.querySelector("[data-loan-button]");
            if (fabButton) fabButton.style.display = expired && enabled ? "" : "none";
            if (loginButton) loginButton.style.display = expired && enabled ? "" : "none";
        };

        // Threshold notices are based on the live hotspot status response.
        if (typeof window.onStatusQuery === "function") {
            const originalStatusQuery = window.onStatusQuery;
            window.onStatusQuery = function (data) {
                originalStatusQuery(data);
                try {
                    const remain = Number(data && data.remain_bytes_total);
                    const used = Number(data && data.bytes_in) + Number(data && data.bytes_out);
                    const total = remain + used;
                    if (!isFinite(total) || total <= 0 || !isFinite(remain)) return;
                    const pct = Math.max(0, Math.min(100, remain / total * 100));
                    [25, 15].forEach(function (threshold) {
                        const key = "sana_balance_alert_" + threshold + "_" + String(data.username || "");
                        if (pct <= threshold && !sessionStorage.getItem(key)) {
                            sessionStorage.setItem(key, "1");
                            alert("تنبيه سنا نت: المتبقي من رصيد كرتك " + Math.floor(pct) + "% فقط.");
                        }
                    });
                } catch (e) {}
            };
        }

        const emBtn = document.getElementById("sana-em-fab-btn");
        if (emBtn && EXT.features && !EXT.features.emergency) emBtn.style.display = "none";
    });
})();
