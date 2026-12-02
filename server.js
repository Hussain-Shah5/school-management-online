// School Management System — Online (Express + real SQLite file database)
// Node >= 22.5 required for built-in node:sqlite (no native compile step).
//   better-sqlite3 was tried first: it fails to compile in locked-down
//   sandboxes (node-gyp cannot download node headers). node:sqlite IS
//   real SQLite (same .db file format) and needs no build step, so the
//   app runs identically on Railway (Dockerfile pins node:24) and locally.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DATABASE_PATH || path.join(__dirname, 'data', 'school.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

// ---------- schema ----------
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  school_name TEXT NOT NULL DEFAULT 'Demo School',
  role TEXT NOT NULL DEFAULT 'admin',
  teacher_id INTEGER,
  student_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, father_name TEXT DEFAULT '', class_name TEXT NOT NULL,
  section TEXT DEFAULT 'A', roll_no TEXT DEFAULT '', phone TEXT DEFAULT '',
  monthly_fee INTEGER DEFAULT 0, admission_date TEXT DEFAULT '',
  b_form_no TEXT DEFAULT '',
  status TEXT DEFAULT 'active'
);
CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL, date TEXT NOT NULL, status TEXT NOT NULL, class_name TEXT NOT NULL,
  UNIQUE(student_id, date)
);
CREATE TABLE IF NOT EXISTS fees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL, month TEXT NOT NULL, amount INTEGER NOT NULL,
  paid INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
  payment_method TEXT DEFAULT '', payment_date TEXT DEFAULT '',
  UNIQUE(student_id, month)
);
CREATE TABLE IF NOT EXISTS results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL, exam TEXT NOT NULL, subject TEXT NOT NULL,
  marks INTEGER NOT NULL, total_marks INTEGER NOT NULL DEFAULT 100,
  class_name TEXT DEFAULT '',
  UNIQUE(student_id, exam, subject, class_name)
);
CREATE TABLE IF NOT EXISTS teachers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, designation TEXT DEFAULT '', qualification TEXT DEFAULT '',
  salary INTEGER DEFAULT 0, phone TEXT DEFAULT '', subjects TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS teacher_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER NOT NULL, class_name TEXT NOT NULL, subject TEXT NOT NULL,
  UNIQUE(teacher_id, class_name, subject)
);
CREATE TABLE IF NOT EXISTS staff_attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER NOT NULL, date TEXT NOT NULL, status TEXT NOT NULL,
  UNIQUE(teacher_id, date)
);
CREATE TABLE IF NOT EXISTS leaving_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL UNIQUE, leaving_date TEXT NOT NULL,
  reason TEXT DEFAULT '', last_class TEXT NOT NULL, slc_number TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS promotions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL, from_class TEXT NOT NULL, to_class TEXT NOT NULL,
  exam TEXT NOT NULL, percentage REAL NOT NULL, date TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS timetable (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_name TEXT NOT NULL, day TEXT NOT NULL, period INTEGER NOT NULL,
  subject TEXT NOT NULL, teacher_id INTEGER, start_time TEXT NOT NULL, end_time TEXT NOT NULL,
  UNIQUE(class_name, day, period)
);
-- Admin timetable settings: periods per day (4-8, default 6) and the
-- start/end time of each period slot (slot-wide, across the whole week).
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Date-specific substitute assignments: when a teacher is on leave for
-- one date, admin can assign a substitute for that date ONLY — the weekly
-- timetable itself is not changed. UNIQUE(class, date, period).
CREATE TABLE IF NOT EXISTS timetable_overrides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_name TEXT NOT NULL, day TEXT NOT NULL, period INTEGER NOT NULL,
  date TEXT NOT NULL, teacher_id INTEGER, subject TEXT NOT NULL,
  start_time TEXT NOT NULL, end_time TEXT NOT NULL,
  UNIQUE(class_name, date, period)
);
-- Parent notifications (in-system only — no SMS / WhatsApp / external
-- send). One row per (student, type, ref_key): absence = one per
-- student+date, fee = one per student+month, result = one per
-- student+exam, manual = one per send (unique ref_key each time).
-- A parent only ever sees rows for their own child (student_id), enforced
-- in the API — never another child's rows. No phone numbers or wa.me links
-- are stored or sent with a notification.
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  parent_user_id INTEGER,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  ref_key TEXT NOT NULL DEFAULT '',
  related_date TEXT DEFAULT '',
  amount INTEGER,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(student_id, type, ref_key)
);
-- Parent logins, auto-created when a student is added (see
-- ensureParentLoginForStudent): one parent account can be linked to
-- several children (siblings share a parent phone), so the link lives
-- here, not only in users.student_id (which still holds the FIRST child
-- for backward compatibility). A parent only ever sees rows for their
-- own linked children — enforced in the API.
CREATE TABLE IF NOT EXISTS parent_students (
  parent_user_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  PRIMARY KEY(parent_user_id, student_id)
);
-- Finance module (admin only): monthly salary payments, other expenses,
-- donations & other income. Salary payments are one row per
-- (teacher, month): salary_amount is snapshotted from teachers.salary,
-- deduction reduces the payable amount, paid_amount is what was actually
-- paid. Expenses and income are dated rows; their month is the YYYY-MM
-- of the date. The full backup (.db download) includes these tables
-- automatically, like every other table.
CREATE TABLE IF NOT EXISTS salary_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER NOT NULL,
  month TEXT NOT NULL,
  salary_amount INTEGER NOT NULL DEFAULT 0,
  deduction INTEGER NOT NULL DEFAULT 0,
  paid_amount INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unpaid',
  payment_method TEXT DEFAULT '',
  paid_date TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(teacher_id, month)
);
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL,
  payment_method TEXT DEFAULT 'Cash',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS income_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  type TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL,
  note TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
`);

// ---------- helpers ----------
function hashPassword(pw, salt) {
  return crypto.scryptSync(pw, salt, 64).toString('hex');
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const CLASSES = ['Nursery', 'KG', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];
// Class order for sorting (NOT alphabetical: Nursery, KG, 1, 2, ... 10).
// Alphabetical ORDER BY puts Class 10 second (1, 10, 2, 3...), which is
// wrong everywhere classes are listed — students, fees, results,
// dashboard chart, attendance export.
const CLASS_ORDER_SQL = (col) => `CASE ${col} WHEN 'Nursery' THEN 0 WHEN 'KG' THEN 1 ELSE 2+CAST(${col} AS INTEGER) END`;
// "Today" in Pakistan time (the school's timezone). The dashboard date
// used to default to a hardcoded demo date (2026-11-25); it must default
// to today.
const todayPKT = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
const monthPKT = () => todayPKT().slice(0, 7);
const CLASS_COUNTS = { Nursery: 18, KG: 20, '1': 22, '2': 19, '3': 24, '4': 21, '5': 23, '6': 18, '7': 25, '8': 20, '9': 22, '10': 17 };
const CLASS_FEES = { Nursery: 1500, KG: 1500, '1': 1500, '2': 1700, '3': 1800, '4': 2000, '5': 2100, '6': 2300, '7': 2400, '8': 2500, '9': 2500, '10': 2700 };
// Sum check: 18*1500+20*1500+22*1500+19*1700+24*1800+21*2000+23*2100+18*2300+25*2400+20*2500+22*2500+17*2700 = 508100
function subjectsForClass(cls) {
  if (cls === 'Nursery' || cls === 'KG') return ['English', 'Urdu', 'Maths', 'Nazra Quran', 'Drawing', 'Rhymes'];
  if (['1', '2', '3', '4', '5'].includes(cls)) return ['English', 'Urdu', 'Maths', 'Science', 'Islamiat', 'Social Studies'];
  if (['6', '7', '8'].includes(cls)) return ['English', 'Urdu', 'Maths', 'Science', 'Islamiat', 'Computer'];
  return ['English', 'Urdu', 'Maths', 'Physics', 'Chemistry', 'Biology'];
}
function grade(pct) {
  if (pct >= 90) return 'A+'; if (pct >= 80) return 'A'; if (pct >= 70) return 'B';
  if (pct >= 60) return 'C'; if (pct >= 50) return 'D'; return 'F';
}
// Late counts as present EVERYWHERE (admin dashboard Present Today,
// teacher dashboard, parent attendance %, monthly summaries, staff too):
// a student who came late still came, so marking Late must never lower
// the Present figure. Present = Present + Late; Late is still counted
// and shown separately wherever late is tracked.
function isPresentStatus(s) { return s === 'Present' || s === 'Late'; }
function presentCount(attRows) {
  return attRows.reduce((a, r) => a + (isPresentStatus(r.status) ? (r.c || 0) : 0), 0);
}
function lateCount(attRows) {
  const r = attRows.find(a => a.status === 'Late');
  return r ? (r.c || 0) : 0;
}
// Exam names: results are ONLY these three terms — the Add Result form
// offers them as a dropdown (no free text), and old "Mid Term 2026"
// results already use one of them, so nothing old breaks.
const EXAM_OPTIONS = ['1st Term 2026', 'Mid Term 2026', 'Final Term 2026'];

// ---------- parent notifications (in-system only) ----------
// Auto-created when: a student is marked Absent/Late, a fee challan is
// pending/partial, a result is published. A notification is only created
// when a parent account exists for that student (auto ones) — otherwise
// nobody could ever read it. Manual admin notifications are always
// created (the student may get a parent account later). Scoping is by
// student_id: a parent login only ever receives rows for their own child.
function parentUserIdForStudent(studentId) {
  const link = db.prepare('SELECT parent_user_id FROM parent_students WHERE student_id=? ORDER BY parent_user_id LIMIT 1').get(studentId);
  if (link) return link.parent_user_id;
  const u = db.prepare("SELECT id FROM users WHERE role='parent' AND student_id=?").get(studentId);
  return u ? u.id : null;
}
// All children linked to a parent account (siblings included), in
// student-id order. Falls back to users.student_id for accounts created
// before the parent_students table existed.
function parentChildIds(userId) {
  const rows = db.prepare('SELECT student_id FROM parent_students WHERE parent_user_id=? ORDER BY student_id').all(userId);
  if (rows.length) return rows.map(r => r.student_id);
  const u = db.prepare("SELECT student_id FROM users WHERE id=? AND role='parent'").get(userId);
  return u && u.student_id ? [u.student_id] : [];
}
// Child ids for the current session's parent — ALWAYS recomputed from
// the DB, never trusted from the session snapshot. A child unlinked or
// deleted after login must disappear from the parent's view at once:
// a stale session list (e.g. studentIds saved at login) is a leak —
// the parent would keep seeing a child that is no longer theirs.
function linkedChildIds(req) {
  if ((req.session.role || '') !== 'parent') return [];
  return parentChildIds(req.session.userId);
}
// Backfill parent_students from the old single-link column (demo
// parent1-5 and any self-registered parent). Runs on every startup;
// INSERT OR IGNORE makes it a no-op once the links exist.
function ensureParentStudents() {
  try {
    db.prepare("INSERT OR IGNORE INTO parent_students (parent_user_id, student_id) SELECT id, student_id FROM users WHERE role='parent' AND student_id IS NOT NULL").run();
  } catch (e) { console.log('ensureParentStudents skipped: ' + e.message); }
}
// Parent login for one student, if one exists: username + whether the
// password is the known auto one (parent123). Auto-created logins use
// parent123; a self-registered parent chose their own password, which
// the system never shows back.
function parentLoginForStudent(studentId) {
  const pid = parentUserIdForStudent(studentId);
  if (!pid) return null;
  const u = db.prepare('SELECT id, username FROM users WHERE id=?').get(pid);
  if (!u) return null;
  const passwordKnown = /^parent\d+$/.test(u.username) || /^parent-[a-z]/.test(u.username);
  return { userId: u.id, username: u.username, passwordKnown, password: passwordKnown ? 'parent123' : null };
}
const slugPart = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20);
// Auto parent login for a student (called when admin adds a student):
//  1. student already has a parent login -> reuse it (no duplicate);
//  2. same parent phone as another active student who has a parent login
//     -> link this student to THAT parent account (siblings, one login);
//  3. otherwise create a new parent login: username
//     parent-<firstname>-<class>-<roll> (e.g. parent-ali-1-05), password
//     parent123, linked to this student only.
// Returns { created, reused, username, password, passwordKnown }.
function ensureParentLoginForStudent(st) {
  const existing = parentLoginForStudent(st.id);
  if (existing) return { created: false, reused: true, ...existing };
  const phone = String(st.phone || '').trim();
  if (phone) {
    const siblings = db.prepare("SELECT id FROM students WHERE phone=? AND id!=? AND status='active' ORDER BY id").all(phone, st.id);
    for (const sib of siblings) {
      const sibLogin = parentLoginForStudent(sib.id);
      if (sibLogin) {
        db.prepare('INSERT OR IGNORE INTO parent_students (parent_user_id, student_id) VALUES (?,?)').run(sibLogin.userId, st.id);
        return { created: false, reused: true, newlyLinked: true, ...sibLogin };
      }
    }
  }
  const first = slugPart(String(st.name || '').split(' ')[0]) || 'student';
  const cls = slugPart(st.class_name) || 'class';
  const roll = slugPart(st.roll_no);
  let base = 'parent-' + first + '-' + cls + '-' + (roll || st.id);
  let username = base, suffix = 2;
  while (db.prepare('SELECT id FROM users WHERE username=?').get(username)) username = base + '-' + suffix++;
  const uid = createUser(username, 'parent123', 'Demo School', 'parent', null, st.id);
  if (!uid) return { created: false, reused: false, username, password: null, passwordKnown: false };
  db.prepare('INSERT OR IGNORE INTO parent_students (parent_user_id, student_id) VALUES (?,?)').run(uid, st.id);
  return { created: true, reused: false, userId: uid, username, password: 'parent123', passwordKnown: true };
}
function createNotification(studentId, type, title, message, refKey, extra) {
  extra = extra || {};
  const parentId = parentUserIdForStudent(studentId);
  if (extra.onlyIfParent !== false && !parentId) return 0;
  try {
    const r = db.prepare('INSERT OR IGNORE INTO notifications (student_id,parent_user_id,type,title,message,ref_key,related_date,amount,is_read,created_at) VALUES (?,?,?,?,?,?,?,?,0,?)')
      .run(studentId, parentId, type, title, message, refKey, extra.related_date || '', extra.amount != null ? extra.amount : null, new Date().toISOString());
    return r.changes;
  } catch (e) { console.log('createNotification skipped: ' + e.message); return 0; }
}
function clearNotification(studentId, type, refKey) {
  try { db.prepare('DELETE FROM notifications WHERE student_id=? AND type=? AND ref_key=?').run(studentId, type, refKey); } catch (e) { /* best effort */ }
}
function notifyAbsence(studentId, status, date) {
  const s = db.prepare('SELECT name FROM students WHERE id=?').get(studentId);
  if (!s) return 0;
  if (status === 'Absent') return createNotification(studentId, 'absence', 'Absent — ' + s.name, s.name + ' was absent on ' + date + '.', date, { related_date: date });
  if (status === 'Late') return createNotification(studentId, 'absence', 'Late — ' + s.name, s.name + ' was late on ' + date + '.', date, { related_date: date });
  return 0;
}
function notifyFeePending(studentId, month) {
  const f = db.prepare('SELECT f.*, s.name FROM fees f JOIN students s ON s.id=f.student_id WHERE f.student_id=? AND f.month=?').get(studentId, month);
  if (!f || f.status === 'paid') return 0;
  const pending = f.amount - f.paid;
  return createNotification(studentId, 'fee', 'Fee pending — ' + f.name,
    f.name + ' — ' + month + ' fee pending: Rs ' + pending.toLocaleString() + ' (paid Rs ' + f.paid.toLocaleString() + ' of Rs ' + f.amount.toLocaleString() + ').',
    month, { related_date: month + '-01', amount: pending });
}
function notifyResultPublished(studentId, exam) {
  const s = db.prepare('SELECT name FROM students WHERE id=?').get(studentId);
  if (!s) return 0;
  const row = db.prepare('SELECT COALESCE(SUM(marks),0) m, COALESCE(SUM(total_marks),0) t FROM results WHERE student_id=? AND exam=?').get(studentId, exam);
  const pct = row.t ? Math.round(row.m / row.t * 1000) / 10 : 0;
  return createNotification(studentId, 'result', 'Result published — ' + s.name,
    s.name + ' — ' + exam + ' result published: ' + pct + '% (Grade ' + grade(pct) + ').',
    exam, { related_date: new Date().toISOString().slice(0, 10) });
}
// ---------- repeated-late rule (status count only — NO time field) ----------
// "Time nhi likhna attendance ka": there is NO arrival-time / late-minutes
// input anywhere. Late is just a status (Present / Absent / Late / Leave).
// The 30-minute rule is guidance for the teacher only: if a student
// arrives 30+ minutes after Period 1 starts (08:00, i.e. 08:30 or later),
// the teacher marks Late — the system never asks for or computes a time.
// Counting is purely by Late status: in one month, the 4th Late (more
// than 3) notifies the parent, and EVERY Late after that in the same
// month notifies again — not just the first time.
function countLatesThisMonth(studentId, month) {
  const r = db.prepare("SELECT COUNT(*) c FROM attendance WHERE student_id=? AND substr(date,1,7)=? AND status='Late'").get(studentId, month);
  return r ? r.c : 0;
}
function notifyRepeatedLate(studentId, date) {
  const month = String(date).slice(0, 7);
  const count = countLatesThisMonth(studentId, month);
  if (count < 4) return 0; // 1st-3rd late: no notification yet
  const s = db.prepare('SELECT name FROM students WHERE id=?').get(studentId);
  if (!s) return 0;
  // ref_key = month + ':' + date, so each late day notifies once, and
  // re-marking the same day does not duplicate it.
  return createNotification(studentId, 'late', 'Bar bar late — ' + s.name,
    s.name + ' has been late ' + count + ' times in ' + month + ' (more than 3 days late this month). Please ensure on-time arrival.',
    month + ':' + date, { related_date: date, amount: count });
}
// Seed a few example notifications for the demo parents (parent1-5),
// built ONLY from real seeded data: a pending/partial Nov 2026 fee and
// the published Mid Term 2026 result. (No absence seed: all five demo
// children were Present on both seeded attendance days, 24-25 Nov 2026,
// so there is no real absence to seed — marking one absent creates it.)
// Idempotent: INSERT OR IGNORE on (student_id, type, ref_key).
function seedNotifications() {
  try {
    let made = 0;
    const parents = db.prepare("SELECT id, student_id FROM users WHERE role='parent' AND student_id IS NOT NULL").all();
    for (const p of parents) {
      made += notifyFeePending(p.student_id, '2026-11');
      const hasResult = db.prepare("SELECT 1 FROM results WHERE student_id=? AND exam='Mid Term 2026' LIMIT 1").get(p.student_id);
      if (hasResult) made += notifyResultPublished(p.student_id, 'Mid Term 2026');
    }
    if (made) console.log('seedNotifications: created ' + made + ' demo parent notification(s)');
    return made;
  } catch (e) { console.log('seedNotifications skipped: ' + e.message); return 0; }
}

// ---------- finance: constants + demo seed ----------
// Expense categories: dropdown only in the UI (no free text), so reports
// always group cleanly. Payment methods match the fees module exactly.
const EXPENSE_CATEGORIES = ['Rent', 'Utilities', 'Stationery', 'Maintenance', 'Transport', 'Misc'];
const FINANCE_METHODS = ['Cash', 'Bank', 'JazzCash', 'EasyPaisa'];
const INCOME_TYPES = ['donation', 'other'];
// Finance demo seed (Nov + a little Oct 2026): salaries for the 14
// teachers (their existing salary values; ~half paid in Nov, all paid in
// Oct), realistic expenses and donations. Runs once per database — a
// settings flag makes it idempotent across restarts, and deleting a
// seeded row does NOT bring it back. Never touches students, teachers,
// fees or results (only reads teachers.salary).
function seedFinance() {
  try {
    if (getSetting('finance_seeded_v1') === '1') return;
    const teachers = db.prepare('SELECT id, salary FROM teachers ORDER BY id').all();
    if (!teachers.length) return;
    const now = new Date().toISOString();
    const addPay = db.prepare(`INSERT OR IGNORE INTO salary_payments (teacher_id,month,salary_amount,deduction,paid_amount,status,payment_method,paid_date,created_at) VALUES (?,?,?,?,?,?,?,?,?)`);
    // Oct 2026: all 14 paid in full on 2026-10-10.
    for (const t of teachers) addPay.run(t.id, '2026-10', t.salary || 0, 0, t.salary || 0, 'paid', 'Bank', '2026-10-10', now);
    // Nov 2026: first 7 (by id) paid in full on 2026-11-10, rest unpaid.
    teachers.forEach((t, i) => {
      const paid = i < 7;
      addPay.run(t.id, '2026-11', t.salary || 0, 0, paid ? (t.salary || 0) : 0, paid ? 'paid' : 'unpaid', paid ? (i % 2 ? 'JazzCash' : 'Cash') : '', paid ? '2026-11-10' : '', now);
    });
    const addExp = db.prepare('INSERT INTO expenses (date,category,description,amount,payment_method,created_at) VALUES (?,?,?,?,?,?)');
    const novExp = [
      ['2026-11-01', 'Rent', 'School building rent — November', 45000, 'Bank'],
      ['2026-11-05', 'Utilities', 'Electricity bill — November', 18500, 'JazzCash'],
      ['2026-11-08', 'Stationery', 'Notebooks, pens and exam papers', 6200, 'Cash'],
      ['2026-11-15', 'Maintenance', 'Classroom fans repair + whiteboard', 9500, 'Cash'],
      ['2026-11-20', 'Transport', 'School van fuel — November', 8000, 'Cash'],
    ];
    for (const e of novExp) addExp.run(...e, now);
    addExp.run('2026-10-01', 'Rent', 'School building rent — October', 45000, 'Bank', now);
    addExp.run('2026-10-06', 'Utilities', 'Electricity bill — October', 16200, 'JazzCash', now);
    const addInc = db.prepare('INSERT INTO income_entries (date,type,source,amount,note,created_at) VALUES (?,?,?,?,?,?)');
    addInc.run('2026-11-12', 'donation', 'Chaudhry Muhammad Aslam (parent)', 25000, 'Donation for new library books', now);
    addInc.run('2026-11-20', 'donation', 'Anonymous well-wisher', 10000, 'Donation for classroom fans', now);
    addInc.run('2026-10-15', 'donation', 'Malik Abdul Rehman (parent)', 15000, 'Donation for school function', now);
    db.prepare("INSERT INTO settings (key,value) VALUES ('finance_seeded_v1','1') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
    console.log('seedFinance: seeded Nov 2026 salaries (7/14 paid), expenses and donations');
  } catch (e) { console.log('seedFinance skipped: ' + e.message); }
}
// Monthly finance summary — the single source of truth for the Finance
// tab AND the payroll total: salariesPaid here is SUM(paid_amount) over
// paid rows, exactly what the payroll table adds up to. Fees collected
// comes from the same fees table the Fees tab uses, so the two can never
// disagree.
function financeSummary(month) {
  const fees = db.prepare('SELECT COALESCE(SUM(amount),0) total, COALESCE(SUM(paid),0) collected FROM fees WHERE month=?').get(month);
  const inc = db.prepare("SELECT COALESCE(SUM(CASE WHEN type='donation' THEN amount ELSE 0 END),0) donations, COALESCE(SUM(CASE WHEN type='other' THEN amount ELSE 0 END),0) otherIncome FROM income_entries WHERE substr(date,1,7)=?").get(month);
  const sal = db.prepare("SELECT COALESCE(SUM(paid_amount),0) paid, COUNT(*) total, COALESCE(SUM(CASE WHEN status='paid' THEN 1 ELSE 0 END),0) paidCount FROM salary_payments WHERE month=?").get(month);
  const exp = db.prepare('SELECT COALESCE(SUM(amount),0) total, COUNT(*) n FROM expenses WHERE substr(date,1,7)=?').get(month);
  const income = fees.collected + inc.donations + inc.otherIncome;
  const expenses = sal.paid + exp.total;
  return {
    month, feesCollected: fees.collected, feesTotal: fees.total,
    donations: inc.donations, otherIncome: inc.otherIncome, income,
    salariesPaid: sal.paid, salariesPaidCount: sal.paidCount, salariesTotal: sal.total,
    expensesOther: exp.total, expensesCount: exp.n, expenses, net: income - expenses,
  };
}

// ---------- one teacher = one subject ----------
// A teacher teaches exactly ONE subject, in every class: their primary
// subject = the first entry in teachers.subjects (seeded teachers have
// exactly one, e.g. Ahmed Raza only Maths, Fatima Zahra only English).
// FAULT FIXED (2026-11-26): the old seed loop gave a teacher an assignment
// in a DIFFERENT subject whenever a class did not offer their own — e.g.
// Bilal Hussain (Chemistry) got English/Islamiat/Maths/Social Studies/Urdu
// and zero Chemistry, Hira Shah (Social Studies) got zero Social Studies —
// so the timetable showed one teacher teaching 4-5 different subjects.
// The builder then reused those polluted assignments via its bySubject
// fallback. Rules now enforced everywhere (seed, startup cleanup,
// builder, regenerate, single period edit, assignment add/edit):
//   * An assignment only counts if its subject IS the teacher's primary
//     subject; anything else is deleted on startup and refused on add.
//   * The builder only ever assigns a teacher to a slot of their own
//     subject. A teacher of the same subject assigned to another class
//     MAY cover this class (same subject, different class — that is fine).
//   * If no teacher of that subject is free, the period is left Free —
//     never assign a teacher of another subject to fill the gap.
function primarySubjectOf(teacherRow) {
  if (!teacherRow || !teacherRow.subjects) return null;
  const first = String(teacherRow.subjects).split(',')[0].trim();
  return first || null;
}
function teacherPrimaryMap() {
  return new Map(db.prepare('SELECT id, subjects FROM teachers').all().map(t => [t.id, primarySubjectOf(t)]));
}
// ---------- one teacher per class+subject ----------
// FAULT FIXED (2026-11-26): a class+subject was assigned to TWO teachers
// at once — e.g. Class 1 Maths to both Ahmed Raza and Amna Tariq (and
// Classes 2, 3, KG the same), because the seed spread every Maths teacher
// over the same classes and nothing stopped a second assignment. Rule:
// one class+subject = ONE teacher, everywhere (seed, startup cleanup,
// assignment add/edit, timetable builder, single period edit). A date-only
// substitute is NOT a permanent assignment and is still allowed even
// though the class+subject has a permanent holder (see /api/timetable/substitute).
function assignmentHolder(className, subject, excludeTeacherId) {
  const row = excludeTeacherId
    ? db.prepare('SELECT ta.teacher_id, t.name FROM teacher_assignments ta JOIN teachers t ON t.id=ta.teacher_id WHERE ta.class_name=? AND ta.subject=? AND ta.teacher_id<>?').get(className, subject, excludeTeacherId)
    : db.prepare('SELECT ta.teacher_id, t.name FROM teacher_assignments ta JOIN teachers t ON t.id=ta.teacher_id WHERE ta.class_name=? AND ta.subject=?').get(className, subject);
  return row || null;
}
function holderConflictError(className, subject, excludeTeacherId) {
  const h = assignmentHolder(className, subject, excludeTeacherId);
  return h ? ('Class ' + className + ' ka ' + subject + ' pehle se ' + h.name + ' ko assign hai — ek class ka ek subject sirf ek teacher ko assign ho sakta hai.') : null;
}
// Remove duplicate class+subject assignments from an existing database:
// keep the lowest teacher id as holder, and give each removed teacher a
// replacement assignment in the first still-unheld eligible class for that
// subject (so nobody loses assignments and coverage is kept — e.g. Amna
// Tariq loses Class 1/2/3/KG Maths but gains Classes 5/6/7/8). Then add a
// UNIQUE(class_name, subject) index so the database itself refuses any
// future duplicate. Idempotent; returns rows removed.
function dedupeClassSubjectAssignments() {
  try {
    let removed = 0, reassigned = 0;
    const groups = db.prepare('SELECT class_name, subject, GROUP_CONCAT(teacher_id) tids, COUNT(*) c FROM teacher_assignments GROUP BY class_name, subject HAVING c>1').all();
    groups.sort((a, b) => CLASSES.indexOf(a.class_name) - CLASSES.indexOf(b.class_name) || String(a.subject).localeCompare(String(b.subject)));
    const del = db.prepare('DELETE FROM teacher_assignments WHERE teacher_id=? AND class_name=? AND subject=?');
    const add = db.prepare('INSERT OR IGNORE INTO teacher_assignments (teacher_id,class_name,subject) VALUES (?,?,?)');
    for (const g of groups) {
      const ids = String(g.tids).split(',').map(Number).sort((a, b) => a - b);
      for (const tid of ids.slice(1)) {
        del.run(tid, g.class_name, g.subject); removed++;
        const eligible = CLASSES.filter(c => subjectsForClass(c).includes(g.subject));
        const target = eligible.find(c => !assignmentHolder(c, g.subject, null));
        if (target) { const r = add.run(tid, target, g.subject); if (r.changes) reassigned++; }
      }
    }
    if (removed) console.log('dedupeClassSubjectAssignments: removed ' + removed + ' duplicate assignment(s), reassigned ' + reassigned + ' to unheld classes');
    try { db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_assign_class_subject ON teacher_assignments(class_name, subject)'); }
    catch (e) { console.log('unique assignment index skipped: ' + e.message); }
    return removed;
  } catch (e) { console.log('dedupeClassSubjectAssignments skipped: ' + e.message); return 0; }
}
// Delete assignments whose subject is not the teacher's own subject, and
// normalise teachers.subjects to that single subject. Fixes databases
// seeded by the old loop (33 of the 70 seeded assignments are in a subject
// the teacher does not teach). Then REPAIR what the old loop never gave:
// a teacher left with no assignment in their own subject at all (e.g.
// Bilal Hussain had zero Chemistry, Hira Shah zero Social Studies, Sana
// Malik zero Biology) gets assignments in classes that teach their subject,
// up to 5, spread evenly — otherwise their subject could never be taught.
// Idempotent; returns rows deleted.
function cleanTeacherAssignments() {
  try {
    const primary = teacherPrimaryMap();
    let deleted = 0, normalised = 0, repaired = 0;
    for (const a of db.prepare('SELECT teacher_id, class_name, subject FROM teacher_assignments').all()) {
      const p = primary.get(a.teacher_id);
      if (p && a.subject !== p) { db.prepare('DELETE FROM teacher_assignments WHERE teacher_id=? AND class_name=? AND subject=?').run(a.teacher_id, a.class_name, a.subject); deleted++; }
    }
    for (const t of db.prepare('SELECT id, subjects FROM teachers').all()) {
      const p = primarySubjectOf(t);
      if (p && String(t.subjects).trim() !== p) { db.prepare('UPDATE teachers SET subjects=? WHERE id=?').run(p, t.id); normalised++; }
    }
    const addAssign = db.prepare('INSERT OR IGNORE INTO teacher_assignments (teacher_id,class_name,subject) VALUES (?,?,?)');
    for (const t of db.prepare('SELECT id, subjects FROM teachers').all()) {
      const p = primarySubjectOf(t);
      if (!p) continue;
      const eligible = CLASSES.filter(c => subjectsForClass(c).includes(p));
      const target = Math.min(5, eligible.length);
      let have = db.prepare('SELECT COUNT(*) c FROM teacher_assignments WHERE teacher_id=? AND subject=?').get(t.id, p).c;
      if (have >= target) continue;
      // Spread picks first, then any remaining eligible class, until target.
      // One teacher per class+subject: never repair into a class+subject
      // already held by another teacher.
      for (let i = 0; i < target && have < target; i++) {
        const cls = eligible[Math.floor(i * eligible.length / target)];
        if (assignmentHolder(cls, p, t.id)) continue;
        const r = addAssign.run(t.id, cls, p);
        if (r.changes) { repaired++; have++; }
      }
      for (const cls of eligible) {
        if (have >= target) break;
        if (assignmentHolder(cls, p, t.id)) continue;
        const r = addAssign.run(t.id, cls, p);
        if (r.changes) { repaired++; have++; }
      }
    }
    if (deleted || normalised || repaired) console.log('cleanTeacherAssignments: deleted ' + deleted + ' wrong-subject assignment(s), normalised ' + normalised + ' teacher subject(s), repaired ' + repaired + ' missing own-subject assignment(s)');
    return deleted;
  } catch (e) { console.log('cleanTeacherAssignments skipped: ' + e.message); return 0; }
}

// ---------- timetable settings: periods per day + slot times ----------
// Admin-only, stored server-side in the settings table so they survive
// restart / redeploy. periods_per_day 4-8 (default 6). period_times is a
// JSON array of [start, end] pairs for slots 1-8; a slot's time applies to
// that period number across the whole week (all classes, all days).
// Break is after Period 3 whenever periods_per_day >= 4.
const DEFAULT_PERIOD_TIMES = [['08:00', '08:45'], ['08:45', '09:30'], ['09:30', '10:15'], ['10:45', '11:30'], ['11:30', '12:15'], ['12:15', '13:00'], ['13:00', '13:45'], ['13:45', '14:30']];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
function ensureSettings() {
  db.prepare("INSERT OR IGNORE INTO settings (key,value) VALUES ('periods_per_day','6'),('period_times',?)").run(JSON.stringify(DEFAULT_PERIOD_TIMES));
}
function getSetting(key) { const r = db.prepare('SELECT value FROM settings WHERE key=?').get(key); return r ? r.value : null; }
function getPeriodsPerDay() {
  const n = Number(getSetting('periods_per_day'));
  return Number.isFinite(n) && n >= 4 && n <= 8 ? Math.floor(n) : 6;
}
function getPeriodTimes() {
  try {
    const t = JSON.parse(getSetting('period_times') || 'null');
    if (Array.isArray(t) && t.length >= 8 && t.every(x => Array.isArray(x) && TIME_RE.test(x[0]) && TIME_RE.test(x[1]) && x[0] < x[1])) return t;
  } catch (e) { /* fall through to default */ }
  return DEFAULT_PERIOD_TIMES.map(x => [...x]);
}
function periodTimeFor(p) { return getPeriodTimes()[p - 1] || DEFAULT_PERIOD_TIMES[p - 1]; }
function getTimetableSettings() {
  const ppd = getPeriodsPerDay();
  return { periodsPerDay: ppd, periodTimes: getPeriodTimes().slice(0, ppd).map((t, i) => ({ period: i + 1, start: t[0], end: t[1] })), breakAfter: ppd >= 4 ? 3 : 0 };
}
// Change one slot's time across the whole week (settings + every row of
// that period number). Used by the click-to-edit panel and the settings
// editor — a period's time is a slot property, not a per-cell property.
function updateSlotTime(period, start, end) {
  const times = getPeriodTimes();
  times[period - 1] = [start, end];
  db.prepare("INSERT INTO settings (key,value) VALUES ('period_times',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(times));
  db.prepare('UPDATE timetable SET start_time=?, end_time=? WHERE period=?').run(start, end, period);
}
// Apply new settings: store them, drop rows above the new period count,
// refresh every remaining row's times to the slot times, and insert any
// missing rows (new periods) as Free. Subjects/teachers of kept rows are
// never touched.
function setTimetableSettings(periodsPerDay, periodTimes) {
  const ppd = Math.max(4, Math.min(8, Math.floor(periodsPerDay) || 6));
  const times = getPeriodTimes();
  if (Array.isArray(periodTimes)) periodTimes.forEach((t, i) => { if (i < 8 && Array.isArray(t) && TIME_RE.test(t[0]) && TIME_RE.test(t[1]) && t[0] < t[1]) times[i] = [t[0], t[1]]; });
  db.prepare("INSERT INTO settings (key,value) VALUES ('periods_per_day',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(ppd));
  db.prepare("INSERT INTO settings (key,value) VALUES ('period_times',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(times));
  db.prepare('DELETE FROM timetable WHERE period>?').run(ppd);
  for (let p = 1; p <= ppd; p++) db.prepare('UPDATE timetable SET start_time=?, end_time=? WHERE period=?').run(times[p - 1][0], times[p - 1][1], p);
  const addFree = db.prepare('INSERT OR IGNORE INTO timetable (class_name,day,period,subject,teacher_id,start_time,end_time) VALUES (?,?,?,?,NULL,?,?)');
  for (const cls of CLASSES) for (const day of TT_DAYS) for (let p = 1; p <= ppd; p++) addFree.run(cls, day, p, 'Free', times[p - 1][0], times[p - 1][1]);
  return { periodsPerDay: ppd, filled: db.prepare("SELECT COUNT(*) c FROM timetable WHERE subject<>'Free'").get().c, free: db.prepare("SELECT COUNT(*) c FROM timetable WHERE subject='Free'").get().c, total: db.prepare('SELECT COUNT(*) c FROM timetable').get().c };
}
// Keep the stored timetable matching the settings (row count + slot
// times) without touching subjects/teachers. Runs on startup so an old
// database (6 periods) follows a settings change made before a restart.
function syncTimetableShape() {
  try {
    const ppd = getPeriodsPerDay();
    const times = getPeriodTimes();
    db.prepare('DELETE FROM timetable WHERE period>?').run(ppd);
    for (let p = 1; p <= ppd; p++) db.prepare('UPDATE timetable SET start_time=?, end_time=? WHERE period=?').run(times[p - 1][0], times[p - 1][1], p);
    let added = 0;
    for (const cls of CLASSES) for (const day of TT_DAYS) for (let p = 1; p <= ppd; p++) {
      const r = db.prepare('INSERT OR IGNORE INTO timetable (class_name,day,period,subject,teacher_id,start_time,end_time) VALUES (?,?,?,?,NULL,?,?)').run(cls, day, p, 'Free', times[p - 1][0], times[p - 1][1]);
      if (r.changes) added++;
    }
    if (added) console.log('syncTimetableShape: added ' + added + ' missing Free period row(s) for periods_per_day=' + ppd);
  } catch (e) { console.log('syncTimetableShape skipped: ' + e.message); }
}

// ---------- conflict-free timetable builder ----------
// FAULT FIXED: the old builder gave every class the SAME subject in the
// same Day+Period slot (identical rotation for all classes) and picked the
// first teacher for that subject — so e.g. Fatima Zahra (the only English
// teacher) was booked in 10 classes at 08:00 on the same day, and Bilal
// Hussain had 78 periods/week. A teacher is one person: they can teach at
// most ONE class in a given Day+Period slot.
// Rules now enforced everywhere (seed, regenerate, startup fix, single
// period edit): a teacher is booked at most once per Day+Period.
//   * Subjects are STAGGERED by class (offset = class index + day), so
//     different classes need different subjects in the same slot.
//   * Classes are tried in a rotating order per slot, so no class always
//     gets first pick.
//   * For each slot, ONLY the teacher assigned to that class+subject may
//     teach it (one teacher per class+subject — a second teacher of the
//     same subject may NOT cover the class, even if free); if that teacher
//     is booked elsewhere in the same slot, the period is left Free
//     (teacher_id NULL, subject 'Free') with a clear note — never
//     double-booked. Free is honest: e.g. only one English teacher exists
//     (36 slots/week) but English is needed in 72 slots/week, so some
//     English periods must be Free until the school hires another English
//     teacher.
const TT_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// Slot times come from settings (see getPeriodTimes() above) — TT_TIMES
// is only the default for a fresh database.
const TT_TIMES = DEFAULT_PERIOD_TIMES;
function buildTimetableRows() {
  const primary = teacherPrimaryMap();
  // Only assignments in the teacher's OWN subject count — a polluted
  // assignment (teacher listed for a subject they do not teach) is ignored.
  const assignRows = db.prepare('SELECT teacher_id, class_name, subject FROM teacher_assignments').all()
    .filter(a => primary.get(a.teacher_id) && a.subject === primary.get(a.teacher_id));
  // One teacher per class+subject: the map holds at most one teacher per
  // key (dedupeClassSubjectAssignments guarantees it). No bySubject
  // fallback — a second teacher of the same subject must NOT cover a
  // class they are not assigned to.
  const byClassSubject = new Map();
  for (const a of assignRows) {
    const k = a.class_name + '|' + a.subject;
    if (!byClassSubject.has(k)) byClassSubject.set(k, []);
    byClassSubject.get(k).push(a.teacher_id);
  }
  const rows = []; let filled = 0, free = 0;
  const ppd = getPeriodsPerDay();
  TT_DAYS.forEach((day, di) => {
    for (let p = 1; p <= ppd; p++) {
      const slotBooked = new Set();
      // Rotate class order per slot so no class always gets first pick.
      const order = CLASSES.map((c, i) => CLASSES[(i + di * 6 + p) % CLASSES.length]);
      for (const cls of order) {
        const clsIdx = CLASSES.indexOf(cls);
        const subs = subjectsForClass(cls);
        const subj = subs[(clsIdx + di + p - 1) % subs.length];
        // Only the assigned teacher for this class+subject — never a
        // second teacher of the same subject.
        const candidates = [...(byClassSubject.get(cls + '|' + subj) || [])];
        const teacherId = candidates.find(id => !slotBooked.has(id)) || null;
        const tm = periodTimeFor(p);
        if (teacherId) { slotBooked.add(teacherId); filled++; rows.push({ class_name: cls, day, period: p, subject: subj, teacher_id: teacherId, start_time: tm[0], end_time: tm[1] }); }
        else { free++; rows.push({ class_name: cls, day, period: p, subject: 'Free', teacher_id: null, start_time: tm[0], end_time: tm[1] }); }
      }
    }
  });
  return { rows, filled, free };
}
function insertTimetableRows(rows) {
  const addTT = db.prepare('INSERT INTO timetable (class_name,day,period,subject,teacher_id,start_time,end_time) VALUES (?,?,?,?,?,?,?)');
  for (const r of rows) addTT.run(r.class_name, r.day, r.period, r.subject, r.teacher_id, r.start_time, r.end_time);
}
function countTimetableConflicts() {
  const row = db.prepare(`SELECT COALESCE(SUM(c-1),0) e FROM (SELECT COUNT(*) c FROM timetable WHERE teacher_id IS NOT NULL GROUP BY day,period,teacher_id HAVING c>1)`).get();
  return row ? row.e : 0;
}
// Rows where a teacher is timetabled for a subject that is not their own.
function countTimetableSubjectFaults() {
  const primary = teacherPrimaryMap();
  let bad = 0;
  for (const r of db.prepare('SELECT teacher_id, subject FROM timetable WHERE teacher_id IS NOT NULL').all()) {
    if (r.subject !== primary.get(r.teacher_id)) bad++;
  }
  return bad;
}
// Rows where the timetabled teacher is NOT the assigned holder of that
// class+subject (e.g. built by the old bySubject fallback, which let a
// second same-subject teacher cover a class) — those rows must be rebuilt.
function countTimetableNonHolderRows() {
  let bad = 0;
  for (const r of db.prepare('SELECT teacher_id, class_name, subject FROM timetable WHERE teacher_id IS NOT NULL').all()) {
    const h = assignmentHolder(r.class_name, r.subject, null);
    if (!h || h.teacher_id !== r.teacher_id) bad++;
  }
  return bad;
}
// Fix an existing timetable that double-books teachers, shows a teacher
// teaching a subject that is not theirs, or is taught by a teacher who is
// not the class+subject holder: rebuild the whole timetable conflict-free,
// subject-consistent AND holder-consistent. Patching duplicates one by one
// would leave ~300 Free periods (the old rotation booked the same teacher
// in up to 10 classes per slot). Idempotent: no-op when the timetable is
// already conflict-free, subject-consistent and holder-consistent.
function fixTimetableConflicts() {
  try {
    const extra = countTimetableConflicts();
    const badSubject = countTimetableSubjectFaults();
    const nonHolder = countTimetableNonHolderRows();
    const expected = CLASSES.length * TT_DAYS.length * getPeriodsPerDay();
    const shapeBad = db.prepare('SELECT COUNT(*) c FROM timetable').get().c !== expected;
    if (!extra && !badSubject && !nonHolder && !shapeBad) return 0;
    if (shapeBad && !extra && !badSubject && !nonHolder) { syncTimetableShape(); return 0; }
    console.log('fixTimetableConflicts: ' + extra + ' double-booked row(s), ' + badSubject + ' wrong-subject row(s), ' + nonHolder + ' non-holder row(s) found — rebuilding timetable');
    db.prepare('DELETE FROM timetable').run();
    const { rows, filled, free } = buildTimetableRows();
    insertTimetableRows(rows);
    console.log('fixTimetableConflicts: rebuilt — filled=' + filled + ' free=' + free + ' conflicts=0 subjectFaults=0 nonHolder=0');
    return extra + badSubject + nonHolder;
  } catch (e) { console.log('fixTimetableConflicts skipped: ' + e.message); return 0; }
}

// ---------- roles, CSV, backup helpers ----------
// Existing databases (already deployed on Railway) have a users table
// without role/teacher_id/student_id — add the columns on startup.
function ensureUserColumns() {
  const cols = db.prepare("PRAGMA table_info(users)").all().map(c => c.name);
  if (!cols.includes('role')) db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'admin'");
  if (!cols.includes('teacher_id')) db.exec('ALTER TABLE users ADD COLUMN teacher_id INTEGER');
  if (!cols.includes('student_id')) db.exec('ALTER TABLE users ADD COLUMN student_id INTEGER');
  // UI language choice per user (en / ur) — UI preference only, never
  // school data. The frontend also keeps it in localStorage so the login
  // page can show the right language before login.
  if (!cols.includes('language')) db.exec("ALTER TABLE users ADD COLUMN language TEXT NOT NULL DEFAULT 'en'");
}
// New teacher-profile fields (full-info form): father_name, cnic, dob,
// email, address, experience, joining_date. Older databases (already
// deployed on Railway) do not have these columns — add them on startup
// so the 14 seeded teachers keep working with the new fields empty.
function ensureTeacherColumns() {
  const cols = db.prepare("PRAGMA table_info(teachers)").all().map(c => c.name);
  const add = [
    ['father_name', "ALTER TABLE teachers ADD COLUMN father_name TEXT DEFAULT ''"],
    ['cnic', "ALTER TABLE teachers ADD COLUMN cnic TEXT DEFAULT ''"],
    ['dob', "ALTER TABLE teachers ADD COLUMN dob TEXT DEFAULT ''"],
    ['email', "ALTER TABLE teachers ADD COLUMN email TEXT DEFAULT ''"],
    ['address', "ALTER TABLE teachers ADD COLUMN address TEXT DEFAULT ''"],
    ['experience', "ALTER TABLE teachers ADD COLUMN experience TEXT DEFAULT ''"],
    ['joining_date', "ALTER TABLE teachers ADD COLUMN joining_date TEXT DEFAULT ''"],
  ];
  for (const [col, sql] of add) if (!cols.includes(col)) db.exec(sql);
}
// Results now record the class they belong to, so a student's profile can
// show previous-class results separately from the current class. Older
// databases have no class_name column on results — add it on startup and
// backfill existing rows with the student's current class (Mid Term 2026
// was taken in the current class). Promotion records already carry the
// previous class + exam + percentage, and are shown alongside.
function ensureResultsClassColumn() {
  const cols = db.prepare("PRAGMA table_info(results)").all().map(c => c.name);
  if (!cols.includes('class_name')) db.exec("ALTER TABLE results ADD COLUMN class_name TEXT DEFAULT ''");
  db.prepare("UPDATE results SET class_name=(SELECT class_name FROM students WHERE students.id=results.student_id) WHERE class_name IS NULL OR class_name=''").run();
  // Old databases have UNIQUE(student_id, exam, subject) — without the
  // class, adding the same exam+subject for a previous class would
  // overwrite the current-class result. Rebuild the table once so the
  // unique key becomes (student_id, exam, subject, class_name).
  const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='results'").get() || {}).sql || '';
  if (/UNIQUE\(student_id,\s*exam,\s*subject\)/.test(sql)) {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE results_new (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, exam TEXT NOT NULL, subject TEXT NOT NULL, marks INTEGER NOT NULL, total_marks INTEGER NOT NULL DEFAULT 100, class_name TEXT DEFAULT '', UNIQUE(student_id, exam, subject, class_name));
      INSERT INTO results_new (id, student_id, exam, subject, marks, total_marks, class_name) SELECT id, student_id, exam, subject, marks, total_marks, class_name FROM results;
      DROP TABLE results;
      ALTER TABLE results_new RENAME TO results;
      COMMIT;`);
  }
}
// B-Form (Birth Form) number per student, e.g. 35202-1234567-1. Older
// databases have no b_form_no column — add it on startup. Demo/seeding
// note: seeded demo students get deterministic demo B-Form numbers
// (35202-1000000+id-1) so the field, search and profile can be shown;
// a real school must replace them with the child's real B-Form via Edit.
function ensureStudentBFormColumn() {
  const cols = db.prepare("PRAGMA table_info(students)").all().map(c => c.name);
  if (!cols.includes('b_form_no')) db.exec("ALTER TABLE students ADD COLUMN b_form_no TEXT DEFAULT ''");
  const rows = db.prepare("SELECT id FROM students WHERE b_form_no IS NULL OR b_form_no=''").all();
  const upd = db.prepare('UPDATE students SET b_form_no=? WHERE id=?');
  for (const r of rows) upd.run('35202-' + String(1000000 + r.id).padStart(7, '0') + '-' + (r.id % 10), r.id);
}
function createUser(username, password, schoolName, role, teacherId, studentId) {
  const salt = crypto.randomBytes(16).toString('hex');
  try {
    const r = db.prepare('INSERT INTO users (username,password_hash,salt,school_name,role,teacher_id,student_id,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(username, hashPassword(password, salt), salt, schoolName || 'Demo School', role || 'admin', teacherId || null, studentId || null, new Date().toISOString().slice(0, 10));
    return Number(r.lastInsertRowid);
  } catch (e) { return null; } // username already exists — keep the existing account
}
function teacherUsername(name) {
  if (name === 'Muhammad Asif') return 'asif'; // known by his second name
  return name.split(' ')[0].toLowerCase();
}
// Demo parent accounts: parent1..parent5, each linked to the first active
// student (lowest roll no) in Nursery, 1, 5, 8, 10. Password: parent123.
const PARENT_DEMO_CLASSES = ['Nursery', '1', '5', '8', '10'];
function ensureRoleAccounts() {
  ensureUserColumns();
  db.prepare("UPDATE users SET role='admin' WHERE username='admin' AND (role IS NULL OR role='')").run();
  const teachers = db.prepare('SELECT id, name FROM teachers ORDER BY id').all();
  for (const t of teachers) {
    const uname = teacherUsername(t.name);
    const existing = db.prepare('SELECT id FROM users WHERE username=?').get(uname);
    if (!existing) createUser(uname, 'teacher123', 'Demo School', 'teacher', t.id, null);
    else db.prepare('UPDATE users SET role=?, teacher_id=? WHERE id=?').run('teacher', t.id, existing.id);
  }
  PARENT_DEMO_CLASSES.forEach((cls, i) => {
    const st = db.prepare("SELECT id FROM students WHERE status='active' AND class_name=? ORDER BY CAST(roll_no AS INTEGER) LIMIT 1").get(cls);
    if (!st) return;
    const uname = 'parent' + (i + 1);
    const existing = db.prepare('SELECT id FROM users WHERE username=?').get(uname);
    if (!existing) createUser(uname, 'parent123', 'Demo School', 'parent', null, st.id);
    else db.prepare('UPDATE users SET role=?, student_id=? WHERE id=?').run('parent', st.id, existing.id);
  });
}
function setSession(req, u) {
  req.session.userId = u.id; req.session.username = u.username;
  req.session.role = u.role || 'admin';
  req.session.teacherId = u.teacher_id || null;
  req.session.studentId = u.student_id || null;
  // Parent: all linked children (siblings share one login) — the first
  // is the primary child shown on the parent dashboard.
  req.session.studentIds = (u.role === 'parent') ? parentChildIds(u.id) : [];
  if (req.session.studentIds.length && !req.session.studentId) req.session.studentId = req.session.studentIds[0];
}
function teacherClasses(req) {
  if (!req.session.teacherId) return [];
  return db.prepare('SELECT DISTINCT class_name FROM teacher_assignments WHERE teacher_id=?').all(req.session.teacherId).map(r => r.class_name);
}
// ---- 1st-period rule (student attendance) ----
// Only the teacher who has Period 1 for a class on a given day may mark
// that class's student attendance that day. The timetable is the source
// of truth: timetable rows are Mon–Sat, Period 1 (08:00–08:45).
// NOTE on the timetable: subjects are staggered by class and day, so
// Period 1 is a different subject (and teacher) in different classes —
// e.g. on Monday Fatima Zahra holds Period 1 only for Nursery, Ahmed Raza
// for Class 1, Maryam Nawaz for Class 10. Whoever holds Period 1 for a
// class on a given day is the only teacher who can mark that class's
// attendance that day. Admin can always mark attendance for any class.
const TT_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function dayNameOf(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  if (isNaN(d)) return null;
  return TT_DAY_NAMES[d.getDay()];
}
// ---- Teacher on leave = Free for a substitute (date-specific) ----
// staff_attendance status 'Leave' (or 'Absent') on a date means that
// teacher cannot teach that day: their timetable slots for that date show
// as Free (on leave) and admin may assign a substitute teacher for that
// date only (timetable_overrides) — the weekly timetable is not changed.
// A substitute who holds Period 1 for that date IS the Period 1 teacher
// for attendance that day; with no substitute, only admin can mark it.
function leaveMapFor(dateStr) {
  const m = new Map();
  for (const r of db.prepare("SELECT teacher_id, status FROM staff_attendance WHERE date=? AND status IN ('Leave','Absent')").all(dateStr)) m.set(r.teacher_id, r.status);
  return m;
}
function getOverride(className, dateStr, period) {
  return db.prepare('SELECT ov.*, t.name teacher_name FROM timetable_overrides ov LEFT JOIN teachers t ON t.id=ov.teacher_id WHERE ov.class_name=? AND ov.date=? AND ov.period=?').get(className, dateStr, period) || null;
}
// Effective (date-aware) version of one weekly timetable row: override
// wins, then on-leave turns the slot Free. Returns the row with extra
// fields onLeave / substitute / original_teacher_name.
function effectiveRow(row, dateStr) {
  if (!dateStr) return row;
  const ov = getOverride(row.class_name, dateStr, row.period);
  if (ov) return { ...row, teacher_id: ov.teacher_id, teacher_name: ov.teacher_name, subject: ov.subject, start_time: ov.start_time, end_time: ov.end_time, substitute: true, onLeave: false, original_teacher_id: row.teacher_id, original_teacher_name: row.teacher_name };
  if (row.teacher_id && leaveMapFor(dateStr).has(row.teacher_id)) return { ...row, teacher_id: null, teacher_name: null, subject: 'Free', onLeave: true, substitute: false, original_teacher_id: row.teacher_id, original_teacher_name: row.teacher_name, original_subject: row.subject, leaveStatus: leaveMapFor(dateStr).get(row.teacher_id) };
  return row;
}
function period1Teacher(className, dateStr) {
  const day = dayNameOf(dateStr);
  if (!day) return null;
  const base = db.prepare('SELECT tt.*, t.name teacher_name FROM timetable tt LEFT JOIN teachers t ON t.id=tt.teacher_id WHERE tt.class_name=? AND tt.day=? AND tt.period=1').get(className, day) || null;
  if (!base) return null;
  const eff = effectiveRow(base, dateStr);
  if (eff.substitute) return { ...eff, substitute: true };
  if (eff.onLeave) return { ...base, teacher_id: null, teacher_name: base.teacher_name, onLeave: true, leaveStatus: eff.leaveStatus };
  return base;
}
function period1Error(className, dateStr) {
  const p1 = period1Teacher(className, dateStr);
  if (!p1) return 'Sirf 1st period wale teacher attendance laga sakte hain — Class ' + className + ' ki 1st period ' + (dayNameOf(dateStr) || dateStr) + ' ko timetable mein nahi hai.';
  if (p1.onLeave) return 'Class ' + className + ' ki 1st period wale teacher ' + (p1.teacher_name || '') + ' ' + (dayNameOf(dateStr) || dateStr) + ' ko chhuti par hain (' + (p1.leaveStatus || 'Leave') + ') — substitute assign karein ya admin attendance lagaye.';
  if (p1.substitute) return 'Sirf 1st period wale teacher attendance laga sakte hain — Class ' + className + ' ki 1st period aaj substitute ' + (p1.teacher_name || 'kisi teacher') + ' ki hai (' + p1.subject + ', Period 1, ' + p1.start_time + '–' + p1.end_time + ').';
  return 'Sirf 1st period wale teacher attendance laga sakte hain — Class ' + className + ' ki 1st period ' + (p1.teacher_name || 'kisi teacher') + ' ki hai (' + p1.subject + ', Period 1, ' + p1.start_time + '–' + p1.end_time + ').';
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Login required' });
    if (!roles.includes(req.session.role || 'admin')) return res.status(403).json({ error: 'Only ' + roles.join(' or ') + ' can do this' });
    next();
  };
}
const requireAdmin = requireRole('admin');
function csvCell(v) {
  const str = String(v ?? '');
  return /[",\n\r]/.test(str) ? '"' + str.replace(/"/g, '""') + '"' : str;
}
function sendCsv(res, filename, columns, rows) {
  const lines = [columns.map(csvCell).join(',')];
  for (const r of rows) lines.push(r.map(csvCell).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
  res.send('\uFEFF' + lines.join('\r\n'));
}
function studentProfile(id) {
  const st = db.prepare('SELECT * FROM students WHERE id=?').get(id);
  if (!st) return null;
  st.attendance = db.prepare('SELECT * FROM attendance WHERE student_id=? ORDER BY date DESC LIMIT 60').all(id);
  st.fees = db.prepare('SELECT * FROM fees WHERE student_id=? ORDER BY month').all(id);
  st.results = db.prepare('SELECT * FROM results WHERE student_id=? ORDER BY exam, subject').all(id);
  st.promotions = db.prepare('SELECT * FROM promotions WHERE student_id=? ORDER BY date DESC').all(id);
  st.leaving = db.prepare('SELECT * FROM leaving_records WHERE student_id=?').get(id) || null;
  return st;
}
function teacherProfile(id) {
  const t = db.prepare('SELECT * FROM teachers WHERE id=?').get(id);
  if (!t) return null;
  const assignments = db.prepare('SELECT * FROM teacher_assignments WHERE teacher_id=?').all(id);
  const progress = assignments.map(a => {
    const row = db.prepare("SELECT AVG(CAST(r.marks AS REAL)/r.total_marks*100) avg, COUNT(*) n FROM results r JOIN students s ON s.id=r.student_id WHERE r.exam='Mid Term 2026' AND r.subject=? AND s.class_name=? AND s.status='active'").get(a.subject, a.class_name);
    const top = db.prepare("SELECT s.name, CAST(r.marks AS REAL)/r.total_marks*100 pct FROM results r JOIN students s ON s.id=r.student_id WHERE r.exam='Mid Term 2026' AND r.subject=? AND s.class_name=? AND s.status='active' ORDER BY pct DESC LIMIT 3").all(a.subject, a.class_name);
    return { ...a, avg: row && row.avg ? Math.round(row.avg * 10) / 10 : 0, students: row ? row.n : 0, top };
  });
  const staffAtt = db.prepare('SELECT * FROM staff_attendance WHERE teacher_id=? ORDER BY date DESC LIMIT 30').all(id);
  const attPct = staffAtt.length ? Math.round(staffAtt.filter(a => isPresentStatus(a.status)).length / staffAtt.length * 1000) / 10 : 0; // Late counts as present
  const timetable = db.prepare('SELECT * FROM timetable WHERE teacher_id=? ORDER BY day, period').all(id);
  return { ...t, assignments, progress, staffAtt, attPct, timetable };
}

// ---------- seed (runs once, only when DB is empty) ----------
function seed() {
  if (db.prepare('SELECT COUNT(*) c FROM students').get().c > 0) return;
  console.log('Seeding demo data (249 students, 14 teachers, fees, results, timetable)...');
  db.exec('BEGIN IMMEDIATE');
  const rnd = mulberry32(20261125);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  // admin user
  const salt = crypto.randomBytes(16).toString('hex');
  db.prepare('INSERT INTO users (username,password_hash,salt,school_name,role,created_at) VALUES (?,?,?,?,?,?)')
    .run('admin', hashPassword('admin123', salt), salt, 'Demo School', 'admin', '2026-04-01');
  const firstM = ['Ahmed', 'Ali', 'Bilal', 'Hassan', 'Usman', 'Hamza', 'Omar', 'Zain', 'Danish', 'Saad', 'Fahad', 'Arslan', 'Taha', 'Rayyan', 'Ibrahim', 'Mustafa', 'Abdullah', 'Ayan'];
  const firstF = ['Ayesha', 'Fatima', 'Zainab', 'Maryam', 'Hira', 'Sara', 'Mahnoor', 'Amna', 'Iqra', 'Laiba', 'Noor', 'Khadija', 'Hafsa', 'Amina', 'Sana', 'Rania'];
  const last = ['Khan', 'Ali', 'Ahmed', 'Malik', 'Hussain', 'Shah', 'Raza', 'Butt', 'Chaudhry', 'Sheikh', 'Mirza', 'Qureshi', 'Siddiqui', 'Akhtar', 'Nawaz', 'Iqbal'];
  const studentIds = [];
  const addStudent = db.prepare('INSERT INTO students (name,father_name,class_name,section,roll_no,phone,monthly_fee,admission_date,status) VALUES (?,?,?,?,?,?,?,?,?)');
  for (const cls of CLASSES) {
    for (let i = 1; i <= CLASS_COUNTS[cls]; i++) {
      const female = rnd() < 0.45;
      const fn = female ? pick(firstF) : pick(firstM);
      const ln = pick(last);
      const name = `${fn} ${ln}`;
      const father = `${pick(firstM)} ${ln}`;
      const phone = `03${String(Math.floor(rnd() * 9) + 1)}${String(Math.floor(rnd() * 9000000) + 1000000)}`;
      const r = addStudent.run(name, father, cls, rnd() < 0.8 ? 'A' : 'B', String(i).padStart(2, '0'), phone, CLASS_FEES[cls], `2026-04-${String(Math.floor(rnd() * 20) + 1).padStart(2, '0')}`, 'active');
      studentIds.push({ id: Number(r.lastInsertRowid), cls, fee: CLASS_FEES[cls] });
    }
  }
  // results: Mid Term 2026, 6 subjects each
  const addResult = db.prepare('INSERT INTO results (student_id,exam,subject,marks,total_marks) VALUES (?,?,?,?,100)');
  for (const s of studentIds) {
    for (const subj of subjectsForClass(s.cls)) {
      addResult.run(s.id, 'Mid Term 2026', subj, 45 + Math.floor(rnd() * 54));
    }
  }
  // fees: Oct + Nov 2026. Nov must total 508100, collected 317150, pending 190950.
  const addFee = db.prepare('INSERT INTO fees (student_id,month,amount,paid,status,payment_method,payment_date) VALUES (?,?,?,?,?,?,?)');
  const feeStatus = (paid, amount) => paid === 0 ? 'pending' : paid >= amount ? 'paid' : 'partial';
  // October: 70% paid, 15% partial (half), 15% pending
  for (const s of studentIds) {
    const r = rnd();
    const paid = r < 0.7 ? s.fee : r < 0.85 ? Math.floor(s.fee / 2) : 0;
    addFee.run(s.id, '2026-10', s.fee, paid, feeStatus(paid, s.fee), paid ? pick(['Cash', 'JazzCash', 'EasyPaisa', 'Bank']) : '', paid ? '2026-10-10' : '');
  }
  // November: start with same pattern, then adjust paid amounts (in Rs 100 steps,
  // staying within [0, amount]) until collected == 317150 exactly.
  const novPaid = new Map();
  let collected = 0;
  for (const s of studentIds) {
    const r = rnd();
    const paid = r < 0.62 ? s.fee : r < 0.78 ? Math.floor(s.fee / 2) : 0;
    novPaid.set(s.id, paid); collected += paid;
  }
  const TARGET = 317150;
  let guard = 0;
  while (collected !== TARGET && guard++ < 10000) {
    for (const s of studentIds) {
      if (collected === TARGET) break;
      const cur = novPaid.get(s.id);
      if (collected < TARGET && cur < s.fee) { const d = Math.min(100, TARGET - collected, s.fee - cur); novPaid.set(s.id, cur + d); collected += d; }
      else if (collected > TARGET && cur > 0) { const d = Math.min(100, collected - TARGET, cur); novPaid.set(s.id, cur - d); collected -= d; }
    }
  }
  for (const s of studentIds) {
    const paid = novPaid.get(s.id);
    addFee.run(s.id, '2026-11', s.fee, paid, feeStatus(paid, s.fee), paid ? pick(['Cash', 'JazzCash', 'EasyPaisa', 'Bank']) : '', paid ? '2026-11-10' : '');
  }
  console.log('Nov fees check: total=508100 collected=' + collected + ' pending=' + (508100 - collected));
  console.log('seed: teachers start');
  // teachers (14)
  const teachers = [
    ['Ahmed Raza', 'Senior Teacher', 'M.Sc Maths', 65000, 'Maths'],
    ['Fatima Zahra', 'Senior Teacher', 'M.A English', 62000, 'English'],
    ['Muhammad Asif', 'Teacher', 'M.A Urdu', 55000, 'Urdu'],
    ['Ayesha Khan', 'Science Teacher', 'M.Sc Physics', 60000, 'Science'],
    ['Bilal Hussain', 'Teacher', 'M.Sc Chemistry', 60000, 'Chemistry'],
    ['Sana Malik', 'Teacher', 'M.Sc Biology', 58000, 'Biology'],
    ['Usman Ghani', 'Teacher', 'M.Sc Physics', 58000, 'Physics'],
    ['Maryam Nawaz', 'Junior Teacher', 'B.Ed', 45000, 'Islamiat'],
    ['Hassan Ali', 'Computer Teacher', 'BCS', 55000, 'Computer'],
    ['Hira Shah', 'Junior Teacher', 'M.A Social Studies', 48000, 'Social Studies'],
    ['Omar Farooq', 'Junior Teacher', 'B.A', 42000, 'Drawing'],
    ['Zainab Bibi', 'Qaria', 'Hafiz-e-Quran', 40000, 'Nazra Quran'],
    ['Danish Iqbal', 'Junior Teacher', 'B.Ed', 44000, 'Rhymes'],
    ['Amna Tariq', 'Teacher', 'M.Sc Maths', 56000, 'Maths'],
  ];
  const addTeacher = db.prepare('INSERT INTO teachers (name,designation,qualification,salary,phone,subjects) VALUES (?,?,?,?,?,?)');
  const teacherIds = [];
  teachers.forEach(([name, des, qual, sal, subj], i) => {
    const phone = `03${String(10 + i)}${String(2000000 + i * 111111)}`;
    const r = addTeacher.run(name, des, qual, sal, phone, subj);
    teacherIds.push({ id: Number(r.lastInsertRowid), subject: subj });
  });
  console.log('seed: assignments start');
  // Assignments: ONLY the teacher's OWN subject, only in classes that
  // actually teach it — never a different subject to fill a gap. A subject
  // taught in few classes gives fewer assignments (e.g. Chemistry is only
  // in Classes 9-10, so Bilal Hussain gets 2, not 5). Total = 50.
  // Assignments are spread evenly across the eligible classes.
  const addAssign = db.prepare('INSERT OR IGNORE INTO teacher_assignments (teacher_id,class_name,subject) VALUES (?,?,?)');
  teacherIds.forEach((t) => {
    const eligible = CLASSES.filter(c => subjectsForClass(c).includes(t.subject));
    const n = Math.min(5, eligible.length);
    // One teacher per class+subject: skip classes whose subject is already
    // held by another teacher (e.g. both Maths teachers used to get the
    // same spread — Nursery, 1, 3, 6, 8 — now the second one gets the
    // remaining classes instead). Spread order first, then the rest.
    const taken = new Set(db.prepare('SELECT class_name FROM teacher_assignments WHERE subject=?').all(t.subject).map(r => r.class_name));
    const spread = [];
    for (let i = 0; i < n; i++) spread.push(eligible[Math.floor(i * eligible.length / n)]);
    const order = [...new Set([...spread, ...eligible])];
    let got = 0;
    for (const cls of order) {
      if (got >= n) break;
      if (taken.has(cls)) continue;
      const r = addAssign.run(t.id, cls, t.subject);
      if (r.changes) { taken.add(cls); got++; }
    }
  });
  console.log('seed: staff attendance start');
  // staff attendance 24-25 Nov 2026 (28 rows)
  const addStaffAtt = db.prepare('INSERT INTO staff_attendance (teacher_id,date,status) VALUES (?,?,?)');
  for (const t of teacherIds) {
    addStaffAtt.run(t.id, '2026-11-24', rnd() < 0.95 ? 'Present' : 'Leave');
    addStaffAtt.run(t.id, '2026-11-25', rnd() < 0.95 ? 'Present' : 'Leave');
  }
  console.log('seed: leaving start');
  // leaving records: 8 students (mark status left)
  const leaving = [
    ['Family shifted to Lahore', '2026-10-15', 'SLC-2026-001'],
    ['Family shifted to Karachi', '2026-10-20', 'SLC-2026-002'],
    ['Admission in another school', '2026-11-05', 'SLC-2026-003'],
    ['Family shifted abroad', '2026-09-28', 'SLC-2026-004'],
    ['Financial problems', '2026-10-30', 'SLC-2026-005'],
    ['Family shifted to Islamabad', '2026-11-12', 'SLC-2026-006'],
    ['Admission in another school', '2026-10-08', 'SLC-2026-007'],
    ['Family shifted to Multan', '2026-11-18', 'SLC-2026-008'],
  ];
  const leftIds = [];
  for (let i = 0; i < 8; i++) {
    const s = studentIds[20 + i * 28];
    leftIds.push(s.id);
    db.prepare("UPDATE students SET status='left' WHERE id=?").run(s.id);
    db.prepare('INSERT INTO leaving_records (student_id,leaving_date,reason,last_class,slc_number) VALUES (?,?,?,?,?)')
      .run(s.id, leaving[i][1], leaving[i][0], s.cls, leaving[i][2]);
  }
  console.log('seed: promotions start');
  // promotions: 224 records for active students
  const prevClass = { Nursery: 'Playgroup', KG: 'Nursery', '1': 'KG', '2': '1', '3': '2', '4': '3', '5': '4', '6': '5', '7': '6', '8': '7', '9': '8', '10': '9' };
  const addPromo = db.prepare('INSERT INTO promotions (student_id,from_class,to_class,exam,percentage,date) VALUES (?,?,?,?,?,?)');
  const active = studentIds.filter(s => !leftIds.includes(s.id));
  active.slice(0, 224).forEach(s => {
    addPromo.run(s.id, prevClass[s.cls], s.cls, 'Annual Exam 2025', Math.round((55 + rnd() * 38) * 10) / 10, '2026-03-31');
  });
  console.log('seed: attendance start');
  // attendance 24-25 Nov 2026 for active students (241)
  const addAtt = db.prepare('INSERT INTO attendance (student_id,date,status,class_name) VALUES (?,?,?,?)');
  const mkDay = (date, nPresent, nAbsent, nLate) => {
    const shuffled = [...active];
    for (let i = shuffled.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
    shuffled.forEach((s, idx) => {
      const st = idx < nPresent ? 'Present' : idx < nPresent + nAbsent ? 'Absent' : idx < nPresent + nAbsent + nLate ? 'Late' : 'Leave';
      addAtt.run(s.id, date, st, s.cls);
    });
  };
  mkDay('2026-11-24', 228, 8, 4); // +1 Leave = 241
  mkDay('2026-11-25', 230, 7, 3); // +1 Leave = 241
  console.log('seed: timetable start');
  // timetable: 12 classes x Mon-Sat x 6 periods = 432, built conflict-free
  // (a teacher is booked at most once per Day+Period; unfillable slots
  // are left Free — see buildTimetableRows()).
  const built = buildTimetableRows();
  insertTimetableRows(built.rows);
  console.log('seed: timetable filled=' + built.filled + ' free=' + built.free + ' conflicts=' + countTimetableConflicts());
  db.exec('COMMIT');
  console.log('Seed complete: students=' + studentIds.length + ', active=' + active.length + ', teachers=' + teacherIds.length);
}
ensureTeacherColumns();
ensureStudentBFormColumn();
ensureSettings();
seed();
ensureTeacherColumns();
ensureResultsClassColumn();
ensureStudentBFormColumn();
ensureRoleAccounts();
ensureParentStudents();
seedNotifications();
seedFinance();
cleanTeacherAssignments();
dedupeClassSubjectAssignments();
fixTimetableConflicts();
syncTimetableShape();

// ---------- app ----------
const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: process.env.SESSION_SECRET || 'school-management-dev-secret-change-me',
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 12 },
}));
app.use(express.static(path.join(__dirname, 'public')));

const requireAuth = (req, res, next) => {
  if (req.session && req.session.userId) return next();
  res.status(401).json({ error: 'Login required' });
};

// auth (roles: admin / teacher / parent — server decides the role from the account, never from the client)
app.post('/api/register', (req, res) => {
  const { username, password, schoolName, role, phone, rollNo, className } = req.body || {};
  const wantRole = role || 'admin';
  if (!password || password.length < 4) return res.status(400).json({ error: 'Password (min 4 chars) required' });
  if (wantRole === 'teacher') return res.status(403).json({ error: 'Teacher accounts are created by admin. Demo teacher login: e.g. ahmed / teacher123' });
  if (wantRole === 'parent') {
    if (!phone || !rollNo || !className) return res.status(400).json({ error: 'Parent registration needs parent phone, student roll no and class' });
    const st = db.prepare("SELECT * FROM students WHERE phone=? AND roll_no=? AND class_name=? AND status='active'").get(String(phone).trim(), String(rollNo).trim(), className);
    if (!st) return res.status(400).json({ error: 'No active student found with that phone, roll no and class. Check the details with the school office.' });
    // This child already has a parent login (auto-created when the
    // student was added) — do not create a second one; point at it.
    const already = parentLoginForStudent(st.id);
    if (already) return res.status(400).json({ error: 'Is bachay ka parent login pehle se bana hua hai — Username: ' + already.username + (already.passwordKnown ? ' (password: parent123)' : ' — usi username se login karein.') });
    const uname = (username || String(phone).trim());
    const id = createUser(uname, password, schoolName || 'Demo School', 'parent', null, st.id);
    if (!id) return res.status(400).json({ error: 'Username already exists — try another username' });
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
    setSession(req, u);
    return res.json({ ok: true, username: u.username, schoolName: u.school_name, role: 'parent', studentId: st.id, studentName: st.name });
  }
  if (!username) return res.status(400).json({ error: 'Username required' });
  const id = createUser(username, password, schoolName || 'My School', 'admin', null, null);
  if (!id) return res.status(400).json({ error: 'Username already exists' });
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  setSession(req, u);
  res.json({ ok: true, username: u.username, schoolName: u.school_name, role: 'admin' });
});
app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(username);
  if (!u || hashPassword(password || '', u.salt) !== u.password_hash) return res.status(401).json({ error: 'Wrong username or password' });
  setSession(req, u);
  res.json({ ok: true, username: u.username, schoolName: u.school_name, role: u.role || 'admin', teacherId: u.teacher_id || null, studentId: u.student_id || null });
});
app.post('/api/logout', (req, res) => { req.session.destroy(() => res.json({ ok: true })); });
app.get('/api/me', (req, res) => {
  if (!req.session.userId) return res.json({ loggedIn: false });
  const u = db.prepare('SELECT username, school_name, role, teacher_id, student_id, language FROM users WHERE id=?').get(req.session.userId);
  if (!u) return res.json({ loggedIn: false });
  res.json({ loggedIn: true, username: u.username, schoolName: u.school_name, role: u.role || 'admin', teacherId: u.teacher_id || null, studentId: u.student_id || null, language: u.language || 'en' });
});
// UI language choice for this user (en / ur). Stored server-side per
// user AND in the browser's localStorage (frontend) — either one alone is
// enough; both are kept so the login page can already show Urdu before
// login and the choice survives a different browser.
app.post('/api/language', requireAuth, (req, res) => {
  const lang = (req.body || {}).language;
  if (lang !== 'en' && lang !== 'ur') return res.status(400).json({ error: 'Language must be en or ur' });
  db.prepare('UPDATE users SET language=? WHERE id=?').run(lang, req.session.userId);
  res.json({ ok: true, language: lang });
});
// scoped self endpoints (no other student's / teacher's data)
app.get('/api/my-child', requireRole('parent'), (req, res) => {
  if (!req.session.studentId) return res.status(403).json({ error: 'No child linked to this parent account' });
  const prof = studentProfile(req.session.studentId);
  if (!prof) return res.status(404).json({ error: 'Child not found' });
  res.json(prof);
});
app.get('/api/my-teacher', requireRole('teacher'), (req, res) => {
  if (!req.session.teacherId) return res.status(403).json({ error: 'No teacher linked to this account' });
  const prof = teacherProfile(req.session.teacherId);
  if (!prof) return res.status(404).json({ error: 'Teacher not found' });
  delete prof.salary; // teachers never see salaries, even their own, in the UI
  res.json(prof);
});

// dashboard (scoped by role — teachers never get fees/salaries, parents only get their child)
app.get('/api/dashboard', requireAuth, (req, res) => {
  const today = req.query.today || todayPKT();
  const month = req.query.month || monthPKT();
  const role = req.session.role || 'admin';
  if (role === 'teacher') {
    const my = teacherClasses(req);
    const myAssign = db.prepare('SELECT * FROM teacher_assignments WHERE teacher_id=?').all(req.session.teacherId);
    const myStudents = my.length ? db.prepare("SELECT COUNT(*) c FROM students WHERE status='active' AND class_name IN (" + my.map(() => '?').join(',') + ')').get(...my).c : 0;
    const att = my.length ? db.prepare("SELECT a.status, COUNT(*) c FROM attendance a JOIN students s ON s.id=a.student_id WHERE a.date=? AND s.status='active' AND a.class_name IN (" + my.map(() => '?').join(',') + ') GROUP BY a.status').all(today, ...my) : [];
    const present = presentCount(att);
    const late = lateCount(att);
    const prof = teacherProfile(req.session.teacherId);
    const staffAtt = db.prepare('SELECT * FROM staff_attendance WHERE teacher_id=? ORDER BY date DESC LIMIT 30').all(req.session.teacherId);
    const attPct = staffAtt.length ? Math.round(staffAtt.filter(a => isPresentStatus(a.status)).length / staffAtt.length * 1000) / 10 : 0;
    return res.json({ role, today, month, myClasses: my, mySubjects: [...new Set(myAssign.map(a => a.subject))], myStudents, present, late, attendance: att, progress: prof ? prof.progress : [], attPct, teacherName: prof ? prof.name : '' });
  }
  if (role === 'parent') {
    const childIds = linkedChildIds(req);
    const prof = studentProfile(childIds[0]);
    if (!prof) return res.status(404).json({ error: 'Child not found' });
    const children = childIds.map(id => { const p = studentProfile(id); return p ? { id: p.id, name: p.name, class_name: p.class_name, section: p.section, roll_no: p.roll_no } : null; }).filter(Boolean);
    const attTotal = prof.attendance.length;
    // Late counts as present: a late child still attended that day.
    const attPresent = prof.attendance.filter(a => isPresentStatus(a.status)).length;
    const attLate = prof.attendance.filter(a => a.status === 'Late').length;
    const feesTotal = prof.fees.reduce((a, f) => a + f.amount, 0);
    const feesPaid = prof.fees.reduce((a, f) => a + f.paid, 0);
    const totalMarks = prof.results.reduce((a, r) => a + r.marks, 0), totalOf = prof.results.reduce((a, r) => a + r.total_marks, 0);
    const pct = totalOf ? Math.round(totalMarks / totalOf * 1000) / 10 : 0;
    const unreadCount = childIds.length ? db.prepare('SELECT COUNT(*) c FROM notifications WHERE student_id IN (' + childIds.map(() => '?').join(',') + ') AND is_read=0').get(...childIds).c : 0;
    return res.json({ role, today, month, child: { id: prof.id, name: prof.name, class_name: prof.class_name, section: prof.section, roll_no: prof.roll_no, father_name: prof.father_name }, children, attPct: attTotal ? Math.round(attPresent / attTotal * 1000) / 10 : 0, attTotal, attPresent, attLate, feesTotal, feesPaid, feesPending: feesTotal - feesPaid, resultPct: pct, grade: grade(pct), unreadCount });
  }
  const total = db.prepare("SELECT COUNT(*) c FROM students WHERE status='active'").get().c;
  const totalAll = db.prepare('SELECT COUNT(*) c FROM students').get().c;
  // Attendance counts ONLY currently-active students: counting every
  // attendance row for the date (including students marked Left after
  // the attendance was taken) made the footer sum (224+4+9+4=241) differ
  // from Active students (239). One definition now: Present Today =
  // Present + Late, and Present + Late + Absent + Leave + Not marked =
  // Active students, exactly.
  const att = db.prepare("SELECT a.status, COUNT(*) c FROM attendance a JOIN students s ON s.id=a.student_id WHERE a.date=? AND s.status='active' GROUP BY a.status").all(today);
  // Late counts as present: Present Today = Present + Late.
  const present = presentCount(att);
  const late = lateCount(att);
  const statusCount = (rows, st) => { const r = rows.find(a => a.status === st); return r ? (r.c || 0) : 0; };
  const presentRaw = statusCount(att, 'Present');
  const absentCount = statusCount(att, 'Absent');
  const leaveCount = statusCount(att, 'Leave');
  const markedCount = att.reduce((a, r) => a + (r.c || 0), 0);
  const notMarked = Math.max(0, total - markedCount);
  const fees = db.prepare('SELECT COALESCE(SUM(amount),0) total, COALESCE(SUM(paid),0) collected FROM fees WHERE month=?').get(month);
  const pending = db.prepare("SELECT COUNT(*) c FROM fees WHERE month=? AND status!='paid'").get(month).c;
  const teachers = db.prepare('SELECT COUNT(*) c FROM teachers').get().c;
  const staffAttToday = db.prepare('SELECT status, COUNT(*) c FROM staff_attendance WHERE date=? GROUP BY status').all(today);
  const staffPresent = presentCount(staffAttToday);
  const staffLate = lateCount(staffAttToday);
  const feeAlertRows = db.prepare("SELECT f.student_id, s.name, s.class_name, (f.amount-f.paid) pending FROM fees f JOIN students s ON s.id=f.student_id WHERE f.month=? AND f.status!='paid' ORDER BY pending DESC LIMIT 5").all(month);
  const feeAlerts = { pendingCount: pending, pendingAmount: fees.total - fees.collected, top: feeAlertRows };
  const left = db.prepare('SELECT COUNT(*) c FROM leaving_records').get().c;
  const promoted = db.prepare('SELECT COUNT(*) c FROM promotions').get().c;
  const byClass = db.prepare("SELECT class_name, COUNT(*) c FROM students WHERE status='active' GROUP BY class_name ORDER BY " + CLASS_ORDER_SQL('class_name')).all();
  res.json({ role, total, totalAll, today, month, present, late, presentRaw, absentCount, leaveCount, markedCount, notMarked, attendance: att, feesTotal: fees.total, feesCollected: fees.collected, feesPending: fees.total - fees.collected, feesPendingCount: pending, feeAlerts, teachers, staffPresent, staffLate, left, promoted, byClass });
});

// students
// Role scoping is the whole point here: a parent gets ONLY their linked
// children, a teacher only their own classes, admin the full list. There
// is deliberately NO unfiltered fallback: a session whose role is missing
// or unknown gets 403, never the admin list (the old `|| 'admin'`
// default treated any role-less session as admin).
app.get('/api/students', requireAuth, (req, res) => {
  const { class: cls, search, status, mode, roll } = req.query;
  const role = req.session.role;
  if (role === 'parent') {
    const ids = linkedChildIds(req);
    if (!ids.length) return res.status(403).json({ error: 'No child linked to this parent account' });
    return res.json(db.prepare('SELECT * FROM students WHERE id IN (' + ids.map(() => '?').join(',') + ')').all(...ids));
  }
  if (role !== 'admin' && role !== 'teacher') return res.status(403).json({ error: 'Unknown role — please log in again' });
  let sql = 'SELECT * FROM students WHERE 1=1'; const p = [];
  if (cls) { sql += ' AND class_name=?'; p.push(cls); }
  if (status) { sql += ' AND status=?'; p.push(status); }
  // Search modes (Students tab search bar): name (default), bform, classroll.
  // - name: name / father name / roll no contains the text.
  // - bform: B-Form number contains the text (dashes optional in the query).
  // - classroll: exact Class + Roll No. (class comes from ?class=, roll from ?roll=).
  if (mode === 'bform' && search) {
    const q = String(search).replace(/[-\s]/g, '');
    sql += ' AND REPLACE(REPLACE(b_form_no, \'-\', \'\'), \' \', \'\') LIKE ?'; p.push(`%${q}%`);
  } else if (mode === 'classroll') {
    if (roll) { const r = String(roll).trim(); sql += ' AND (roll_no=? OR roll_no=?)'; p.push(r, r.padStart(2, '0')); }
  } else if (search) { sql += ' AND (name LIKE ? OR father_name LIKE ? OR roll_no LIKE ? OR b_form_no LIKE ?)'; p.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`); }
  if (role === 'teacher') {
    const my = teacherClasses(req);
    if (!my.length) return res.json([]);
    if (cls && !my.includes(cls)) return res.json([]);
    sql += ' AND class_name IN (' + my.map(() => '?').join(',') + ')'; p.push(...my);
  }
  sql += ' ORDER BY ' + CLASS_ORDER_SQL('class_name') + ', CAST(roll_no AS INTEGER)';
  res.json(db.prepare(sql).all(...p));
});
app.get('/api/classes', requireAuth, (req, res) => res.json(CLASSES));
app.post('/api/students', requireAdmin, (req, res) => {
  const b = req.body || {};
  if (!b.name || !b.class_name) return res.status(400).json({ error: 'Name and class required' });
  const r = db.prepare('INSERT INTO students (name,father_name,class_name,section,roll_no,phone,monthly_fee,admission_date,b_form_no,status) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(b.name, b.father_name || '', b.class_name, b.section || 'A', b.roll_no || '', b.phone || '', b.monthly_fee || 0, b.admission_date || '', (b.b_form_no || '').trim(), 'active');
  const studentId = Number(r.lastInsertRowid);
  // Auto parent login: the parent can log in immediately — no
  // self-registration needed. Reuses the sibling's parent login when
  // the phone matches (one login for the whole family).
  const st = db.prepare('SELECT * FROM students WHERE id=?').get(studentId);
  const parentLogin = ensureParentLoginForStudent(st);
  res.json({ ok: true, id: studentId, parentLogin });
});
app.put('/api/students/:id', requireAdmin, (req, res) => {
  const b = req.body || {};
  db.prepare('UPDATE students SET name=?,father_name=?,class_name=?,section=?,roll_no=?,phone=?,monthly_fee=?,admission_date=?,b_form_no=? WHERE id=?')
    .run(b.name, b.father_name || '', b.class_name, b.section || 'A', b.roll_no || '', b.phone || '', b.monthly_fee || 0, b.admission_date || '', (b.b_form_no || '').trim(), req.params.id);
  // Editing a student who never got a parent login (added before this
  // feature) also creates/links one — only reported when it is new.
  const st = db.prepare('SELECT * FROM students WHERE id=?').get(req.params.id);
  const out = { ok: true };
  if (st) {
    const pl = ensureParentLoginForStudent(st);
    if (pl.created || pl.newlyLinked) out.parentLogin = pl;
  }
  res.json(out);
});
// Admin-only: this student's parent login (shown in the student profile
// so the school office can give it to the parent). The password is only
// shown when it is the known auto one (parent123); a self-registered
// parent chose their own password, which is never shown back.
app.get('/api/students/:id/parent-login', requireAdmin, (req, res) => {
  const s = db.prepare('SELECT id FROM students WHERE id=?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Student not found' });
  const pl = parentLoginForStudent(s.id);
  if (!pl) return res.json({ hasLogin: false });
  res.json({ hasLogin: true, username: pl.username, passwordKnown: pl.passwordKnown, password: pl.password });
});
app.delete('/api/students/:id', requireAdmin, (req, res) => {
  // Full cascade delete (admin only): the student row AND every row that
  // belongs to them — attendance, fees, results, leaving record,
  // promotions, notifications, parent links. The old version deleted
  // only the students row and left all of that orphaned behind.
  // The linked parent login is deleted too — but ONLY if that parent
  // login has no other linked children left (siblings keep their login).
  const id = Number(req.params.id);
  const s = db.prepare('SELECT id, name, class_name, roll_no FROM students WHERE id=?').get(id);
  if (!s) return res.status(404).json({ error: 'Student not found' });
  const parentIds = [...new Set([
    ...db.prepare('SELECT DISTINCT parent_user_id FROM parent_students WHERE student_id=?').all(id).map(r => r.parent_user_id),
    ...db.prepare("SELECT id FROM users WHERE role='parent' AND student_id=?").all(id).map(r => r.id),
  ])];
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM attendance WHERE student_id=?').run(id);
    db.prepare('DELETE FROM fees WHERE student_id=?').run(id);
    db.prepare('DELETE FROM results WHERE student_id=?').run(id);
    db.prepare('DELETE FROM leaving_records WHERE student_id=?').run(id);
    db.prepare('DELETE FROM promotions WHERE student_id=?').run(id);
    db.prepare('DELETE FROM notifications WHERE student_id=?').run(id);
    db.prepare('DELETE FROM parent_students WHERE student_id=?').run(id);
    db.prepare('DELETE FROM students WHERE id=?').run(id);
    const deletedParents = [];
    for (const pid of parentIds) {
      // Remaining children = links in parent_students UNION the legacy
      // users.student_id column (only if that student still exists).
      const remaining = db.prepare(`SELECT COUNT(*) c FROM (
        SELECT student_id FROM parent_students WHERE parent_user_id=?
        UNION
        SELECT student_id FROM users WHERE id=? AND role='parent' AND student_id IS NOT NULL
          AND student_id IN (SELECT id FROM students)
      )`).get(pid, pid).c;
      if (remaining === 0) {
        db.prepare("DELETE FROM users WHERE id=? AND role='parent'").run(pid);
        deletedParents.push(pid);
      } else {
        // Parent keeps the login: point users.student_id at a remaining
        // child (or NULL) so it never dangles at the deleted student.
        const next = db.prepare('SELECT student_id FROM parent_students WHERE parent_user_id=? ORDER BY student_id LIMIT 1').get(pid);
        db.prepare('UPDATE users SET student_id=? WHERE id=? AND student_id=?').run(next ? next.student_id : null, pid, id);
      }
    }
    db.exec('COMMIT');
    res.json({ ok: true, deleted: s, parentLoginsDeleted: deletedParents.length });
  } catch (e) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Delete failed: ' + e.message });
  }
});
app.get('/api/students/:id', requireAuth, (req, res) => {
  const s = db.prepare('SELECT * FROM students WHERE id=?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Not found' });
  const role = req.session.role;
  if (role === 'parent' && !linkedChildIds(req).includes(Number(req.params.id))) return res.status(403).json({ error: 'You can only see your own child' });
  if (role === 'teacher' && !teacherClasses(req).includes(s.class_name)) return res.status(403).json({ error: 'This student is not in your classes' });
  if (role !== 'admin' && role !== 'parent' && role !== 'teacher') return res.status(403).json({ error: 'Unknown role — please log in again' });
  res.json(studentProfile(s.id));
});
app.post('/api/students/:id/leave', requireAdmin, (req, res) => {
  const b = req.body || {};
  db.prepare("UPDATE students SET status='left' WHERE id=?").run(req.params.id);
  const s = db.prepare('SELECT class_name FROM students WHERE id=?').get(req.params.id);
  db.prepare('INSERT OR REPLACE INTO leaving_records (student_id,leaving_date,reason,last_class,slc_number) VALUES (?,?,?,?,?)')
    .run(req.params.id, b.leaving_date || new Date().toISOString().slice(0, 10), b.reason || '', s.class_name, b.slc_number || '');
  res.json({ ok: true });
});
app.post('/api/students/:id/promote', requireAdmin, (req, res) => {
  const b = req.body || {};
  const s = db.prepare('SELECT class_name FROM students WHERE id=?').get(req.params.id);
  db.prepare('INSERT INTO promotions (student_id,from_class,to_class,exam,percentage,date) VALUES (?,?,?,?,?,?)')
    .run(req.params.id, s.class_name, b.to_class, b.exam || 'Annual Exam', b.percentage || 0, b.date || new Date().toISOString().slice(0, 10));
  db.prepare("UPDATE students SET class_name=? WHERE id=?").run(b.to_class, req.params.id);
  res.json({ ok: true });
});

// attendance
app.get('/api/attendance', requireAuth, (req, res) => {
  const { date, class: cls } = req.query;
  if (!date) return res.status(400).json({ error: 'date required (YYYY-MM-DD)' });
  const role = req.session.role || 'admin';
  let sql = 'SELECT a.*, s.name FROM attendance a JOIN students s ON s.id=a.student_id WHERE a.date=?'; const p = [date];
  if (role === 'parent') { const ids = linkedChildIds(req); if (!ids.length) return res.json([]); sql += ' AND a.student_id IN (' + ids.map(() => '?').join(',') + ')'; p.push(...ids); }
  else if (role === 'teacher') {
    const my = teacherClasses(req);
    if (cls && !my.includes(cls)) return res.status(403).json({ error: 'This class is not yours' });
    if (!my.length) return res.json([]);
    sql += ' AND a.class_name IN (' + my.map(() => '?').join(',') + ')'; p.push(...my);
  }
  if (cls) { sql += ' AND a.class_name=?'; p.push(cls); }
  res.json(db.prepare(sql + ' ORDER BY ' + CLASS_ORDER_SQL('a.class_name') + ', s.name').all(...p));
});
// Who may mark attendance for a class on a date? Admin: anyone. Teacher:
// only the teacher who holds Period 1 for that class on that weekday.
// The UI calls this before saving so it can disable the Save button with
// a clear message instead of letting the teacher fill the whole sheet.
app.get('/api/attendance/permission', requireRole('admin', 'teacher'), (req, res) => {
  const { date, class: cls } = req.query;
  if (!date || !cls) return res.status(400).json({ error: 'date and class required' });
  const p1 = period1Teacher(cls, date);
  const isAdmin = (req.session.role || 'admin') === 'admin';
  const allowed = isAdmin || (!!p1 && p1.teacher_id === req.session.teacherId);
  res.json({
    allowed, admin: isAdmin, day: dayNameOf(date),
    period1TeacherId: p1 ? p1.teacher_id : null,
    period1TeacherName: p1 ? p1.teacher_name : null,
    subject: p1 ? p1.subject : null,
    startTime: p1 ? p1.start_time : null, endTime: p1 ? p1.end_time : null,
    message: allowed ? '' : period1Error(cls, date),
  });
});
app.post('/api/attendance', requireRole('admin', 'teacher'), (req, res) => {
  const { date, records } = req.body || {};
  if (!date || !Array.isArray(records)) return res.status(400).json({ error: 'date and records required' });
  const isTeacher = (req.session.role || 'admin') === 'teacher';
  // Validate ALL records first (before inserting any) so a denied save
  // never leaves half the class marked.
  const prepared = [];
  for (const r of records) {
    const s = db.prepare('SELECT class_name FROM students WHERE id=?').get(r.student_id);
    if (!s) continue;
    if (isTeacher) {
      const p1 = period1Teacher(s.class_name, date);
      if (!p1 || p1.teacher_id !== req.session.teacherId) {
        return res.status(403).json({ error: period1Error(s.class_name, date) });
      }
    }
    prepared.push({ student_id: r.student_id, status: r.status, class_name: s.class_name });
  }
  const ins = db.prepare('INSERT INTO attendance (student_id,date,status,class_name) VALUES (?,?,?,?) ON CONFLICT(student_id,date) DO UPDATE SET status=excluded.status');
  for (const r of prepared) ins.run(r.student_id, date, r.status, r.class_name);
  // Parent notification: Absent/Late creates one (one per student+date);
  // correcting it back to Present/Leave clears that day's notification.
  // Repeated-late rule (status count only): 4th Late in a month, and every
  // Late after that in the same month, notifies the parent again.
  for (const r of prepared) {
    if (r.status === 'Absent' || r.status === 'Late') notifyAbsence(r.student_id, r.status, date);
    else clearNotification(r.student_id, 'absence', date);
    if (r.status === 'Late') notifyRepeatedLate(r.student_id, date);
    else clearNotification(r.student_id, 'late', String(date).slice(0, 7) + ':' + date);
  }
  res.json({ ok: true, saved: prepared.length });
});
// Late counts for a month (admin only): who was late, how many times,
// last late date. The Attendance tab shows this so admin can see at a
// glance whose parents were notified (4+ lates = notified, then every
// late after that notifies again). Counting is by Late status only.
app.get('/api/attendance/late-counts', requireAdmin, (req, res) => {
  const { month } = req.query;
  if (!month || !/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: 'month required (YYYY-MM)' });
  const rows = db.prepare("SELECT a.student_id, s.name, s.class_name, COUNT(*) lateCount, MAX(a.date) lastLate FROM attendance a JOIN students s ON s.id=a.student_id WHERE substr(a.date,1,7)=? AND a.status='Late' GROUP BY a.student_id, s.name, s.class_name ORDER BY lateCount DESC, s.name").all(month);
  res.json(rows);
});
app.get('/api/attendance/summary', requireAuth, (req, res) => {
  const { month, class: cls } = req.query;
  if (!month) return res.status(400).json({ error: 'month required (YYYY-MM)' });
  let rows = db.prepare("SELECT student_id, COUNT(*) total, SUM(CASE WHEN status IN ('Present','Late') THEN 1 ELSE 0 END) present, SUM(CASE WHEN status='Late' THEN 1 ELSE 0 END) late FROM attendance WHERE substr(date,1,7)=? GROUP BY student_id").all(month);
  const role = req.session.role || 'admin';
  if (role === 'parent') { const ids = new Set(linkedChildIds(req)); rows = rows.filter(r => ids.has(r.student_id)); }
  if (role === 'teacher') {
    const my = teacherClasses(req);
    const ids = new Set(db.prepare("SELECT id FROM students WHERE class_name IN (" + my.map(() => '?').join(',') + ')').all(...my).map(x => x.id));
    rows = rows.filter(r => ids.has(r.student_id));
  }
  res.json(rows.map(r => ({ student_id: r.student_id, total: r.total, present: r.present, late: r.late || 0, pct: r.total ? Math.round(r.present / r.total * 1000) / 10 : 0 })));
});

// fees
app.get('/api/fees', requireAdmin, (req, res) => {
  const month = req.query.month || monthPKT();
  const { search, class: cls } = req.query;
  let sql = 'SELECT f.*, s.name, s.class_name, s.father_name, s.b_form_no FROM fees f JOIN students s ON s.id=f.student_id WHERE f.month=?'; const p = [month];
  if (cls) { sql += ' AND s.class_name=?'; p.push(cls); }
  if (search) { sql += ' AND (s.name LIKE ? OR s.father_name LIKE ? OR s.roll_no LIKE ? OR s.b_form_no LIKE ?)'; p.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`); }
  res.json(db.prepare(sql + ' ORDER BY ' + CLASS_ORDER_SQL('s.class_name') + ', s.name').all(...p));
});
app.post('/api/fees/generate', requireAdmin, (req, res) => {
  const month = (req.body || {}).month || monthPKT();
  const students = db.prepare('SELECT id, monthly_fee FROM students').all();
  const ins = db.prepare('INSERT OR IGNORE INTO fees (student_id,month,amount,paid,status) VALUES (?,?,?,0,?)');
  let n = 0; for (const s of students) { const r = ins.run(s.id, month, s.monthly_fee, 'pending'); if (r.changes) n++; }
  // Parent notification: every newly created pending challan notifies
  // that student's parent (only students who have a parent account).
  let notified = 0;
  for (const s of students) notified += notifyFeePending(s.id, month);
  res.json({ ok: true, created: n, month, notified });
});
app.post('/api/fees/:id/pay', requireAdmin, (req, res) => {
  const { amount, method } = req.body || {};
  const f = db.prepare('SELECT * FROM fees WHERE id=?').get(req.params.id);
  if (!f) return res.status(404).json({ error: 'Not found' });
  const paid = Math.min(f.amount, f.paid + (Number(amount) || 0));
  const status = paid === 0 ? 'pending' : paid >= f.amount ? 'paid' : 'partial';
  db.prepare('UPDATE fees SET paid=?, status=?, payment_method=?, payment_date=? WHERE id=?')
    .run(paid, status, method || f.payment_method || 'Cash', new Date().toISOString().slice(0, 10), req.params.id);
  // Fully paid: the pending-fee notification for this student+month is done.
  if (status === 'paid') clearNotification(f.student_id, 'fee', f.month);
  res.json({ ok: true, paid, status });
});

// results
app.get('/api/results', requireAuth, (req, res) => {
  const { exam, class: cls, search } = req.query;
  let sql = 'SELECT r.*, s.name, s.class_name, s.roll_no FROM results r JOIN students s ON s.id=r.student_id WHERE 1=1'; const p = [];
  if (exam) { sql += ' AND r.exam=?'; p.push(exam); }
  if (cls) { sql += ' AND s.class_name=?'; p.push(cls); }
  if (search) { sql += ' AND (s.name LIKE ? OR s.roll_no LIKE ? OR r.subject LIKE ?)'; p.push(`%${search}%`, `%${search}%`, `%${search}%`); }
  let rows = db.prepare(sql + ' ORDER BY ' + CLASS_ORDER_SQL('s.class_name') + ', s.name, r.subject').all(...p);
  const role = req.session.role || 'admin';
  if (role === 'parent') { const ids = new Set(linkedChildIds(req)); rows = rows.filter(r => ids.has(r.student_id)); }
  if (role === 'teacher') {
    const allowed = new Set(db.prepare('SELECT class_name, subject FROM teacher_assignments WHERE teacher_id=?').all(req.session.teacherId).map(a => a.class_name + '|' + a.subject));
    rows = rows.filter(r => allowed.has(r.class_name + '|' + r.subject));
  }
  res.json(rows);
});
app.post('/api/results', requireRole('admin', 'teacher'), (req, res) => {
  const b = req.body || {};
  if (!b.student_id || !b.exam || !b.subject) return res.status(400).json({ error: 'student, exam and subject required' });
  // Exam must be one of the three terms — the form offers only these in a
  // dropdown (no free text). Old "Mid Term 2026" results already match.
  if (!EXAM_OPTIONS.includes(b.exam)) return res.status(400).json({ error: 'Exam sirf in teen mein se ho sakta hai: ' + EXAM_OPTIONS.join(', ') });
  const marks = Number(b.marks), totalMarks = Number(b.total_marks) || 100;
  if (!Number.isFinite(marks) || marks < 0 || marks > totalMarks) return res.status(400).json({ error: 'Marks must be between 0 and total marks (' + totalMarks + ')' });
  const st = db.prepare('SELECT * FROM students WHERE id=?').get(b.student_id);
  if (!st) return res.status(404).json({ error: 'Student not found' });
  // The result can belong to the student's current class OR a previous
  // class (chosen in the Add Result form) — that is how previous-class
  // results are added. Default: the student's current class.
  const resultClass = CLASSES.includes(b.class_name) ? b.class_name : st.class_name;
  // Teachers may only add results for their own assigned class+subject.
  if ((req.session.role || 'admin') === 'teacher') {
    const ok = db.prepare('SELECT 1 FROM teacher_assignments WHERE teacher_id=? AND class_name=? AND subject=?').get(req.session.teacherId, resultClass, b.subject);
    if (!ok) return res.status(403).json({ error: 'You can only add results for your own assigned subjects (Class ' + resultClass + ' ' + b.subject + ' is not assigned to you)' });
  }
  db.prepare('INSERT INTO results (student_id,exam,subject,marks,total_marks,class_name) VALUES (?,?,?,?,?,?) ON CONFLICT(student_id,exam,subject,class_name) DO UPDATE SET marks=excluded.marks, total_marks=excluded.total_marks')
    .run(b.student_id, b.exam, b.subject, marks, totalMarks, resultClass);
  // Parent notification: result published for this student+exam (one row
  // per exam — adding more subjects for the same exam does not re-notify).
  notifyResultPublished(b.student_id, b.exam);
  res.json({ ok: true, class_name: resultClass });
});
app.delete('/api/results/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM results WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- parent notifications API (in-system only) ----------
// Scoping is the whole point: a parent sees ONLY rows for their own child
// (student_id = their linked student). Admin sees the full log. Teachers
// have no parent notifications — 403.
app.get('/api/notifications', requireAuth, (req, res) => {
  const role = req.session.role || 'admin';
  if (role === 'teacher') return res.status(403).json({ error: 'Teachers have no parent notifications' });
  const { type } = req.query;
  if (role === 'parent') {
    const ids = linkedChildIds(req);
    if (!ids.length) return res.status(403).json({ error: 'No child linked to this parent account' });
    const inList = 'n.student_id IN (' + ids.map(() => '?').join(',') + ')';
    let sql = 'SELECT n.*, s.name student_name, s.class_name FROM notifications n JOIN students s ON s.id=n.student_id WHERE ' + inList;
    const p = [...ids];
    if (type) { sql += ' AND n.type=?'; p.push(type); }
    const rows = db.prepare(sql + ' ORDER BY n.created_at DESC, n.id DESC').all(...p);
    const unread = db.prepare('SELECT COUNT(*) c FROM notifications WHERE student_id IN (' + ids.map(() => '?').join(',') + ') AND is_read=0').get(...ids).c;
    return res.json({ notifications: rows, unreadCount: unread });
  }
  let sql = "SELECT n.*, s.name student_name, s.class_name, s.father_name parent_name, u.username parent_username FROM notifications n JOIN students s ON s.id=n.student_id LEFT JOIN users u ON u.id=n.parent_user_id WHERE 1=1";
  const p = [];
  if (type) { sql += ' AND n.type=?'; p.push(type); }
  if (req.query.student_id) { sql += ' AND n.student_id=?'; p.push(Number(req.query.student_id)); }
  const rows = db.prepare(sql + ' ORDER BY n.created_at DESC, n.id DESC LIMIT 500').all(...p);
  const unread = db.prepare('SELECT COUNT(*) c FROM notifications WHERE is_read=0').get().c;
  res.json({ notifications: rows, unreadCount: unread, total: rows.length });
});
app.post('/api/notifications', requireAdmin, (req, res) => {
  const b = req.body || {};
  const studentId = Number(b.student_id);
  const message = String(b.message || '').trim();
  if (!studentId || !message) return res.status(400).json({ error: 'Student aur message dono zaroori hain' });
  const s = db.prepare('SELECT id, name FROM students WHERE id=?').get(studentId);
  if (!s) return res.status(404).json({ error: 'Student not found' });
  const title = String(b.title || '').trim() || 'Message from school — ' + s.name;
  const refKey = 'manual-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  // Manual send: always created (onlyIfParent=false) — the notification
  // stays inside the system and shows in that parent's login only.
  const changes = createNotification(studentId, 'manual', title, message, refKey, { onlyIfParent: false, related_date: new Date().toISOString().slice(0, 10) });
  if (!changes) return res.status(400).json({ error: 'Notification save nahi ho saki' });
  res.json({ ok: true, student: s.name });
});
app.post('/api/notifications/:id/read', requireAuth, (req, res) => {
  const role = req.session.role || 'admin';
  if (role === 'teacher') return res.status(403).json({ error: 'Teachers have no parent notifications' });
  const n = db.prepare('SELECT * FROM notifications WHERE id=?').get(req.params.id);
  if (!n) return res.status(404).json({ error: 'Not found' });
  if (role === 'parent' && !linkedChildIds(req).includes(n.student_id)) return res.status(403).json({ error: 'You can only read your own child notifications' });
  db.prepare('UPDATE notifications SET is_read=1 WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});
app.post('/api/notifications/read-all', requireAuth, (req, res) => {
  const role = req.session.role || 'admin';
  if (role === 'teacher') return res.status(403).json({ error: 'Teachers have no parent notifications' });
  if (role === 'parent') {
    const ids = linkedChildIds(req);
    if (!ids.length) return res.status(403).json({ error: 'No child linked to this parent account' });
    const r = db.prepare('UPDATE notifications SET is_read=1 WHERE student_id IN (' + ids.map(() => '?').join(',') + ') AND is_read=0').run(...ids);
    return res.json({ ok: true, marked: r.changes });
  }
  const r = db.prepare('UPDATE notifications SET is_read=1 WHERE is_read=0').run();
  res.json({ ok: true, marked: r.changes });
});

// teachers & staff
app.get('/api/teachers', requireAuth, (req, res) => {
  const role = req.session.role || 'admin';
  if (role === 'parent') return res.status(403).json({ error: 'Parents cannot see the teachers list' });
  if (role === 'teacher') {
    const t = db.prepare('SELECT * FROM teachers WHERE id=?').get(req.session.teacherId);
    if (!t) return res.json([]);
    delete t.salary;
    return res.json([{ ...t, assignments: db.prepare('SELECT * FROM teacher_assignments WHERE teacher_id=?').all(t.id) }]);
  }
  const { search } = req.query;
  let teachers = db.prepare('SELECT * FROM teachers ORDER BY name').all();
  if (search) {
    const q = String(search).toLowerCase();
    teachers = teachers.filter(t => (t.name + ' ' + (t.designation || '') + ' ' + (t.qualification || '') + ' ' + (t.subjects || '') + ' ' + (t.phone || '')).toLowerCase().includes(q));
  }
  res.json(teachers.map(t => ({
    ...t,
    assignments: db.prepare('SELECT * FROM teacher_assignments WHERE teacher_id=?').all(t.id),
  })));
});
app.post('/api/teachers', requireAdmin, (req, res) => {
  const b = req.body || {};
  if (!b.name) return res.status(400).json({ error: 'Name required' });
  // Assignments may come as an array [{class_name, subject}]. One teacher =
  // one subject: the teacher's subject is the FIRST assignment subject (or
  // the plain subjects string), and only assignments in that subject are
  // kept — a second subject in the draft is dropped, never saved.
  const allAssignments = Array.isArray(b.assignments) ? b.assignments.filter(a => a && a.class_name && a.subject) : [];
  const primary = allAssignments.length ? allAssignments[0].subject : ((b.subjects || '').split(',')[0].trim() || '');
  const assignments = allAssignments.filter(a => a.subject === primary);
  // One teacher per class+subject: refuse if the class+subject is already
  // held by another teacher (checked before anything is saved).
  const seen = new Set();
  for (const a of assignments) {
    const key = a.class_name + '|' + a.subject;
    if (seen.has(key)) continue;
    seen.add(key);
    const err = holderConflictError(a.class_name, a.subject, null);
    if (err) return res.status(400).json({ error: err });
  }
  const subjects = primary;
  const r = db.prepare('INSERT INTO teachers (name,father_name,cnic,dob,email,address,experience,joining_date,designation,qualification,salary,phone,subjects) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(b.name, b.father_name || '', b.cnic || '', b.dob || '', b.email || '', b.address || '', b.experience || '', b.joining_date || '', b.designation || '', b.qualification || '', b.salary || 0, b.phone || '', subjects);
  const teacherId = Number(r.lastInsertRowid);
  const insAssign = db.prepare('INSERT OR IGNORE INTO teacher_assignments (teacher_id,class_name,subject) VALUES (?,?,?)');
  for (const a of assignments) insAssign.run(teacherId, a.class_name, a.subject);
  // Create the teacher's login immediately (no server restart needed).
  // Username = first name, lowercase (Muhammad Asif -> asif, as in the seed);
  // if that username is taken, append 2, 3, ... Password is teacher123.
  let loginUsername = teacherUsername(b.name);
  let suffix = 2;
  while (db.prepare('SELECT id FROM users WHERE username=?').get(loginUsername)) {
    loginUsername = teacherUsername(b.name) + suffix++;
  }
  createUser(loginUsername, 'teacher123', 'Demo School', 'teacher', teacherId, null);
  res.json({ ok: true, id: teacherId, loginUsername, loginPassword: 'teacher123', assignmentsSaved: assignments.length });
});
app.put('/api/teachers/:id', requireAdmin, (req, res) => {
  const b = req.body || {};
  const t = db.prepare('SELECT * FROM teachers WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Teacher not found' });
  if (!b.name) return res.status(400).json({ error: 'Name required' });
  // Full-info edit: every profile field is editable, including for the 14
  // seeded teachers whose new fields start empty.
  db.prepare('UPDATE teachers SET name=?,father_name=?,cnic=?,dob=?,email=?,address=?,experience=?,joining_date=?,designation=?,qualification=?,salary=?,phone=?,subjects=? WHERE id=?')
    .run(b.name, b.father_name || '', b.cnic || '', b.dob || '', b.email || '', b.address || '', b.experience || '', b.joining_date || '', b.designation || '', b.qualification || '', b.salary || 0, b.phone || '', b.subjects || t.subjects || '', req.params.id);
  // If assignments were sent, replace them (so edits can change classes/subjects).
  // One teacher = one subject: the first assignment subject becomes the
  // teacher's subject; assignments in any other subject are dropped.
  if (Array.isArray(b.assignments)) {
    const clean = b.assignments.filter(a => a && a.class_name && a.subject);
    const primary = clean.length ? clean[0].subject : null;
    // One teacher per class+subject: validate ALL new assignments BEFORE
    // deleting the old ones, so a refused edit leaves nothing half-saved.
    for (const a of clean.filter(a => a.subject === primary)) {
      const err = holderConflictError(a.class_name, a.subject, req.params.id);
      if (err) return res.status(400).json({ error: err });
    }
    db.prepare('DELETE FROM teacher_assignments WHERE teacher_id=?').run(req.params.id);
    const ins = db.prepare('INSERT OR IGNORE INTO teacher_assignments (teacher_id,class_name,subject) VALUES (?,?,?)');
    for (const a of clean.filter(a => a.subject === primary)) ins.run(req.params.id, a.class_name, a.subject);
    if (primary) db.prepare('UPDATE teachers SET subjects=? WHERE id=?').run(primary, req.params.id);
  }
  res.json({ ok: true });
});
app.get('/api/teachers/:id', requireAuth, (req, res) => {
  const role = req.session.role || 'admin';
  if (role === 'parent') return res.status(403).json({ error: 'Parents cannot see teacher profiles' });
  if (role === 'teacher' && Number(req.params.id) !== req.session.teacherId) return res.status(403).json({ error: 'You can only see your own profile' });
  const prof = teacherProfile(Number(req.params.id));
  if (!prof) return res.status(404).json({ error: 'Not found' });
  if (role !== 'admin') delete prof.salary;
  res.json(prof);
});
app.post('/api/teachers/:id/assignments', requireAdmin, (req, res) => {
  const b = req.body || {};
  // One teacher = one subject: an assignment in a different subject is refused.
  const t = db.prepare('SELECT * FROM teachers WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Teacher not found' });
  const primary = primarySubjectOf(t);
  if (primary && b.subject !== primary) return res.status(400).json({ error: t.name + ' sirf ' + primary + ' parhate hain — ' + b.subject + ' ki assignment nahi di ja sakti.' });
  // One teacher per class+subject: refuse if another teacher already holds it.
  const holderErr = holderConflictError(b.class_name, b.subject, req.params.id);
  if (holderErr) return res.status(400).json({ error: holderErr });
  if (!primary && b.subject) db.prepare('UPDATE teachers SET subjects=? WHERE id=?').run(b.subject, req.params.id);
  db.prepare('INSERT OR IGNORE INTO teacher_assignments (teacher_id,class_name,subject) VALUES (?,?,?)').run(req.params.id, b.class_name, b.subject);
  res.json({ ok: true });
});
// ---- Staff Attendance (separate from student attendance) ----
// Marking is admin-only. Reading: admin sees everyone, a teacher sees
// only their own record — so the Staff Attendance tab can be shown to
// teachers as "My Staff Attendance" without leaking other staff.
app.get('/api/staff-attendance', requireAuth, (req, res) => {
  const { date } = req.query;
  if (!date) return res.status(400).json({ error: 'date required' });
  const role = req.session.role || 'admin';
  if (role === 'parent') return res.status(403).json({ error: 'Parents cannot see staff attendance' });
  if (role === 'teacher') {
    return res.json(db.prepare('SELECT sa.*, t.name FROM staff_attendance sa JOIN teachers t ON t.id=sa.teacher_id WHERE sa.date=? AND sa.teacher_id=? ORDER BY t.name').all(date, req.session.teacherId));
  }
  res.json(db.prepare('SELECT sa.*, t.name FROM staff_attendance sa JOIN teachers t ON t.id=sa.teacher_id WHERE sa.date=? ORDER BY t.name').all(date));
});
app.get('/api/staff-attendance/summary', requireAuth, (req, res) => {
  const { month } = req.query;
  if (!month) return res.status(400).json({ error: 'month required (YYYY-MM)' });
  const role = req.session.role || 'admin';
  if (role === 'parent') return res.status(403).json({ error: 'Parents cannot see staff attendance' });
  let teachers = db.prepare('SELECT id, name, designation FROM teachers ORDER BY name').all();
  if (role === 'teacher') teachers = teachers.filter(t => t.id === req.session.teacherId);
  const rows = teachers.map(t => {
    const r = db.prepare("SELECT COUNT(*) total, SUM(CASE WHEN status IN ('Present','Late') THEN 1 ELSE 0 END) present, SUM(CASE WHEN status='Late' THEN 1 ELSE 0 END) late FROM staff_attendance WHERE teacher_id=? AND substr(date,1,7)=?").get(t.id, month);
    const total = r.total || 0, present = r.present || 0;
    return { teacher_id: t.id, name: t.name, designation: t.designation, total, present, late: r.late || 0, pct: total ? Math.round(present / total * 1000) / 10 : 0 };
  });
  res.json(rows);
});
app.post('/api/staff-attendance', requireAdmin, (req, res) => {
  const { date, records } = req.body || {};
  if (!date || !Array.isArray(records)) return res.status(400).json({ error: 'date and records required' });
  const ins = db.prepare('INSERT INTO staff_attendance (teacher_id,date,status) VALUES (?,?,?) ON CONFLICT(teacher_id,date) DO UPDATE SET status=excluded.status');
  for (const r of records) ins.run(r.teacher_id, date, r.status);
  res.json({ ok: true, saved: records.length });
});

// leaving / promotions
app.get('/api/leaving', requireAdmin, (req, res) => {
  const { search } = req.query;
  let sql = 'SELECT l.*, s.name, s.father_name, s.phone, s.roll_no FROM leaving_records l JOIN students s ON s.id=l.student_id WHERE 1=1'; const p = [];
  if (search) { sql += ' AND (s.name LIKE ? OR s.father_name LIKE ? OR l.reason LIKE ? OR l.slc_number LIKE ?)'; p.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`); }
  res.json(db.prepare(sql + ' ORDER BY l.leaving_date DESC').all(...p));
});
app.get('/api/promotions', requireAdmin, (req, res) => {
  const { search } = req.query;
  let sql = 'SELECT p.*, s.name, s.class_name, s.roll_no FROM promotions p JOIN students s ON s.id=p.student_id WHERE 1=1'; const p = [];
  if (search) { sql += ' AND (s.name LIKE ? OR p.exam LIKE ?)'; p.push(`%${search}%`, `%${search}%`); }
  res.json(db.prepare(sql + ' ORDER BY p.date DESC, s.name LIMIT 500').all(...p));
});

// timetable
app.get('/api/timetable', requireAuth, (req, res) => {
  const { class: cls, date } = req.query;
  const role = req.session.role || 'admin';
  let sql = 'SELECT tt.*, t.name teacher_name FROM timetable tt LEFT JOIN teachers t ON t.id=tt.teacher_id WHERE 1=1'; const p = [];
  if (role === 'teacher') { sql += ' AND tt.teacher_id=?'; p.push(req.session.teacherId); }
  if (role === 'parent') {
    // First linked child (DB-recomputed, not the session snapshot — a
    // child deleted/unlinked after login must not keep showing).
    const childId = linkedChildIds(req)[0];
    const child = childId ? db.prepare('SELECT class_name FROM students WHERE id=?').get(childId) : null;
    if (!child) return res.json([]);
    sql += ' AND tt.class_name=?'; p.push(child.class_name);
  }
  if (cls) { sql += ' AND tt.class_name=?'; p.push(cls); }
  let rows = db.prepare(sql + ' ORDER BY tt.day, tt.period').all(...p);
  // ?date=YYYY-MM-DD: apply the leave/substitute overlay for that date's
  // weekday only — a teacher on Leave/Absent that day shows as Free (on
  // leave) with original_teacher_name, a substitute override shows the
  // substitute. Teachers see their own weekly timetable as assigned (no
  // overlay), so their own periods never disappear from My Timetable.
  if (date && role !== 'teacher') {
    const day = dayNameOf(date);
    rows = rows.map(r => (r.day === day ? effectiveRow(r, date) : r));
  }
  res.json(rows);
});
// Timetable settings (admin only): periods per day (4-8) + slot times.
// GET returns the current settings; POST stores them server-side and
// reshapes the timetable (extra periods added as Free, removed periods
// dropped, all rows retimed) — subjects/teachers of kept rows are kept.
app.get('/api/timetable/settings', requireAdmin, (req, res) => res.json(getTimetableSettings()));
app.post('/api/timetable/settings', requireAdmin, (req, res) => {
  const b = req.body || {};
  let times = null;
  if (Array.isArray(b.periodTimes)) {
    times = b.periodTimes.map(t => Array.isArray(t) ? [String(t[0] || ''), String(t[1] || '')] : [String(t.start || ''), String(t.end || '')]);
    for (const [s, e] of times) if (!TIME_RE.test(s) || !TIME_RE.test(e) || s >= e) return res.status(400).json({ error: 'Period time galat hai — time HH:MM mein ho aur start, end se pehle ho (e.g. 08:00–08:45).' });
  }
  const ppd = Number(b.periodsPerDay);
  if (!Number.isFinite(ppd) || ppd < 4 || ppd > 8) return res.status(400).json({ error: 'Periods per day 4 se 8 ke beech mein ho.' });
  const r = setTimetableSettings(ppd, times);
  res.json({ ok: true, ...r, settings: getTimetableSettings() });
});
app.post('/api/timetable/regenerate', requireAdmin, (req, res) => {
  // Rebuild timetable from current teacher assignments — conflict-free
  // (a teacher is booked at most once per Day+Period; see buildTimetableRows).
  // Date-specific substitutes are cleared too — they belonged to the old grid.
  db.prepare('DELETE FROM timetable').run();
  db.prepare('DELETE FROM timetable_overrides').run();
  const { rows, filled, free } = buildTimetableRows();
  insertTimetableRows(rows);
  res.json({ ok: true, periods: rows.length, filled, free, conflicts: countTimetableConflicts() });
});
// Which teachers are available for one Day+Period slot (admin only).
// A teacher already teaching another class at that Day+Period is listed
// as booked (with that class) — the UI must NOT offer them as a choice.
// With ?subject=, a teacher is only "qualified" for that subject if it is
// their own subject — the UI must NOT offer a teacher of another subject.
app.get('/api/timetable/available', requireAdmin, (req, res) => {
  const { day, period, class: cls, subject, date } = req.query;
  if (!TT_DAYS.includes(day) || !period || Number(period) < 1 || Number(period) > 8) return res.status(400).json({ error: 'Day aur Period (1-8) sahi dein.' });
  const teachers = db.prepare('SELECT id, name, subjects FROM teachers ORDER BY name').all();
  const booked = db.prepare('SELECT teacher_id, class_name FROM timetable WHERE day=? AND period=? AND teacher_id IS NOT NULL').all(day, Number(period));
  const bookedById = new Map(booked.map(b => [b.teacher_id, b.class_name]));
  // ?date=: a teacher on Leave/Absent that day is NOT available (their
  // slot shows Free for a substitute), and a substitute already assigned
  // for that date counts as booked at that slot.
  const leave = date ? leaveMapFor(date) : new Map();
  if (date) {
    for (const ov of db.prepare('SELECT teacher_id, class_name FROM timetable_overrides WHERE date=? AND period=? AND teacher_id IS NOT NULL').all(date, Number(period))) bookedById.set(ov.teacher_id, ov.class_name + ' (substitute)');
    for (const [tid] of leave) if (!bookedById.has(tid)) bookedById.set(tid, null);
  }
  // One teacher per class+subject: when a class+subject is given, the UI
  // must only offer its assigned holder — other teachers of the same
  // subject are NOT assignable to it (isHolder=false, holderName names
  // the holder). A date-only substitute is exempt from this (the
  // substitute endpoint has its own subject-only check).
  const holder = (cls && subject && subject !== 'Free') ? assignmentHolder(cls, subject, null) : null;
  res.json(teachers.map(t => {
    const onLeave = leave.has(t.id);
    const bookedClass = bookedById.get(t.id) || null;
    return {
      id: t.id, name: t.name, subjects: t.subjects,
      available: !onLeave && (!bookedById.has(t.id) || (cls && bookedById.get(t.id) === cls)),
      bookedClass, onLeave, leaveStatus: leave.get(t.id) || null,
      qualified: !subject || subject === 'Free' || primarySubjectOf(t) === subject,
      isHolder: holder ? holder.teacher_id === t.id : null,
      holderName: holder ? holder.name : null,
    };
  }));
});
// Edit / create a single timetable period (admin only). A teacher who is
// already booked in another class at the same Day+Period is REFUSED —
// the timetable must never offer or save that option.
app.post('/api/timetable/period', requireAdmin, (req, res) => {
  const b = req.body || {};
  const cls = String(b.class_name || ''), day = String(b.day || '');
  const period = Number(b.period);
  const subject = String(b.subject || '');
  const teacherId = b.teacher_id === null || b.teacher_id === '' || b.teacher_id === undefined ? null : Number(b.teacher_id);
  if (!CLASSES.includes(cls)) return res.status(400).json({ error: 'Class sahi dein.' });
  if (!TT_DAYS.includes(day) || !period || period < 1 || period > getPeriodsPerDay()) return res.status(400).json({ error: 'Day aur Period (1-' + getPeriodsPerDay() + ') sahi dein — periods per day settings se badhayein.' });
  if (subject !== 'Free' && !subjectsForClass(cls).includes(subject)) return res.status(400).json({ error: 'Subject is class ke liye sahi nahi hai.' });
  // Optional start/end time in the click-to-edit panel: a period's time
  // is a SLOT property — changing it updates that period number across
  // the whole week (all classes, all days), not just this one cell.
  const startTime = b.start_time ? String(b.start_time) : null;
  const endTime = b.end_time ? String(b.end_time) : null;
  if ((startTime && !TIME_RE.test(startTime)) || (endTime && !TIME_RE.test(endTime)) || (startTime && endTime && startTime >= endTime)) return res.status(400).json({ error: 'Time galat hai — HH:MM mein ho aur start, end se pehle ho (e.g. 08:00–08:45).' });
  if (startTime && endTime) {
    const cur = periodTimeFor(period);
    if (cur[0] !== startTime || cur[1] !== endTime) updateSlotTime(period, startTime, endTime);
  }
  if (subject === 'Free' && teacherId) return res.status(400).json({ error: 'Free period mein teacher nahi ho sakta.' });
  if (teacherId) {
    const teacher = db.prepare('SELECT id, name, subjects FROM teachers WHERE id=?').get(teacherId);
    if (!teacher) return res.status(400).json({ error: 'Teacher nahi mila.' });
    // One teacher = one subject: a teacher may only be given a period of
    // their own subject — never another subject to fill a gap.
    if (primarySubjectOf(teacher) !== subject) return res.status(400).json({ error: teacher.name + ' sirf ' + (primarySubjectOf(teacher) || 'koi subject nahi') + ' parhate hain — ' + subject + ' ki period un ko nahi di ja sakti.' });
    const clash = db.prepare('SELECT class_name, subject FROM timetable WHERE day=? AND period=? AND teacher_id=? AND class_name<>?').get(day, period, teacherId, cls);
    if (clash) return res.status(400).json({ error: teacher.name + ' us waqt pehle se Class ' + clash.class_name + ' mein ' + clash.subject + ' parha rahe hain (' + day + ', Period ' + period + ') — ek teacher ek hi waqt par do classes mein nahi ho sakta.' });
    // One teacher per class+subject: only the teacher assigned to THIS
    // class+subject may teach the period — a second teacher of the same
    // subject may not cover it, even if free. (A date-only substitute is
    // different: see /api/timetable/substitute, which keeps the old
    // subject-only check on purpose.)
    const holder = assignmentHolder(cls, subject, null);
    if (!holder) return res.status(400).json({ error: teacher.name + ' ko Class ' + cls + ' ka ' + subject + ' assign nahi hai — pehle teacher ki assignments mein Class ' + cls + ' ka ' + subject + ' add karein.' });
    if (holder.teacher_id !== teacherId) return res.status(400).json({ error: 'Class ' + cls + ' ka ' + subject + ' pehle se ' + holder.name + ' ko assign hai — ye period sirf ' + holder.name + ' parha sakte hain.' });
  }
  const times = periodTimeFor(period);
  db.prepare(`INSERT INTO timetable (class_name,day,period,subject,teacher_id,start_time,end_time) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(class_name,day,period) DO UPDATE SET subject=excluded.subject, teacher_id=excluded.teacher_id, start_time=excluded.start_time, end_time=excluded.end_time`)
    .run(cls, day, period, subject, teacherId, times[0], times[1]);
  res.json({ ok: true });
});
// Substitute for ONE date only (admin only): when the timetabled teacher
// is on Leave/Absent that day (or the slot is Free), assign a substitute
// teacher for that date. The weekly timetable is NOT changed. A substitute
// holding Period 1 that day can mark that class's attendance that day.
// teacher_id null (or no body) clears the substitute for that slot/date.
app.post('/api/timetable/substitute', requireAdmin, (req, res) => {
  const b = req.body || {};
  const cls = String(b.class_name || ''), day = String(b.day || ''), date = String(b.date || '');
  const period = Number(b.period);
  const teacherId = b.teacher_id === null || b.teacher_id === '' || b.teacher_id === undefined ? null : Number(b.teacher_id);
  if (!CLASSES.includes(cls)) return res.status(400).json({ error: 'Class sahi dein.' });
  if (!TT_DAYS.includes(day) || !period || period < 1 || period > getPeriodsPerDay()) return res.status(400).json({ error: 'Day aur Period (1-' + getPeriodsPerDay() + ') sahi dein.' });
  if (!date || dayNameOf(date) !== day) return res.status(400).json({ error: 'Date usi din ki ho jo Day chuna hai (' + day + ') — e.g. Monday ke liye Monday wali date.' });
  const row = db.prepare('SELECT * FROM timetable WHERE class_name=? AND day=? AND period=?').get(cls, day, period);
  if (!row) return res.status(404).json({ error: 'Ye period timetable mein nahi hai.' });
  if (!teacherId) {
    db.prepare('DELETE FROM timetable_overrides WHERE class_name=? AND date=? AND period=?').run(cls, date, period);
    return res.json({ ok: true, cleared: true });
  }
  const leave = leaveMapFor(date);
  const originalOnLeave = row.teacher_id && leave.has(row.teacher_id);
  if (!originalOnLeave && row.subject !== 'Free') { const orig = row.teacher_id ? db.prepare('SELECT name FROM teachers WHERE id=?').get(row.teacher_id) : null; return res.status(400).json({ error: 'Substitute sirf tab lagta hai jab original teacher us din chhuti par ho ya period Free ho — ' + (orig ? orig.name : 'teacher') + ' chhuti par nahi hain.' }); }
  const subject = row.subject === 'Free' ? String(b.subject || '') : row.subject;
  if (!subject || !subjectsForClass(cls).includes(subject)) return res.status(400).json({ error: 'Free period ke substitute ke liye subject chunein (is class ka subject).' });
  const teacher = db.prepare('SELECT id, name, subjects FROM teachers WHERE id=?').get(teacherId);
  if (!teacher) return res.status(400).json({ error: 'Teacher nahi mila.' });
  if (primarySubjectOf(teacher) !== subject) return res.status(400).json({ error: teacher.name + ' sirf ' + (primarySubjectOf(teacher) || 'koi subject nahi') + ' parhate hain — ' + subject + ' ke substitute un ko nahi diya ja sakta.' });
  if (leave.has(teacherId)) return res.status(400).json({ error: teacher.name + ' khud us din chhuti par hain (' + leave.get(teacherId) + ') — substitute nahi ban sakte.' });
  const clash = db.prepare('SELECT class_name, subject FROM timetable WHERE day=? AND period=? AND teacher_id=? AND class_name<>?').get(day, period, teacherId, cls);
  if (clash) return res.status(400).json({ error: teacher.name + ' us waqt pehle se Class ' + clash.class_name + ' mein ' + clash.subject + ' parha rahe hain (' + day + ', Period ' + period + ') — ek teacher ek hi waqt par do classes mein nahi ho sakta.' });
  const clashOv = db.prepare('SELECT class_name FROM timetable_overrides WHERE date=? AND period=? AND teacher_id=? AND class_name<>?').get(date, period, teacherId, cls);
  if (clashOv) return res.status(400).json({ error: teacher.name + ' us din us waqt pehle se Class ' + clashOv.class_name + ' ke substitute hain — ek teacher ek hi waqt par do classes mein nahi ho sakta.' });
  const assigned = db.prepare('SELECT 1 FROM teacher_assignments WHERE teacher_id=? AND subject=?').get(teacherId, subject);
  if (!assigned) return res.status(400).json({ error: teacher.name + ' ko ' + subject + ' ki assignment nahi hai — pehle teacher ki assignments mein ' + subject + ' add karein.' });
  const times = periodTimeFor(period);
  db.prepare(`INSERT INTO timetable_overrides (class_name,day,period,date,teacher_id,subject,start_time,end_time) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(class_name,date,period) DO UPDATE SET teacher_id=excluded.teacher_id, subject=excluded.subject, start_time=excluded.start_time, end_time=excluded.end_time`)
    .run(cls, day, period, date, teacherId, subject, times[0], times[1]);
  res.json({ ok: true, substitute: teacher.name, subject, date });
});

// ---------- finance (admin only) ----------
// Teachers and parents never see the Finance tab and get 403 from every
// endpoint here (requireAdmin). Salaries are admin-only everywhere else
// too — the teacher profile endpoint already strips them.
function validMonth(m) { return typeof m === 'string' && /^\d{4}-\d{2}$/.test(m); }
function validDate(d) { return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(new Date(d + 'T00:00:00')); }
app.get('/api/finance/summary', requireAdmin, (req, res) => {
  const month = req.query.month || monthPKT();
  if (!validMonth(month)) return res.status(400).json({ error: 'month required (YYYY-MM)' });
  res.json(financeSummary(month));
});
// Payroll: every teacher with their monthly salary (from teachers.salary;
// 0 if never set — admin can set it inline), the month's payment row
// (status, deduction, payable, method, paid date). Teachers with no row
// yet for the month show as unpaid.
app.get('/api/finance/payroll', requireAdmin, (req, res) => {
  const month = req.query.month || monthPKT();
  if (!validMonth(month)) return res.status(400).json({ error: 'month required (YYYY-MM)' });
  const teachers = db.prepare('SELECT id, name, designation, salary FROM teachers ORDER BY name').all();
  const rows = teachers.map(t => {
    const p = db.prepare('SELECT * FROM salary_payments WHERE teacher_id=? AND month=?').get(t.id, month);
    const salary = t.salary || 0;
    const deduction = p ? p.deduction : 0;
    return {
      teacher_id: t.id, name: t.name, designation: t.designation, salary,
      deduction, payable: Math.max(0, salary - deduction),
      status: p ? p.status : 'unpaid', paid_amount: p ? p.paid_amount : 0,
      payment_method: p ? p.payment_method : '', paid_date: p ? p.paid_date : '',
    };
  });
  res.json(rows);
});
// Mark a salary paid for a month. paid_amount = salary − deduction.
// Optional deduction (e.g. absent days) is stored on the same row.
app.post('/api/finance/payroll/:teacherId/pay', requireAdmin, (req, res) => {
  const month = (req.body || {}).month || monthPKT();
  if (!validMonth(month)) return res.status(400).json({ error: 'month required (YYYY-MM)' });
  const method = (req.body || {}).method || 'Cash';
  if (!FINANCE_METHODS.includes(method)) return res.status(400).json({ error: 'Method must be Cash, Bank, JazzCash or EasyPaisa' });
  const deduction = Math.max(0, Math.floor(Number((req.body || {}).deduction) || 0));
  const t = db.prepare('SELECT * FROM teachers WHERE id=?').get(req.params.teacherId);
  if (!t) return res.status(404).json({ error: 'Teacher not found' });
  const salary = t.salary || 0;
  if (salary <= 0) return res.status(400).json({ error: t.name + ' ki salary set nahi hai — pehle salary set karein (Payroll mein salary wale box se ya teacher profile se).' });
  if (deduction > salary) return res.status(400).json({ error: 'Deduction salary (Rs ' + salary.toLocaleString() + ') se zyada nahi ho sakti.' });
  const payable = salary - deduction;
  db.prepare(`INSERT INTO salary_payments (teacher_id,month,salary_amount,deduction,paid_amount,status,payment_method,paid_date,created_at) VALUES (?,?,?,?,?,'paid',?,?,?)
    ON CONFLICT(teacher_id,month) DO UPDATE SET salary_amount=excluded.salary_amount, deduction=excluded.deduction, paid_amount=excluded.paid_amount, status='paid', payment_method=excluded.payment_method, paid_date=excluded.paid_date`)
    .run(t.id, month, salary, deduction, payable, method, new Date().toISOString().slice(0, 10), new Date().toISOString());
  res.json({ ok: true, teacher: t.name, month, salary, deduction, paid_amount: payable, method });
});
// Undo a salary payment (back to unpaid). The deduction stays recorded.
app.post('/api/finance/payroll/:teacherId/undo', requireAdmin, (req, res) => {
  const month = (req.body || {}).month || monthPKT();
  if (!validMonth(month)) return res.status(400).json({ error: 'month required (YYYY-MM)' });
  const t = db.prepare('SELECT * FROM teachers WHERE id=?').get(req.params.teacherId);
  if (!t) return res.status(404).json({ error: 'Teacher not found' });
  db.prepare(`INSERT INTO salary_payments (teacher_id,month,salary_amount,deduction,paid_amount,status,payment_method,paid_date,created_at) VALUES (?,?,?,0,0,'unpaid','','',?)
    ON CONFLICT(teacher_id,month) DO UPDATE SET paid_amount=0, status='unpaid', payment_method='', paid_date=''`)
    .run(t.id, month, t.salary || 0, new Date().toISOString());
  res.json({ ok: true, teacher: t.name, month, status: 'unpaid' });
});
// Set / change the deduction for a month (unpaid rows only — a paid row
// must be undone first, so a paid amount is never silently rewritten).
app.post('/api/finance/payroll/:teacherId/deduction', requireAdmin, (req, res) => {
  const month = (req.body || {}).month || monthPKT();
  if (!validMonth(month)) return res.status(400).json({ error: 'month required (YYYY-MM)' });
  const deduction = Math.max(0, Math.floor(Number((req.body || {}).deduction) || 0));
  const t = db.prepare('SELECT * FROM teachers WHERE id=?').get(req.params.teacherId);
  if (!t) return res.status(404).json({ error: 'Teacher not found' });
  const salary = t.salary || 0;
  if (deduction > salary) return res.status(400).json({ error: 'Deduction salary (Rs ' + salary.toLocaleString() + ') se zyada nahi ho sakti.' });
  const p = db.prepare('SELECT * FROM salary_payments WHERE teacher_id=? AND month=?').get(t.id, month);
  if (p && p.status === 'paid') return res.status(400).json({ error: 'Ye salary pehle se paid hai — deduction badalne ke liye pehle Undo karein, phir deduction set karke dobara Mark Paid karein.' });
  db.prepare(`INSERT INTO salary_payments (teacher_id,month,salary_amount,deduction,paid_amount,status,payment_method,paid_date,created_at) VALUES (?,?,?,? ,0,'unpaid','','',?)
    ON CONFLICT(teacher_id,month) DO UPDATE SET salary_amount=excluded.salary_amount, deduction=excluded.deduction`)
    .run(t.id, month, salary, deduction, new Date().toISOString());
  res.json({ ok: true, teacher: t.name, month, deduction, payable: Math.max(0, salary - deduction) });
});
// Set a teacher's monthly salary (inline from the payroll table). Unpaid
// rows for the same month pick up the new salary_amount at once; paid
// rows keep the amount that was actually paid.
app.post('/api/finance/payroll/:teacherId/salary', requireAdmin, (req, res) => {
  const month = (req.body || {}).month || monthPKT();
  if (!validMonth(month)) return res.status(400).json({ error: 'month required (YYYY-MM)' });
  const salary = Math.max(0, Math.floor(Number((req.body || {}).salary) || 0));
  const t = db.prepare('SELECT * FROM teachers WHERE id=?').get(req.params.teacherId);
  if (!t) return res.status(404).json({ error: 'Teacher not found' });
  db.prepare('UPDATE teachers SET salary=? WHERE id=?').run(salary, t.id);
  db.prepare("UPDATE salary_payments SET salary_amount=? WHERE teacher_id=? AND month=? AND status='unpaid'").run(salary, t.id, month);
  res.json({ ok: true, teacher: t.name, salary });
});
// Expenses (admin only). Category is dropdown-only in the UI; the server
// refuses anything outside the list.
app.get('/api/finance/expenses', requireAdmin, (req, res) => {
  const month = req.query.month || monthPKT();
  if (!validMonth(month)) return res.status(400).json({ error: 'month required (YYYY-MM)' });
  const rows = db.prepare('SELECT * FROM expenses WHERE substr(date,1,7)=? ORDER BY date, id').all(month);
  res.json({ month, rows, total: rows.reduce((a, r) => a + r.amount, 0) });
});
app.post('/api/finance/expenses', requireAdmin, (req, res) => {
  const b = req.body || {};
  if (!validDate(b.date)) return res.status(400).json({ error: 'Date sahi dein (YYYY-MM-DD).' });
  if (!EXPENSE_CATEGORIES.includes(b.category)) return res.status(400).json({ error: 'Category sirf in mein se ho sakti hai: ' + EXPENSE_CATEGORIES.join(', ') });
  const amount = Math.floor(Number(b.amount) || 0);
  if (amount <= 0) return res.status(400).json({ error: 'Amount 0 se zyada ho.' });
  const method = b.payment_method || 'Cash';
  if (!FINANCE_METHODS.includes(method)) return res.status(400).json({ error: 'Method must be Cash, Bank, JazzCash or EasyPaisa' });
  const r = db.prepare('INSERT INTO expenses (date,category,description,amount,payment_method,created_at) VALUES (?,?,?,?,?,?)')
    .run(b.date, b.category, String(b.description || '').trim(), amount, method, new Date().toISOString());
  res.json({ ok: true, id: Number(r.lastInsertRowid) });
});
app.put('/api/finance/expenses/:id', requireAdmin, (req, res) => {
  const b = req.body || {};
  const old = db.prepare('SELECT * FROM expenses WHERE id=?').get(req.params.id);
  if (!old) return res.status(404).json({ error: 'Expense not found' });
  const date = b.date || old.date, category = b.category || old.category;
  if (!validDate(date)) return res.status(400).json({ error: 'Date sahi dein (YYYY-MM-DD).' });
  if (!EXPENSE_CATEGORIES.includes(category)) return res.status(400).json({ error: 'Category sirf in mein se ho sakti hai: ' + EXPENSE_CATEGORIES.join(', ') });
  const amount = Math.floor(Number(b.amount != null ? b.amount : old.amount) || 0);
  if (amount <= 0) return res.status(400).json({ error: 'Amount 0 se zyada ho.' });
  const method = b.payment_method || old.payment_method || 'Cash';
  if (!FINANCE_METHODS.includes(method)) return res.status(400).json({ error: 'Method must be Cash, Bank, JazzCash or EasyPaisa' });
  db.prepare('UPDATE expenses SET date=?, category=?, description=?, amount=?, payment_method=? WHERE id=?')
    .run(date, category, String(b.description != null ? b.description : old.description).trim(), amount, method, req.params.id);
  res.json({ ok: true });
});
app.delete('/api/finance/expenses/:id', requireAdmin, (req, res) => {
  const r = db.prepare('DELETE FROM expenses WHERE id=?').run(req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'Expense not found' });
  res.json({ ok: true });
});
// Donations & other income (admin only). Type is 'donation' or 'other'.
app.get('/api/finance/income', requireAdmin, (req, res) => {
  const month = req.query.month || monthPKT();
  if (!validMonth(month)) return res.status(400).json({ error: 'month required (YYYY-MM)' });
  const rows = db.prepare('SELECT * FROM income_entries WHERE substr(date,1,7)=? ORDER BY date, id').all(month);
  res.json({ month, rows, total: rows.reduce((a, r) => a + r.amount, 0), donations: rows.filter(r => r.type === 'donation').reduce((a, r) => a + r.amount, 0), other: rows.filter(r => r.type === 'other').reduce((a, r) => a + r.amount, 0) });
});
app.post('/api/finance/income', requireAdmin, (req, res) => {
  const b = req.body || {};
  if (!validDate(b.date)) return res.status(400).json({ error: 'Date sahi dein (YYYY-MM-DD).' });
  if (!INCOME_TYPES.includes(b.type)) return res.status(400).json({ error: 'Type sirf Donation ya Other Income ho sakta hai.' });
  const amount = Math.floor(Number(b.amount) || 0);
  if (amount <= 0) return res.status(400).json({ error: 'Amount 0 se zyada ho.' });
  if (!String(b.source || '').trim()) return res.status(400).json({ error: 'Source / donor name zaroori hai.' });
  const r = db.prepare('INSERT INTO income_entries (date,type,source,amount,note,created_at) VALUES (?,?,?,?,?,?)')
    .run(b.date, b.type, String(b.source).trim(), amount, String(b.note || '').trim(), new Date().toISOString());
  res.json({ ok: true, id: Number(r.lastInsertRowid) });
});
app.put('/api/finance/income/:id', requireAdmin, (req, res) => {
  const b = req.body || {};
  const old = db.prepare('SELECT * FROM income_entries WHERE id=?').get(req.params.id);
  if (!old) return res.status(404).json({ error: 'Income entry not found' });
  const date = b.date || old.date, type = b.type || old.type;
  if (!validDate(date)) return res.status(400).json({ error: 'Date sahi dein (YYYY-MM-DD).' });
  if (!INCOME_TYPES.includes(type)) return res.status(400).json({ error: 'Type sirf Donation ya Other Income ho sakta hai.' });
  const amount = Math.floor(Number(b.amount != null ? b.amount : old.amount) || 0);
  if (amount <= 0) return res.status(400).json({ error: 'Amount 0 se zyada ho.' });
  const source = String(b.source != null ? b.source : old.source).trim();
  if (!source) return res.status(400).json({ error: 'Source / donor name zaroori hai.' });
  db.prepare('UPDATE income_entries SET date=?, type=?, source=?, amount=?, note=? WHERE id=?')
    .run(date, type, source, amount, String(b.note != null ? b.note : old.note).trim(), req.params.id);
  res.json({ ok: true });
});
app.delete('/api/finance/income/:id', requireAdmin, (req, res) => {
  const r = db.prepare('DELETE FROM income_entries WHERE id=?').run(req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'Income entry not found' });
  res.json({ ok: true });
});
// Finance CSV exports (admin only) — same sendCsv helper as the rest.
app.get('/api/export/salaries', requireAdmin, (req, res) => {
  const month = req.query.month || monthPKT();
  if (!validMonth(month)) return res.status(400).json({ error: 'month required (YYYY-MM)' });
  const teachers = db.prepare('SELECT id, name, designation, salary FROM teachers ORDER BY name').all();
  const rows = teachers.map(t => {
    const p = db.prepare('SELECT * FROM salary_payments WHERE teacher_id=? AND month=?').get(t.id, month);
    const salary = t.salary || 0, ded = p ? p.deduction : 0;
    return [t.name, t.designation, month, salary, ded, Math.max(0, salary - ded), p ? p.status : 'unpaid', p ? p.paid_amount : 0, p ? p.payment_method : '', p ? p.paid_date : ''];
  });
  sendCsv(res, 'salaries-' + month + '.csv', ['Teacher', 'Designation', 'Month', 'Salary (Rs)', 'Deduction (Rs)', 'Payable (Rs)', 'Status', 'Paid Amount (Rs)', 'Payment Method', 'Paid Date'],
    rows);
});
app.get('/api/export/expenses', requireAdmin, (req, res) => {
  const month = req.query.month || monthPKT();
  if (!validMonth(month)) return res.status(400).json({ error: 'month required (YYYY-MM)' });
  const rows = db.prepare('SELECT * FROM expenses WHERE substr(date,1,7)=? ORDER BY date, id').all(month);
  sendCsv(res, 'expenses-' + month + '.csv', ['Date', 'Category', 'Description', 'Amount (Rs)', 'Payment Method'],
    rows.map(e => [e.date, e.category, e.description, e.amount, e.payment_method]));
});
app.get('/api/export/income', requireAdmin, (req, res) => {
  const month = req.query.month || monthPKT();
  if (!validMonth(month)) return res.status(400).json({ error: 'month required (YYYY-MM)' });
  const rows = db.prepare('SELECT * FROM income_entries WHERE substr(date,1,7)=? ORDER BY date, id').all(month);
  sendCsv(res, 'income-' + month + '.csv', ['Date', 'Type', 'Source / Donor', 'Amount (Rs)', 'Note'],
    rows.map(e => [e.date, e.type === 'donation' ? 'Donation' : 'Other Income', e.source, e.amount, e.note || '']));
});

// ---------- export & backup (admin only) ----------
// CSVs use proper quoting (names with commas/quotes stay intact) and a
// UTF-8 BOM so Urdu/English names open correctly in Excel.
app.get('/api/export/students', requireAdmin, (req, res) => {
  const { class: cls, search } = req.query;
  let sql = 'SELECT * FROM students WHERE 1=1'; const p = [];
  if (cls) { sql += ' AND class_name=?'; p.push(cls); }
  if (search) { sql += ' AND (name LIKE ? OR father_name LIKE ? OR roll_no LIKE ? OR b_form_no LIKE ?)'; p.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`); }
  const rows = db.prepare(sql + ' ORDER BY ' + CLASS_ORDER_SQL('class_name') + ', CAST(roll_no AS INTEGER)').all(...p);
  sendCsv(res, 'students.csv', ['ID', 'Name', 'Father Name', 'Class', 'Section', 'Roll No', 'Parent Phone', 'B-Form No', 'Monthly Fee (Rs)', 'Admission Date', 'Status'],
    rows.map(s => [s.id, s.name, s.father_name, s.class_name, s.section, s.roll_no, s.phone, s.b_form_no || '', s.monthly_fee, s.admission_date, s.status]));
});
app.get('/api/export/fees', requireAdmin, (req, res) => {
  const month = req.query.month || monthPKT();
  const rows = db.prepare('SELECT f.*, s.name, s.class_name FROM fees f JOIN students s ON s.id=f.student_id WHERE f.month=? ORDER BY ' + CLASS_ORDER_SQL('s.class_name') + ', s.name').all(month);
  sendCsv(res, 'fees-' + month + '.csv', ['Student', 'Class', 'Month', 'Amount (Rs)', 'Paid (Rs)', 'Pending (Rs)', 'Status', 'Payment Method', 'Payment Date'],
    rows.map(f => [f.name, f.class_name, f.month, f.amount, f.paid, f.amount - f.paid, f.status, f.payment_method || '', f.payment_date || '']));
});
app.get('/api/export/results', requireAdmin, (req, res) => {
  const exam = req.query.exam || 'Mid Term 2026';
  const rows = db.prepare('SELECT r.*, s.name, s.class_name FROM results r JOIN students s ON s.id=r.student_id WHERE r.exam=? ORDER BY ' + CLASS_ORDER_SQL('s.class_name') + ', s.name, r.subject').all(exam);
  sendCsv(res, 'results.csv', ['Student', 'Class', 'Exam', 'Subject', 'Marks', 'Total Marks', 'Percentage'],
    rows.map(r => [r.name, r.class_name, r.exam, r.subject, r.marks, r.total_marks, Math.round(r.marks / r.total_marks * 1000) / 10]));
});
app.get('/api/export/attendance', requireAdmin, (req, res) => {
  const { date, month, class: cls } = req.query;
  let sql = 'SELECT a.*, s.name FROM attendance a JOIN students s ON s.id=a.student_id WHERE 1=1'; const p = [];
  if (date) { sql += ' AND a.date=?'; p.push(date); }
  else if (month) { sql += ' AND substr(a.date,1,7)=?'; p.push(month); }
  else { sql += ' AND a.date=?'; p.push(todayPKT()); }
  if (cls) { sql += ' AND a.class_name=?'; p.push(cls); }
  const rows = db.prepare(sql + ' ORDER BY a.date, ' + CLASS_ORDER_SQL('a.class_name') + ', s.name').all(...p);
  sendCsv(res, 'attendance.csv', ['Student', 'Class', 'Date', 'Status'],
    rows.map(a => [a.name, a.class_name, a.date, a.status]));
});
app.get('/api/backup', requireAdmin, (req, res) => {
  // Flush the WAL file into the main DB file so the download is complete.
  try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) { /* best effort */ }
  const name = 'school-backup-' + new Date().toISOString().slice(0, 10) + '.db';
  res.setHeader('Content-Type', 'application/x-sqlite3');
  res.setHeader('Content-Disposition', 'attachment; filename="' + name + '"');
  res.sendFile(path.resolve(DB_PATH));
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.listen(PORT, () => console.log(`School Management System running on http://localhost:${PORT} — DB: ${DB_PATH}`));
