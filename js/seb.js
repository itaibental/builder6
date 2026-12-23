// seb.js — חיבור ל-Safe Exam Browser (SEB)
// התלמיד יכול לפתוח את המבחנים בכרום או ב-Safe Exam Browser. במבחן שהמורה סימן "רק SEB", המבחן לא ייפתח בדפדפן רגיל.
// הערה: בלי שרת משלנו, את הזיהוי אפשר לזייף. הוא עוצר את רוב התלמידים, לא תלמיד שיודע לעקוף.
(function () {
    const base = location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, ''); // התיקייה של האתר, למשל .../builder6/
    const SEB_UA_SUFFIX = 'builder6-seb'; // לשים בהגדרות SEB תחת Browser > "Suffix to be added to any user agent"
    window.SEBHelper = {
        configFile: 'builder6.seb',
        inSEB: function () {
            return typeof window.SafeExamBrowser !== 'undefined'
                || /\bSEB\//.test(navigator.userAgent)
                || navigator.userAgent.indexOf(SEB_UA_SUFFIX) !== -1;
        },
        // קישור שפותח את SEB עם קובץ ההגדרות (sebs = אותו קובץ ב-https)
        launchLink: function () { return base.replace(/^https?:\/\//, 'sebs://') + this.configFile; },
        quitUrl: function () { return base + 'seb-quit.html'; },
        // האם המורה העלה כבר את קובץ ההגדרות לאתר
        configAvailable: function () {
            return fetch(base + this.configFile, { method: 'HEAD', cache: 'no-store' }).then(r => r.ok).catch(() => false);
        }
    };
})();
