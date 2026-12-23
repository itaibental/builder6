// firebase-service.js v1.5.27 — cache-bust
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore, collection, addDoc, getDocs, doc, setDoc, deleteDoc, query, where, getDoc, orderBy, limit, onSnapshot, deleteField } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// ---- Cache פנימי (30 שניות TTL) ----
const CACHE_TTL = 30_000;
const SUBMISSIONS_LIMIT = 100; // כמה הגשות אחרונות לטעון בדשבורד
const _cache = {};
function cacheGet(key) {
    const entry = _cache[key];
    if (entry && Date.now() - entry.ts < CACHE_TTL) return entry.data;
    return null;
}
function cacheSet(key, data) { _cache[key] = { data, ts: Date.now() }; }
function cacheInvalidate(...keys) { keys.forEach(k => delete _cache[k]); }

const firebaseConfig = {
  apiKey: "AIzaSyALZyRVu3NaH4HaH8DbthySORQYLMdbTng",
  authDomain: "build6.firebaseapp.com",
  projectId: "build6",
  storageBucket: "build6.firebasestorage.app",
  messagingSenderId: "629462460886",
  appId: "1:629462460886:web:a9376590cc03a4fb849c77"
};

// אם הקובץ נטען פעמיים באותו דף (למשל בגרסת מטמון אחרת), משתמשים באותו חיבור במקום לקרוס
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const db = getFirestore(app);

// ---- שמירת מבחן פעם אחת ----
// נשמר רק מצב העורך (בלי עותק HTML), ודף התלמיד נבנה ממנו בדפדפן.
// קובץ הפתרון נשמר במסמך נפרד, כדי שלא יירד לתלמידים יחד עם המבחן.
function examContentDocs(examData) {
    const { htmlContent, state, ...lightData } = examData;
    const { solutionDataUrl, ...studentState } = state || {};
    const main = { state: studentState, meta: lightData.meta || {}, format: 2 };
    if (htmlContent) main.htmlContent = htmlContent; // תאימות לקוד ישן ששולח HTML
    const solutionDoc = { solutionDataUrl: solutionDataUrl || null };
    // Firebase לא שומר מסמך מעל 1MB. בודקים מראש ונותנים הודעה ברורה במקום שגיאה כללית
    const MAX = 1_000_000;
    const bytes = o => new TextEncoder().encode(JSON.stringify(o)).length;
    const mainSize = bytes(main);
    if (mainSize > MAX) {
        const logo = studentState.logoData ? bytes(studentState.logoData) : 0;
        const hint = logo > 200_000 ? ' הלוגו לבד תופס ' + Math.round(logo / 1024) + 'KB, כדאי להעלות לוגו קטן יותר.' : ' כדאי להקטין תמונות שהוטמעו במבחן.';
        throw new Error('המבחן גדול מדי לשמירה (' + Math.round(mainSize / 1024) + 'KB מתוך 1MB).' + hint);
    }
    if (bytes(solutionDoc) > MAX) throw new Error('קובץ הפתרון גדול מדי לשמירה (מעל 1MB).');
    return { lightData, main, solution: solutionDoc };
}

export const CloudService = {
    async uploadExam(examData) {
        const { lightData, main, solution } = examContentDocs(examData);
        const examRef = await addDoc(collection(db, "exams"), lightData);
        await Promise.all([
            setDoc(doc(db, "exams", examRef.id, "content", "main"), main),
            setDoc(doc(db, "exams", examRef.id, "content", "solution"), solution)
        ]);
        cacheInvalidate('allExams', 'activeExams');
        return examRef;
    },
    async updateExam(examID, examData) {
        const { lightData, main, solution } = examContentDocs(examData);
        await Promise.all([
            // מבחנים ישנים שמרו את כל ה-HTML גם במסמך הראשי, ואז כל טעינה של רשימת המבחנים הורידה אותו.
            // בעדכון מבחן מוחקים את השדות האלה מהמסמך הראשי (התוכן נשמר ב-content/main)
            setDoc(doc(db, "exams", examID), { ...lightData, htmlContent: deleteField(), state: deleteField() }, { merge: true }),
            setDoc(doc(db, "exams", examID, "content", "main"), main),
            setDoc(doc(db, "exams", examID, "content", "solution"), solution)
        ]);
        cacheInvalidate('allExams', 'activeExams');
    },
    async deleteExam(examID) {
        cacheInvalidate('allExams', 'activeExams');
        return await deleteDoc(doc(db, "exams", examID));
    },

    // ---- שכפול מבחן ----
    async duplicateExam(examID) {
        const [meta, content, solution] = await Promise.all([
            getDoc(doc(db, "exams", examID)),
            getDoc(doc(db, "exams", examID, "content", "main")),
            getDoc(doc(db, "exams", examID, "content", "solution")).catch(() => null)
        ]);
        if (!meta.exists()) throw new Error("מבחן לא נמצא");
        const { id: _id, ...metaData } = { id: examID, ...meta.data() };
        const newMeta = { ...metaData, title: (metaData.title || 'מבחן') + ' (עותק)', createdAt: Date.now(), active: false };
        const newRef = await addDoc(collection(db, "exams"), newMeta);
        if (content.exists()) {
            await setDoc(doc(db, "exams", newRef.id, "content", "main"), content.data());
        }
        if (solution && solution.exists()) {
            await setDoc(doc(db, "exams", newRef.id, "content", "solution"), solution.data());
        }
        cacheInvalidate('allExams', 'activeExams');
        return newRef.id;
    },

    async saveStudents(studentList) {
        const promises = studentList.map(student => setDoc(doc(db, "students", student.id), student));
        cacheInvalidate('students');
        return Promise.all(promises);
    },
    async getStudents() {
        const cached = cacheGet('students');
        if (cached) return cached;
        const querySnapshot = await getDocs(collection(db, "students"));
        const result = querySnapshot.docs.map(d => d.data());
        cacheSet('students', result);
        return result;
    },
    async deleteStudent(studentID) {
        cacheInvalidate('students');
        return await deleteDoc(doc(db, "students", studentID));
    },
    async verifyStudent(studentID) {
        const studentDoc = await getDoc(doc(db, "students", studentID));
        return studentDoc.exists() ? studentDoc.data() : null;
    },
    async getActiveExams() {
        const cached = cacheGet('activeExams');
        if (cached) return cached;
        const q = query(collection(db, "exams"), where("active", "==", true));
        const querySnapshot = await getDocs(q);
        const result = querySnapshot.docs.map(d => {
            const { htmlContent, state, ...light } = d.data();
            return { id: d.id, ...light };
        });
        cacheSet('activeExams', result);
        return result;
    },
    async getAllExams() {
        const cached = cacheGet('allExams');
        if (cached) return cached;
        const querySnapshot = await getDocs(collection(db, "exams"));
        const result = querySnapshot.docs.map(d => {
            const { htmlContent, state, ...light } = d.data();
            return { id: d.id, ...light };
        });
        cacheSet('allExams', result);
        return result;
    },
    async toggleExamActive(examID, currentActive) {
        cacheInvalidate('allExams', 'activeExams');
        return await setDoc(doc(db, "exams", examID), { active: !currentActive }, { merge: true });
    },
    // למורה (עריכה, בדיקה, הורדה): כולל קובץ הפתרון ופרטי המבחן
    async getExam(examID) {
        const [contentSnap, docSnap, solSnap] = await Promise.all([
            getDoc(doc(db, "exams", examID, "content", "main")),
            getDoc(doc(db, "exams", examID)),
            getDoc(doc(db, "exams", examID, "content", "solution")).catch(() => null)
        ]);
        const base = docSnap.exists() ? docSnap.data() : null;
        if (!contentSnap.exists()) return base;
        const data = contentSnap.data();
        if (!data.meta && base && base.meta) data.meta = base.meta;
        if (data.state && solSnap && solSnap.exists() && solSnap.data().solutionDataUrl) {
            data.state = { ...data.state, solutionDataUrl: solSnap.data().solutionDataUrl };
        }
        return data;
    },
    // לתלמיד: רק מה שצריך כדי לבנות את המבחן, בלי קובץ הפתרון
    async getExamForStudent(examID) {
        const [contentSnap, docSnap] = await Promise.all([
            getDoc(doc(db, "exams", examID, "content", "main")),
            getDoc(doc(db, "exams", examID))
        ]);
        const base = docSnap.exists() ? docSnap.data() : null;
        if (!contentSnap.exists()) return base; // מבחן ישן מאוד: הכול במסמך הראשי
        const data = contentSnap.data();
        if (!data.meta && base && base.meta) data.meta = base.meta;
        return data;
    },
    async getExamHtml(examID) {
        const contentRef = doc(db, "exams", examID, "content", "main");
        const contentSnap = await getDoc(contentRef);
        if (contentSnap.exists()) return contentSnap.data().htmlContent || null;
        const docRef = doc(db, "exams", examID);
        const docSnap = await getDoc(docRef);
        return docSnap.exists() ? (docSnap.data().htmlContent || null) : null;
    },
    async saveSubmission(submissionData) {
        const id = `${submissionData.studentID}_${submissionData.examID}`;
        cacheInvalidate('submissions');
        return await setDoc(doc(db, "submissions", id), submissionData, { merge: true });
    },
    async getSubmissions() {
        const cached = cacheGet('submissions');
        if (cached) return cached;
        // רק ההגשות האחרונות: בלי הגבלה, הטעינה מאטה ככל שמצטברות הגשות
        const querySnapshot = await getDocs(query(collection(db, "submissions"), orderBy("lastUpdate", "desc"), limit(SUBMISSIONS_LIMIT)));
        const result = querySnapshot.docs.map(d => {
            const { answers, parts, questions, htmlContent, ...light } = d.data();
            return { id: d.id, ...light };
        });
        cacheSet('submissions', result);
        return result;
    },
    async getSubmission(subID) {
        const docRef = doc(db, "submissions", subID);
        const docSnap = await getDoc(docRef);
        return docSnap.exists() ? docSnap.data() : null;
    },
    async deleteSubmission(subID) {
        cacheInvalidate('submissions');
        return await deleteDoc(doc(db, "submissions", subID));
    },

    // ---- שמירת snapshot כל 10 דקות ----
    async saveSnapshot(studentID, examID, answers) {
        const ts = Date.now();
        const snapRef = doc(db, "submissions", `${studentID}_${examID}`, "snapshots", String(ts));
        await setDoc(snapRef, { answers, savedAt: ts });
        return ts;
    },
    async getSnapshots(studentID, examID) {
        const snapsRef = collection(db, "submissions", `${studentID}_${examID}`, "snapshots");
        const snap = await getDocs(snapsRef);
        return snap.docs
            .map(d => ({ id: d.id, ...d.data() }))
            .sort((a, b) => Number(b.savedAt) - Number(a.savedAt));
    },

    // ---- טעינה מקבילית של כל נתוני הדשבורד ----
    async getDashboardData() {
        const [students, exams, submissions] = await Promise.all([
            this.getStudents(),
            this.getAllExams(),
            this.getSubmissions()
        ]);
        return { students, exams, submissions };
    }
};

// ---- האזנה בזמן אמת (onSnapshot): השרת שולח עדכון מיד כשנתון משתנה ----
// כל פונקציה מחזירה פונקציה לביטול ההאזנה. המטמון מתעדכן יחד עם כל עדכון.
const mapExam = d => { const { htmlContent, state, ...light } = d.data(); return { id: d.id, ...light }; };
const mapSubmission = d => { const { answers, parts, questions, htmlContent, ...light } = d.data(); return { id: d.id, ...light }; };

export const LiveService = {
    watchStudents(onData, onError) {
        return onSnapshot(collection(db, "students"), snap => {
            const result = snap.docs.map(d => d.data());
            cacheSet('students', result);
            onData(result);
        }, onError);
    },
    // מבחנים פעילים בלבד (לתלמידים)
    watchExams(onData, onError) {
        const q = query(collection(db, "exams"), where("active", "==", true));
        return onSnapshot(q, snap => {
            const result = snap.docs.map(mapExam);
            cacheSet('activeExams', result);
            onData(result, { fromCache: snap.metadata.fromCache });
        }, onError);
    },
    // כל המבחנים (למורה)
    watchAllExams(onData, onError) {
        return onSnapshot(collection(db, "exams"), snap => {
            const result = snap.docs.map(mapExam);
            cacheSet('allExams', result);
            onData(result);
        }, onError);
    },
    watchSubmissions(onData, onError) {
        return onSnapshot(query(collection(db, "submissions"), orderBy("lastUpdate", "desc"), limit(SUBMISSIONS_LIMIT)), snap => {
            const result = snap.docs.map(mapSubmission);
            cacheSet('submissions', result);
            onData(result);
        }, onError);
    }
};
