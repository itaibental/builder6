// exam-guard.js — שמירה על המבחן: נעילה ביציאה מהחלון / מקש Windows, נעילה שנשמרת גם אחרי רענון,
// וטיימר בולט של הזמן שנותר שממשיך מאותה נקודה אחרי רענון.
// נטען מ-run_exam.html אחרי שה-HTML של המבחן נכתב לדף, ולכן עובד גם על מבחנים שכבר שמורים בענן.
(function () {
    if (window.__examGuardLoaded) return;
    window.__examGuardLoaded = true;

    const studentID = localStorage.getItem('studentID') || 'unknown';
    const examID = localStorage.getItem('activeExamID') || 'unknown';
    const KEY = 'examGuard_' + studentID + '_' + examID;

    function readState() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
    function writeState(patch) { try { localStorage.setItem(KEY, JSON.stringify(Object.assign(readState(), patch))); } catch (e) {} }
    function clearState() { try { localStorage.removeItem(KEY); } catch (e) {} }

    // בתוך Safe Exam Browser התוכנה עצמה חוסמת את מקש Windows ומעבר בין אפליקציות.
    // לכן לא נועלים שם על איבוד פוקוס (חלונות של SEB עצמו היו נועלים את המבחן בטעות).
    const inSEB = !!(window.SEBHelper && window.SEBHelper.inSEB());

    function mobile() { return typeof isMobile === 'function' ? isMobile() : /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent); }
    function started() { try { return typeof examStarted !== 'undefined' && examStarted; } catch (e) { return false; } }
    function status() { return document.body ? document.body.dataset.status : ''; }
    function active() { return started() && status() !== 'submitted' && status() !== 'grading'; }
    function lockShown() { const m = document.getElementById('securityModal'); return !!m && m.style.display === 'flex'; }

    if (typeof window.lockExam !== 'function' || typeof window.startExamTimer !== 'function') return; // מבנה מבחן לא מוכר

    // ---- 1. נעילה שנשמרת: גם רענון הדף לא משחרר אותה ----
    const origLock = window.lockExam;
    window.lockExam = function () {
        writeState({ locked: true, lockedAt: Date.now() });
        saveRemaining();
        return origLock.apply(this, arguments);
    };

    const origUnlock = window.unlockExam;
    if (typeof origUnlock === 'function') {
        window.unlockExam = function () {
            const r = origUnlock.apply(this, arguments);
            if (!lockShown()) writeState({ locked: false });
            return r;
        };
    }

    const origSubmit = window.submitExam;
    if (typeof origSubmit === 'function') {
        window.submitExam = function () {
            clearState();
            const r = origSubmit.apply(this, arguments);
            if (inSEB) {
                const box = document.getElementById('submissionActions');
                if (box && !document.getElementById('sebQuitBtn')) {
                    const a = document.createElement('a');
                    a.id = 'sebQuitBtn'; a.href = window.SEBHelper.quitUrl();
                    a.textContent = 'סיום ויציאה מ-Safe Exam Browser';
                    a.style.cssText = 'display:inline-block;margin-top:15px;background:#fff;color:#2c3e50;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:bold;';
                    box.appendChild(a);
                }
            }
            return r;
        };
    }

    // ---- 2. זמן שנותר: נשמר כל שנייה, וממשיך מאותה נקודה אחרי רענון ----
    function saveRemaining() {
        try { if (active() && typeof totalTime === 'number') writeState({ remaining: totalTime }); } catch (e) {}
    }
    setInterval(saveRemaining, 1000);

    const origStart = window.startExamTimer;
    window.startExamTimer = function () {
        const r = origStart.apply(this, arguments);
        const saved = readState();
        try {
            if (typeof saved.remaining === 'number' && saved.remaining >= 0) {
                totalTime = saved.remaining;
                if (typeof updateTimer === 'function') updateTimer();
                if (totalTime <= 0) {
                    clearInterval(timerInterval);
                    const tu = document.getElementById('timesUpModal'); if (tu) tu.style.display = 'flex';
                }
            }
        } catch (e) {}
        lockKeys();
        styleTimer();
        if (saved.locked) window.lockExam(); // היה נעול לפני הרענון — נשאר נעול
        return r;
    };

    // ---- 3. מקש Windows ומעבר לאפליקציה אחרת ----
    // בכרום ובאדג' במסך מלא: Keyboard Lock תופס את מקש Windows ו-Alt+Tab בתוך הדף, כך שהם לא פותחים את Start.
    function lockKeys() {
        if (mobile() || !navigator.keyboard || !navigator.keyboard.lock) return;
        if (document.fullscreenElement) navigator.keyboard.lock().catch(() => {});
    }
    document.addEventListener('fullscreenchange', () => {
        if (document.fullscreenElement && active()) lockKeys();
    });

    // לחיצה על מקש Windows נועלת מיד (בכל דפדפן שמעביר את המקש לדף).
    // רק ב-Windows: במק אותו מקש הוא Cmd, שמשמש גם להעתק/הדבק.
    const isWindows = /Win/i.test(navigator.platform || '') || /Windows/i.test(navigator.userAgent);
    document.addEventListener('keydown', (e) => {
        if (inSEB || !isWindows || !active() || mobile()) return;
        if (e.key === 'Meta' || e.key === 'OS' || e.code === 'MetaLeft' || e.code === 'MetaRight') {
            e.preventDefault();
            window.lockExam();
        }
    }, true);

    // החלון איבד פוקוס (תפריט Start, Alt+Tab, לחיצה על אפליקציה אחרת) — נועלים
    window.addEventListener('blur', () => {
        if (inSEB || !active() || mobile() || lockShown()) return;
        setTimeout(() => {
            if (!active() || lockShown() || document.hasFocus()) return;
            const ae = document.activeElement;
            if (ae && ae.tagName === 'IFRAME') return; // פוקוס שעבר לסרטון בתוך המבחן
            window.lockExam();
        }, 150);
    });

    // ---- 4. טיימר בולט ----
    function styleTimer() {
        const badge = document.getElementById('timerBadge');
        if (!badge || badge.dataset.guardStyled) return;
        badge.dataset.guardStyled = '1';
        const first = badge.firstChild;
        if (first && first.nodeType === 3) first.nodeValue = '⏳ זמן שנותר: ';
        const st = document.createElement('style');
        st.textContent =
            '#timerBadge{font-size:1.35rem;padding:10px 18px;top:12px;left:12px;box-shadow:0 2px 10px rgba(0,0,0,.2);}' +
            '#timerBadge.tw{background:#fff4e0;border-color:#e67e22;color:#a04000;}' +
            '#timerBadge.tc{background:#fdecea;border-color:#e74c3c;color:#c0392b;animation:tpulse 1s infinite;}' +
            '@keyframes tpulse{50%{transform:scale(1.06);}}';
        document.head.appendChild(st);
        setInterval(() => {
            try {
                badge.classList.toggle('tw', totalTime <= 600 && totalTime > 300);
                badge.classList.toggle('tc', totalTime <= 300);
            } catch (e) {}
        }, 1000);
    }

    // הנחיה במסך הפתיחה
    const ul = document.querySelector('#startScreen ul');
    if (ul) {
        const li = document.createElement('li');
        li.innerHTML = '⌨️ <strong>מקש Windows:</strong> לחיצה עליו או מעבר לאפליקציה אחרת נועלים את המבחן. רענון הדף לא משחרר נעילה.';
        ul.appendChild(li);
    }
})();
