// Frontend for School Management System — all data comes from the server API
// (SQLite on the server). Nothing is stored in localStorage as a database.
// Roles: admin (full access), teacher (own classes/subjects only, no fees/salaries),
// parent (only their own child).
const $ = s => document.querySelector(s);
const api = async (url, opts = {}) => {
  const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || ('Request failed: ' + r.status));
  return d;
};
const apiBlob = async (url) => {
  const r = await fetch(url);
  if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || ('Download failed: ' + r.status)); }
  return r.blob();
};
const downloadFile = async (url, filename) => {
  const blob = await apiBlob(url);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
let me = null, tab = 'dashboard', studentsCache = [], teachersCache = [], myClasses = [];
let loginRole = 'admin';
const TABS_ADMIN = [['dashboard','tabDashboard'],['students','tabStudents'],['attendance','tabAttendance'],['staffAttendance','tabStaffAttendance'],['fees','tabFees'],['finance','tabFinance'],['results','tabResults'],['teachers','tabTeachers'],['timetable','tabTimetable'],['leaving','tabLeaving'],['notifications','tabNotifications'],['backup','tabBackup']];
const TABS_TEACHER = [['dashboard','tabDashboard'],['attendance','tabMyAttendance'],['staffAttendance','tabMyStaffAttendance'],['teachers','tabMyProfile'],['timetable','tabMyTimetable']];
const TABS_PARENT = [['dashboard','tabDashboard'],['students','tabMyChild'],['notifications','tabNotifications'],['timetable','tabChildTimetable']];
const tabsFor = () => me && me.role === 'teacher' ? TABS_TEACHER : me && me.role === 'parent' ? TABS_PARENT : TABS_ADMIN;
// Exam terms: results are ONLY these three — the Add Result form offers
// them as a dropdown (no free text). Old "Mid Term 2026" results match.
const EXAM_OPTIONS = ['1st Term 2026', 'Mid Term 2026', 'Final Term 2026'];

// ---- Language: English / اردو ----
// Choice is kept in localStorage (so the login page already shows the
// right language before login) AND saved per user on the server
// (POST /api/language) so it survives a different browser. English is
// the default. Layout stays LTR so the timetable grid and tables do not
// break with longer Urdu text.
let lang = 'en';
try { lang = localStorage.getItem('sms-lang') || 'en'; } catch (e) { lang = 'en'; }
if (lang !== 'ur') lang = 'en';
const I18N = {
  en: {
    tabDashboard: 'Dashboard', tabStudents: 'Students', tabAttendance: 'Attendance', tabStaffAttendance: 'Staff Attendance',
    tabFees: 'Fees', tabFinance: 'Finance', tabResults: 'Results', tabTeachers: 'Teachers & Staff', tabTimetable: 'Timetable',
    tabLeaving: 'Leaving / Promoted', tabBackup: 'Backup & Export', tabNotifications: 'Notifications',
    tabMyAttendance: 'My Attendance', tabMyStaffAttendance: 'My Staff Attendance', tabMyProfile: 'My Profile',
    tabMyTimetable: 'My Timetable', tabMyChild: 'My Child', tabChildTimetable: 'Child Timetable',
    finSummary: 'Monthly summary', finIncome: 'Income', finExpenses: 'Expenses', finNet: 'Net (Income − Expenses)',
    finFeesCollected: 'Fees collected', finDonations: 'Donations', finOtherIncome: 'Other income',
    finSalariesPaid: 'Salaries paid', finOtherExpenses: 'Other expenses',
    finPayroll: 'Salary / Payroll', finSalary: 'Monthly salary', finDeduction: 'Deduction',
    finPayable: 'Payable', finPaidAmount: 'Paid amount', finMethod: 'Method', finPaidDate: 'Paid date',
    finMarkPaid: 'Mark Paid', finUndo: 'Undo', finSetSalary: 'Set salary', finSetDeduction: 'Set deduction',
    finExpensesTitle: 'Expenses', finIncomeTitle: 'Donations & Other Income',
    finAddExpense: '+ Add Expense', finAddIncome: '+ Add Donation / Income',
    finDate: 'Date', finCategory: 'Category', finDescription: 'Description', finAmount: 'Amount (Rs)',
    finSource: 'Source / Donor', finType: 'Type', finNote: 'Note', finDonation: 'Donation', finOther: 'Other Income',
    finTotal: 'Total', finPaid: 'Paid', finUnpaid: 'Unpaid', finTeacher: 'Teacher', finDesignation: 'Designation',
    finStatus: 'Status', finActions: 'Actions', finOf: 'of', finStaff: 'staff paid',
    finNoSalary: 'Salary not set — set it here, then Mark Paid.',
    finBreakdown: 'Income = fees collected + donations + other income. Expenses = salaries paid + other expenses.',
    finExportSalaries: 'Export Salaries CSV', finExportExpenses: 'Export Expenses CSV', finExportIncome: 'Export Income CSV',
    finEditExpense: 'Edit Expense', finEditIncome: 'Edit Donation / Income',
    finCatRent: 'Rent', finCatUtilities: 'Utilities (electricity / gas / water)', finCatStationery: 'Stationery',
    finCatMaintenance: 'Maintenance', finCatTransport: 'Transport', finCatMisc: 'Misc',
    cardActiveStudents: 'Active Students', cardPresentToday: 'Present Today', cardTeachers: 'Teachers',
    cardFeesCollected: 'Fees Collected', cardFeesPending: 'Fees Pending', cardLeftSchool: 'Left School',
    cardPromoted: 'Promoted', cardStaffPresent: 'Staff Present Today',
    cardMyClasses: 'My Classes', cardMyStudents: 'My Students', cardPresentMine: 'Present Today in my classes', cardLateToday: 'Late Today (counted as present)',
    cardMySubjects: 'My Subjects', cardMyAttendance: 'My Attendance', cardMyChild: 'My Child',
    cardClass: 'Class', cardAttendance: 'Attendance', cardFeesPaid: 'Fees Paid', cardMidTerm: 'Mid Term Result',
    studentsPerClass: 'Students per class (active)', latestExam: 'Latest exam',
    appTitle: 'School Management System', loginSub: 'Attendance • Fees • Results • Teachers — all in one place.',
    brandPt1: 'Attendance, fees and results — the whole school on one dashboard',
    brandPt2: 'Admin, teacher and parent logins — everyone sees only their own part',
    brandPt3: 'Urdu / English — switch anytime',
    tryDemoBtn: '▶ Try Demo — one-click sign in',
    dashAttTitle: 'Attendance', dashFeeTitle: 'Fee collection', dashFeeAlerts: 'Fee alerts', dashTodayTT: "Today's timetable",
    loginLine: 'School login — choose your role, then login.', iamRole: 'I am logging in as',
    adminRole: 'Admin', teacherRole: 'Teacher', parentRole: 'Parent',
    schoolNameLbl: 'School name (for register)', usernameLbl: 'Username', passwordLbl: 'Password',
    parentPhoneLbl: 'Parent phone (the number on the child record)', studentRollLbl: 'Student roll no',
    studentClassLbl: 'Student class', loginBtn: 'Login', createAccountBtn: 'Create Account',
    logoutBtn: 'Logout', refreshBtn: 'Refresh', dateLbl: 'Date', monthLbl: 'Month',
    heroSub: 'Attendance, fees, results and teachers — the whole school, on one dashboard.',
    notifTitle: 'Notifications', notifEmpty: 'No notifications yet.',
    notifUnread: 'unread', markAsRead: 'Mark as read', markAllRead: 'Mark all as read',
    notifSend: 'Send Notification', notifMessage: 'Message', notifStudent: 'Student', notifLog: 'Notifications log',
    notifFromSchool: 'Message from school', notifRead: 'Read',
    examResults: 'Results', noResultYet: 'No result yet', clickExam: 'Click an exam to see its result',
    saveBtn: 'Save', cancelBtn: 'Cancel', searchBtn: 'Search', clearBtn: 'Clear', printBtn: 'Print', closeBtn: 'Close',
  },
  ur: {
    tabDashboard: 'ڈیش بورڈ', tabStudents: 'طلبہ', tabAttendance: 'حاضری', tabStaffAttendance: 'اسٹاف حاضری',
    tabFees: 'فیس', tabFinance: 'مالیات', tabResults: 'نتائج', tabTeachers: 'اساتذہ اور اسٹاف', tabTimetable: 'ٹائم ٹیبل',
    tabLeaving: 'سکول چھوڑنے والے / ترقی پانے والے', tabBackup: 'بیک اپ اور ایکسپورٹ', tabNotifications: 'نوٹیفکیشن',
    tabMyAttendance: 'میری حاضری', tabMyStaffAttendance: 'میری اسٹاف حاضری', tabMyProfile: 'میری پروفائل',
    tabMyTimetable: 'میرا ٹائم ٹیبل', tabMyChild: 'میرا بچہ', tabChildTimetable: 'بچے کا ٹائم ٹیبل',
    finSummary: 'ماہانہ خلاصہ', finIncome: 'آمدنی', finExpenses: 'اخراجات', finNet: 'بچت (آمدنی − اخراجات)',
    finFeesCollected: 'فیس وصول شدہ', finDonations: 'عطیات', finOtherIncome: 'دیگر آمدنی',
    finSalariesPaid: 'تنخواہیں ادا شدہ', finOtherExpenses: 'دیگر اخراجات',
    finPayroll: 'تنخواہ / پے رول', finSalary: 'ماہانہ تنخواہ', finDeduction: 'کٹوتی',
    finPayable: 'قابل ادائیگی', finPaidAmount: 'ادا شدہ رقم', finMethod: 'طریقہ', finPaidDate: 'ادائیگی کی تاریخ',
    finMarkPaid: 'ادا شدہ نشان زد کریں', finUndo: 'واپس کریں', finSetSalary: 'تنخواہ مقرر کریں', finSetDeduction: 'کٹوتی مقرر کریں',
    finExpensesTitle: 'اخراجات', finIncomeTitle: 'عطیات اور دیگر آمدنی',
    finAddExpense: '+ خرچ شامل کریں', finAddIncome: '+ عطیہ / آمدنی شامل کریں',
    finDate: 'تاریخ', finCategory: 'زمرہ', finDescription: 'تفصیل', finAmount: 'رقم (روپے)',
    finSource: 'ذریعہ / عطیہ دہندہ', finType: 'قسم', finNote: 'نوٹ', finDonation: 'عطیہ', finOther: 'دیگر آمدنی',
    finTotal: 'کل', finPaid: 'ادا شدہ', finUnpaid: 'بقایا', finTeacher: 'استاد', finDesignation: 'عہدہ',
    finStatus: 'حالت', finActions: 'کارروائی', finOf: 'میں سے', finStaff: 'اسٹاف کو تنخواہ ملی',
    finNoSalary: 'تنخواہ مقرر نہیں ہے — یہاں مقرر کریں، پھر ادا شدہ نشان زد کریں۔',
    finBreakdown: 'آمدنی = وصول شدہ فیس + عطیات + دیگر آمدنی۔ اخراجات = ادا شدہ تنخواہیں + دیگر اخراجات۔',
    finExportSalaries: 'تنخواہیں CSV ایکسپورٹ کریں', finExportExpenses: 'اخراجات CSV ایکسپورٹ کریں', finExportIncome: 'آمدنی CSV ایکسپورٹ کریں',
    finEditExpense: 'خرچ میں ترمیم کریں', finEditIncome: 'عطیہ / آمدنی میں ترمیم کریں',
    finCatRent: 'کرایہ', finCatUtilities: 'بجلی / گیس / پانی', finCatStationery: 'اسٹیشنری',
    finCatMaintenance: 'مرمت', finCatTransport: 'ٹرانسپورٹ', finCatMisc: 'متفرق',
    cardActiveStudents: 'فعال طلبہ', cardPresentToday: 'آج حاضر', cardTeachers: 'اساتذہ',
    cardFeesCollected: 'فیس وصول شدہ', cardFeesPending: 'فیس بقایا', cardLeftSchool: 'سکول چھوڑ گئے',
    cardPromoted: 'ترقی پانے والے', cardStaffPresent: 'آج حاضر اسٹاف',
    cardMyClasses: 'میری کلاسیں', cardMyStudents: 'میرے طلبہ', cardPresentMine: 'میری کلاسوں میں آج حاضر', cardLateToday: 'آج دیر سے آنے والے (حاضر میں شامل)',
    cardMySubjects: 'میرے مضامین', cardMyAttendance: 'میری حاضری', cardMyChild: 'میرا بچہ',
    cardClass: 'کلاس', cardAttendance: 'حاضری', cardFeesPaid: 'فیس ادا شدہ', cardMidTerm: 'مڈ ٹرم نتیجہ',
    studentsPerClass: 'ہر کلاس میں طلبہ (فعال)', latestExam: 'تازہ ترین امتحان',
    appTitle: 'سکول مینجمنٹ سسٹم', loginSub: 'حاضری • فیس • نتائج • اساتذہ — سب ایک جگہ۔',
    brandPt1: 'حاضری، فیس اور نتائج — پورا سکول ایک ڈیش بورڈ پر',
    brandPt2: 'ایڈمن، استاد اور والدین کے لاگ ان — ہر کسی کو صرف اپنا حصہ نظر آتا ہے',
    brandPt3: 'اردو / انگریزی — کسی بھی وقت بدلیں',
    tryDemoBtn: '▶ ڈیمو آزمائیں — ایک کلک سے سائن ان',
    dashAttTitle: 'حاضری', dashFeeTitle: 'فیس وصولی', dashFeeAlerts: 'فیس الرٹس', dashTodayTT: 'آج کا ٹائم ٹیبل',
    loginLine: 'سکول لاگ ان — اپنا رول چنیں، پھر لاگ ان کریں۔', iamRole: 'میں لاگ ان کر رہا/رہی ہوں بطور',
    adminRole: 'ایڈمن', teacherRole: 'استاد', parentRole: 'والدین',
    schoolNameLbl: 'سکول کا نام (رجسٹر کے لیے)', usernameLbl: 'یوزر نیم', passwordLbl: 'پاس ورڈ',
    parentPhoneLbl: 'والدین کا فون (بچے کے ریکارڈ والا نمبر)', studentRollLbl: 'طالب علم کا رول نمبر',
    studentClassLbl: 'طالب علم کی کلاس', loginBtn: 'لاگ ان', createAccountBtn: 'اکاؤنٹ بنائیں',
    logoutBtn: 'لاگ آؤٹ', refreshBtn: 'ریفریش', dateLbl: 'تاریخ', monthLbl: 'مہینہ',
    heroSub: 'حاضری، فیس، نتائج اور اساتذہ — پورا سکول، ایک ڈیش بورڈ پر۔',
    notifTitle: 'نوٹیفکیشن', notifEmpty: 'ابھی کوئی نوٹیفکیشن نہیں ہے۔',
    notifUnread: 'نہیں پڑھے', markAsRead: 'پڑھا ہوا نشان زد کریں', markAllRead: 'سب پڑھے ہوئے نشان زد کریں',
    notifSend: 'نوٹیفکیشن بھیجیں', notifMessage: 'پیغام', notifStudent: 'طالب علم', notifLog: 'نوٹیفکیشن لاگ',
    notifFromSchool: 'سکول کی طرف سے پیغام', notifRead: 'پڑھا ہوا',
    examResults: 'نتائج', noResultYet: 'ابھی نتیجہ نہیں ہے', clickExam: 'نتیجہ دیکھنے کے لیے امتحان پر کلک کریں',
    saveBtn: 'محفوظ کریں', cancelBtn: 'منسوخ کریں', searchBtn: 'تلاش کریں', clearBtn: 'صاف کریں', printBtn: 'پرنٹ کریں', closeBtn: 'بند کریں',
  },
};
const t = k => (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;
// Exact-phrase translation for buttons/labels rendered with literal
// English text inside the views (Save, Cancel, Search, ...). Only an
// element whose WHOLE text matches is translated, so names and numbers
// are never touched.
const PHRASE_UR = {
  'Save': 'محفوظ کریں', 'Save (server)': 'محفوظ کریں (سرور)', 'Cancel': 'منسوخ کریں', 'Search': 'تلاش کریں',
  '← Previous': '← پچھلا', 'Next →': 'اگلا →',
  'Clear': 'صاف کریں', 'Close': 'بند کریں', 'Print': 'پرنٹ کریں', 'Print Result Card': 'رزلٹ کارڈ پرنٹ کریں',
  'Print Report Card': 'رپورٹ کارڈ پرنٹ کریں', 'Refresh': 'ریفریش کریں', 'Logout': 'لاگ آؤٹ', 'Login': 'لاگ ان',
  'Create Account': 'اکاؤنٹ بنائیں', 'Create Parent Account': 'والدین کا اکاؤنٹ بنائیں',
  'Create Account (admin only for teachers)': 'اکاؤنٹ بنائیں (اساتذہ کے لیے صرف ایڈمن)', 'Edit': 'ترمیم کریں', 'Delete': 'حذف کریں', 'Profile': 'پروفائل',
  'View Full Profile': 'مکمل پروفائل دیکھیں', 'Mark all Present': 'سب کو حاضر نشان زد کریں',
  'Save Attendance': 'حاضری محفوظ کریں', 'Save Staff Attendance': 'اسٹاف حاضری محفوظ کریں',
  'Save Result (server)': 'نتیجہ محفوظ کریں (سرور)', 'Save Teacher (server)': 'استاد محفوظ کریں (سرور)',
  'Update Teacher': 'استاد اپ ڈیٹ کریں', 'Save Period': 'پیریڈ محفوظ کریں', 'Save Settings': 'سیٹنگز محفوظ کریں',
  'Save Substitute': 'سبسٹیٹیوٹ محفوظ کریں', 'Set Free': 'فری کر دیں', 'Clear Substitute': 'سبسٹیٹیوٹ ہٹا دیں',
  'Record payment': 'ادائیگی درج کریں', 'Generate challans for this month': 'اس مہینے کے چالان بنائیں',
  'Export Students CSV': 'طلبہ CSV ایکسپورٹ کریں', 'Export Fees CSV': 'فیس CSV ایکسپورٹ کریں',
  'Export Results CSV': 'نتائج CSV ایکسپورٹ کریں', 'Export Attendance CSV': 'حاضری CSV ایکسپورٹ کریں',
  'Download Full Backup (.db)': 'مکمل بیک اپ ڈاؤن لوڈ کریں (.db)',
  'Regenerate from teacher assignments': 'استاد اسائنمنٹس سے دوبارہ بنائیں',
  '+ Add Student': '+ طالب علم شامل کریں', '+ Add Result': '+ نتیجہ شامل کریں',
  '+ Add Teacher / Staff': '+ استاد / اسٹاف شامل کریں', 'Add assignment': '+ اسائنمنٹ شامل کریں',
  'Mark as Left School': 'سکول چھوڑنے والا نشان زد کریں', 'Promote': 'ترقی دیں',
  'Mark as read': 'پڑھا ہوا نشان زد کریں', 'Mark all as read': 'سب پڑھے ہوئے نشان زد کریں',
  'Send Notification': 'نوٹیفکیشن بھیجیں',
};
function translateDom(root) {
  if (lang !== 'ur') return;
  (root || document).querySelectorAll('button, h3, h4, label, th').forEach(el => {
    const txt = (el.textContent || '').trim();
    if (txt && PHRASE_UR[txt]) el.textContent = PHRASE_UR[txt];
  });
}
function applyStaticLang() {
  document.documentElement.lang = lang;
  // Real RTL Urdu mode: the whole layout flips (sidebar to the right,
  // tables align right). The old code deliberately kept LTR — removed.
  document.documentElement.dir = lang === 'ur' ? 'rtl' : 'ltr';
  document.querySelectorAll('.lang-toggle button').forEach(b => b.classList.toggle('active', b.dataset.lang === lang));
  document.querySelectorAll('[data-i18n]').forEach(el => { const k = el.dataset.i18n; if (I18N[lang][k]) el.textContent = t(k); });
}
function setLang(l, save) {
  lang = l === 'ur' ? 'ur' : 'en';
  try { localStorage.setItem('sms-lang', lang); } catch (e) { /* private mode */ }
  applyStaticLang();
  if (save !== false && me && me.loggedIn) api('/api/language', { method: 'POST', body: JSON.stringify({ language: lang }) }).catch(() => {});
  if (me && me.loggedIn) { renderTabs(); loadTab(tab); updateNotifBadge(); }
  else setRole(loginRole);
}
document.querySelectorAll('.lang-toggle button').forEach(b => b.onclick = () => setLang(b.dataset.lang));
const CLASSES = ['Nursery','KG','1','2','3','4','5','6','7','8','9','10'];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
// DD/MM/YYYY everywhere (never the US format 11/25/2026). Input values
// stay ISO (YYYY-MM-DD); only DISPLAYED dates use this.
const fmtD = (d) => { if (!d) return '—'; const m = String(d).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '/' + m[2] + '/' + m[1] : String(d); };
const fmtDT = (d) => { if (!d) return ''; const t = String(d).replace('T', ' '); const m = t.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/); return m ? m[3] + '/' + m[2] + '/' + m[1] + ' ' + m[4] + ':' + m[5] : t.slice(0, 16); };
const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';
const avatar = (name, sm) => `<span class="avatar${sm ? ' sm' : ''}">${esc(initials(name))}</span>`;
// Colour-coded status pill (Present green, Absent red, Late amber,
// Leave blue, Paid green, Pending/Partial amber, Active green, Left grey).
const statusPill = (st) => {
  const k = String(st || '').toLowerCase();
  const cls = { present: 'pill-present', absent: 'pill-absent', late: 'pill-late', leave: 'pill-leave', paid: 'pill-paid', pending: 'pill-pending', partial: 'pill-partial', active: 'pill-active', left: 'pill-left', notmarked: 'pill-notmarked', 'not marked': 'pill-notmarked' }[k] || 'pill-notmarked';
  const label = { present: 'Present', absent: 'Absent', late: 'Late', leave: 'Leave', paid: 'Paid', pending: 'Pending', partial: 'Partial', active: 'Active', left: 'Left', notmarked: 'Not marked', 'not marked': 'Not marked' }[k] || String(st);
  return `<span class="pill ${cls}">${esc(label)}</span>`;
};
// Notification message dedupe: auto messages repeat the student name
// ("Fee pending — Noor Hussain" title + "Noor Hussain — 2026-11 fee
// pending..." message showed the name twice). Strip a leading
// "<student name> — " from the message for display only.
const notifMsg = (n) => { const m = String(n.message || ''); const pfx = (n.student_name || '') + ' — '; return m.startsWith(pfx) ? m.slice(pfx.length) : m; };
// Subjects taught in each class (same list as the server's subjectsForClass).
function subjectsForClass(cls) {
  if (cls === 'Nursery' || cls === 'KG') return ['English', 'Urdu', 'Maths', 'Nazra Quran', 'Drawing', 'Rhymes'];
  if (['1', '2', '3', '4', '5'].includes(cls)) return ['English', 'Urdu', 'Maths', 'Science', 'Islamiat', 'Social Studies'];
  if (['6', '7', '8'].includes(cls)) return ['English', 'Urdu', 'Maths', 'Science', 'Islamiat', 'Computer'];
  return ['English', 'Urdu', 'Maths', 'Physics', 'Chemistry', 'Biology'];
}
const TT_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TT_DAY_SHORT = { Monday: 'Mon', Tuesday: 'Tue', Wednesday: 'Wed', Thursday: 'Thu', Friday: 'Fri', Saturday: 'Sat' };
const TT_TIMES = [['08:00', '08:45'], ['08:45', '09:30'], ['09:30', '10:15'], ['10:45', '11:30'], ['11:30', '12:15'], ['12:15', '13:00'], ['13:00', '13:45'], ['13:45', '14:30']];
// Current timetable settings from the server (periods per day + slot
// times). Filled by loadTimetable(); every grid uses them so a settings
// change shows everywhere (incl. teacher profiles).
window._ttSettings = window._ttSettings || { periodsPerDay: 6, periodTimes: TT_TIMES.map((t, i) => ({ period: i + 1, start: t[0], end: t[1] })), breakAfter: 3 };
// Weekly timetable as a proper table: rows = Periods (settings count) +
// Break row, columns = Mon-Sat. Each cell: Subject + Class + Time.
// Empty = "— Free". Admin cells are clickable (opts.clickable) — click
// opens the edit panel for that class + day + period. A teacher on leave
// on the viewed date shows as "Free — chhuti" (substitute needed); a
// substitute override shows the substitute's name.
// rows: [{day, period, subject, class_name, teacher_name, start_time, end_time, onLeave, substitute, original_teacher_name}]
// opts: {showClass, showTeacher, clickable, periods, times}
function timetableGridHTML(rows, opts = {}) {
  const showClass = opts.showClass !== false, showTeacher = !!opts.showTeacher;
  const clickable = !!opts.clickable;
  const periods = opts.periods || (window._ttSettings && window._ttSettings.periodsPerDay) || 6;
  const times = opts.times || (window._ttSettings && window._ttSettings.periodTimes) || TT_TIMES.map((t, i) => ({ period: i + 1, start: t[0], end: t[1] }));
  const timeOf = (p) => { const t = times[p - 1]; return t ? (t.start + '–' + t.end) : ''; };
  const cell = (day, period) => {
    const r = (rows || []).find(x => x.day === day && Number(x.period) === period);
    const click = clickable ? ` data-day="${day}" data-period="${period}" class="tt-clickable" title="Click to edit this period" onclick="openTtCellEdit('${day}',${period})"` : '';
    if (!r) return `<td class="tt-free"${clickable ? click : ''}>—<br><small>Free</small></td>`;
    if (r.onLeave) return `<td class="tt-leave"${click}><b>Free — on leave</b><br><small>${esc(r.original_teacher_name || '')} on leave (${esc(r.leaveStatus || 'Leave')})</small><br><small>Choose a substitute — click here</small><br><small>${esc(r.start_time || '')}${r.end_time ? '–' + esc(r.end_time) : ''}</small></td>`;
    if (r.substitute) return `<td class="tt-sub"${click}><b>${esc(r.subject)}</b>${showTeacher && r.teacher_name ? `<br><small>${esc(r.teacher_name)} (substitute)</small>` : ''}${showClass ? `<br><small>Class ${esc(r.class_name)}</small>` : ''}<br><small>${esc(r.start_time || '')}${r.end_time ? '–' + esc(r.end_time) : ''}</small></td>`;
    if (r.subject === 'Free' || !r.teacher_id) return `<td class="tt-free"${click}>—<br><small>Free</small><br><small>Click here — assign a teacher</small><br><small>${esc(r.start_time || '')}${r.end_time ? '–' + esc(r.end_time) : ''}</small></td>`;
    return `<td class="tt-cell"${click}><b>${esc(r.subject)}</b>${showClass ? `<br><small>Class ${esc(r.class_name)}</small>` : ''}${showTeacher && r.teacher_name ? `<br><small>${esc(r.teacher_name)}</small>` : ''}<br><small>${esc(r.start_time || '')}${r.end_time ? '–' + esc(r.end_time) : ''}</small></td>`;
  };
  const periodRow = (p) => `<tr><th class="tt-period">Period ${p}<br><small>${timeOf(p)}</small></th>${TT_DAYS.map(d => cell(d, p)).join('')}</tr>`;
  const breakAfter = (window._ttSettings && window._ttSettings.breakAfter) || 3;
  let body = '';
  for (let p = 1; p <= periods; p++) {
    body += periodRow(p);
    if (p === breakAfter && periods > breakAfter) body += `<tr class="tt-break"><td><b>Break</b></td><td colspan="6">Break — ${esc(timeOf(3).split('–')[1] || '10:15')} to ${esc((times[3] || {}).start || '10:45')}</td></tr>`;
  }
  return `<div class="tt-wrap"><table class="tt-table"><thead><tr><th class="tt-period">Period</th>${TT_DAYS.map(d => `<th>${TT_DAY_SHORT[d]}<br><small>${d}</small></th>`).join('')}</tr></thead><tbody>
  ${body}
  </tbody></table></div><p style="font-size:13px;color:var(--muted)">Periods 1–${periods}, Monday to Saturday. An empty box means no class in that period (Free).${clickable ? ' <b>Click any box to edit its subject, teacher and time.</b>' : ''}</p>`;
}

// ---- Login / role picker ----
const DEMO_HELP = {
  admin: '<b>Demo login (Admin):</b><br>Full access — students, fees, results, teachers, backup. Click “Try Demo” below to sign in instantly.',
  teacher: '<b>Demo login (Teacher):</b><br>Username: <code>ahmed</code> (also fatima, asif, ayesha, bilal, sana, usman, maryam, hassan, hira, omar, zainab, danish, amna)<br>Teachers see only their own classes/subjects — no fees or salaries.',
  parent: '<b>Demo login (Parent):</b><br>Username: <code>parent1</code> — child Sara Qureshi, Nursery<br>Username: <code>parent2</code> — Noor Ali, Class 1 &nbsp;|&nbsp; <code>parent3</code> — Amna Ahmed, Class 5<br>Username: <code>parent4</code> — Laiba Butt, Class 8 &nbsp;|&nbsp; <code>parent5</code> — Noor Hussain, Class 10<br>Parents see only their own child. A new student’s parent login is created automatically when the admin adds the student — or register with phone + roll no + class.',
};
function setRole(role) {
  loginRole = role;
  document.querySelectorAll('.role-btn').forEach(b => { const on = b.dataset.role === role; b.classList.toggle('active', on); b.classList.toggle('secondary', !on); });
  $('#demoBox').innerHTML = DEMO_HELP[role];
  $('#parentFields').classList.toggle('hidden', role !== 'parent');
  $('#adminFields').classList.toggle('hidden', role === 'parent');
  $('#registerBtn').textContent = role === 'parent' ? 'Create Parent Account' : role === 'teacher' ? 'Create Account (admin only for teachers)' : 'Create Account';
  if (lang === 'ur') { const rb = $('#registerBtn'); if (PHRASE_UR[rb.textContent.trim()]) rb.textContent = PHRASE_UR[rb.textContent.trim()]; }
  if (role === 'admin') { $('#username').value = 'admin'; $('#password').value = 'admin123'; }
  if (role === 'teacher') { $('#username').value = 'ahmed'; $('#password').value = 'teacher123'; }
  if (role === 'parent') { $('#username').value = 'parent1'; $('#password').value = 'parent123'; }
}
document.querySelectorAll('.role-btn').forEach(b => b.onclick = () => setRole(b.dataset.role));
// One-click demo sign-in: fills the selected role's demo login (setRole
// already prefilled the fields) and signs in — no password is printed
// anywhere on the login screen.
const tryDemoBtn = $('#tryDemoBtn');
if (tryDemoBtn) tryDemoBtn.onclick = () => { setRole(loginRole); $('#loginBtn').click(); };
setRole('admin');

async function checkLogin() {
  try { me = await api('/api/me'); } catch { me = { loggedIn: false }; }
  $('#loginView').classList.toggle('hidden', !!me.loggedIn);
  $('#appView').classList.toggle('hidden', !me.loggedIn);
  if (me.loggedIn) {
    // PARENT FIRST-VIEW LEAK — FIXED HERE. The old code left the previous
    // session's view on screen: after an admin viewed the Students tab
    // (full 250-student list) and logged out, the #view HTML stayed in
    // the DOM; a parent logging in afterwards (same browser tab, no
    // reload) saw that full list until the async dashboard fetch came
    // back, because `tab` also survived the login ('students' is a valid
    // parent tab, so it was never reset). So on EVERY login: force the
    // landing tab to Dashboard, drop every cached list from the previous
    // role/session, and blank the view + cards to a loading state BEFORE
    // any fetch runs — nothing from another role is ever painted again.
    tab = 'dashboard';
    studentsCache = []; teachersCache = []; myClasses = [];
    stuFilter = { class: '', search: '', mode: 'name', roll: '' };
    stuPage = 1;
    window._myChildIds = [];
    const _v = $('#view'); if (_v) _v.innerHTML = '<div class="card"><p>Loading…</p></div>';
    const _dc = $('#dashCards'); if (_dc) _dc.innerHTML = '';
    // Server-saved language wins when this browser has no saved choice yet.
    try {
      if (!localStorage.getItem('sms-lang') && me.language && me.language !== lang) {
        lang = me.language === 'ur' ? 'ur' : 'en';
        localStorage.setItem('sms-lang', lang);
      }
    } catch (e) { /* private mode */ }
    applyStaticLang();
    $('#schoolTitle').textContent = me.schoolName + ' — School Management System';
    const heroTitle = $('#heroTitle'); if (heroTitle) heroTitle.textContent = me.schoolName;
    const heroDate = $('#heroDate'); if (heroDate) heroDate.textContent = new Date($('#todayInput').value + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    $('#userLine').textContent = 'Logged in as ' + me.username + ' (' + (me.role || 'admin') + ')';
    if (!tabsFor().some(([k]) => k === tab)) tab = 'dashboard';
    renderTabs(); loadDashboard(); updateNotifBadge();
  } else {
    applyStaticLang();
  }
}
$('#loginBtn').onclick = async () => {
  try { await api('/api/login', { method: 'POST', body: JSON.stringify({ username: $('#username').value, password: $('#password').value }) }); $('#loginMsg').textContent = ''; // Dashboard date defaults to TODAY (was hardcoded 2026-11-25 in the HTML).
(function setDefaultDates() {
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const now = new Date();
  const ti = $('#todayInput'), mi = $('#monthInput');
  if (ti && !ti.value) ti.value = iso(now);
  if (mi && !mi.value) mi.value = iso(now).slice(0, 7);
})();
applyStaticLang();
checkLogin(); }
  catch (e) { $('#loginMsg').textContent = e.message; }
};
$('#registerBtn').onclick = async () => {
  try {
    const body = { username: $('#username').value, password: $('#password').value, schoolName: $('#schoolName').value || 'My School', role: loginRole };
    if (loginRole === 'parent') { body.phone = $('#parentPhone').value; body.rollNo = $('#parentRoll').value; body.className = $('#parentClass').value; }
    await api('/api/register', { method: 'POST', body: JSON.stringify(body) });
    $('#loginMsg').textContent = ''; checkLogin();
  } catch (e) { $('#loginMsg').textContent = e.message; }
};
$('#logoutBtn').onclick = async () => {
  await api('/api/logout', { method: 'POST' });
  // Same leak guard as on login: drop every cached list and blank the
  // view, so the next login (any role) never inherits this session's data.
  me = null; tab = 'dashboard'; studentsCache = []; teachersCache = []; myClasses = [];
  window._myChildIds = [];
  const _v = $('#view'); if (_v) _v.innerHTML = '';
  const _dc = $('#dashCards'); if (_dc) _dc.innerHTML = '';
  checkLogin();
};
const notifBellBtn = $('#notifBell');
if (notifBellBtn) notifBellBtn.onclick = () => { tab = 'notifications'; renderTabs(); loadTab('notifications'); window.scrollTo({ top: 0, behavior: 'smooth' }); };
// Dashboard cards are live data, not a snapshot: refresh them whenever
// attendance (student or staff) is saved, and whenever the Date/Month
// changes. Previously the dashboard was only fetched once at login, so an
// attendance edit never changed the figures until the user logged out
// and back in — that was bug 1.
async function refreshDashboard() {
  const heroDate = $('#heroDate');
  if (heroDate) heroDate.textContent = new Date($('#todayInput').value + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  await loadDashboard();
  if (tab !== 'dashboard') loadTab(tab);
}
$('#refreshBtn').onclick = () => refreshDashboard();
$('#todayInput').onchange = () => refreshDashboard();
$('#monthInput').onchange = () => refreshDashboard();
// Sidebar icons per tab (emoji, matching the existing 🔔/🏫 style).
const TAB_ICONS = { dashboard: '📊', students: '👥', attendance: '✅', staffAttendance: '🧑‍🏫', fees: '💰', finance: '💼', results: '📝', teachers: '👨‍🏫', timetable: '🗓️', leaving: '🚪', notifications: '🔔', backup: '💾' };
// Sidebar groups: admin Main / Manage / System, teacher Main / My,
// parent Main / More — only groups that have tabs are shown.
const TAB_GROUPS = {
  dashboard: ['Main', 'Main', 'Main'], students: ['Main', null, 'Main'],
  attendance: ['Main', 'Main', null], staffAttendance: ['Main', 'Main', null],
  fees: ['Main', null, null], finance: ['Manage', null, null], results: ['Main', null, null],
  teachers: ['Manage', 'My', null], timetable: ['Manage', 'My', 'More'],
  leaving: ['Manage', null, null], notifications: ['System', null, 'More'],
  backup: ['System', null, null],
};
const GROUP_INDEX = { admin: 0, teacher: 1, parent: 2 };
function renderTabs() {
  const tabs = tabsFor();
  const gi = GROUP_INDEX[me && me.role] ?? 0;
  const seen = new Set();
  const html = tabs.map(([k, l]) => {
    const g = (TAB_GROUPS[k] || [])[gi];
    const head = g && !seen.has(g) ? (seen.add(g), `<div class="side-group">${esc(g)}</div>`) : '';
    return head + `<button type="button" data-t="${k}" class="side-link ${k === tab ? 'active' : ''}"><span class="ico">${TAB_ICONS[k] || '•'}</span><span>${esc(t(l))}</span></button>`;
  }).join('');
  const nav = $('#sideNav');
  if (nav) {
    nav.innerHTML = html;
    nav.querySelectorAll('.side-link').forEach(b => b.onclick = () => { tab = b.dataset.t; renderTabs(); loadTab(tab); closeSidebar(); });
  }
}
function closeSidebar() { const sb = $('#sidebar'); if (sb) sb.classList.remove('open'); }
const menuBtn = $('#menuBtn');
if (menuBtn) menuBtn.onclick = () => { const sb = $('#sidebar'); if (sb) sb.classList.toggle('open'); };
function loadTab(t) {
  // One section at a time: the dashboard hero + stat cards only show on
  // the Dashboard tab — other sections no longer sit below the dashboard.
  const av = $('#appView');
  if (av) av.classList.toggle('show-dashboard', t === 'dashboard');
  ({ dashboard: loadDashboard, students: loadStudents, attendance: loadAttendance, staffAttendance: loadStaffAttendance, fees: loadFees, finance: loadFinance, results: loadResults, teachers: loadTeachers, timetable: loadTimetable, leaving: loadLeaving, notifications: loadNotifications, backup: loadBackup })[t]();
}

window.markNotifRead = async (id) => {
  try { await api('/api/notifications/' + id + '/read', { method: 'POST' }); } catch (e) { alert(e.message); return; }
  updateNotifBadge(); loadNotifications();
};
async function loadNotifications() {
  const d = await api('/api/notifications');
  const rows = d.notifications || [];
  const typeIcon = (ty) => ty === 'absence' ? '🔴' : ty === 'late' ? '⏰' : ty === 'fee' ? '💰' : ty === 'result' ? '📝' : '✉️';
  const when = (n) => `<span class="nowrap-date">${fmtDT(n.created_at)}</span>`;
  if (me.role === 'parent') {
    $('#view').innerHTML = `<div class="card"><h3>🔔 ${esc(t('notifTitle'))}</h3>
    <p>${rows.length ? rows.length + ' notification(s) — ' + (d.unreadCount || 0) + ' ' + esc(t('notifUnread')) + '.' : esc(t('notifEmpty'))}</p>
    ${d.unreadCount ? `<button id="notifReadAll">${esc(t('markAllRead'))}</button>` : ''}
    <div class="notif-list">${rows.map(n => `<div class="notif-item ${n.is_read ? '' : 'unread'}">
      <div class="notif-ico">${typeIcon(n.type)}</div>
      <div class="notif-body"><b>${esc(n.title)}</b><p>${esc(notifMsg(n))}</p><small>${when(n)} • ${esc(n.type)}</small></div>
      ${n.is_read ? `<span class="badge">${esc(t('notifRead'))}</span>` : `<button class="secondary" onclick="markNotifRead(${n.id})">${esc(t('markAsRead'))}</button>`}
    </div>`).join('') || `<p>${esc(t('notifEmpty'))}</p>`}</div></div>`;
    const ra = $('#notifReadAll');
    if (ra) ra.onclick = async () => { await api('/api/notifications/read-all', { method: 'POST' }); updateNotifBadge(); loadNotifications(); };
    translateDom($('#view'));
    return;
  }
  // Admin: send a manual notification to one parent + full log.
  $('#view').innerHTML = `<div class="card"><h3>🔔 ${esc(t('notifTitle'))} — Admin</h3>
  <p>${esc(t('notifSend'))} — choose a student, write a message and send it. The notification will only appear in that child’s parent login — no other parent will see it.</p>
  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin-bottom:10px">
    <div style="flex:1;min-width:220px"><label style="margin:0 0 4px">${esc(t('notifStudent'))} (search by name)</label><input id="nmSearch" placeholder="e.g. Sara, Noor Ali"></div>
    <button id="nmGo" class="secondary">${esc(t('searchBtn'))}</button>
  </div>
  <div><label style="margin:0 0 4px">${esc(t('notifStudent'))}</label><select id="nmStudent"></select></div>
  <div><label style="margin:0 0 4px">Title (optional)</label><input id="nmTitle" placeholder="Message from school"></div>
  <div><label style="margin:0 0 4px">${esc(t('notifMessage'))}</label><textarea id="nmMsg" rows="3" placeholder="e.g. There is a parent-teacher meeting tomorrow at 9 AM — please attend."></textarea></div>
  <div style="display:flex;gap:8px;margin-top:10px"><button id="nmSend">${esc(t('notifSend'))}</button><span id="nmMsg2" style="font-size:13px;align-self:center"></span></div></div>
  <div class="card" style="margin-top:14px"><h3>${esc(t('notifLog'))} (${rows.length})</h3>
  <div style="overflow-x:auto"><table><tr><th>${esc(t('notifStudent'))}</th><th>Class</th><th>Parent</th><th>Type</th><th>Message</th><th>Date</th><th>Status</th></tr>
  ${rows.map(n => `<tr><td>${esc(n.student_name || '')}</td><td>${esc(n.class_name || '')}</td><td>${esc(n.parent_name || n.parent_username || '—')}</td><td>${esc(n.type)}</td><td><b>${esc(n.title)}</b><br><small>${esc(notifMsg(n))}</small></td><td>${when(n)}</td><td>${n.is_read ? '<span class="badge">Read</span>' : '<span class="badge pending">Unread</span>'}</td></tr>`).join('') || '<tr><td colspan="7">No notifications yet.</td></tr>'}</table></div></div>`;
  const fillStudents = async () => {
    const q = ($('#nmSearch').value || '').trim();
    const list = await api('/api/students?' + new URLSearchParams({ search: q }));
    $('#nmStudent').innerHTML = list.slice(0, 100).map(s => `<option value="${s.id}">${esc(s.name)} — Class ${esc(s.class_name)}, Roll ${esc(s.roll_no)}</option>`).join('') || '<option value="">No student found</option>';
  };
  $('#nmGo').onclick = fillStudents;
  $('#nmSearch').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); fillStudents(); } };
  await fillStudents();
  $('#nmSend').onclick = async () => {
    try {
      const msg = ($('#nmMsg').value || '').trim();
      if (!msg) { alert('Please write a message first.'); return; }
      const r = await api('/api/notifications', { method: 'POST', body: JSON.stringify({ student_id: +$('#nmStudent').value, title: $('#nmTitle').value.trim(), message: msg }) });
      $('#nmMsg2').textContent = 'Notification sent — it will appear in ' + r.student + '’s parent login.';
      $('#nmMsg').value = ''; $('#nmTitle').value = '';
      updateNotifBadge(); loadNotifications();
    } catch (e) { const m = $('#nmMsg2'); if (m) m.textContent = e.message; else alert(e.message); }
  };
  translateDom($('#view'));
}

async function loadDashboard() {
  const av = $('#appView');
  if (av) av.classList.toggle('show-dashboard', tab === 'dashboard');
  const d = await api(`/api/dashboard?today=${$('#todayInput').value}&month=${$('#monthInput').value}`);
  if (d.role === 'teacher') {
    myClasses = d.myClasses || [];
    $('#dashCards').innerHTML = [
      [d.myClasses.length, t('cardMyClasses')], [d.myStudents, t('cardMyStudents')], [d.present, t('cardPresentMine')], [d.late || 0, t('cardLateToday')],
      [d.mySubjects.join(', '), t('cardMySubjects')], [d.attPct + '%', t('cardMyAttendance')],
    ].map(([v, l]) => `<div class="card"><b>${v}</b><span>${l}</span></div>`).join('');
    $('#view').innerHTML = `<div class="card"><h3>Assalam-o-Alaikum, ${esc(d.teacherName)} — Subject-wise student progress (Mid Term 2026)</h3>
    ${d.progress.map(p => `<div class="progress-row"><span>Class ${esc(p.class_name)} ${esc(p.subject)}</span><div class="bar"><i style="width:${p.avg}%"></i></div><b>${p.avg}%</b></div>`).join('') || '<p>No assignments yet.</p>'}
    <p>Mark attendance only for your own classes — from the My Attendance tab. Fees and salaries are not visible to teachers.</p></div>`;
    translateDom($('#view'));
    return;
  }
  if (d.role === 'parent') {
    const c = d.child;
    // Remember this parent's linked child ids (server-scoped dashboard
    // data) — the Students tab uses them as a second, client-side filter,
    // so a parent can never render another student's row even if a stale
    // cache or a bad response ever carried one.
    window._myChildIds = [...new Set([...(d.children || []).map(x => x.id), d.child ? d.child.id : null].filter(Boolean))];
    $('#dashCards').innerHTML = [
      [esc(c.name), t('cardMyChild')], ['Class ' + esc(c.class_name) + '-' + esc(c.section), t('cardClass') + ' (Roll ' + esc(c.roll_no) + ')'],
      [d.attPct + '%', t('cardAttendance')], ['Rs ' + d.feesPaid.toLocaleString(), t('cardFeesPaid')], ['Rs ' + d.feesPending.toLocaleString(), t('cardFeesPending')],
      [d.resultPct + '% (' + d.grade + ')', t('cardMidTerm')],
    ].map(([v, l]) => `<div class="card"><b>${v}</b><span>${l}</span></div>`).join('');
    $('#view').innerHTML = `<div class="card" id="parentNotifCard"><h3>🔔 ${esc(t('notifTitle'))} ${d.unreadCount ? `<span class="notif-badge">${d.unreadCount}</span>` : ''}</h3><div id="parentNotifPreview"><p>Loading notifications…</p></div>
    <button onclick="tab='notifications';renderTabs();loadTab('notifications')">${esc(t('notifTitle'))}</button></div>
    <div class="card"><h3>${esc(c.name)} — poori profile</h3><p>Father: ${esc(c.father_name)} | Class ${esc(c.class_name)}-${esc(c.section)} | Roll ${esc(c.roll_no)}</p>
    <p>Attendance: ${d.attPresent} / ${d.attTotal} days present (${d.attPct}%)${d.attLate ? ' — ' + d.attLate + ' late (late also counts as present)' : ''}. Fees: Rs ${d.feesPaid.toLocaleString()} paid of Rs ${d.feesTotal.toLocaleString()}.</p>
    ${d.children && d.children.length > 1 ? `<p>You have ${d.children.length} children (${d.children.map(x => esc(x.name) + ' — Class ' + esc(x.class_name)).join(', ')}) — see each child’s profile in the My Child tab.</p>` : ''}
    <button onclick="tab='students';renderTabs();loadTab('students')">View Full Profile</button></div>`;
    // Latest unread notifications on the parent dashboard (own child only).
    try {
      const nd = await api('/api/notifications');
      const un = (nd.notifications || []).filter(n => !n.is_read).slice(0, 3);
      const box = $('#parentNotifPreview');
      if (box) box.innerHTML = un.length
        ? un.map(n => `<p style="margin:6px 0"><b>${esc(n.title)}</b><br><small>${esc(notifMsg(n))}</small><br><small>${fmtDT(n.created_at)}</small></p>`).join('')
        : `<p>${esc(t('notifEmpty'))}</p>`;
    } catch (e) { const box = $('#parentNotifPreview'); if (box) box.innerHTML = ''; }
    translateDom($('#view'));
    return;
  }
  $('#dashCards').innerHTML = [
    [d.total, t('cardActiveStudents')], [d.present, t('cardPresentToday') + ' (' + fmtD(d.today) + ')'], [d.late || 0, t('cardLateToday')], [d.teachers, t('cardTeachers')],
    ['Rs ' + d.feesCollected.toLocaleString(), t('cardFeesCollected') + ' (' + d.month + ')'],
    ['Rs ' + d.feesPending.toLocaleString(), t('cardFeesPending')], [d.left, t('cardLeftSchool')], [d.promoted, t('cardPromoted')], [d.staffPresent, t('cardStaffPresent')],
  ].map(([v, l]) => `<div class="card"><b>${v}</b><span>${l}</span></div>`).join('');
  // Attendance breakdown for the selected date — one consistent
  // definition: Present + Late + Absent + Leave + Not marked = Active.
  const attParts = [
    ['Present', d.presentRaw ?? 0, 'pill-present'], ['Late', d.late || 0, 'pill-late'],
    ['Absent', d.absentCount ?? 0, 'pill-absent'], ['Leave', d.leaveCount ?? 0, 'pill-leave'],
    ['Not marked', d.notMarked ?? 0, 'pill-notmarked'],
  ];
  const attTotal = d.total || 1;
  const feePct = d.feesTotal ? Math.round(d.feesCollected / d.feesTotal * 100) : 0;
  const circ = 2 * Math.PI * 46;
  const fa = d.feeAlerts || { pendingCount: 0, pendingAmount: 0, top: [] };
  $('#view').innerHTML = `<div class="card"><h3>${esc(t('studentsPerClass'))}</h3>${d.byClass.map(c => `<div class="progress-row"><span>Class ${esc(c.class_name)}</span><div class="bar"><i style="width:${Math.min(100, c.c / 25 * 100)}%"></i></div><b>${c.c}</b></div>`).join('')}<p>Total students in system: ${d.totalAll}. Attendance on <span class="nowrap-date">${fmtD(d.today)}</span>: Present ${d.presentRaw ?? 0}, Late ${d.late || 0}, Absent ${d.absentCount ?? 0}, Leave ${d.leaveCount ?? 0}, Not marked ${d.notMarked ?? 0} — total ${d.total} = active students.</p></div>
  <div class="dash-grid">
    <div class="card"><h3>${esc(t('dashAttTitle'))} — <span class="nowrap-date">${fmtD(d.today)}</span></h3>${attParts.map(([label, n, cls]) => `<div class="progress-row"><span>${statusPill(label)}</span><div class="bar"><i style="width:${Math.min(100, n / attTotal * 100)}%"></i></div><b>${n}</b></div>`).join('')}<p style="font-size:13px;color:var(--muted)">Present Today = Present + Late (${d.present}). Late counts as present.</p></div>
    <div class="card"><h3>${esc(t('dashFeeTitle'))} — ${esc(d.month)}</h3><div class="donut-wrap"><svg width="110" height="110" viewBox="0 0 110 110" role="img" aria-label="Fee collection ${feePct}%"><circle cx="55" cy="55" r="46" fill="none" stroke="#ece3c8" stroke-width="13"/><circle cx="55" cy="55" r="46" fill="none" stroke="#15803d" stroke-width="13" stroke-linecap="round" stroke-dasharray="${(feePct / 100 * circ).toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90 55 55)"/><text x="55" y="61" text-anchor="middle" font-size="19" font-weight="800" fill="#14532d">${feePct}%</text></svg><div class="donut-legend"><b>Rs ${d.feesCollected.toLocaleString()}</b> collected<br>of Rs ${d.feesTotal.toLocaleString()} target<br><span style="color:var(--muted)">${fa.pendingCount} challan(s) pending</span></div></div></div>
    <div class="card"><h3>⚠️ ${esc(t('dashFeeAlerts'))} — ${esc(d.month)}</h3>${fa.top.length ? fa.top.map(x => `<div class="alert-row"><span>${avatar(x.name, true)}${esc(x.name)} — Class ${esc(x.class_name)}</span><b>Rs ${x.pending.toLocaleString()} pending</b></div>`).join('') : '<p>All challans paid — no pending fees this month.</p>'}<p style="font-size:13px;color:var(--muted)">Total pending: Rs ${fa.pendingAmount.toLocaleString()} across ${fa.pendingCount} challan(s).</p></div>
    <div class="card"><h3>🗓️ ${esc(t('dashTodayTT'))} — <span class="nowrap-date">${fmtD(d.today)}</span></h3><div id="todayTT"><p>Loading…</p></div></div>
  </div>`;
  translateDom($('#view'));
  loadTodayTimetable(d.today);
}

// ---- Today's Timetable panel (admin dashboard) ----
// The selected date's weekday, every class x periods 1..N, subject in
// each cell. Sunday has no classes.
async function loadTodayTimetable(today) {
  const box = $('#todayTT'); if (!box) return;
  try {
    const dayIdx = new Date(today + 'T00:00:00').getDay(); // 0 Sun .. 6 Sat
    if (dayIdx === 0) { box.innerHTML = '<p>Sunday — no classes today.</p>'; return; }
    const day = TT_DAYS[dayIdx - 1];
    const [rows, settings] = await Promise.all([api('/api/timetable?date=' + today), api('/api/timetable/settings')]);
    const ppd = settings.periodsPerDay || 6;
    const cell = (cls, p) => {
      const r = rows.find(x => x.class_name === cls && x.day === day && Number(x.period) === p);
      if (!r || r.subject === 'Free' || !r.teacher_id) return r && r.onLeave ? '<td class="tt-leave">Free — on leave</td>' : '<td class="tt-free">Free</td>';
      return `<td class="tt-cell"><b>${esc(r.subject)}</b><br><small>${esc(r.teacher_name || '')}</small></td>`;
    };
    box.innerHTML = `<div class="tt-wrap"><table class="tt-table tt-today"><thead><tr><th>Class</th>${Array.from({ length: ppd }, (_, i) => `<th>P${i + 1}</th>`).join('')}</tr></thead><tbody>${CLASSES.map(cls => `<tr><th class="tt-period">${esc(cls)}</th>${Array.from({ length: ppd }, (_, i) => cell(cls, i + 1)).join('')}</tr>`).join('')}</tbody></table></div><p style="font-size:13px;color:var(--muted)">${esc(day)} — Periods 1–${ppd}. The full timetable is in the Timetable tab.</p>`;
  } catch (e) { box.innerHTML = '<p>Could not load today’s timetable.</p>'; }
}

// ---- Students ----
let stuFilter = { class: '', search: '', mode: 'name', roll: '' };
let stuPage = 1;
const STU_PAGE_SIZE = 25;
async function loadStudents() {
  if (stuFilter.mode === 'classroll' && !stuFilter.class) stuFilter.class = '1'; // Class + Roll search needs a class — default Class 1
  // Never paint a stale list while the new one loads: blank the view
  // first (a previous role's list must not sit on screen during the fetch).
  $('#view').innerHTML = '<div class="card"><p>Loading…</p></div>';
  const params = { mode: stuFilter.mode || 'name' };
  if (stuFilter.mode === 'classroll') { params.class = stuFilter.class; params.roll = stuFilter.roll; }
  else { params.class = stuFilter.class; params.search = stuFilter.search; }
  studentsCache = await api('/api/students?' + new URLSearchParams(params));
  // Parent second layer (the server already scopes /api/students to the
  // parent's linked children): drop any row that is not one of this
  // parent's linked children, so the My Child list can never show
  // another student — not even one row, not even briefly.
  if (me.role === 'parent' && window._myChildIds && window._myChildIds.length) {
    studentsCache = studentsCache.filter(s => window._myChildIds.includes(s.id));
  }
  renderStudents();
}
// Paginated render (25 per page): the old code rendered all 249 rows at
// once, which made the page very long. The pager re-renders from the
// cache — no refetch.
function renderStudents() {
  const isAdmin = me.role === 'admin';
  const mode = stuFilter.mode || 'name';
  const searchPh = mode === 'bform' ? 'Type the B-Form No. — e.g. 35202-1234567-1' : mode === 'classroll' ? 'Type the Roll No. — e.g. 01' : 'Type a name — e.g. Sara, Noor Ali';
  const totalPages = Math.max(1, Math.ceil(studentsCache.length / STU_PAGE_SIZE));
  if (stuPage > totalPages) stuPage = totalPages;
  if (stuPage < 1) stuPage = 1;
  const pageRows = studentsCache.slice((stuPage - 1) * STU_PAGE_SIZE, stuPage * STU_PAGE_SIZE);
  const from = studentsCache.length ? (stuPage - 1) * STU_PAGE_SIZE + 1 : 0;
  const to = Math.min(studentsCache.length, stuPage * STU_PAGE_SIZE);
  $('#view').innerHTML = `<div class="card">
    <h3 style="margin-top:0">Search Student</h3>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end">
    <div><label style="margin:0 0 4px">Search by</label><select id="fMode" style="max-width:190px">
      <option value="name" ${mode === 'name' ? 'selected' : ''}>Name</option>
      <option value="bform" ${mode === 'bform' ? 'selected' : ''}>B-Form No.</option>
      <option value="classroll" ${mode === 'classroll' ? 'selected' : ''}>Class + Roll No.</option>
    </select></div>
    <div><label style="margin:0 0 4px">${mode === 'classroll' ? 'Class *' : 'Class (optional)'}</label><select id="fClass" style="max-width:160px">${mode === 'classroll' ? '' : '<option value="">All classes</option>'}${CLASSES.map(c => `<option ${c===stuFilter.class?'selected':''}>${c}</option>`).join('')}</select></div>
    ${mode === 'classroll'
      ? `<div><label style="margin:0 0 4px">Roll No. *</label><input id="fRoll" placeholder="e.g. 01" value="${esc(stuFilter.roll)}" style="max-width:120px"></div>`
      : `<div style="flex:1;min-width:200px"><label style="margin:0 0 4px">${mode === 'bform' ? 'B-Form No.' : 'Search'}</label><input id="fSearch" placeholder="${searchPh}" value="${esc(stuFilter.search)}"></div>`}
    <button id="fGo">Search</button><button id="fClear" class="secondary">Clear</button>${isAdmin ? '<button id="addStu">+ Add Student</button><button id="expStu" class="secondary">Export Students CSV</button>' : ''}</div>
    <p>${studentsCache.length === 0 ? 'No student found — please check the search or class.' : studentsCache.length + ' student(s) found — showing ' + from + '–' + to + '. Open Profile for the full profile.'}</p>
    <div style="overflow-x:auto"><table><tr><th>Roll</th><th>Name</th><th>Father</th><th>Class</th><th>B-Form No</th><th>Phone</th><th>Monthly Fee</th><th>Status</th><th></th></tr>
    ${pageRows.map(s => `<tr><td>${esc(s.roll_no)}</td><td>${avatar(s.name)}${esc(s.name)}</td><td>${esc(s.father_name)}</td><td>${esc(s.class_name)}-${esc(s.section)}</td><td>${esc(s.b_form_no || '—')}</td><td>${esc(s.phone)}</td><td>Rs ${s.monthly_fee}</td><td>${statusPill(s.status)}</td><td><button class="secondary" onclick="viewStudent(${s.id})">Profile</button>${isAdmin ? ` <button class="secondary" onclick="editStudent(${s.id})">Edit</button>` : ''}</td></tr>`).join('')}</table></div>
    ${studentsCache.length > STU_PAGE_SIZE ? `<div class="pager"><button id="stuPrev" class="secondary" ${stuPage <= 1 ? 'disabled' : ''}>← Previous</button><span>Page ${stuPage} of ${totalPages}</span><button id="stuNext" class="secondary" ${stuPage >= totalPages ? 'disabled' : ''}>Next →</button></div>` : ''}</div>`;
  const doSearch = () => {
    stuFilter.mode = $('#fMode').value;
    stuFilter.class = $('#fClass').value;
    if (stuFilter.mode === 'classroll') {
      stuFilter.roll = ($('#fRoll').value || '').trim();
      stuFilter.search = '';
      if (!stuFilter.roll) { alert('A Roll No. is required for Class + Roll No. search.'); return; }
    } else {
      stuFilter.search = ($('#fSearch').value || '').trim();
      stuFilter.roll = '';
    }
    stuPage = 1;
    loadStudents();
  };
  $('#fGo').onclick = doSearch;
  $('#fMode').onchange = () => { stuFilter.mode = $('#fMode').value; stuFilter.search = ''; stuFilter.roll = ''; stuPage = 1; loadStudents(); };
  $('#fClear').onclick = () => { stuFilter = { class: '', search: '', mode: 'name', roll: '' }; stuPage = 1; loadStudents(); };
  const searchInput = $('#fSearch') || $('#fRoll');
  if (searchInput) searchInput.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } };
  const prevBtn = $('#stuPrev'); if (prevBtn) prevBtn.onclick = () => { if (stuPage > 1) { stuPage--; renderStudents(); } };
  const nextBtn = $('#stuNext'); if (nextBtn) nextBtn.onclick = () => { if (stuPage < totalPages) { stuPage++; renderStudents(); } };
  if (isAdmin) {
    $('#addStu').onclick = () => studentForm();
    $('#expStu').onclick = () => downloadFile('/api/export/students', 'students.csv').catch(e => alert(e.message));
  }
  translateDom($('#view'));
}
// Edit from the Students list. Delete lives ONLY inside the student
// Profile (with confirmation) — the big red Delete button on every list
// row is gone, so a stray click can no longer delete a student.
window.editStudent = async (id) => { const s = await api('/api/students/' + id); studentForm(s); };
function studentForm(s) {
  s = s || {};
  openModal(`<h3>${s.id ? 'Edit' : 'Add'} Student</h3>
  <label>Name</label><input id="m_name" value="${esc(s.name||'')}">
  <label>Father name</label><input id="m_father" value="${esc(s.father_name||'')}">
  <label>Class</label><select id="m_class">${CLASSES.map(c=>`<option ${c===s.class_name?'selected':''}>${c}</option>`).join('')}</select>
  <label>Section</label><input id="m_section" value="${esc(s.section||'A')}">
  <label>Roll No</label><input id="m_roll" value="${esc(s.roll_no||'')}">
  <label>B-Form No. (Birth Form / B-Form number)</label><input id="m_bform" placeholder="e.g. 35202-1234567-1" value="${esc(s.b_form_no||'')}">
  <label>Parent phone</label><input id="m_phone" value="${esc(s.phone||'')}">
  ${s.id ? '' : '<p style="font-size:13px;color:var(--muted)">This student’s parent login is created automatically — the username + password will be shown right after saving (password parent123). If a sibling with the same phone already has a parent login, that login is reused — no new one is created.</p>'}
  <label>Monthly fee (Rs)</label><input id="m_fee" type="number" value="${s.monthly_fee||1500}">
  <label>Admission date</label><input id="m_adm" type="date" value="${esc(s.admission_date||'2026-04-01')}">
  <div style="display:flex;gap:8px;margin-top:12px"><button id="m_save">Save (server)</button><button class="secondary" onclick="closeModal()">Cancel</button></div>`);
  $('#m_save').onclick = async () => {
    const body = { name: $('#m_name').value, father_name: $('#m_father').value, class_name: $('#m_class').value, section: $('#m_section').value, roll_no: $('#m_roll').value, b_form_no: $('#m_bform').value.trim(), phone: $('#m_phone').value, monthly_fee: +$('#m_fee').value, admission_date: $('#m_adm').value };
    try {
      let r;
      if (s.id) r = await api('/api/students/' + s.id, { method: 'PUT', body: JSON.stringify(body) });
      else r = await api('/api/students', { method: 'POST', body: JSON.stringify(body) });
      closeModal(); loadStudents();
      // Auto parent login (new student, or an old student edited before
      // this feature): show the parent's username + password to the
      // admin right away so it can be given to the parent.
      if (r && r.parentLogin) {
        const pl = r.parentLogin;
        alert(pl.reused
          ? (pl.passwordKnown
            ? 'Student saved! The parent login already exists — Username: ' + pl.username + ' | Password: parent123 (the same login is used for a sibling with this phone).'
            : 'Student saved! The parent login already exists — Username: ' + pl.username + ' (the password is the one the parent chose).')
          : 'Student saved! Parent login created — Username: ' + pl.username + ' | Password: parent123. Please give this login to the parent — they can only see this child.');
      }
    } catch (e) { alert(e.message); }
  };
}
const gradeFor = pct => pct >= 90 ? 'A+' : pct >= 80 ? 'A' : pct >= 70 ? 'B' : pct >= 60 ? 'C' : pct >= 50 ? 'D' : 'F';
const yearOf = (exam, date) => ((exam || '').match(/\b(20\d\d)\b/) || [])[1] || (date ? String(date).slice(0, 4) : '');
// Exam accordion (student profile): only ONE exam section is open at a
// time. Clicking a closed exam opens it and closes the others; clicking
// the open one closes it. Works on the .exam-acc blocks inside the open
// profile modal.
window.toggleExamAccordion = (exam) => {
  document.querySelectorAll('.exam-acc').forEach(el => {
    const isTarget = el.dataset.exam === exam;
    const wasOpen = el.classList.contains('open');
    el.classList.toggle('open', isTarget && !wasOpen);
    const head = el.querySelector('.exam-acc-head');
    if (head) head.setAttribute('aria-expanded', String(isTarget && !wasOpen));
  });
};
window.viewStudent = async (id) => {
  const s = await api('/api/students/' + id);
  // Current class results only — previous-class results live in their own section below.
  const curResults = s.results.filter(r => !r.class_name || r.class_name === s.class_name);
  const prevResults = s.results.filter(r => r.class_name && r.class_name !== s.class_name);
  const totalMarks = curResults.reduce((a, r) => a + r.marks, 0), totalOf = curResults.reduce((a, r) => a + r.total_marks, 0);
  const pct = totalOf ? (totalMarks / totalOf * 100).toFixed(1) : 0;
  // Group previous-class subject results by exam + class: exam, class, %, grade, year.
  const prevGroups = {};
  prevResults.forEach(r => {
    const k = r.exam + '|' + r.class_name;
    (prevGroups[k] = prevGroups[k] || { exam: r.exam, cls: r.class_name, marks: 0, total: 0 });
    prevGroups[k].marks += r.marks; prevGroups[k].total += r.total_marks;
  });
  const prevRows = Object.values(prevGroups).map(g => ({ exam: g.exam, cls: g.cls, pct: (g.marks / g.total * 100).toFixed(1), marks: g.marks + '/' + g.total, year: yearOf(g.exam, ''), source: 'Subject results' }));
  // A promoted student's previous-class exam result also lives in promotions
  // (exam, from_class, percentage, date) — show it here too so it is visible
  // even before any detailed previous-class subject result is added.
  (s.promotions || []).forEach(p => prevRows.push({ exam: p.exam, cls: p.from_class, pct: Number(p.percentage).toFixed(1), marks: '', year: yearOf(p.exam, p.date), source: 'Promotion record' }));
  window._curStudent = s;
  window._prevRows = prevRows;
  const isAdmin = me.role === 'admin';
  // ---- Exam accordion data (current class only) ----
  // One section per term — 1st, Mid, Final — each with its own subjects,
  // total, % and grade. Default open = the LATEST exam that has a result
  // (Final if it exists, otherwise Mid, otherwise 1st). An exam with no
  // result yet shows "No result yet" and opens to an empty message.
  const byExam = {};
  curResults.forEach(r => { (byExam[r.exam] = byExam[r.exam] || []).push(r); });
  const examStats = EXAM_OPTIONS.map(ex => {
    const rows = (byExam[ex] || []).slice().sort((a, b) => String(a.subject).localeCompare(String(b.subject)));
    const m = rows.reduce((a, r) => a + r.marks, 0), tt = rows.reduce((a, r) => a + r.total_marks, 0);
    const p = tt ? (m / tt * 100) : null;
    return { ex, rows, pct: p === null ? null : p.toFixed(1), marks: m, total: tt };
  });
  const latestExam = [...examStats].reverse().find(e => e.rows.length) || null;
  const examAccordionHTML = `<h4>${esc(t('examResults'))} — Current Class ${esc(s.class_name)}</h4>
  <p style="font-size:13px;color:var(--muted)">${esc(t('clickExam'))}. ${latestExam ? esc(t('latestExam')) + ': <b>' + esc(latestExam.ex) + ' — ' + latestExam.pct + '% (' + gradeFor(+latestExam.pct) + ')</b>' : esc(t('noResultYet')) + '.'}</p>
  <div class="exam-acc-wrap">
  ${examStats.map(e => `
  <div class="exam-acc ${latestExam && e.ex === latestExam.ex ? 'open' : ''}" data-exam="${esc(e.ex)}">
    <button type="button" class="exam-acc-head" aria-expanded="${latestExam && e.ex === latestExam.ex ? 'true' : 'false'}" onclick="toggleExamAccordion('${esc(e.ex)}')">
      <span>${esc(e.ex)}</span>
      <span>${e.rows.length ? e.pct + '% (' + gradeFor(+e.pct) + ') • ' + e.rows.length + ' subjects' : esc(t('noResultYet'))}</span>
      <span class="exam-acc-chev">▾</span>
    </button>
    <div class="exam-acc-body">
      ${e.rows.length
        ? `<table><tr><th>Subject</th><th>Marks</th><th>%</th></tr>${e.rows.map(r => `<tr><td>${esc(r.subject)}</td><td>${r.marks}/${r.total_marks}</td><td>${(r.marks / r.total_marks * 100).toFixed(1)}%</td></tr>`).join('')}</table>
           <p><b>Total: ${e.marks} / ${e.total} &nbsp;•&nbsp; Percentage: ${e.pct}% &nbsp;•&nbsp; Grade: ${gradeFor(+e.pct)}</b></p>`
        : `<p>${esc(t('noResultYet'))} — ${esc(e.ex)} ka result abhi add nahi hua.</p>`}
    </div>
  </div>`).join('')}
  </div>`;
  // Admin sees this student's parent login in the profile, so the
  // school office can give it to the parent (password only when it is
  // the known auto one, parent123).
  let parentLoginHtml = '';
  if (isAdmin) {
    try {
      const pl = await api('/api/students/' + id + '/parent-login');
      parentLoginHtml = pl.hasLogin
        ? `<p><b>Parent login:</b> Username <code>${esc(pl.username)}</code> — ${pl.passwordKnown ? 'Password <code>parent123</code>' : 'password parent ne khud set kiya tha'}</p>`
        : '<p><b>Parent login:</b> not created yet — save from Edit to create it.</p>';
    } catch (e) { parentLoginHtml = ''; }
  }
  openModal(`<h3>${esc(s.name)} — Class ${esc(s.class_name)}-${esc(s.section)}</h3>
  <p>Roll ${esc(s.roll_no)} | Father: ${esc(s.father_name)} | Phone: ${esc(s.phone)}<br>B-Form No: ${esc(s.b_form_no || '— not recorded yet (add it from Edit)')} | Monthly fee Rs ${s.monthly_fee} | Admission <span class="nowrap-date">${fmtD(s.admission_date)}</span> | Status ${s.status}</p>
  ${parentLoginHtml}
  ${examAccordionHTML}
  <h4>Previous Class Results</h4>
  ${prevRows.length ? `<table><tr><th>Exam</th><th>Class</th><th>Total</th><th>%</th><th>Grade</th><th>Year</th><th></th></tr>${prevRows.map((r, i)=>`<tr><td>${esc(r.exam)}</td><td>${esc(r.cls)}</td><td>${esc(r.marks)}</td><td>${r.pct}%</td><td>${gradeFor(+r.pct)}</td><td>${esc(r.year)}</td><td><button class="secondary" onclick="viewPrevReportCard(${i})">View Report Card</button></td></tr>`).join('')}</table><p style="font-size:13px;color:var(--muted)">“View Report Card” opens the full report card for that previous class/exam — subjects, marks, total, percentage and grade. Promotion-record rows come from the promotion history; subject-result rows were added with a previous class chosen in Add Result.</p>` : '<p>No previous class results yet. Admin/teacher can add one from Results → + Add Result, choosing the previous class, exam and marks.</p>'}
  <h4>Fees</h4>${s.fees.map(f=>`<p>${f.month}: Rs ${f.paid}/${f.amount} — ${f.status}</p>`).join('')}
  <h4>Promotions</h4>${s.promotions.map(p=>`<p>${esc(p.from_class)} → ${esc(p.to_class)} (${esc(p.exam)}, ${p.percentage}%)</p>`).join('') || '<p>None</p>'}
  ${s.leaving ? `<h4>Leaving record</h4><p><span class="nowrap-date">${fmtD(s.leaving.leaving_date)}</span> — ${esc(s.leaving.reason)} — SLC ${esc(s.leaving.slc_number)}</p>` : ''}
  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
  ${isAdmin ? `<button onclick="closeModal();studentForm(window._curStudent)">Edit</button>
  <button class="secondary" onclick="leaveStudent(${s.id})">Mark as Left School</button>
  <button class="secondary" onclick="promoteStudent(${s.id})">Promote</button>
  <button class="danger" onclick="deleteStudent(${s.id})">Delete Student</button>` : ''}
  <button class="secondary" onclick="closeModal()">Close</button>
  <button onclick="window.print()">Print Result Card</button></div>`);
};
// ---- Previous-class report card ----
// Every row in "Previous Class Results" has a View Report Card button.
// It opens the full report card for that previous class + exam — subjects,
// marks, total, percentage and grade — just like the current report card.
// Subject rows come from the saved subject results; promotion-only rows
// (no subject breakdown saved) show the exam / class / percentage / grade
// from the promotion record with a note saying so.
window.viewPrevReportCard = (i) => {
  const row = (window._prevRows || [])[i];
  const s = window._curStudent;
  if (!row || !s) return;
  const subjects = (s.results || []).filter(r => r.exam === row.exam && r.class_name === row.cls);
  const totalMarks = subjects.reduce((a, r) => a + r.marks, 0), totalOf = subjects.reduce((a, r) => a + r.total_marks, 0);
  const pct = totalOf ? (totalMarks / totalOf * 100).toFixed(1) : row.pct;
  const grade = gradeFor(+pct);
  openModal(`<div class="no-print" style="display:flex;justify-content:space-between;align-items:center"><h3 style="margin:0">Report Card — Previous Class</h3><button class="secondary" onclick="viewStudent(window._curStudent.id)">← Back to Profile</button></div>
  <div style="text-align:center;border-bottom:2px solid #14532d;padding-bottom:8px;margin-bottom:12px">
    <h2 style="margin:4px 0;color:#14532d">${esc(me.schoolName || 'Demo School')}</h2>
    <p style="margin:0">Student Report Card — ${esc(row.exam)} (${esc(row.year || '')})</p>
  </div>
  <p><b>Student:</b> ${esc(s.name)} &nbsp;|&nbsp; <b>Father:</b> ${esc(s.father_name)}<br>
  <b>Class (at that time):</b> ${esc(row.cls)} &nbsp;|&nbsp; <b>Roll No:</b> ${esc(s.roll_no)} &nbsp;|&nbsp; <b>B-Form:</b> ${esc(s.b_form_no || '—')}</p>
  ${subjects.length
    ? `<table><tr><th>Subject</th><th>Marks Obtained</th><th>Total Marks</th><th>%</th></tr>${subjects.map(r => `<tr><td>${esc(r.subject)}</td><td>${r.marks}</td><td>${r.total_marks}</td><td>${(r.marks / r.total_marks * 100).toFixed(1)}%</td></tr>`).join('')}</table>`
    : `<p style="font-size:13px;color:var(--muted)">This record has no subject-wise marks for this exam — the result below comes from the promotion record.</p>`}
  <h3>Total: ${subjects.length ? totalMarks + ' / ' + totalOf : '—'} &nbsp;•&nbsp; Percentage: ${pct}% &nbsp;•&nbsp; Grade: ${grade}</h3>
  <p style="font-size:13px;color:var(--muted)">Exam: ${esc(row.exam)} • Class: ${esc(row.cls)} • Year: ${esc(row.year || '')} • Source: ${esc(row.source || '')}</p>
  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px" class="no-print">
    <button onclick="window.print()">Print Report Card</button>
    <button class="secondary" onclick="viewStudent(window._curStudent.id)">← Back to Profile</button>
    <button class="secondary" onclick="closeModal()">Close</button>
  </div>`);
};
window.leaveStudent = async (id) => {
  const reason = prompt('Leaving reason?', 'Family shifted'); if (reason === null) return;
  const slc = prompt('SLC number?', 'SLC-2026-009');
  await api(`/api/students/${id}/leave`, { method: 'POST', body: JSON.stringify({ reason, slc_number: slc, leaving_date: $('#todayInput').value }) });
  closeModal(); loadStudents();
};
window.promoteStudent = async (id) => {
  const to = prompt('Promote to class? (Nursery/KG/1..10)', ''); if (!to) return;
  await api(`/api/students/${id}/promote`, { method: 'POST', body: JSON.stringify({ to_class: to, exam: 'Annual Exam', percentage: 75 }) });
  closeModal(); loadStudents();
};
// ---- Delete Student (admin only, with confirmation) ----
// Deletes the student AND everything that belongs to them — attendance,
// fees, results, promotions, leaving record and notifications. The linked
// parent login is deleted too, but ONLY if no other child is linked to
// that parent login (siblings keep their login). Two steps on purpose:
// a confirm panel naming the student and what will go, then the actual
// DELETE call — there is no undo after this.
window.deleteStudent = async (id) => {
  let s;
  try { s = await api('/api/students/' + id); } catch (e) { alert(e.message); return; }
  openModal(`<h3 style="color:#b91c1c">Delete Student — ${esc(s.name)}?</h3>
  <p>Class ${esc(s.class_name)}-${esc(s.section)} • Roll ${esc(s.roll_no)} • Father: ${esc(s.father_name)}</p>
  <p><b>This will be deleted forever and cannot be undone:</b> the student record, attendance, fees, results, promotions, leaving record and notifications.</p>
  <p>This student’s parent login will also be deleted — <b>only if</b> no other child is linked to that parent login. If a sibling uses the same login, the parent login stays.</p>
  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
    <button class="danger" id="delConfirmBtn">Yes — Delete Forever</button>
    <button class="secondary" onclick="closeModal()">Cancel</button>
  </div>`);
  $('#delConfirmBtn').onclick = async () => {
    try {
      const r = await api('/api/students/' + id, { method: 'DELETE' });
      closeModal();
      alert('Student deleted: ' + s.name + ' (Class ' + s.class_name + ')' + (r.parentLoginsDeleted ? ' — the parent login was also deleted (no other child was linked).' : ' — the parent login stays (it is linked to another child).'));
      loadStudents();
    } catch (e) { alert(e.message); }
  };
};

// ---- Attendance ----
async function loadAttendance() {
  const date = $('#todayInput').value;
  const isTeacher = me.role === 'teacher';
  if (isTeacher && !myClasses.length) { try { const t = await api('/api/my-teacher'); myClasses = t.assignments.map(a => a.class_name); myClasses = [...new Set(myClasses)]; } catch { myClasses = []; } }
  // Admin defaults to a real class (Nursery), never "no class": the old
  // default was '' so the dropdown *showed* Nursery (first option) while
  // the list was unfiltered — all 239 students, "239 students in this
  // class". The class filter now always filters, table and count alike.
  if (!isTeacher && !stuFilter.class) stuFilter.class = 'Nursery';
  let cls = isTeacher ? (stuFilter.class && myClasses.includes(stuFilter.class) ? stuFilter.class : (myClasses[0] || '')) : stuFilter.class;
  // 1st-period rule — checked BEFORE anything to mark attendance is
  // rendered. Only the teacher who holds Period 1 for a class on this day
  // gets the marking option at all: no Save button, no status buttons,
  // no "Mark all Present" — just a notice naming the Period 1 teacher and
  // a read-only view of the saved attendance. Admin always gets the option.
  // (The server enforces the same rule with 403, so it cannot be bypassed.)
  const fetchPerm = async (c) => { try { return await api(`/api/attendance/permission?date=${date}&class=${encodeURIComponent(c)}`); } catch { return null; } };
  let perm = cls ? await fetchPerm(cls) : null;
  if (isTeacher && (!perm || !perm.allowed)) {
    // Default to a class where this teacher DOES hold Period 1 today, so
    // the marking option is visible by default when they have one.
    for (const c of myClasses) {
      if (c === cls) continue;
      const p = await fetchPerm(c);
      if (p && p.allowed) { cls = c; stuFilter.class = c; perm = p; break; }
    }
  }
  const canMark = !isTeacher || (perm && perm.allowed);
  const list = await api('/api/students?class=' + encodeURIComponent(cls) + '&status=active');
  // Prefill with the attendance already saved for this date/class, so an
  // edit shows the real saved values instead of resetting to Present.
  let savedAtt = {};
  try { const rows = await api('/api/attendance?date=' + date + '&class=' + encodeURIComponent(cls)); rows.forEach(r => savedAtt[r.student_id] = r.status); } catch { savedAtt = {}; }
  const classOptions = isTeacher ? myClasses : CLASSES;
  // Colour-coded quick buttons (not plain uncoloured dropdowns). Choices
  // live in attChoices so a name search never loses an unsaved choice.
  const attChoices = {};
  const ATT_STATUSES = ['Present', 'Absent', 'Late', 'Leave'];
  const statusCell = (s) => {
    if (!canMark) return savedAtt[s.id] ? statusPill(savedAtt[s.id]) : statusPill('Not marked');
    const cur = attChoices[s.id] || savedAtt[s.id] || 'Present';
    return `<span class="att-btns" data-sid="${s.id}">${ATT_STATUSES.map(st => `<button type="button" class="att-btn${cur === st ? ' on on-' + st.toLowerCase() : ''}" data-sid="${s.id}" data-status="${st}">${st}</button>`).join('')}</span>`;
  };
  $('#view').innerHTML = `<div class="card"><h3>Attendance — <span class="nowrap-date">${fmtD(date)}</span>${isTeacher ? ' (my classes only)' : ''}</h3>
  <p style="font-size:13px;color:var(--muted)">Late means: arrived 30 minutes or more after Period 1 starts (08:00), i.e. 08:30 or later — just select Late, no time needs to be written. Late also counts as present.</p>
  <div id="aPerm" style="margin:8px 0"></div>
  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin-bottom:8px">
  <div><label style="margin:0 0 4px">Class</label><select id="aClass" style="max-width:160px">${classOptions.map(c=>`<option ${c===cls?'selected':''}>${c}</option>`).join('')}</select></div>
  <div style="flex:1;min-width:200px"><label style="margin:0 0 4px">Search student (by name)</label><input id="aSearch" placeholder="Type a name — e.g. Sara"></div>
  ${canMark ? '<button id="aAll">Mark all Present</button> <button id="aSave">Save Attendance</button>' : ''}
  ${isTeacher ? '' : '<button id="expAtt" class="secondary">Export Attendance CSV</button>'}</div>
  <p id="aCount">${list.length} students in Class ${esc(cls)}${canMark ? '' : ' — read-only view (only the saved attendance is shown below, there is no option to mark it)'}</p>
  <table id="aTable"><tr><th>Name</th><th>Class</th><th>Status</th></tr>${list.map(s=>`<tr><td>${avatar(s.name, true)}${esc(s.name)}</td><td>${esc(s.class_name)}</td><td>${statusCell(s)}</td></tr>`).join('')}</table></div>${isTeacher ? '' : '<div id="lateSummary"></div>'}`;
  const paintRow = (span, status) => { span.querySelectorAll('.att-btn').forEach(x => { const on = x.dataset.status === status; x.classList.toggle('on', on); x.classList.toggle('on-' + x.dataset.status.toLowerCase(), on); }); };
  document.querySelectorAll('#aTable .att-btn').forEach(b => b.onclick = () => { attChoices[+b.dataset.sid] = b.dataset.status; paintRow(b.closest('.att-btns'), b.dataset.status); });
  $('#aClass').onchange = e => { stuFilter.class = e.target.value; loadAttendance(); };
  // Name search filters the loaded rows in place (saved choices stay).
  $('#aSearch').oninput = () => {
    const q = $('#aSearch').value.toLowerCase();
    let shown = 0;
    document.querySelectorAll('#aTable tr:not(:first-child)').forEach(tr => { const hit = tr.cells[0].textContent.toLowerCase().includes(q); tr.style.display = hit ? '' : 'none'; if (hit) shown++; });
    $('#aCount').textContent = shown + ' of ' + list.length + ' students shown';
  };
  // These buttons only exist when the marking option is shown (canMark).
  // A teacher without Period 1 for this class never sees them at all.
  const allBtn = $('#aAll'); if (allBtn) allBtn.onclick = () => { document.querySelectorAll('#aTable .att-btns').forEach(span => { attChoices[+span.dataset.sid] = 'Present'; paintRow(span, 'Present'); }); };
  const saveBtn = $('#aSave');
  if (saveBtn) saveBtn.onclick = async () => {
    try {
      const records = [...document.querySelectorAll('#aTable .att-btns')].map(span => ({ student_id: +span.dataset.sid, status: attChoices[+span.dataset.sid] || savedAtt[+span.dataset.sid] || 'Present' }));
      await api('/api/attendance', { method: 'POST', body: JSON.stringify({ date, records }) });
      // Dashboard figures must change immediately after an edit — refetch
      // them now (this was bug 1: the dashboard was only fetched at login).
      await refreshDashboard();
      alert('Attendance saved to the server database (' + records.length + ' records). The dashboard figures have been updated.');
    } catch (e) { alert(e.message); }
  };
  const expBtn = $('#expAtt'); if (expBtn) expBtn.onclick = () => downloadFile('/api/export/attendance?date=' + date, 'attendance-' + date + '.csv').catch(e => alert(e.message));
  // Notice (from the permission already checked before rendering): the
  // marking option itself is hidden for a teacher without Period 1 — no
  // Save button, no status buttons — only this notice + the read-only view.
  const box = $('#aPerm');
  if (box && cls) {
    if (isTeacher) {
      if (canMark && perm) box.innerHTML = `<div style="background:#dcfce7;border:1px solid #16a34a;border-radius:10px;padding:10px">✅ This is your 1st period — ${esc(perm.subject || '')}, Period 1 (${esc(perm.startTime || '')}–${esc(perm.endTime || '')}). You can mark this class’s attendance.</div>`;
      else if (perm) box.innerHTML = `<div style="background:#fee2e2;border:1px solid #b91c1c;border-radius:10px;padding:10px">⛔ ${esc(perm.message || 'Only the 1st-period teacher can mark attendance.')} That is why you do not see the option to mark this class’s attendance.</div>`;
      else box.innerHTML = `<div style="background:#fee2e2;border:1px solid #b91c1c;border-radius:10px;padding:10px">⛔ The permission check failed — the option to mark attendance has been hidden. Please try again.</div>`;
    } else if (perm) {
      box.innerHTML = `<p style="font-size:13px;color:var(--muted)">This class’s 1st period belongs to ${esc(perm.period1TeacherName || '—')} (${esc(perm.subject || '')}, Period 1). Admin can mark any class’s attendance — a teacher only sees the option for their own 1st-period class.</p>`;
    }
  }
  translateDom($('#view'));
  if (!isTeacher) loadLateSummary();
}
// Late summary (admin only, Attendance tab): kis student ki is mahine
// mein late count kitni hai, aur parent ko notification gaya ya nahi
// (4+ late = notification gaya, us ke baad har late par phir gaya).
async function loadLateSummary() {
  const box = $('#lateSummary'); if (!box) return;
  const month = $('#monthInput').value;
  try {
    const rows = await api('/api/attendance/late-counts?month=' + month);
    if (!rows.length) { box.innerHTML = `<div class="card" style="margin-top:14px"><h3>⏰ Late this month (${month})</h3><p>No student was late this month.</p></div>`; return; }
    box.innerHTML = `<div class="card" style="margin-top:14px"><h3>⏰ Late this month (${month}) — ${rows.length} student(s)</h3>
    <p style="font-size:13px;color:var(--muted)">If a student is late more than 3 times (from the 4th late), the parent is notified, and then on every late after that. Late also counts as present.</p>
    <table><tr><th>Student</th><th>Class</th><th>Late days</th><th>Last late</th><th>Parent notified?</th></tr>
    ${rows.map(r => `<tr><td>${avatar(r.name, true)}${esc(r.name)}</td><td>${esc(r.class_name)}</td><td><b>${r.lateCount}</b></td><td><span class="nowrap-date">${fmtD(r.lastLate)}</span></td><td>${r.lateCount >= 4 ? '<span class="badge pending">Yes — ' + r.lateCount + ' times</span>' : '<span class="badge">Not yet (needs 4)</span>'}</td></tr>`).join('')}</table></div>`;
  } catch (e) { box.innerHTML = ''; }
}

// ---- Staff Attendance (separate tab — NOT student attendance) ----
let staffFilter = { search: '' };
async function loadStaffAttendance() {
  const date = $('#todayInput').value, month = $('#monthInput').value;
  const isTeacher = me.role === 'teacher';
  const teachers = await api('/api/teachers');
  const saved = await api('/api/staff-attendance?date=' + date);
  const savedById = {}; saved.forEach(r => savedById[r.teacher_id] = r.status);
  const summary = await api('/api/staff-attendance/summary?month=' + month);
  const sumById = {}; summary.forEach(s => sumById[s.teacher_id] = s);
  const q = (staffFilter.search || '').toLowerCase();
  const list = teachers.filter(t => !q || t.name.toLowerCase().includes(q));
  // Same colour-coded quick buttons as student attendance.
  const saChoices = {};
  const SA_STATUSES = ['Present', 'Absent', 'Late', 'Leave'];
  const saCell = (t) => {
    if (isTeacher) return savedById[t.id] ? statusPill(savedById[t.id]) : statusPill('Not marked');
    const cur = saChoices[t.id] || savedById[t.id] || 'Present';
    return `<span class="att-btns" data-tid="${t.id}">${SA_STATUSES.map(st => `<button type="button" class="att-btn${cur === st ? ' on on-' + st.toLowerCase() : ''}" data-tid="${t.id}" data-status="${st}">${st}</button>`).join('')}</span>`;
  };
  $('#view').innerHTML = `<div class="card"><h3>${isTeacher ? 'My Staff Attendance' : 'Staff Attendance (Teachers) — <span class="nowrap-date">' + fmtD(date) + '</span>'}</h3>
  <p style="font-size:13px;color:var(--muted)">${isTeacher ? 'This is your own staff attendance — it is marked by the admin. Your record for this month is below.' : 'This is separate from student attendance. Mark each teacher’s attendance for this date, then press Save. The dashboard figure “Staff Present Today” updates from this.'}</p>
  ${isTeacher ? '' : `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin-bottom:10px">
  <div style="flex:1;min-width:220px"><label style="margin:0 0 4px">Search teacher (by name)</label><input id="saSearch" placeholder="e.g. Ahmed, Fatima" value="${esc(staffFilter.search)}"></div>
  <button id="saGo">Search</button><button id="saClear" class="secondary">Clear</button></div>`}
  <table><tr><th>Teacher</th><th>Designation</th><th>Status (<span class="nowrap-date">${fmtD(date)}</span>)</th><th>${month} — Present / Total (%)</th></tr>
  ${list.map(t => { const s = sumById[t.id] || { present: 0, total: 0, pct: 0 };
    return `<tr><td>${avatar(t.name, true)}${esc(t.name)}</td><td>${esc(t.designation)}</td>
    <td>${saCell(t)}</td>
    <td>${s.present} / ${s.total} (${s.pct}%)</td></tr>`; }).join('')}</table>
  ${isTeacher ? '' : `<div style="display:flex;gap:8px;margin-top:12px"><button id="saSave">Save Staff Attendance</button></div>`}
  <p style="font-size:13px;color:var(--muted)">Monthly summary: each teacher’s attendance % for ${month} is in the last column.</p></div>`;
  const paintRow = (span, status) => { span.querySelectorAll('.att-btn').forEach(x => { const on = x.dataset.status === status; x.classList.toggle('on', on); x.classList.toggle('on-' + x.dataset.status.toLowerCase(), on); }); };
  document.querySelectorAll('#view .att-btn').forEach(b => b.onclick = () => { saChoices[+b.dataset.tid] = b.dataset.status; paintRow(b.closest('.att-btns'), b.dataset.status); });
  const saGo = $('#saGo'); if (saGo) saGo.onclick = () => { staffFilter.search = ($('#saSearch').value || '').trim(); loadStaffAttendance(); };
  const saSearch = $('#saSearch'); if (saSearch) saSearch.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); staffFilter.search = (saSearch.value || '').trim(); loadStaffAttendance(); } };
  const saClear = $('#saClear'); if (saClear) saClear.onclick = () => { staffFilter.search = ''; loadStaffAttendance(); };
  const saSave = $('#saSave'); if (saSave) saSave.onclick = async () => {
    try {
      const records = [...document.querySelectorAll('#view .att-btns')].map(span => ({ teacher_id: +span.dataset.tid, status: saChoices[+span.dataset.tid] || savedById[+span.dataset.tid] || 'Present' }));
      await api('/api/staff-attendance', { method: 'POST', body: JSON.stringify({ date, records }) });
      await refreshDashboard();
      alert('Staff attendance saved (' + records.length + ' records). “Staff Present Today” on the dashboard has been updated.');
    } catch (e) { alert(e.message); }
  };
  translateDom($('#view'));
}

// ---- Fees (admin only) ----
let feeFilter = { search: '', class: '' };
async function loadFees() {
  if (me.role !== 'admin') { $('#view').innerHTML = '<div class="card"><h3>Fees</h3><p>Only admin can see fees.</p></div>'; return; }
  const month = $('#monthInput').value;
  const fees = await api('/api/fees?' + new URLSearchParams({ month, search: feeFilter.search, class: feeFilter.class }));
  const total = fees.reduce((a, f) => a + f.amount, 0), collected = fees.reduce((a, f) => a + f.paid, 0);
  $('#view').innerHTML = `<div class="card"><h3>Fees — ${month}</h3>
  <p><b>Total Rs ${total.toLocaleString()}</b> | Collected Rs ${collected.toLocaleString()} | Pending Rs ${(total-collected).toLocaleString()}</p>
  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin-bottom:8px">
  <div><label style="margin:0 0 4px">Class</label><select id="feeClass" style="max-width:160px"><option value="">All classes</option>${CLASSES.map(c => `<option ${c===feeFilter.class?'selected':''}>${c}</option>`).join('')}</select></div>
  <div style="flex:1;min-width:200px"><label style="margin:0 0 4px">Search (name / roll / B-Form)</label><input id="feeSearch" placeholder="e.g. Sara, 01, 35202-..." value="${esc(feeFilter.search)}"></div>
  <button id="feeGo">Search</button><button id="feeClear" class="secondary">Clear</button></div>
  <p>${fees.length} challan(s) found</p>
  <button id="genFees">Generate challans for this month</button> <button id="expFees" class="secondary">Export Fees CSV</button>
  <table><tr><th>Student</th><th>Class</th><th>Amount</th><th>Paid</th><th>Status</th><th>Method</th><th></th></tr>
  ${fees.map(f=>`<tr><td>${esc(f.name)}</td><td>${esc(f.class_name)}</td><td>${f.amount}</td><td>${f.paid}</td><td>${statusPill(f.status)}</td><td>${esc(f.payment_method||'-')}</td><td>${f.status!=='paid'?`<button onclick="payFee(${f.id},${f.amount-f.paid})">Record payment</button>`:''}</td></tr>`).join('')}</table></div>`;
  const feeDoSearch = () => { feeFilter.class = $('#feeClass').value; feeFilter.search = ($('#feeSearch').value || '').trim(); loadFees(); };
  $('#feeGo').onclick = feeDoSearch;
  $('#feeSearch').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); feeDoSearch(); } };
  $('#feeClear').onclick = () => { feeFilter = { search: '', class: '' }; loadFees(); };
  $('#genFees').onclick = async () => { const r = await api('/api/fees/generate', { method: 'POST', body: JSON.stringify({ month }) }); alert('Created ' + r.created + ' new challans.'); loadFees(); };
  $('#expFees').onclick = () => downloadFile('/api/export/fees?month=' + month, 'fees-' + month + '.csv').catch(e => alert(e.message));
  translateDom($('#view'));
}
window.payFee = async (id, remaining) => {
  const amt = +prompt('Payment amount (Rs)?', remaining); if (!amt) return;
  const method = prompt('Method? Cash / JazzCash / EasyPaisa / Bank', 'Cash');
  await api('/api/fees/' + id + '/pay', { method: 'POST', body: JSON.stringify({ amount: amt, method }) });
  loadFees();
};

// ---- Results ----
let resFilter = { search: '', class: '', exam: 'Mid Term 2026' };
async function loadResults() {
  if (me.role === 'parent') { $('#view').innerHTML = '<div class="card"><h3>Results</h3><p>See your child’s result from Dashboard / My Child.</p></div>'; return; }
  const rows = await api('/api/results?' + new URLSearchParams({ exam: resFilter.exam, search: resFilter.search, class: resFilter.class }));
  const byStudent = {};
  rows.forEach(r => { (byStudent[r.student_id] = byStudent[r.student_id] || { name: r.name, cls: r.class_name, marks: 0, total: 0 }); byStudent[r.student_id].marks += r.marks; byStudent[r.student_id].total += r.total_marks; });
  const list = Object.values(byStudent).map(s => ({ ...s, pct: (s.marks / s.total * 100).toFixed(1) })).sort((a,b)=>b.pct-a.pct);
  $('#view').innerHTML = `<div class="card"><h3>${esc(t('tabResults'))} — ${esc(resFilter.exam)}${me.role === 'teacher' ? ' (my subjects only)' : ''}</h3><p>Auto total / percentage / grade from server results.</p>
  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin-bottom:10px">
  <div><label style="margin:0 0 4px">Exam</label><select id="resExam" style="max-width:180px">${EXAM_OPTIONS.map(e => `<option ${e===resFilter.exam?'selected':''}>${e}</option>`).join('')}</select></div>
  <div><label style="margin:0 0 4px">Class</label><select id="resClass" style="max-width:160px"><option value="">All classes</option>${CLASSES.map(c => `<option ${c===resFilter.class?'selected':''}>${c}</option>`).join('')}</select></div>
  <div style="flex:1;min-width:200px"><label style="margin:0 0 4px">Search (name / roll / subject)</label><input id="resSearch" placeholder="e.g. Sara, 01, Maths" value="${esc(resFilter.search)}"></div>
  <button id="resGo">Search</button><button id="resClear" class="secondary">Clear</button></div>
  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px"><button id="addRes">+ Add Result</button>
  ${me.role === 'admin' ? '<button id="expRes" class="secondary">Export Results CSV</button>' : ''}</div>
  <table><tr><th>Student</th><th>Class</th><th>Total</th><th>%</th><th>Grade</th></tr>
  ${list.slice(0,120).map(s=>`<tr><td>${avatar(s.name, true)}${esc(s.name)}</td><td>${esc(s.cls)}</td><td>${s.marks}/${s.total}</td><td>${s.pct}%</td><td>${s.pct>=90?'A+':s.pct>=80?'A':s.pct>=70?'B':s.pct>=60?'C':s.pct>=50?'D':'F'}</td></tr>`).join('')}</table><p>Showing top 120 of ${list.length} students.</p></div>`;
  const expBtn = $('#expRes'); if (expBtn) expBtn.onclick = () => downloadFile('/api/export/results?exam=' + encodeURIComponent(resFilter.exam), 'results.csv').catch(e => alert(e.message));
  const resDoSearch = () => { resFilter.exam = $('#resExam').value; resFilter.class = $('#resClass').value; resFilter.search = ($('#resSearch').value || '').trim(); loadResults(); };
  $('#resGo').onclick = resDoSearch;
  $('#resSearch').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); resDoSearch(); } };
  $('#resClear').onclick = () => { resFilter = { search: '', class: '', exam: 'Mid Term 2026' }; loadResults(); };
  $('#addRes').onclick = () => resultForm();
  translateDom($('#view'));
}
// ---- Add Result form: pick student (search by name / roll / class), exam, subject, marks ----
let resultStudents = [], resultTeacherAssign = [];
async function resultForm() {
  resultStudents = await api('/api/students?status=active');
  resultTeacherAssign = [];
  if (me.role === 'teacher') {
    try { const t = await api('/api/my-teacher'); resultTeacherAssign = t.assignments || []; } catch { resultTeacherAssign = []; }
  }
  openModal(`<h3>Add Result</h3>
  <label>Search student (name / roll no / class)</label><input id="r_search" placeholder="e.g. Sara, 01, Class 5">
  <label>Student</label><select id="r_student"></select>
  <label>Class (kis class ka result hai?)</label><select id="r_class">${CLASSES.map(c => `<option>${c}</option>`).join('')}</select>
  <p style="font-size:13px;color:var(--muted)">Default: the student’s current class. To add a result for a previous class, choose that class here — it will appear in the student’s profile under “Previous Class Results”.</p>
  <label>Exam</label><select id="r_exam">${EXAM_OPTIONS.map(e => `<option ${e === 'Mid Term 2026' ? 'selected' : ''}>${e}</option>`).join('')}</select>
  <p style="font-size:13px;color:var(--muted)">Choose the exam from these three only — 1st Term, Mid Term or Final Term. No free text.</p>
  <label>Subject</label><select id="r_subject"></select>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
    <div><label>Marks obtained</label><input id="r_marks" type="number" min="0" value="70"></div>
    <div><label>Total marks</label><input id="r_total" type="number" min="1" value="100"></div>
  </div>
  <p id="r_hint" style="font-size:13px;color:#64748b"></p>
  <div style="display:flex;gap:8px;margin-top:12px"><button id="r_save">Save Result (server)</button><button class="secondary" onclick="closeModal()">Cancel</button></div>`);
  const fillStudents = () => {
    const q = ($('#r_search').value || '').toLowerCase();
    const filtered = resultStudents.filter(s => !q || s.name.toLowerCase().includes(q) || String(s.roll_no).includes(q) || ('class ' + s.class_name).includes(q) || String(s.class_name) === q);
    $('#r_student').innerHTML = filtered.map(s => `<option value="${s.id}">${esc(s.name)} — Class ${esc(s.class_name)}-${esc(s.section)}, Roll ${esc(s.roll_no)}</option>`).join('') || '<option value="">No student found</option>';
    const sel = resultStudents.find(s => String(s.id) === $('#r_student').value);
    if (sel) $('#r_class').value = sel.class_name;
    fillSubjects();
  };
  const fillSubjects = () => {
    const sel = resultStudents.find(s => String(s.id) === $('#r_student').value);
    const cls = $('#r_class').value;
    let subs = subjectsForClass(cls);
    if (me.role === 'teacher') {
      subs = resultTeacherAssign.filter(a => a.class_name === cls).map(a => a.subject);
      $('#r_hint').textContent = subs.length ? 'Teacher: you can only add results for your assigned subjects (Class ' + cls + ').' : 'You have no subject assigned in this class (' + cls + ') — ask the admin to assign one first.';
    } else if (sel) {
      $('#r_hint').textContent = 'Student: ' + sel.name + ' — current Class ' + sel.class_name + ', Roll ' + sel.roll_no + '. Result Class ' + cls + ' ke liye save hoga.';
    }
    $('#r_subject').innerHTML = subs.map(s => `<option>${s}</option>`).join('') || '<option value="">—</option>';
  };
  $('#r_search').oninput = fillStudents;
  $('#r_student').onchange = fillStudents;
  $('#r_class').onchange = fillSubjects;
  fillStudents();
  $('#r_save').onclick = async () => {
    try {
      const body = { student_id: +$('#r_student').value, exam: $('#r_exam').value.trim(), subject: $('#r_subject').value, marks: +$('#r_marks').value, total_marks: +$('#r_total').value, class_name: $('#r_class').value };
      if (!body.student_id || !body.exam || !body.subject) { alert('Please pick a student, exam and subject.'); return; }
      await api('/api/results', { method: 'POST', body: JSON.stringify(body) });
      closeModal(); alert('Result saved (Class ' + body.class_name + '). The new result now appears in the student profile and the Results list.' + (body.class_name !== (resultStudents.find(s => s.id === body.student_id) || {}).class_name ? ' This is a previous-class result — it appears in the profile under “Previous Class Results”.' : ''));
      loadResults();
    } catch (e) { alert(e.message); }
  };
}

// ---- Teachers ----
let teacherSearch = '';
async function loadTeachers() {
  if (me.role === 'parent') { $('#view').innerHTML = '<div class="card"><h3>Teachers</h3><p>Parents cannot see the teachers list.</p></div>'; return; }
  teachersCache = await api('/api/teachers?' + new URLSearchParams({ search: teacherSearch }));
  const isTeacher = me.role === 'teacher';
  const isAdmin = me.role === 'admin';
  $('#view').innerHTML = `<div class="card"><h3>${isTeacher ? 'My Profile' : 'Teachers & Staff (' + teachersCache.length + ')'}</h3>
  ${isTeacher ? '' : `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin-bottom:10px"><div style="flex:1;min-width:220px"><label style="margin:0 0 4px">Search teacher (name / subject / designation)</label><input id="tSearch" placeholder="e.g. Ahmed, Maths, Senior Teacher" value="${esc(teacherSearch)}"></div><button id="tGo">Search</button><button id="tClear" class="secondary">Clear</button></div>`}
  ${isAdmin ? '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px"><button id="addTeacher">+ Add Teacher / Staff</button><span style="font-size:13px;color:var(--muted);align-self:center">A new teacher’s login is created automatically — username = first name (lowercase), password <code>teacher123</code>.</span></div>' : ''}
  <table><tr><th>Name</th><th>Designation</th><th>Qualification</th>${isTeacher ? '' : '<th>Salary</th>'}<th>Phone</th><th>Assignments</th><th></th></tr>
  ${teachersCache.length === 0 ? '<p>No teacher found — please check the search.</p>' : ''}
  ${teachersCache.map(t=>`<tr><td>${avatar(t.name, true)}${esc(t.name)}</td><td>${esc(t.designation)}</td><td>${esc(t.qualification)}</td>${isTeacher ? '' : `<td>Rs ${t.salary}</td>`}<td>${esc(t.phone)}</td><td>${t.assignments.map(a=>esc(a.class_name)+' '+esc(a.subject)).join(', ')}</td><td><button class="secondary" onclick="viewTeacher(${t.id})">Profile</button>${isAdmin ? ` <button class="secondary" onclick="editTeacher(${t.id})">Edit</button>` : ''}</td></tr>`).join('')}</table></div>`;
  const tGo = $('#tGo'); if (tGo) tGo.onclick = () => { teacherSearch = ($('#tSearch').value || '').trim(); loadTeachers(); };
  const tSearch = $('#tSearch'); if (tSearch) tSearch.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); teacherSearch = (tSearch.value || '').trim(); loadTeachers(); } };
  const tClear = $('#tClear'); if (tClear) tClear.onclick = () => { teacherSearch = ''; loadTeachers(); };
  const addBtn = $('#addTeacher'); if (addBtn) addBtn.onclick = () => teacherForm();
  translateDom($('#view'));
}
// ---- Add / Edit Teacher / Staff form (admin only) — full-info form ----
// Fields: full name, father name, CNIC / ID card, date of birth, phone,
// email (optional), home address, qualification, experience, salary,
// date of joining, designation/post, class + subject assignments.
let teacherAssignDraft = [];
function teacherForm(t) {
  t = t || {};
  teacherAssignDraft = (t.assignments || []).map(a => ({ class_name: a.class_name, subject: a.subject }));
  const v = k => esc(t[k] || '');
  openModal(`<h3>${t.id ? 'Edit Teacher Profile' : 'Add Teacher / Staff'}</h3>
  <p style="font-size:13px;color:var(--muted)">${t.id ? 'Empty fields of an existing teacher can also be filled in here.' : 'A new teacher’s login is created automatically — username = first name (lowercase), password <code>teacher123</code>.'}</p>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 10px">
    <div><label>Full name *</label><input id="t_name" placeholder="e.g. Ali Raza" value="${v('name')}"></div>
    <div><label>Father name</label><input id="t_father" placeholder="e.g. Muhammad Raza" value="${v('father_name')}"></div>
    <div><label>CNIC / ID card number</label><input id="t_cnic" placeholder="e.g. 35202-1234567-1" value="${v('cnic')}"></div>
    <div><label>Date of birth</label><input id="t_dob" type="date" value="${v('dob')}"></div>
    <div><label>Phone</label><input id="t_phone" placeholder="e.g. 03001234567" value="${v('phone')}"></div>
    <div><label>Email (optional)</label><input id="t_email" type="email" placeholder="e.g. ali@example.com" value="${v('email')}"></div>
  </div>
  <label>Home address</label><textarea id="t_address" rows="2" placeholder="House / street / area / city">${v('address')}</textarea>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 10px">
    <div><label>Qualification</label><input id="t_qual" placeholder="e.g. M.Sc Maths, B.Ed" value="${v('qualification')}"></div>
    <div><label>Experience</label><input id="t_exp" placeholder="e.g. 5 years" value="${v('experience')}"></div>
    <div><label>Salary (Rs / month)</label><input id="t_sal" type="number" min="0" value="${t.salary || 50000}"></div>
    <div><label>Date of joining</label><input id="t_join" type="date" value="${v('joining_date')}"></div>
  </div>
  <label>Designation / Post</label><input id="t_des" placeholder="e.g. Teacher, Senior Teacher, Computer Teacher" list="t_des_list" value="${v('designation')}"><datalist id="t_des_list"><option>Teacher</option><option>Senior Teacher</option><option>Junior Teacher</option><option>Science Teacher</option><option>Computer Teacher</option><option>Qaria</option></datalist>
  <h4>Classes &amp; Subjects (assignments)</h4>
  <p style="font-size:13px;color:var(--muted)">Choose a class, then a subject, then press “Add assignment”. One teacher can be given several classes — but only <b>one subject</b> (the first assignment’s subject becomes the teacher’s subject; assignments in other subjects are not saved). And one class’s one subject can only be assigned to <b>one teacher</b> — a subject already assigned to another teacher appears disabled below.</p>
  <div style="display:grid;grid-template-columns:1fr 1fr auto;gap:8px;align-items:end">
    <div><label>Class</label><select id="t_class">${CLASSES.map(c=>`<option>${c}</option>`).join('')}</select></div>
    <div><label>Subject</label><select id="t_subj"></select></div>
    <button type="button" id="t_addAssign" class="secondary" style="margin-bottom:2px">+ Add assignment</button>
  </div>
  <div id="t_assignList" style="margin-top:8px"></div>
  <div style="display:flex;gap:8px;margin-top:14px"><button id="t_save">${t.id ? 'Update Teacher' : 'Save Teacher (server)'}</button><button class="secondary" onclick="closeModal()">Cancel</button></div>`);
  // One teacher per class+subject: subjects already held by ANOTHER
  // teacher are disabled in the picker (with the holder's name) and
  // cannot be added. (Server re-checks on save.)
  const takenBy = {};
  (teachersCache || []).forEach(ot => {
    if (t.id && ot.id === t.id) return;
    (ot.assignments || []).forEach(a => { takenBy[a.class_name + '|' + a.subject] = ot.name; });
  });
  const fillSubj = () => {
    const cls = $('#t_class').value;
    $('#t_subj').innerHTML = subjectsForClass(cls).map(s => {
      const holder = takenBy[cls + '|' + s];
      return holder
        ? `<option value="${esc(s)}" disabled>${esc(s)} — assigned to ${esc(holder)}</option>`
        : `<option>${esc(s)}</option>`;
    }).join('');
  };
  const renderAssign = () => {
    $('#t_assignList').innerHTML = teacherAssignDraft.length
      ? teacherAssignDraft.map((a, i) => `<span class="chip">Class ${esc(a.class_name)} — ${esc(a.subject)} <button type="button" class="chip-x" onclick="window._delAssign(${i})">×</button></span>`).join(' ')
      : '<p style="font-size:13px;color:var(--muted)">No assignment yet — add at least one assignment so the teacher’s timetable and classes can be built.</p>';
  };
  window._delAssign = (i) => { teacherAssignDraft.splice(i, 1); renderAssign(); };
  $('#t_class').onchange = fillSubj; fillSubj(); renderAssign();
  $('#t_addAssign').onclick = () => {
    const a = { class_name: $('#t_class').value, subject: $('#t_subj').value };
    const holder = takenBy[a.class_name + '|' + a.subject];
    if (holder) { alert('Class ' + a.class_name + ' ' + a.subject + ' is already assigned to ' + holder + ' — one class’s one subject can only be assigned to one teacher.'); return; }
    if (!teacherAssignDraft.some(x => x.class_name === a.class_name && x.subject === a.subject)) teacherAssignDraft.push(a);
    renderAssign();
  };
  $('#t_save').onclick = async () => {
    try {
      const name = $('#t_name').value.trim();
      if (!name) { alert('Please enter the teacher name.'); return; }
      const body = { name, father_name: $('#t_father').value.trim(), cnic: $('#t_cnic').value.trim(), dob: $('#t_dob').value, email: $('#t_email').value.trim(), address: $('#t_address').value.trim(), qualification: $('#t_qual').value.trim(), experience: $('#t_exp').value.trim(), salary: +$('#t_sal').value || 0, joining_date: $('#t_join').value, designation: $('#t_des').value.trim(), phone: $('#t_phone').value.trim(), assignments: teacherAssignDraft };
      if (t.id) {
        body.subjects = [...new Set(teacherAssignDraft.map(a => a.subject))].join(', ');
        await api('/api/teachers/' + t.id, { method: 'PUT', body: JSON.stringify(body) });
        alert('Teacher profile updated! All details have been saved.');
        loadTeachers();
      } else {
        const r = await api('/api/teachers', { method: 'POST', body: JSON.stringify(body) });
        closeModal();
        alert('Teacher saved! Login created — Username: ' + r.loginUsername + ' | Password: teacher123\nAssignments: ' + r.assignmentsSaved + ' saved. The teacher can see their classes with this login.');
        loadTeachers();
      }
    } catch (e) { alert(e.message); }
  };
}
window.editTeacher = async (id) => {
  const t = await api('/api/teachers/' + id);
  teacherForm(t);
};
window.viewTeacher = async (id) => {
  const t = await api('/api/teachers/' + id);
  window._curTeacher = t;
  const field = (label, val) => val ? `<p><b>${label}:</b> ${esc(val)}</p>` : '';
  openModal(`<h3>${esc(t.name)} — ${esc(t.designation)}</h3>
  <div class="profile-grid">
    ${field('Father name', t.father_name)}
    ${field('CNIC / ID card', t.cnic)}
    ${field('Date of birth', t.dob)}
    ${field('Phone', t.phone)}
    ${field('Email', t.email)}
    ${field('Home address', t.address)}
    ${field('Qualification', t.qualification)}
    ${field('Experience', t.experience)}
    ${t.salary ? `<p><b>Salary:</b> Rs ${t.salary}</p>` : ''}
    ${field('Date of joining', t.joining_date)}
    ${field('Designation / Post', t.designation)}
    <p><b>Staff attendance:</b> ${t.attPct}%</p>
  </div>
  <p style="font-size:13px;color:var(--muted)">Empty fields belong to older teachers — the admin can fill them from Edit Profile.</p>
  <h4>Subject-wise student progress (from real Mid Term results)</h4>
  ${t.progress.map(p=>`<div class="progress-row"><span>Class ${esc(p.class_name)} ${esc(p.subject)}</span><div class="bar"><i style="width:${p.avg}%"></i></div><b>${p.avg}%</b></div><p style="font-size:13px;color:#64748b">Top: ${p.top.map(x=>esc(x.name)+' '+x.pct.toFixed(0)+'%').join(', ') || '-'}</p>`).join('')}
  <h4>Weekly timetable — Periods (rows) × Days (columns)</h4>
  ${timetableGridHTML(t.timetable, { showClass: true, showTeacher: false })}
  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
  ${me.role === 'admin' ? '<button onclick="closeModal();teacherForm(window._curTeacher)">Edit Profile</button>' : ''}
  <button class="secondary" onclick="closeModal()">Close</button></div>`);
};

// ---- Timetable ----
async function loadTimetable() {
  const isAdmin = me.role === 'admin';
  const cls = isAdmin ? (stuFilter.class || '1') : '';
  // Date for the leave / substitute view — default: toolbar date (today).
  if (!window._ttDate) window._ttDate = $('#todayInput').value;
  const ttDate = window._ttDate;
  if (isAdmin) { try { window._ttSettings = await api('/api/timetable/settings'); } catch (e) { /* keep defaults */ } }
  const settings = window._ttSettings;
  // Full 8-slot times for the settings editor (slots beyond periods/day
  // are stored too, so raising periods later uses them).
  const fullTimes = TT_TIMES.map((d, i) => { const s = (settings.periodTimes || [])[i]; return s ? { period: i + 1, start: s.start, end: s.end } : { period: i + 1, start: d[0], end: d[1] }; });
  window._ttFullTimes = fullTimes;
  window._ttClass = cls; window._ttRows = null;
  const q = new URLSearchParams();
  if (isAdmin) q.set('class', cls);
  if (isAdmin || me.role === 'parent') q.set('date', ttDate);
  const rows = await api('/api/timetable' + (q.toString() ? '?' + q.toString() : ''));
  window._ttRows = rows;
  const title = isAdmin ? 'Timetable — Class ' + cls : me.role === 'teacher' ? 'My Timetable' : 'Child Timetable';
  $('#view').innerHTML = `<div class="card"><h3>${title} — Periods (rows) × Days (columns)</h3>
  ${isAdmin ? `<select id="tClass" style="max-width:160px">${CLASSES.map(c=>`<option ${c===cls?'selected':''}>${c}</option>`).join('')}</select>
  <button id="regen" class="secondary">Regenerate from teacher assignments</button>` : ''}
  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin:10px 0">
  <div><label style="margin:0 0 4px">Date (to see leave / substitutes)</label><input type="date" id="ttDate" value="${ttDate}" style="max-width:170px"></div>
  <span style="font-size:13px;color:var(--muted);align-self:center">On this date, periods of teachers on Leave/Absent show as “Free — on leave” — click a box to assign a substitute.</span></div>
  ${isAdmin ? `<div class="card" style="margin:10px 0"><h3 style="margin-top:0">Timetable Settings (Admin)</h3>
  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end">
  <div><label style="margin:0 0 4px">Periods per day</label><select id="ttPeriods" style="max-width:110px">${[4,5,6,7,8].map(n=>`<option value="${n}" ${n===settings.periodsPerDay?'selected':''}>${n} periods</option>`).join('')}</select></div>
  <button id="ttSaveSettings">Save Settings</button><span id="ttSettingsMsg" style="font-size:13px"></span></div>
  <p style="font-size:13px;color:var(--muted)">Changing the periods updates the grid immediately — extra periods are added as Free, and reducing removes the last periods. You can also change each period’s time below — a time changes for that period across the whole week.</p>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px">
  ${fullTimes.map(t=>`<div><label style="margin:0 0 4px">Period ${t.period}${t.period > settings.periodsPerDay ? ' (abhi off)' : ''}</label><div style="display:flex;gap:4px"><input type="time" data-pt="${t.period}" data-k="start" value="${t.start}"><input type="time" data-pt="${t.period}" data-k="end" value="${t.end}"></div></div>`).join('')}
  </div></div>` : ''}
  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin:10px 0">
  <div style="flex:1;min-width:220px"><label style="margin:0 0 4px">Search timetable (subject / teacher name)</label><input id="ttSearch" placeholder="e.g. Maths, Ahmed Raza" value="${esc(window._ttSearch || '')}"></div>
  <button id="ttGo">Search</button><button id="ttClear" class="secondary">Clear</button></div>
  <div id="ttMatches"></div>
  ${timetableGridHTML(rows, { showClass: me.role === 'teacher', showTeacher: isAdmin, clickable: isAdmin })}
  ${isAdmin ? `<div class="card" style="margin-top:14px"><h3 style="margin-top:0">Edit a period (Admin)</h3>
  <p style="font-size:13px;color:var(--muted)">One teacher can only be in one class at a time — a teacher already booked in another class at that Day + Period will <b>not</b> appear in this list (or appears disabled, with the reason). Only teachers of the subject you chose are shown — a teacher of another subject is never offered. And one class’s one subject can only go to the teacher it is assigned to — another teacher (even of the same subject) appears disabled. If no teacher is free, keep the period <b>Free</b>.</p>
  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end">
  <div><label style="margin:0 0 4px">Day</label><select id="epDay" style="max-width:130px">${TT_DAYS.map(d=>`<option>${d}</option>`).join('')}</select></div>
  <div><label style="margin:0 0 4px">Period</label><select id="epPeriod" style="max-width:100px">${[1,2,3,4,5,6].map(p=>`<option value="${p}">Period ${p}</option>`).join('')}</select></div>
  <div><label style="margin:0 0 4px">Subject</label><select id="epSubject" style="max-width:160px"></select></div>
  <div style="flex:1;min-width:200px"><label style="margin:0 0 4px">Teacher (only free teachers)</label><select id="epTeacher"></select></div>
  <button id="epSave">Save Period</button></div>
  <p id="epMsg" style="font-size:13px"></p></div>` : ''}</div>`;
  const ttDoSearch = () => {
    const q = ($('#ttSearch').value || '').trim().toLowerCase();
    window._ttSearch = $('#ttSearch').value || '';
    const box = $('#ttMatches');
    if (!q) { box.innerHTML = ''; document.querySelectorAll('.tt-cell').forEach(c => c.classList.remove('tt-match')); return; }
    const hits = rows.filter(r => (r.subject + ' ' + (r.teacher_name || '') + ' ' + r.class_name).toLowerCase().includes(q));
    // Highlight matching cells in the grid (same order as rows in the table).
    document.querySelectorAll('.tt-table tbody tr:not(.tt-break)').forEach(tr => {
      tr.querySelectorAll('td.tt-cell').forEach(td => { td.classList.toggle('tt-match', td.textContent.toLowerCase().includes(q)); });
    });
    box.innerHTML = hits.length
      ? `<p><b>${hits.length} matching period(s) found for “${esc(window._ttSearch)}”:</b></p><table><tr><th>Day</th><th>Period</th><th>Class</th><th>Subject</th><th>Teacher</th><th>Time</th></tr>${hits.map(r => `<tr><td>${r.day}</td><td>${r.period}</td><td>${esc(r.class_name)}</td><td>${esc(r.subject)}</td><td>${esc(r.teacher_name || '—')}</td><td>${esc(r.start_time)}–${esc(r.end_time)}</td></tr>`).join('')}</table>`
      : `<p>Koi period nahi mila for “${esc(window._ttSearch)}”.</p>`;
  };
  $('#ttGo').onclick = ttDoSearch;
  $('#ttSearch').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); ttDoSearch(); } };
  $('#ttClear').onclick = () => { window._ttSearch = ''; loadTimetable(); };
  if (window._ttSearch) ttDoSearch();
  const ttDateEl = $('#ttDate'); if (ttDateEl) ttDateEl.onchange = e => { window._ttDate = e.target.value; loadTimetable(); };
  if (isAdmin) {
    $('#tClass').onchange = e => { stuFilter.class = e.target.value; loadTimetable(); };
    $('#regen').onclick = async () => { const r = await api('/api/timetable/regenerate', { method: 'POST' }); alert('Timetable regenerated — filled: ' + r.filled + ', Free: ' + r.free + ', conflicts: ' + r.conflicts); loadTimetable(); };
    // Settings: periods per day + slot times (server-side, persists).
    const saveBtn = $('#ttSaveSettings');
    if (saveBtn) saveBtn.onclick = async () => {
      try {
        const periodTimes = [];
        for (let p = 1; p <= 8; p++) {
          const s = document.querySelector(`input[data-pt="${p}"][data-k="start"]`).value;
          const e = document.querySelector(`input[data-pt="${p}"][data-k="end"]`).value;
          periodTimes.push([s, e]);
        }
        const r = await api('/api/timetable/settings', { method: 'POST', body: JSON.stringify({ periodsPerDay: Number($('#ttPeriods').value), periodTimes }) });
        $('#ttSettingsMsg').textContent = 'Settings saved — ' + r.settings.periodsPerDay + ' periods/day, filled ' + r.filled + ', Free ' + r.free + '.';
        loadTimetable();
      } catch (e) { const m = $('#ttSettingsMsg'); if (m) m.textContent = e.message; else alert(e.message); }
    };
    // Edit-a-period: teacher dropdown only offers teachers free at that Day+Period
    // AND qualified for the chosen subject (one teacher = one subject — a
    // teacher of another subject is never offered, even if free).
    const fillSubjects = () => { $('#epSubject').innerHTML = subjectsForClass(cls).map(s => `<option>${s}</option>`).join('') + '<option>Free</option>'; };
    const fillTeachers = async () => {
      const day = $('#epDay').value, period = $('#epPeriod').value;
      const subj = $('#epSubject').value;
      let list = [];
      try { list = await api('/api/timetable/available?day=' + encodeURIComponent(day) + '&period=' + period + '&class=' + encodeURIComponent(cls) + '&subject=' + encodeURIComponent(subj)); } catch (e) { $('#epMsg').textContent = e.message; return; }
      // One teacher per class+subject: only the assigned holder of this
      // class+subject is offered; another teacher of the same subject is
      // shown disabled with the holder's name.
      const holderName = list.length ? list[0].holderName : null;
      const free = list.filter(t => t.available && t.qualified && (subj === 'Free' || !holderName || t.isHolder));
      const notHolder = list.filter(t => t.available && t.qualified && holderName && !t.isHolder);
      const booked = list.filter(t => !t.available);
      const wrongSubject = list.filter(t => t.available && !t.qualified);
      $('#epTeacher').innerHTML = '<option value="">— Free (koi teacher nahi) —</option>'
        + free.map(t => `<option value="${t.id}">${esc(t.name)} (${esc(t.subjects || '')})</option>`).join('')
        + notHolder.map(t => `<option value="${t.id}" disabled>${esc(t.name)} — Class ${esc(cls)} ${esc(subj)} is already assigned to ${esc(holderName)}</option>`).join('')
        + booked.map(t => `<option value="${t.id}" disabled>${esc(t.name)} — busy: already booked in Class ${esc(t.bookedClass || '')}</option>`).join('')
        + wrongSubject.map(t => `<option value="${t.id}" disabled>${esc(t.name)} — only teaches ${esc(t.subjects || '')}, not ${esc(subj)}</option>`).join('');
      $('#epMsg').textContent = subj === 'Free' ? 'Free period — do not select a teacher.'
        : holderName && !free.length ? 'Class ' + cls + ' ' + subj + ' is already assigned to ' + holderName + ' — ' + holderName + ' is not free right now, keep the period Free.'
        : !holderName ? 'Class ' + cls + ' ' + subj + ' is not assigned to any teacher — add it in the teacher’s assignments first.'
        : free.length + ' teacher(s) are free right now (for ' + esc(subj) + ').';
    };
    fillSubjects();
    $('#epDay').onchange = fillTeachers; $('#epPeriod').onchange = fillTeachers; $('#epSubject').onchange = fillTeachers;
    fillTeachers();
    $('#epSave').onclick = async () => {
      try {
        const subject = $('#epSubject').value;
        await api('/api/timetable/period', { method: 'POST', body: JSON.stringify({ class_name: cls, day: $('#epDay').value, period: Number($('#epPeriod').value), subject, teacher_id: subject === 'Free' || !$('#epTeacher').value ? null : Number($('#epTeacher').value) }) });
        $('#epMsg').textContent = 'Period saved.';
        loadTimetable();
      } catch (e) { $('#epMsg').textContent = e.message; }
    };
  }
  translateDom($('#view'));
}

// ---- Click-to-edit a timetable period (admin only) ----
// Admin kisi bhi period ke box par click kare — bhara hua ho ya Free —
// to is panel mein us class + day + period ka subject, teacher aur time
// apni marzi se set kar sakta hai. Teacher dropdown mein SIRF wohi
// teachers aate hain jo us Day+Period mein koi class nahi parha rahe
// (free) AUR us subject ke hon — busy ya galat-subject wale list mein
// aate hi nahi. Server save par dobara check karta hai (qualified +
// free + no double-booking), warna Roman Urdu error deta hai.
// Chhuti wala case: agar is date ko original teacher Leave/Absent hai,
// to Save sirf us DATE ke liye substitute lagata hai (weekly timetable
// nahi badalta) — aur substitute Period 1 ka ho to wohi us din ki
// attendance bhi laga sakta hai.
window.openTtCellEdit = async (day, period) => {
  if (me.role !== 'admin') return;
  const cls = window._ttClass || stuFilter.class || '1';
  const date = window._ttDate || $('#todayInput').value;
  const rows = window._ttRows || [];
  const row = rows.find(r => r.day === day && Number(r.period) === period) || { day, period, subject: 'Free', teacher_id: null, teacher_name: null, start_time: '', end_time: '' };
  const isLeave = !!row.onLeave;
  const hasSub = !!row.substitute;
  const subs = subjectsForClass(cls);
  // Leave cell: the effective row shows subject 'Free', but the real
  // subject is original_subject — the substitute must teach THAT subject.
  const rowSubject = row.onLeave ? (row.original_subject || row.subject) : row.subject;
  const curTime = (window._ttSettings && window._ttSettings.periodTimes && window._ttSettings.periodTimes[period - 1]) || { start: row.start_time || '08:00', end: row.end_time || '08:45' };
  openModal(`<h3>Edit Period — Class ${esc(cls)}, ${esc(day)}, Period ${period}</h3>
  ${isLeave ? `<div style="background:#fef3c7;border:1px solid #f59e0b;border-radius:10px;padding:10px;margin-bottom:10px">⚠️ <b>${esc(row.original_teacher_name || '')} is on leave on <span class="nowrap-date">${fmtD(date)}</span> (${esc(row.leaveStatus || 'Leave')})</b> — this period is Free for this date. Choose a substitute below — the substitute applies <b>only for ${fmtD(date)}</b>, the weekly timetable does not change. If the substitute holds Period 1, they can also mark that day’s attendance.</div>` : ''}
  ${hasSub ? `<div style="background:#dcfce7;border:1px solid #16a34a;border-radius:10px;padding:10px;margin-bottom:10px">✅ A substitute is assigned for this date: <b>${esc(row.teacher_name || '')}</b> (${esc(row.subject)}). You can remove it with “Clear Substitute”.</div>` : ''}
  ${!isLeave && row.subject !== 'Free' ? `<p style="font-size:13px;color:var(--muted)">Now: <b>${esc(row.subject)}</b> — ${esc(row.teacher_name || '—')} (${esc(row.start_time || '')}–${esc(row.end_time || '')})</p>` : ''}
  <label>Subject (for this class)${isLeave ? ' — original subject: ' + esc(rowSubject) : ''}</label><select id="ceSubject">${subs.map(s => `<option ${s === rowSubject ? 'selected' : ''}>${s}</option>`).join('')}<option ${rowSubject === 'Free' ? 'selected' : ''}>Free</option></select>
  <label>Teacher — only free teachers (not teaching any class at this time)</label><select id="ceTeacher"></select>
  <p id="ceMsg" style="font-size:13px;color:#64748b"></p>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
    <div><label>Start time</label><input id="ceStart" type="time" value="${esc(curTime.start)}"></div>
    <div><label>End time</label><input id="ceEnd" type="time" value="${esc(curTime.end)}"></div>
  </div>
  <p style="font-size:13px;color:var(--muted)">Changing the time changes it for Period ${period} across the whole week (it is a slot time, not one cell’s time).</p>
  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
    <button id="ceSave">${isLeave ? 'Save Substitute (' + esc(date) + ')' : 'Save Period'}</button>
    <button id="ceFree" class="secondary">${hasSub ? 'Clear Substitute' : 'Set Free'}</button>
    <button class="secondary" onclick="closeModal()">Cancel</button>
  </div>`);
  const fillTeachers = async () => {
    const subj = $('#ceSubject').value;
    const sel = $('#ceTeacher');
    if (subj === 'Free') { sel.innerHTML = '<option value="">— Free (no teacher) —</option>'; sel.disabled = true; $('#ceMsg').textContent = 'Free period — do not select a teacher.'; return; }
    sel.disabled = false;
    let list = [];
    try { list = await api('/api/timetable/available?day=' + encodeURIComponent(day) + '&period=' + period + '&class=' + encodeURIComponent(cls) + '&subject=' + encodeURIComponent(subj) + '&date=' + encodeURIComponent(date)); } catch (e) { $('#ceMsg').textContent = e.message; return; }
    // Free cell rule: ONLY teachers with no class at this Day+Period are
    // offered — busy / on-leave teachers are not listed at all here.
    // One teacher per class+subject: for a normal period only the assigned
    // holder of this class+subject is offered. Leave (substitute) case is
    // exempt — any free same-subject teacher may substitute for one date.
    const holderName = list.length ? list[0].holderName : null;
    const free = isLeave
      ? list.filter(t => t.available && t.qualified)
      : list.filter(t => t.available && t.qualified && (!holderName || t.isHolder));
    const curId = row.teacher_id && !isLeave ? row.teacher_id : null;
    sel.innerHTML = '<option value="">— Free (koi teacher nahi) —</option>'
      + free.map(t => `<option value="${t.id}" ${curId === t.id ? 'selected' : ''}>${esc(t.name)} (${esc(t.subjects || '')})</option>`).join('');
    $('#ceMsg').textContent = free.length
      ? free.length + ' teacher(s) are free right now (for ' + subj + ') — busy or on-leave teachers are not in the list.'
      : !isLeave && holderName ? 'Class ' + cls + ' ' + subj + ' is already assigned to ' + holderName + ' — ' + holderName + ' is not free right now, keep the period Free.'
      : !isLeave && !holderName ? 'Class ' + cls + ' ' + subj + ' is not assigned to any teacher — add it in the teacher’s assignments first.'
      : 'No ' + subj + ' teacher is free right now — keep the period Free or change the teacher from another day/period.';
  };
  $('#ceSubject').onchange = fillTeachers;
  await fillTeachers();
  $('#ceSave').onclick = async () => {
    try {
      const subject = $('#ceSubject').value;
      const teacherId = subject === 'Free' || !$('#ceTeacher').value ? null : Number($('#ceTeacher').value);
      const start = $('#ceStart').value, end = $('#ceEnd').value;
      if (isLeave) {
        if (!teacherId) { alert('Choose a teacher for the substitute, or press “Clear Substitute” / “Set Free”.'); return; }
        await api('/api/timetable/substitute', { method: 'POST', body: JSON.stringify({ class_name: cls, day, period, date, teacher_id: teacherId }) });
        closeModal(); alert('Substitute assigned — for ' + fmtD(date) + ' only. The weekly timetable has not changed.');
      } else {
        await api('/api/timetable/period', { method: 'POST', body: JSON.stringify({ class_name: cls, day, period, subject, teacher_id: teacherId, start_time: start, end_time: end }) });
        closeModal(); alert('Period saved.');
      }
      loadTimetable();
    } catch (e) { alert(e.message); }
  };
  $('#ceFree').onclick = async () => {
    try {
      if (hasSub || isLeave) {
        await api('/api/timetable/substitute', { method: 'POST', body: JSON.stringify({ class_name: cls, day, period, date, teacher_id: null }) });
        closeModal(); alert('Substitute removed — the period will show “Free — on leave” again.');
      } else {
        await api('/api/timetable/period', { method: 'POST', body: JSON.stringify({ class_name: cls, day, period, subject: 'Free', teacher_id: null }) });
        closeModal(); alert('Period set to Free.');
      }
      loadTimetable();
    } catch (e) { alert(e.message); }
  };
};

// ---- Leaving / Promoted (admin only) ----
let leavingSearch = '';
let lvPageLeft = 1, lvPagePromo = 1;
const LV_PAGE_SIZE = 25;
async function loadLeaving() {
  if (me.role !== 'admin') { $('#view').innerHTML = '<div class="card"><h3>Leaving / Promoted</h3><p>Only admin can see this.</p></div>'; return; }
  const [left, promos] = await Promise.all([api('/api/leaving?' + new URLSearchParams({ search: leavingSearch })), api('/api/promotions?' + new URLSearchParams({ search: leavingSearch }))]);
  renderLeaving(left, promos);
}
// Paginated (25 per page each): the old code showed only the first 80 of
// 225 promotions with no way to see the rest. Roll numbers are shown next
// to names so duplicate names (e.g. Abdullah Ali twice) can be told apart.
function renderLeaving(left, promos) {
  const pageOf = (rows, page) => { const tp = Math.max(1, Math.ceil(rows.length / LV_PAGE_SIZE)); const p = Math.min(Math.max(1, page), tp); return { rows: rows.slice((p - 1) * LV_PAGE_SIZE, p * LV_PAGE_SIZE), page: p, totalPages: tp }; };
  const L = pageOf(left, lvPageLeft); lvPageLeft = L.page;
  const P = pageOf(promos, lvPagePromo); lvPagePromo = P.page;
  const pagerHtml = (id, page, tp, total) => total > LV_PAGE_SIZE
    ? `<div class="pager"><button id="${id}Prev" class="secondary" ${page <= 1 ? 'disabled' : ''}>← Previous</button><span>Page ${page} of ${tp} (${total} total)</span><button id="${id}Next" class="secondary" ${page >= tp ? 'disabled' : ''}>Next →</button></div>`
    : `<p>${total} record(s).</p>`;
  $('#view').innerHTML = `<div class="card" style="margin-bottom:14px"><h3 style="margin-top:0">Search Leaving / Promoted</h3>
  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end">
  <div style="flex:1;min-width:220px"><label style="margin:0 0 4px">Search (student name / reason / SLC / exam)</label><input id="lvSearch" placeholder="e.g. Ahmed, Lahore, SLC-2026-001, Annual Exam" value="${esc(leavingSearch)}"></div>
  <button id="lvGo">Search</button><button id="lvClear" class="secondary">Clear</button></div>
  <p>${left.length} left + ${promos.length} promotions found</p></div>
  <div class="grid2">
  <div class="card"><h3>Left School (${left.length})</h3><table><tr><th>Student</th><th>Last Class</th><th>Date</th><th>Reason</th><th>SLC</th></tr>${L.rows.map(l=>`<tr><td>${avatar(l.name, true)}${esc(l.name)}${l.roll_no ? ' (Roll ' + esc(l.roll_no) + ')' : ''}</td><td>${esc(l.last_class)}</td><td><span class="nowrap-date">${fmtD(l.leaving_date)}</span></td><td>${esc(l.reason)}</td><td>${esc(l.slc_number)}</td></tr>`).join('')}</table>${pagerHtml('lvL', L.page, L.totalPages, left.length)}</div>
  <div class="card"><h3>Promotions (${promos.length})</h3><table><tr><th>Student</th><th>From → To</th><th>Exam</th><th>%</th></tr>${P.rows.map(p=>`<tr><td>${avatar(p.name, true)}${esc(p.name)}${p.roll_no ? ' (Roll ' + esc(p.roll_no) + ')' : ''}</td><td>${esc(p.from_class)} → ${esc(p.to_class)}</td><td>${esc(p.exam)}</td><td>${p.percentage}%</td></tr>`).join('')}</table>${pagerHtml('lvP', P.page, P.totalPages, promos.length)}</div></div>`;
  const bindPager = (id, get, set) => { const pv = $('#' + id + 'Prev'), nx = $('#' + id + 'Next'); if (pv) pv.onclick = () => { set(get() - 1); renderLeaving(left, promos); }; if (nx) nx.onclick = () => { set(get() + 1); renderLeaving(left, promos); }; };
  bindPager('lvL', () => lvPageLeft, v => { lvPageLeft = v; });
  bindPager('lvP', () => lvPagePromo, v => { lvPagePromo = v; });
  const lvDoSearch = () => { leavingSearch = ($('#lvSearch').value || '').trim(); lvPageLeft = 1; lvPagePromo = 1; loadLeaving(); };
  $('#lvGo').onclick = lvDoSearch;
  $('#lvSearch').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); lvDoSearch(); } };
  $('#lvClear').onclick = () => { leavingSearch = ''; lvPageLeft = 1; lvPagePromo = 1; loadLeaving(); };
  translateDom($('#view'));
}

// ---- Finance (admin only) ----
// Monthly summary + salary/payroll + expenses + donations/other income.
// Teachers and parents never see this tab (it is not in their tab list)
// and every /api/finance/* endpoint is requireAdmin (403 otherwise).
// The month comes from the toolbar Month picker — changing it reloads
// this tab with that month's figures.
const FIN_METHODS = ['Cash', 'Bank', 'JazzCash', 'EasyPaisa'];
const FIN_CATEGORIES = ['Rent', 'Utilities', 'Stationery', 'Maintenance', 'Transport', 'Misc'];
const finCat = (c) => ({ Rent: t('finCatRent'), Utilities: t('finCatUtilities'), Stationery: t('finCatStationery'), Maintenance: t('finCatMaintenance'), Transport: t('finCatTransport'), Misc: t('finCatMisc') })[c] || c;
const finTypeLabel = (ty) => ty === 'donation' ? t('finDonation') : t('finOther');
const finRs = (n) => 'Rs ' + Number(n || 0).toLocaleString();
async function loadFinance() {
  if (me.role !== 'admin') { $('#view').innerHTML = `<div class="card"><h3>${esc(t('tabFinance'))}</h3><p>Only admin can see finance.</p></div>`; return; }
  const month = $('#monthInput').value;
  const [sum, payroll, exp, inc] = await Promise.all([
    api('/api/finance/summary?month=' + month),
    api('/api/finance/payroll?month=' + month),
    api('/api/finance/expenses?month=' + month),
    api('/api/finance/income?month=' + month),
  ]);
  const netColor = sum.net < 0 ? '#b91c1c' : '#166534';
  $('#view').innerHTML = `
  <div class="card"><h3 style="margin-top:0">💼 ${esc(t('tabFinance'))} — ${esc(month)}</h3>
  <p style="font-size:13px;color:var(--muted)">${esc(t('finBreakdown'))}</p>
  <div class="cards" style="margin:10px 0 4px">
    <div class="card"><b>${finRs(sum.income)}</b><span>${esc(t('finIncome'))}</span></div>
    <div class="card"><b>${finRs(sum.expenses)}</b><span>${esc(t('finExpenses'))}</span></div>
    <div class="card"><b style="color:${netColor}">${finRs(sum.net)}</b><span>${esc(t('finNet'))}</span></div>
  </div>
  <div class="progress-row"><span>${esc(t('finFeesCollected'))}</span><div class="bar"><i style="width:${sum.income ? Math.min(100, sum.feesCollected / sum.income * 100) : 0}%"></i></div><b>${finRs(sum.feesCollected)}</b></div>
  <div class="progress-row"><span>${esc(t('finDonations'))}</span><div class="bar"><i style="width:${sum.income ? Math.min(100, sum.donations / sum.income * 100) : 0}%"></i></div><b>${finRs(sum.donations)}</b></div>
  <div class="progress-row"><span>${esc(t('finOtherIncome'))}</span><div class="bar"><i style="width:${sum.income ? Math.min(100, sum.otherIncome / sum.income * 100) : 0}%"></i></div><b>${finRs(sum.otherIncome)}</b></div>
  <div class="progress-row"><span>${esc(t('finSalariesPaid'))} (${sum.salariesPaidCount} ${esc(t('finOf'))} ${sum.salariesTotal})</span><div class="bar"><i style="width:${sum.expenses ? Math.min(100, sum.salariesPaid / sum.expenses * 100) : 0}%"></i></div><b>${finRs(sum.salariesPaid)}</b></div>
  <div class="progress-row"><span>${esc(t('finOtherExpenses'))} (${exp.rows.length})</span><div class="bar"><i style="width:${sum.expenses ? Math.min(100, sum.expensesOther / sum.expenses * 100) : 0}%"></i></div><b>${finRs(sum.expensesOther)}</b></div>
  </div>

  <div class="card"><h3>${esc(t('finPayroll'))} — ${esc(month)}</h3>
  <p style="font-size:13px;color:var(--muted)">${sum.salariesPaidCount} ${esc(t('finOf'))} ${payroll.length} ${esc(t('finStaff'))} • ${esc(t('finSalariesPaid'))}: <b>${finRs(sum.salariesPaid)}</b> (this total must match the summary above — both come from the same paid rows).</p>
  <div style="overflow-x:auto"><table><tr><th>${esc(t('finTeacher'))}</th><th>${esc(t('finDesignation'))}</th><th>${esc(t('finSalary'))}</th><th>${esc(t('finDeduction'))}</th><th>${esc(t('finPayable'))}</th><th>${esc(t('finStatus'))}</th><th>${esc(t('finPaidAmount'))}</th><th>${esc(t('finActions'))}</th></tr>
  ${payroll.map(p => `<tr>
    <td>${avatar(p.name, true)}${esc(p.name)}</td><td>${esc(p.designation || '—')}</td>
    <td><input type="number" min="0" step="500" value="${p.salary}" id="salAmt-${p.teacher_id}" class="fin-num"> <button class="secondary fin-sm" onclick="setFinSalary(${p.teacher_id})">${esc(t('finSetSalary'))}</button>${p.salary <= 0 ? `<br><small style="color:#b91c1c">${esc(t('finNoSalary'))}</small>` : ''}</td>
    <td><input type="number" min="0" step="100" value="${p.deduction}" id="dedAmt-${p.teacher_id}" class="fin-num"> <button class="secondary fin-sm" onclick="setFinDeduction(${p.teacher_id})">${esc(t('finSetDeduction'))}</button></td>
    <td><b>${finRs(p.payable)}</b></td>
    <td>${p.status === 'paid' ? statusPill('Paid') : statusPill('Pending')}</td>
    <td>${p.status === 'paid' ? finRs(p.paid_amount) + '<br><small>' + esc(p.payment_method || '') + (p.paid_date ? ' • <span class="nowrap-date">' + fmtD(p.paid_date) + '</span>' : '') + '</small>' : '—'}</td>
    <td>${p.status === 'paid'
      ? `<button class="secondary" onclick="undoFinPaid(${p.teacher_id})">${esc(t('finUndo'))}</button>`
      : `<select id="payMethod-${p.teacher_id}" class="fin-num">${FIN_METHODS.map(m => `<option>${m}</option>`).join('')}</select> <button onclick="markFinPaid(${p.teacher_id})">${esc(t('finMarkPaid'))}</button>`}</td>
  </tr>`).join('')}</table></div>
  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><button id="expSal" class="secondary">${esc(t('finExportSalaries'))}</button></div></div>

  <div class="card"><h3>${esc(t('finExpensesTitle'))} — ${esc(month)} (${esc(t('finTotal'))}: ${finRs(exp.total)})</h3>
  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px"><button id="addExp">${esc(t('finAddExpense'))}</button><button id="expExp" class="secondary">${esc(t('finExportExpenses'))}</button></div>
  <div style="overflow-x:auto"><table><tr><th>${esc(t('finDate'))}</th><th>${esc(t('finCategory'))}</th><th>${esc(t('finDescription'))}</th><th>${esc(t('finAmount'))}</th><th>${esc(t('finMethod'))}</th><th>${esc(t('finActions'))}</th></tr>
  ${exp.rows.map(e => `<tr><td><span class="nowrap-date">${fmtD(e.date)}</span></td><td>${esc(finCat(e.category))}</td><td>${esc(e.description || '—')}</td><td>${finRs(e.amount)}</td><td>${esc(e.payment_method || '—')}</td><td><button class="secondary" onclick="finExpenseForm(${e.id})">Edit</button> <button class="danger" onclick="deleteFinExpense(${e.id})">Delete</button></td></tr>`).join('') || `<tr><td colspan="6">No expenses this month yet.</td></tr>`}</table></div></div>

  <div class="card"><h3>${esc(t('finIncomeTitle'))} — ${esc(month)} (${esc(t('finTotal'))}: ${finRs(inc.total)} — ${esc(t('finDonations'))} ${finRs(inc.donations)} • ${esc(t('finOtherIncome'))} ${finRs(inc.other)})</h3>
  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px"><button id="addInc">${esc(t('finAddIncome'))}</button><button id="expInc" class="secondary">${esc(t('finExportIncome'))}</button></div>
  <div style="overflow-x:auto"><table><tr><th>${esc(t('finDate'))}</th><th>${esc(t('finType'))}</th><th>${esc(t('finSource'))}</th><th>${esc(t('finAmount'))}</th><th>${esc(t('finNote'))}</th><th>${esc(t('finActions'))}</th></tr>
  ${inc.rows.map(e => `<tr><td><span class="nowrap-date">${fmtD(e.date)}</span></td><td>${esc(finTypeLabel(e.type))}</td><td>${esc(e.source)}</td><td>${finRs(e.amount)}</td><td>${esc(e.note || '—')}</td><td><button class="secondary" onclick="finIncomeForm(${e.id})">Edit</button> <button class="danger" onclick="deleteFinIncome(${e.id})">Delete</button></td></tr>`).join('') || `<tr><td colspan="6">No donations or other income this month yet.</td></tr>`}</table></div></div>`;
  $('#expSal').onclick = () => downloadFile('/api/export/salaries?month=' + month, 'salaries-' + month + '.csv').catch(e => alert(e.message));
  $('#expExp').onclick = () => downloadFile('/api/export/expenses?month=' + month, 'expenses-' + month + '.csv').catch(e => alert(e.message));
  $('#expInc').onclick = () => downloadFile('/api/export/income?month=' + month, 'income-' + month + '.csv').catch(e => alert(e.message));
  $('#addExp').onclick = () => finExpenseForm(null);
  $('#addInc').onclick = () => finIncomeForm(null);
  translateDom($('#view'));
}
// Payroll actions (admin only — the server re-checks the role).
window.setFinSalary = async (tid) => {
  try { await api('/api/finance/payroll/' + tid + '/salary', { method: 'POST', body: JSON.stringify({ month: $('#monthInput').value, salary: +$('#salAmt-' + tid).value || 0 }) }); loadFinance(); }
  catch (e) { alert(e.message); }
};
window.setFinDeduction = async (tid) => {
  try { await api('/api/finance/payroll/' + tid + '/deduction', { method: 'POST', body: JSON.stringify({ month: $('#monthInput').value, deduction: +$('#dedAmt-' + tid).value || 0 }) }); loadFinance(); }
  catch (e) { alert(e.message); }
};
window.markFinPaid = async (tid) => {
  try {
    const r = await api('/api/finance/payroll/' + tid + '/pay', { method: 'POST', body: JSON.stringify({ month: $('#monthInput').value, deduction: +$('#dedAmt-' + tid).value || 0, method: $('#payMethod-' + tid).value }) });
    alert(r.teacher + ' — salary paid: ' + finRs(r.paid_amount) + ' (' + r.method + ').');
    loadFinance();
  } catch (e) { alert(e.message); }
};
window.undoFinPaid = async (tid) => {
  if (!confirm('Undo this salary payment? It will go back to Unpaid.')) return;
  try { await api('/api/finance/payroll/' + tid + '/undo', { method: 'POST', body: JSON.stringify({ month: $('#monthInput').value }) }); loadFinance(); }
  catch (e) { alert(e.message); }
};
// Expense add / edit form (admin only). Category is a dropdown — no free text.
window.finExpenseForm = async (id) => {
  let e = null;
  if (id) { const month = $('#monthInput').value; const d = await api('/api/finance/expenses?month=' + month); e = d.rows.find(x => x.id === id) || null; }
  e = e || {};
  openModal(`<h3>${e.id ? esc(t('finEditExpense')) : esc(t('finAddExpense'))}</h3>
  <label>${esc(t('finDate'))}</label><input id="fe_date" type="date" value="${esc(e.date || $('#todayInput').value)}">
  <label>${esc(t('finCategory'))}</label><select id="fe_cat">${FIN_CATEGORIES.map(c => `<option value="${c}" ${c === e.category ? 'selected' : ''}>${esc(finCat(c))}</option>`).join('')}</select>
  <label>${esc(t('finDescription'))}</label><input id="fe_desc" placeholder="e.g. Electricity bill — November" value="${esc(e.description || '')}">
  <label>${esc(t('finAmount'))}</label><input id="fe_amt" type="number" min="1" value="${e.amount || ''}">
  <label>${esc(t('finMethod'))}</label><select id="fe_method">${FIN_METHODS.map(m => `<option ${m === (e.payment_method || 'Cash') ? 'selected' : ''}>${m}</option>`).join('')}</select>
  <div style="display:flex;gap:8px;margin-top:12px"><button id="fe_save">${esc(t('saveBtn'))}</button><button class="secondary" onclick="closeModal()">${esc(t('cancelBtn'))}</button></div>`);
  $('#fe_save').onclick = async () => {
    try {
      const body = { date: $('#fe_date').value, category: $('#fe_cat').value, description: $('#fe_desc').value.trim(), amount: +$('#fe_amt').value, payment_method: $('#fe_method').value };
      if (e.id) await api('/api/finance/expenses/' + e.id, { method: 'PUT', body: JSON.stringify(body) });
      else await api('/api/finance/expenses', { method: 'POST', body: JSON.stringify(body) });
      closeModal(); loadFinance();
    } catch (err) { alert(err.message); }
  };
};
window.deleteFinExpense = async (id) => {
  if (!confirm('Delete this expense? This cannot be undone.')) return;
  try { await api('/api/finance/expenses/' + id, { method: 'DELETE' }); loadFinance(); }
  catch (e) { alert(e.message); }
};
// Donation / other income add / edit form (admin only).
window.finIncomeForm = async (id) => {
  let e = null;
  if (id) { const month = $('#monthInput').value; const d = await api('/api/finance/income?month=' + month); e = d.rows.find(x => x.id === id) || null; }
  e = e || {};
  openModal(`<h3>${e.id ? esc(t('finEditIncome')) : esc(t('finAddIncome'))}</h3>
  <label>${esc(t('finDate'))}</label><input id="fi_date" type="date" value="${esc(e.date || $('#todayInput').value)}">
  <label>${esc(t('finType'))}</label><select id="fi_type"><option value="donation" ${e.type === 'donation' || !e.type ? 'selected' : ''}>${esc(t('finDonation'))}</option><option value="other" ${e.type === 'other' ? 'selected' : ''}>${esc(t('finOther'))}</option></select>
  <label>${esc(t('finSource'))}</label><input id="fi_source" placeholder="e.g. Chaudhry Muhammad Aslam (parent)" value="${esc(e.source || '')}">
  <label>${esc(t('finAmount'))}</label><input id="fi_amt" type="number" min="1" value="${e.amount || ''}">
  <label>${esc(t('finNote'))}</label><input id="fi_note" placeholder="e.g. Donation for new library books" value="${esc(e.note || '')}">
  <div style="display:flex;gap:8px;margin-top:12px"><button id="fi_save">${esc(t('saveBtn'))}</button><button class="secondary" onclick="closeModal()">${esc(t('cancelBtn'))}</button></div>`);
  $('#fi_save').onclick = async () => {
    try {
      const body = { date: $('#fi_date').value, type: $('#fi_type').value, source: $('#fi_source').value.trim(), amount: +$('#fi_amt').value, note: $('#fi_note').value.trim() };
      if (e.id) await api('/api/finance/income/' + e.id, { method: 'PUT', body: JSON.stringify(body) });
      else await api('/api/finance/income', { method: 'POST', body: JSON.stringify(body) });
      closeModal(); loadFinance();
    } catch (err) { alert(err.message); }
  };
};
window.deleteFinIncome = async (id) => {
  if (!confirm('Delete this income entry? This cannot be undone.')) return;
  try { await api('/api/finance/income/' + id, { method: 'DELETE' }); loadFinance(); }
  catch (e) { alert(e.message); }
};

// ---- Backup & Export (admin only) ----
async function loadBackup() {
  if (me.role !== 'admin') { $('#view').innerHTML = '<div class="card"><h3>Backup & Export</h3><p>Only admin can use backup and export.</p></div>'; return; }
  const month = $('#monthInput').value, date = $('#todayInput').value;
  $('#view').innerHTML = `<div class="card"><h3>Backup &amp; Export — Admin only</h3>
  <div style="background:#fef3c7;border:1px solid #f59e0b;border-radius:10px;padding:12px;margin:10px 0">
    <b>📦 Full Database Backup (this is the backup)</b><br>
    This button downloads the whole database file (.db) — it contains students, attendance, fees, results, teachers, timetable, everything.
    Save this file somewhere safe (Google Drive / your computer). If the server data is damaged or deleted, the data can be restored from this file.
    Downloading a backup once a week is a good habit.
  </div>
  <button id="dlBackup">Download Full Backup (.db)</button>
  <h4>CSV Export (opens in Excel)</h4>
  <p>Urdu/English names are saved safely in CSV files.</p>
  <div style="display:flex;gap:8px;flex-wrap:wrap">
    <button id="expStu2" class="secondary">Export Students CSV</button>
    <button id="expFees2" class="secondary">Export Fees CSV (${month})</button>
    <button id="expRes2" class="secondary">Export Results CSV</button>
    <button id="expAtt2" class="secondary">Export Attendance CSV (${date})</button>
    <button id="expSal2" class="secondary">Export Salaries CSV (${month})</button>
    <button id="expExp2" class="secondary">Export Expenses CSV (${month})</button>
    <button id="expInc2" class="secondary">Export Income CSV (${month})</button>
  </div>
  <p style="font-size:13px;color:#64748b">Fees and Attendance exports use the Month / Date above — set those first, then press Refresh.</p></div>`;
  $('#dlBackup').onclick = () => downloadFile('/api/backup', 'school-backup-' + date + '.db').catch(e => alert(e.message));
  $('#expStu2').onclick = () => downloadFile('/api/export/students', 'students.csv').catch(e => alert(e.message));
  $('#expFees2').onclick = () => downloadFile('/api/export/fees?month=' + month, 'fees-' + month + '.csv').catch(e => alert(e.message));
  $('#expRes2').onclick = () => downloadFile('/api/export/results?exam=Mid Term 2026', 'results.csv').catch(e => alert(e.message));
  $('#expAtt2').onclick = () => downloadFile('/api/export/attendance?date=' + date, 'attendance-' + date + '.csv').catch(e => alert(e.message));
  $('#expSal2').onclick = () => downloadFile('/api/export/salaries?month=' + month, 'salaries-' + month + '.csv').catch(e => alert(e.message));
  $('#expExp2').onclick = () => downloadFile('/api/export/expenses?month=' + month, 'expenses-' + month + '.csv').catch(e => alert(e.message));
  $('#expInc2').onclick = () => downloadFile('/api/export/income?month=' + month, 'income-' + month + '.csv').catch(e => alert(e.message));
  translateDom($('#view'));
}
function openModal(html) { $('#modalBody').innerHTML = html; $('#modal').classList.remove('hidden'); translateDom($('#modalBody')); }
function closeModal() { $('#modal').classList.add('hidden'); }
window.closeModal = closeModal;
$('#modal').onclick = e => { if (e.target.id === 'modal') closeModal(); };
applyStaticLang();
checkLogin();
