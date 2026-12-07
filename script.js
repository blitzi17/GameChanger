/* ════════════════════════════════════════════════════════════════
   GameChanger — HR Calabarzon
   script.js — all behavior lives here.

   HOW THE 3 FILES CONNECT
   ────────────────────────
   index.html  <link rel="stylesheet" href="style.css">   (styling)
   index.html  <script src="script.js"></script>          (this file)
   Every onclick="..." attribute in index.html calls a function
   defined in this file.

   DATA
   ────
   Everything shown on the page comes from Supabase — there is no
   hardcoded/dummy data. The SQL functions this file calls are in
   supabase/01_setup.sql … 05_live_data.sql:
     public_stats()      login page numbers
     member_dashboard()  everything on the member pages
     admin_dashboard()   everything on the admin pages
     member_* / admin_*  buttons that change data
   When a table is empty the page shows a "nothing yet" message.
   ════════════════════════════════════════════════════════════════ */


// ════════════════════════════════════════════════
// SUPABASE CONNECTION
// Copy these two values from:
//   Supabase Dashboard → Project Settings → API
// The "anon / public" key is meant for the browser.
// NEVER paste the "service_role" key here.
// ════════════════════════════════════════════════
const SUPABASE_URL      = 'https://xszowbctpuqbszagzdwa.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inhzem93YmN0cHVxYnN6YWd6ZHdhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk5NTcyOTMsImV4cCI6MjEwNTUzMzI5M30.oeNCiiRMqnyDWzrwoE5AJldK_83UiqU728aLUk_xdrQ';

// Where the links inside Supabase emails (confirm sign-up, reset password)
// bring the user back to. This exact URL must also be added in:
//   Authentication → URL Configuration → Redirect URLs
// (index.html is dropped so every page address gives the same link)
const APP_URL = window.location.origin + window.location.pathname.replace(/index\.html$/i, '');
// The address put in confirmation / password-reset emails. Emails are often opened on a
// phone, so a link to localhost or 127.0.0.1 (a developer's own computer) would not open.
// When the site runs anywhere local, email links point to the public site instead.
// This address must also be listed in Supabase → Authentication → URL Configuration.
const PUBLIC_SITE_URL = 'https://cozytan.github.io/GameChanger/';
const EMAIL_LINK_URL = /^https:$/.test(window.location.protocol) && !/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(window.location.hostname)
  ? APP_URL : PUBLIC_SITE_URL;

// Read the URL BEFORE the Supabase client consumes it, so we know whether the
// user just clicked a "reset password" or "confirm email" link.
const ARRIVED_FROM = (() => {
  const h = new URLSearchParams(window.location.hash.slice(1));
  const q = new URLSearchParams(window.location.search);
  return {
    type:    h.get('type')  || q.get('type'),
    error:   h.get('error_description') || q.get('error_description'),
    message: h.get('message') || q.get('message')
  };
})();

if (!window.supabase || typeof window.supabase.createClient !== 'function') {
  console.error('Supabase library did not load. Check the <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"> tag in index.html (it must come before script.js).');
}
if (window.location.protocol === 'file:') {
  console.warn('You opened index.html directly from disk (file://). Email links cannot return to a file:// page. Serve the folder instead, e.g. VS Code "Live Server" → http://127.0.0.1:5500/index.html');
}

// Named "sb" so it doesn't clash with the global "supabase" library object.
// flowType 'implicit': the link in a reset / confirmation email works even
// when it is opened on a different phone or computer than the one used to ask.
// Removes the token / #register part from the address bar (never throws)
function cleanUrl() { try { history.replaceState(null, '', APP_URL); } catch (e) { /* e.g. file:// pages */ } }

const sb = window.supabase.createClient(new URL(SUPABASE_URL).origin, SUPABASE_ANON_KEY.trim(), {
  auth: { flowType: 'implicit', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true }
});

// ════════════════════════════════════════════════
// STATE
// ════════════════════════════════════════════════
let currentRole = 'member'; // auto-detected from credential format
let botOpen = false;
let loggedInUser = null;

// ════════════════════════════════════════════════
// TOAST — lightweight non-blocking notifications
// (used instead of alert() throughout this file)
// ════════════════════════════════════════════════
function showToast(msg, type = 'info', duration = 3200) {
  const wrap = document.getElementById('toast-wrap');
  if (!wrap) { console.log(`[${type}] ${msg}`); return; }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), duration);
}

// ════════════════════════════════════════════════
// LOGIN — smart credential detection
// Admin ID format:  ADM-YYYY-NNNN  (e.g. ADM-2025-0001)
// Member format:    email address  (e.g. name@domain.com)
// ════════════════════════════════════════════════
function isAdminId(val) {
  return /^ADM-\d{4}-\d{4}$/i.test(val.trim());
}

function detectCredential(val) {
  // Login credential detection must not change
  // the role of an authenticated user.
  if (loggedInUser) return;

  const credInput = document.getElementById('l-cred');
  const hintBox   = document.getElementById('cred-hint-box');
  const credLabel = document.getElementById('cred-label');
  const credHint  = document.getElementById('cred-hint');
  const passInput = document.getElementById('l-pass');
  const btn       = document.getElementById('login-btn');

  if (isAdminId(val)) {
    currentRole = 'admin';
    credInput.className = 'fi admin-mode';
    passInput.className = 'fi admin-mode';
    credLabel.textContent = 'Admin ID';
    credHint.innerHTML = '<span style="color:var(--red);font-weight:600;">🛡 Admin account detected</span> — format: ADM-YYYY-NNNN';
    hintBox.className = 'cred-hint-box admin-hint';
    hintBox.innerHTML = '<strong style="color:var(--red-d);">🛡 Admin Login</strong> — your Admin ID was recognized.<br><span style="color:var(--t2);">This will log you into the Admin Dashboard. If this is a mistake, clear the field and enter your email.</span>';
    btn.className = 'login-btn-base login-btn-admin';
    btn.textContent = 'Sign In to Admin Panel →';
  } else {
    currentRole = 'member';
    credInput.className = 'fi member-mode';
    passInput.className = 'fi member-mode';
    credLabel.textContent = 'Email Address';
    credHint.innerHTML = 'Enter your registered email address to sign in.';
    hintBox.className = 'cred-hint-box';
    hintBox.innerHTML = '<strong>Member login</strong> — use your registered email address.<br><span style="color:var(--t3);">e.g. yourname@hrcalabarzon.ph</span>';
    btn.className = 'login-btn-base login-btn-member';
    btn.textContent = 'Sign In →';
  }
}

// ════════════════════════════════════════════════
// EMAIL VALIDATION
// No website can prove a mailbox exists without emailing it — that is
// what Supabase's confirmation link does (the account can't sign in until
// the link is clicked). Before that, we reject what we CAN detect:
//   1. bad format            (juan@, juan@gmail, juan gmail.com)
//   2. common domain typos   (gmial.com, gmail.con, yaho.com)
//   3. domains with no mail server (checked through public DNS)
//   4. emails already registered   (email_status() SQL function)
// ════════════════════════════════════════════════
const EMAIL_REGEX = /^[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;

const DOMAIN_TYPOS = {
  'gmial.com':'gmail.com','gmal.com':'gmail.com','gmai.com':'gmail.com','gamil.com':'gmail.com',
  'gnail.com':'gmail.com','gmail.co':'gmail.com','gmail.con':'gmail.com','gmail.cm':'gmail.com','gmail.om':'gmail.com',
  'yaho.com':'yahoo.com','yahooo.com':'yahoo.com','yahoo.con':'yahoo.com','yahoo.co':'yahoo.com',
  'hotmial.com':'hotmail.com','hotmal.com':'hotmail.com','hotmail.con':'hotmail.com',
  'outlok.com':'outlook.com','outloo.com':'outlook.com','outlook.con':'outlook.com',
  'icloud.con':'icloud.com','iclod.com':'icloud.com'
};

// Ask Google's public DNS whether the domain can receive email.
// Returns true / false, or null when the check itself couldn't run
// (offline, blocked by a firewall) — in that case we don't block the user.
async function domainAcceptsMail(domain) {
  async function dns(type) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    try {
      const res = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=${type}`, { signal: ctrl.signal });
      return res.ok ? await res.json() : null;
    } finally { clearTimeout(timer); }
  }
  try {
    const mx = await dns('MX');
    if (!mx) return null;
    if (mx.Status === 3) return false;          // NXDOMAIN — the domain doesn't exist
    if (mx.Status !== 0) return null;
    const records = (mx.Answer || []).filter(a => a.type === 15);
    if (records.length) {
      // "Null MX" (priority 0, host ".") means the domain explicitly accepts no mail
      return !records.every(a => /^0\s+\.?$/.test(String(a.data).trim()));
    }
    const a = await dns('A');                   // no MX → mail falls back to the A record
    return a ? (a.Answer || []).some(r => r.type === 1) : null;
  } catch (e) {
    return null;
  }
}

// Returns { ok: boolean, msg: string }
async function validateEmail(rawEmail, { checkDuplicate = false } = {}) {
  const email = rawEmail.trim().toLowerCase();
  if (!email) return { ok: false, msg: 'Please enter your email address.' };
  if (!EMAIL_REGEX.test(email) || email.includes('..')) {
    return { ok: false, msg: 'That doesn\'t look like a valid email address (example: juan@gmail.com).' };
  }
  const domain = email.split('@')[1];
  if (DOMAIN_TYPOS[domain]) {
    return { ok: false, msg: `Did you mean ${email.split('@')[0]}@${DOMAIN_TYPOS[domain]}? "${domain}" looks like a typo.` };
  }
  const acceptsMail = await domainAcceptsMail(domain);
  if (acceptsMail === false) {
    return { ok: false, msg: `The domain "${domain}" doesn't exist or can't receive email. Please check the spelling.` };
  }
  if (checkDuplicate) {
    // 'none' | 'unconfirmed' | 'confirmed'. An unconfirmed address may sign up
    // again — Supabase simply re-sends the confirmation link.
    const { data, error } = await sb.rpc('email_status', { p_email: email });
    if (!error && data === 'confirmed') {
      return { ok: false, msg: 'This email is already registered. Sign in instead, or use "Forgot password?".' };
    }
  }
  return { ok: true, msg: '' };
}

// Live feedback while typing the registration email
async function liveCheckEmail(value) {
  const hint = document.getElementById('r-email-hint');
  if (!hint || !value.trim()) return;
  hint.style.color = 'var(--t3)';
  hint.textContent = 'Checking email...';
  const result = await validateEmail(value, { checkDuplicate: true });
  if (document.getElementById('r-email').value.trim() !== value.trim()) return; // user kept typing
  hint.style.color = result.ok ? 'var(--green, #2E7D32)' : 'var(--red-d)';
  hint.textContent = result.ok
    ? '✓ Looks good. We\'ll send a confirmation link to this address.'
    : result.msg;
}
function clearEmailHint() {
  const hint = document.getElementById('r-email-hint');
  if (!hint) return;
  hint.style.color = 'var(--t3)';
  hint.textContent = 'A confirmation link will be sent to this address. You must click it before you can sign in.';
}

// Turn Supabase error messages into something a member understands,
// and log the technical reason for whoever is maintaining the app.
function friendlyAuthError(error) {
  const m = (error && error.message ? error.message : String(error)).toLowerCase();
  console.error('[Supabase]', error);
  if (m.includes('invalid login credentials'))  return 'Incorrect email/Admin ID or password.';
  if (m.includes('banned') || m.includes('archived')) return 'This account has been archived. Please contact an HR Calabarzon admin.';
  if (m.includes('email not confirmed'))        return 'Please confirm your email first — open the link we sent to your inbox (check Spam too).';
  if (m.includes('already registered'))         return 'This email is already registered. Sign in instead, or use "Forgot password?".';
  if (m.includes('security purposes') || m.includes('only request this after'))
    return 'Please wait about a minute before requesting another link.';
  if (m.includes('rate limit') || m.includes('too many') || (error && error.status === 429))
    return 'Too many emails were requested. Please wait a while and try again. (Admin: Supabase\'s built-in mailer allows only a few emails per hour — set up custom SMTP.)';
  if (m.includes('not authorized') || m.includes('error sending'))
    return 'We couldn\'t send the email. (Admin: Supabase\'s built-in mailer only delivers to your Supabase team members — set up custom SMTP under Authentication → Emails → SMTP Settings.)';
  if (m.includes('database error'))
    return 'The account could not be saved. (Admin: run the supabase_setup.sql script in the SQL Editor — the profile trigger is failing.)';
  if (m.includes('password should be') || m.includes('weak password'))
    return 'Password is too weak. Use at least 6 characters.';
  if (m.includes('failed to fetch') || m.includes('network'))
    return 'Can\'t reach the server. Check your internet connection and your SUPABASE_URL in script.js.';
  return error && error.message ? error.message : 'Something went wrong. Please try again.';
}

// ════════════════════════════════════════════════
// SESSION / PROFILE
// ════════════════════════════════════════════════
function makeInitials(name) {
  return (name || '').split(' ').filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || 'ME';
}

// Reads the row for this user from public.profiles (created by the SQL trigger)
async function loadProfile(user) {
  const { data, error } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (error) console.error('[Supabase] Could not load profile:', error);
  const meta = user.user_metadata || {};
  const p = data || {};
  const name = p.full_name || meta.full_name || user.email;
  return {
    uid:      user.id,
    id:       p.member_id || '—',
    role:     p.role || 'member',
    name,
    initials: makeInitials(name),
    email:    user.email,
    province: p.province || meta.province || '',
    company:  p.company  || meta.company  || '',
    department: p.department || meta.department || '',
    position: p.position || meta.position || '',
    status:   p.status || 'Active'
  };
}

// ════════════════════════════════════════════════
// ACTIVITY LOGS  (tables created by supabase/03_logs.sql)
//   member_attendance_logs / admin_attendance_logs → sign-in & sign-out
//   admin_activity_logs                            → what admins changed
// Logging never blocks the user: failures only show in the console.
// ════════════════════════════════════════════════
async function logSignIn(method) {
  try {
    const { error } = await sb.rpc('log_sign_in', { p_method: method, p_user_agent: navigator.userAgent });
    if (error) console.error('[Supabase] sign-in log failed:', error);
  } catch (e) { console.error('[Supabase] sign-in log failed:', e); }
}
async function logSignOut() {
  try {
    const { error } = await sb.rpc('log_sign_out', { p_user_agent: navigator.userAgent });
    if (error) console.error('[Supabase] sign-out log failed:', error);
  } catch (e) { console.error('[Supabase] sign-out log failed:', e); }
}
// Failed attempts go to login_audit (wrong password, unconfirmed email…)
function logFailedLogin(identifier, reason) {
  sb.rpc('log_failed_login', { p_identifier: identifier, p_reason: reason, p_user_agent: navigator.userAgent })
    .then(({ error }) => { if (error) console.error('[Supabase] failed-login log failed:', error); });
}
// Call from any admin action: logAdminAction('Published session', title, { extra: 'info' })
function logAdminAction(action, target = null, details = null) {
  if (currentRole !== 'admin' || !loggedInUser) return;
  sb.rpc('log_admin_action', { p_action: action, p_target: target, p_details: details })
    .then(({ error }) => { if (error) console.error('[Supabase] admin activity log failed:', error); });
}

// loginMode: 'admin' when the user typed an Admin ID, 'member' for email, null for a restored session
// HITPAY_AUTHENTICATION_LIFECYCLE

let hitPayAuthenticatedUserId = null;

// HITPAY_MEMBER_PAYMENT_ISOLATION_V1

var memberPaymentOwnerId = null;
var memberPaymentAuthUserId = null;
var memberPaymentAuthGeneration = 0;
var memberPaymentLoadGeneration = 0;
var memberDashboardLoadGeneration = 0;
var memberPaymentActionGeneration = 0;
var memberPaymentActiveAction = null;

function currentMemberPaymentIdentity() {
  if (
    currentRole !== 'member' ||
    !loggedInUser?.uid ||
    memberPaymentAuthUserId !== loggedInUser.uid
  ) {
    return null;
  }

  return loggedInUser.uid;
}

function captureMemberPaymentContext() {
  const userId = currentMemberPaymentIdentity();

  if (!userId) return null;

  return {
    userId,
    generation: memberPaymentAuthGeneration || 0
  };
}

function isCurrentMemberPaymentContext(context) {
  return !!context &&
    context.userId === currentMemberPaymentIdentity() &&
    context.generation ===
      (memberPaymentAuthGeneration || 0);
}

async function verifyMemberPaymentContext(context) {
  if (!isCurrentMemberPaymentContext(context)) {
    return false;
  }

  try {
    const { data, error } = await sb.auth.getSession();

    return !error &&
      data?.session?.user?.id === context.userId &&
      isCurrentMemberPaymentContext(context);

  } catch (error) {
    return false;
  }
}

function ownsMemberPaymentCache() {
  const userId = currentMemberPaymentIdentity();

  return !!userId &&
    memberPaymentOwnerId === userId &&
    !!memberPayments;
}

let cpGeneration = 0;
let cpContext = null;
let cpNodes = [];
let cpDetailGeneration = 0;

function invalidateCareerPathState() {
  ++cpGeneration;
  ++cpDetailGeneration;

  cpContext = null;
  cpNodes = [];

  for (const id of [
    'm-tree-filters',
    'm-skill-tree',
    'm-ni-icon',
    'm-ni-title',
    'm-ni-body',
    'm-ni-prog'
  ]) {
    const element = document.getElementById(id);
    if (element) element.textContent = '';
  }

  for (const id of [
    'm-car-level',
    'm-car-position',
    'm-car-rank'
  ]) {
    const element = document.getElementById(id);
    if (element) element.textContent = '—';
  }

  document.getElementById('m-node-modal')
    ?.classList.remove('open');
}

function invalidateMemberPaymentState() {
  invalidateCareerPathState();

  if (
    typeof closeEcmCertificate === 'function' &&
    typeof ecmDetailsState !== 'undefined'
  ) {
    closeEcmCertificate();
  }
  memberPaymentAuthGeneration =
    (memberPaymentAuthGeneration || 0) + 1;

  memberPaymentLoadGeneration =
    (memberPaymentLoadGeneration || 0) + 1;

  memberDashboardLoadGeneration =
    (memberDashboardLoadGeneration || 0) + 1;

  memberPaymentActionGeneration =
    (memberPaymentActionGeneration || 0) + 1;

  memberPaymentOwnerId = null;
  memberPaymentAuthUserId = null;
  memberPaymentActiveAction = null;

  memberPayments = null;
  memberData = null;
  payingSessionId = null;

  for (const id of [
    'mpay-paid',
    'mpay-due',
    'mpay-count',
    'm-registered-count'
  ]) {
    const element = document.getElementById(id);

    if (element) element.textContent = '—';
  }

  const dueLabel =
    document.getElementById('mpay-due-lbl');

  if (dueLabel) {
    dueLabel.textContent = 'Awaiting Payment';
  }

  for (const id of [
    'mpay-dues',
    'mpay-tbody',
    'm-history',
    'm-registered-sessions'
  ]) {
    const element = document.getElementById(id);

    if (element) element.textContent = '';
  }

  const search =
    document.getElementById('mpay-search');

  if (search) search.value = '';

  const status =
    document.getElementById('mpay-status');

  if (status) status.value = '';

  const badge =
    document.getElementById('m-nb-pay');

  if (badge) {
    badge.textContent = '';
    badge.style.display = 'none';
  }
}



function clearHitPayInterface(clearReturn = true) {
  invalidateAdminPaymentState();

  invalidateMemberPaymentState();


  try {

    if (typeof GameChangerPaymentUI !== 'undefined') {

      GameChangerPaymentUI.reset();

    }

    if (
      clearReturn &&
      typeof GameChangerPaymentReturn !== 'undefined'
    ) {

      GameChangerPaymentReturn.reset();

    }

  } catch (error) {

    console.error(
      '[HitPay Sandbox] Interface reset failed.'
    );

  }

}

function handleHitPayAuthenticatedSession(user) {

  if (!user?.id) return;

  if (
    hitPayAuthenticatedUserId &&
    hitPayAuthenticatedUserId !== user.id
  ) {

    clearHitPayInterface(true);

  }

  hitPayAuthenticatedUserId = user.id;

  if (currentRole !== 'member') {

    clearHitPayInterface(true);

    return;

  }

  // Run after authentication and dashboard initialization.
  // Never request payment status inside the Supabase
  // authentication state-change callback.

  setTimeout(() => {

    if (
      hitPayAuthenticatedUserId !== user.id ||
      currentRole !== 'member' ||
      !loggedInUser
    ) {

      return;

    }

    if (
      typeof GameChangerPaymentReturn !== 'undefined'
    ) {

      GameChangerPaymentReturn
        .handleAuthenticatedReturn()
        .catch(() => {

          console.error(
            '[HitPay Sandbox] Return handling failed.'
          );

        });

    }

  }, 0);

}

async function startSession(user, loginMode) {
  const profile = await loadProfile(user);
  if (profile.status === 'Archived') {
    await sb.auth.signOut();
    throw new Error('This account has been archived. Please contact an HR Calabarzon admin.');
  }
  if (loginMode === 'admin' && profile.role !== 'admin') {
    logFailedLogin(profile.id, 'not an admin account');
    await sb.auth.signOut();
    throw new Error('This Admin ID does not belong to an admin account.');
  }
  const {
    data: activeAuth,
    error: activeAuthError
  } = await sb.auth.getSession();

  if (
    activeAuthError ||
    activeAuth?.session?.user?.id !== user.id
  ) {
    throw new Error(
      'Your authenticated session has changed. Please sign in again.'
    );
  }

  if (
    loggedInUser?.uid !== profile.uid ||
    memberPaymentAuthUserId !== profile.uid ||
    profile.role !== 'member'
  ) {
    invalidateMemberPaymentState();
  }

  loggedInUser = profile;
  currentRole  = profile.role === 'admin' ? 'admin' : 'member';

  // Bind the payment lifecycle before enterApp()
  // starts asynchronous dashboard requests.

  memberPaymentAuthUserId =
    currentRole === 'member' ? user.id : null;

  hitPayAuthenticatedUserId = user.id;

  enterApp();

  // Process payment returns only after successful login.

  handleHitPayAuthenticatedSession(user);
  // A typed login is always logged. A restored session (page reload) only
  // starts a new row if the user has no recent open sign-in.
  logSignIn(loginMode ? 'password' : 'session_restored');
}

let pendingConfirmEmail = null;

async function doLogin() {
  const cred = document.getElementById('l-cred').value.trim();
  const p    = document.getElementById('l-pass').value;
  const err  = document.getElementById('login-err');
  err.style.display = 'none';

  if (!cred || !p) {
    showLoginErr('Please enter your ' + (currentRole === 'admin' ? 'Admin ID' : 'email address') + ' and password.');
    return;
  }
  const loginMode = isAdminId(cred) ? 'admin' : 'member';
  if (loginMode === 'member' && !EMAIL_REGEX.test(cred)) {
    showLoginErr('Please enter a valid email address. Admin IDs use the format ADM-YYYY-NNNN.');
    return;
  }

  const btn = document.getElementById('login-btn');
  const origText = btn.textContent;
  btn.textContent = 'Signing in...'; btn.disabled = true;

  try {
    // Supabase signs in with an EMAIL, so an Admin ID is first translated
    // to the admin's email by the get_login_email() SQL function.
    let email = cred.toLowerCase();
    if (loginMode === 'admin') {
      const { data, error } = await sb.rpc('get_login_email', { p_member_id: cred.toUpperCase() });
      if (error) throw error;
      if (!data) { logFailedLogin(cred, 'admin id not found'); showLoginErr('Admin ID not found.'); return; }
      email = data;
    }

    const { data, error } = await sb.auth.signInWithPassword({ email, password: p });
    if (error) {
      if (error.message.toLowerCase().includes('email not confirmed')) {
        logFailedLogin(cred, 'email not confirmed');
        pendingConfirmEmail = email;
        showLoginErrHtml('Please confirm your email first — open the link we sent to your inbox (check Spam too).<br><a style="font-weight:700;cursor:pointer;text-decoration:underline;" onclick="resendConfirmation()">Resend confirmation email</a>');
        return;
      }
      if (error.message.toLowerCase().includes('invalid login credentials')) logFailedLogin(cred, 'wrong password');
      showLoginErr(friendlyAuthError(error));
      return;
    }
    await startSession(data.user, loginMode);
  } catch (e) {
    showLoginErr(friendlyAuthError(e));
  } finally {
    btn.textContent = origText; btn.disabled = false;
  }
}

async function resendConfirmation() {
  if (!pendingConfirmEmail) return;
  const { error } = await sb.auth.resend({
    type: 'signup',
    email: pendingConfirmEmail,
    options: { emailRedirectTo: EMAIL_LINK_URL }
  });
  if (error) showLoginErr(friendlyAuthError(error));
  else showToast(`Confirmation email re-sent to ${pendingConfirmEmail}.`, 'success', 5000);
}

function enterApp() {
  document.getElementById('login-page').style.display = 'none';
  document.getElementById('register-page').style.display = 'none';
  const first = loggedInUser.name.split(' ')[0];
  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };

  if (currentRole === 'admin') {
    document.getElementById('admin-app').style.display = 'flex';
    document.getElementById('a-date').textContent = todayStr();
    setText('a-user-av', loggedInUser.initials);
    setText('a-tb-av', loggedInUser.initials);
    setText('a-user-name', loggedInUser.name);
    setText('a-user-id', loggedInUser.id);
    setText('a-welcome-name', `${greeting()}, ${first}! 👋`);
    loadAdminData();
  } else {
    document.getElementById('member-app').style.display = 'flex';
    document.getElementById('m-today').textContent = todayStr();
    setText('m-welcome-name', `Hi, ${first}! 👋`);
    setText('m-user-name', loggedInUser.name);
    setText('m-user-id', loggedInUser.id);
    setText('m-user-av', loggedInUser.initials);
    setText('m-tb-av', loggedInUser.initials);
    setText('m-prof-av', loggedInUser.initials);
    setText('m-prof-name', loggedInUser.name);
    setText('m-prof-id', loggedInUser.id);
    setText('m-prof-fullname', loggedInUser.name);
    setText('m-prof-email', loggedInUser.email);
    setText('m-prof-province', loggedInUser.province || '—');
    setText('m-prof-company', loggedInUser.company || '—');
    loadMemberData();
  }
  showToast(`Welcome back, ${first}!`, 'success');
}

function greeting() {
  const h = Number(new Date().toLocaleString('en-PH', { hour: 'numeric', hour12: false, timeZone: 'Asia/Manila' }));
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

function showLoginErr(msg) {
  const el = document.getElementById('login-err');
  el.textContent = msg; el.style.display = 'block';
  showLoginOk('');
}
function showLoginOk(msg) {
  const el = document.getElementById('login-ok'); if (!el) return;
  el.textContent = msg || ''; el.style.display = msg ? 'block' : 'none';
}
function showLoginErrHtml(html) {
  const el = document.getElementById('login-err');
  el.innerHTML = html; el.style.display = 'block';
}

function switchToLogin() {

  // Clear payment state before leaving the member account.

  hitPayAuthenticatedUserId = null;

  clearHitPayInterface(true);

  const hadUser = !!loggedInUser;
  (async () => {
    if (hadUser) await logSignOut();          // needs the session, so it runs first
    await sb.auth.signOut();
  })().catch(e => console.error('[Supabase] sign-out failed', e));

  document.getElementById('member-app').style.display = 'none';
  document.getElementById('admin-app').style.display = 'none';
  document.getElementById('register-page').style.display = 'none';
  document.getElementById('login-page').style.display = 'flex';
  resetBot();
  stopCountdown();
  loggedInUser = null;
  memberData = null;
  memberPayments = null;
  adminData = null;
  adminMe = null;
  adminMembers = null;
  closeActMenu();

  currentRole = 'member';
  const credEl = document.getElementById('l-cred');
  if (credEl) { credEl.value = ''; credEl.className = 'fi member-mode'; }
  const passEl = document.getElementById('l-pass');
  if (passEl) { passEl.value = ''; passEl.className = 'fi member-mode'; }
  const hintBox = document.getElementById('cred-hint-box');
  if (hintBox) { hintBox.className = 'cred-hint-box'; hintBox.innerHTML = '<strong>Member login</strong> — use your registered email address.<br><span style="color:var(--t3);">e.g. yourname@hrcalabarzon.ph</span>'; }
  const btn = document.getElementById('login-btn');
  if (btn) { btn.className = 'login-btn-base login-btn-member'; btn.textContent = 'Sign In →'; }
  const err = document.getElementById('login-err');
  if (err) err.style.display = 'none';
}

function todayStr() {
  return new Date().toLocaleDateString('en-PH',{weekday:'long',year:'numeric',month:'long',day:'numeric'});
}

// ════════════════════════════════════════════════
// FORGOT PASSWORD
// Step 1: user enters email (or Admin ID) → Supabase emails a reset link
// Step 2: link opens this page → "Set a new password" modal → updateUser()
// ════════════════════════════════════════════════
function handleForgotPassword() {
  const typed = document.getElementById('l-cred').value.trim();
  document.getElementById('fp-email').value = typed;
  const msg = document.getElementById('fp-msg');
  msg.style.display = 'none';
  openMo('forgot-modal');
  setTimeout(() => document.getElementById('fp-email').focus(), 50);
}

function showFpMsg(text, ok) {
  const msg = document.getElementById('fp-msg');
  msg.textContent = text;
  msg.style.background = ok ? 'var(--green-l, #E8F5E9)' : 'var(--red-l)';
  msg.style.color      = ok ? 'var(--green, #2E7D32)'   : 'var(--red-d)';
  msg.style.display = 'block';
}

function maskEmail(email) {
  const [u, d] = email.split('@');
  return (u.length <= 2 ? u[0] + '*' : u.slice(0, 2) + '*'.repeat(Math.max(1, u.length - 2))) + '@' + d;
}

// Finds the REGISTERED email of the account (07_password_reset.sql).
// Falls back to the older lookups if 07 has not been run yet.
async function findResetTarget(input) {
  const { data, error } = await sb.rpc('password_reset_target', { p_identifier: input });
  if (!error && data) return data;
  if (isAdminId(input)) {
    const r = await sb.rpc('get_login_email', { p_member_id: input.toUpperCase() });
    if (r.error) throw r.error;
    return r.data ? { found: true, admin_id: true, email: r.data } : { found: false, admin_id: true };
  }
  const r = await sb.rpc('email_status', { p_email: input.toLowerCase() });
  return { found: r.error ? true : r.data !== 'none', admin_id: false, email: input.toLowerCase() };
}

let resetCooldownUntil = 0;
function startResetCooldown(btn) {
  resetCooldownUntil = Date.now() + 60000;
  const tick = () => {
    const left = Math.ceil((resetCooldownUntil - Date.now()) / 1000);
    if (left <= 0) { btn.disabled = false; btn.textContent = 'Send reset link'; return; }
    btn.disabled = true; btn.textContent = `Resend in ${left}s`;
    setTimeout(tick, 1000);
  };
  tick();
}

async function sendResetLink() {
  const input = document.getElementById('fp-email').value.trim();
  const btn = document.getElementById('fp-btn');
  if (!input) { showFpMsg('Please enter your registered email address or Admin ID.', false); return; }
  if (!isAdminId(input) && !EMAIL_REGEX.test(input.toLowerCase())) {
    showFpMsg('Enter the email address you registered with (members), or your Admin ID in the format ADM-YYYY-NNNN (admins).', false);
    return;
  }
  if (Date.now() < resetCooldownUntil) return;

  btn.disabled = true; btn.textContent = 'Sending...';
  let sent = false;
  try {
    const target = await findResetTarget(input);
    if (!target.found) {
      showFpMsg(target.admin_id ? 'That Admin ID was not found. Check the format ADM-YYYY-NNNN.'
                                : 'No account is registered with this email. Check the spelling, or create an account.', false);
      return;
    }
    if (target.archived) {
      showFpMsg('This account has been archived, so its password can\'t be reset. Please contact an HR Calabarzon admin.', false);
      return;
    }

    const { error } = await sb.auth.resetPasswordForEmail(target.email, { redirectTo: EMAIL_LINK_URL });
    if (error) { showFpMsg(friendlyAuthError(error), false); return; }

    sent = true;
    const shown = target.admin_id ? maskEmail(target.email) : target.email;
    showFpMsg(`✓ A reset link was sent to the registered email ${shown}. Open the email and click the link to set a new password (check Spam/Promotions too). The link works once and expires after 1 hour.`, true);
    startResetCooldown(btn);
  } catch (e) {
    showFpMsg(friendlyAuthError(e), false);
  } finally {
    if (!sent) { btn.disabled = false; btn.textContent = 'Send reset link'; }
  }
}

function openResetModal() {
  document.getElementById('rp-msg').style.display = 'none';
  document.getElementById('login-page').style.display = 'flex';
  document.getElementById('member-app').style.display = 'none';
  document.getElementById('admin-app').style.display = 'none';
  openMo('reset-modal');
}

async function saveNewPassword() {
  const p1 = document.getElementById('rp-pass').value;
  const p2 = document.getElementById('rp-pass2').value;
  const msg = document.getElementById('rp-msg');
  const btn = document.getElementById('rp-btn');
  msg.style.display = 'none';
  const fail = t => { msg.textContent = t; msg.style.display = 'block'; };

  if (p1.length < 6) return fail('Password must be at least 6 characters.');
  if (p1 !== p2)     return fail('Passwords do not match.');

  btn.disabled = true; btn.textContent = 'Saving...';
  const { error } = await sb.auth.updateUser({ password: p1 });
  btn.disabled = false; btn.textContent = 'Save new password';
  if (error) return fail(friendlyAuthError(error));

  await sb.auth.signOut();
  document.getElementById('rp-pass').value = '';
  document.getElementById('rp-pass2').value = '';
  closeMo('reset-modal');
  cleanUrl();
  showToast('Password updated! Sign in with your new password.', 'success', 5000);
}

// ════════════════════════════════════════════════
// REGISTRATION
// ════════════════════════════════════════════════
// REGISTRATION_CONSENT_V1

let registrationInProgress = false;

const registrationPolicies = {
  "terms": {
    "title": "Terms and Conditions",
    "sections": [
      {
        "heading": "1. Purpose and Scope",
        "text": "GameChanger is a training and professional development platform for HR Calabarzon. It supports member account management, training sessions, registration, attendance monitoring, payments, Career Path progression, and certificate issuance. These terms govern the responsible use of the platform."
      },
      {
        "heading": "2. Account Registration and Responsibilities",
        "text": "Members must provide accurate and current personal and professional information during registration. Members are responsible for protecting their login credentials and must not share their accounts or impersonate another person. Suspected unauthorized account activity should be reported to the platform administrator."
      },
      {
        "heading": "3. Acceptable Use",
        "text": "Users must respect other members, administrators, and training facilitators. Unauthorized access, fraudulent transactions, manipulation of attendance records, misuse of certificates, harassment, and attempts to bypass platform restrictions are prohibited."
      },
      {
        "heading": "4. Training Registration and Participation",
        "text": "Training participation is subject to session availability, registration requirements, capacity limits, schedules, and applicable eligibility conditions. Members are responsible for reviewing session details before registering and following the instructions provided by training organizers."
      },
      {
        "heading": "5. Payments and Transaction Verification",
        "text": "Certain training sessions may require an admission fee. Payments processed through HitPay are subject to transaction verification. A pending or unsuccessful payment does not establish confirmed paid registration. Members should review payment details before proceeding. Cancellation and refund concerns must be referred to the authorized organizer under the applicable session and payment policies."
      },
      {
        "heading": "6. Attendance and Career Path Progression",
        "text": "Career Path progression is based on qualifying verified attendance and applicable training requirements. Payment or registration alone does not establish attendance or mastery. Members must satisfy the required attendance threshold and complete the necessary sessions within each expertise area to unlock succeeding mastery tiers."
      },
      {
        "heading": "7. Certificate Eligibility and Issuance",
        "text": "Certificates are subject to verified attendance, registration eligibility, and applicable completion requirements. Members must not alter, misrepresent, or misuse issued certificates. Certificate availability depends on the applicable issuance and verification process."
      },
      {
        "heading": "8. Account Restrictions and Administration",
        "text": "Authorized administrators may manage account status and platform access according to organizational policies. Accounts may be restricted, suspended, or archived when appropriate. Administrative access is governed by assigned roles and permissions."
      },
      {
        "heading": "9. Platform Availability and Changes",
        "text": "GameChanger may experience maintenance, technical interruptions, or limitations involving external service providers. Training schedules, features, and policies may be updated when necessary. Users should review applicable notices and current policies."
      },
      {
        "heading": "10. Questions and Support",
        "text": "Questions concerning accounts, training sessions, payments, attendance, Career Path progression, certificates, or these terms should be directed to the authorized HR Calabarzon platform administrator or designated organizational representative."
      }
    ]
  },
  "privacy": {
    "title": "Data Privacy Policy",
    "sections": [
      {
        "heading": "1. Purpose and Scope",
        "text": "This policy describes how personal information may be processed through GameChanger to support HR Calabarzon training and professional development activities. It is intended to promote transparency and responsible handling of personal information in accordance with applicable Philippine privacy requirements."
      },
      {
        "heading": "2. Information Collected",
        "text": "The platform processes information provided during registration and profile management, including names, email addresses, contact information, province, company, department, position, and assigned expertise. Account identifiers, authentication information, registration records, attendance records, payment references, Career Path progress, and certificate records may also be processed."
      },
      {
        "heading": "3. Purposes of Processing",
        "text": "Information is processed to establish and manage accounts, authenticate users, administer training sessions, verify registration and payment eligibility, monitor attendance, calculate Career Path progression, issue certificates, support authorized reporting, and maintain platform operations."
      },
      {
        "heading": "4. Payment Information",
        "text": "For paid training sessions, GameChanger uses HitPay to facilitate payment processing. Relevant transaction references, amounts, payment statuses, and verification records may be maintained for registration and administrative purposes. Payment information submitted directly to the payment provider is subject to that provider's applicable privacy and security practices."
      },
      {
        "heading": "5. Zoom and Attendance Information",
        "text": "Training sessions may use Zoom. Information associated with meeting participation, participant identity, attendance duration, and session completion may be processed to verify attendance and determine eligibility for Career Path progression and certificates. Zoom services are also subject to their applicable privacy policies."
      },
      {
        "heading": "6. Career Path and Certificate Records",
        "text": "Verified training participation may contribute to Career Path progression within the relevant expertise area. Completion and certificate records may be maintained to support professional development, certificate issuance, verification, and authorized administrative reporting."
      },
      {
        "heading": "7. Access and Service Providers",
        "text": "Personal information may be accessed by authorized personnel according to their assigned responsibilities and permissions. GameChanger uses service providers such as Supabase, Vercel, HitPay, and Zoom for applicable platform operations. Information may be processed by these providers as necessary to deliver their respective services."
      },
      {
        "heading": "8. Data Protection and Retention",
        "text": "The platform uses authentication and role-based access controls to help restrict unauthorized access. No electronic system can guarantee absolute security. Personal information should be retained only as necessary for legitimate operational purposes and applicable obligations, subject to approved organizational retention and disposal policies."
      },
      {
        "heading": "9. Data Subject Rights",
        "text": "Subject to applicable requirements and limitations under the Philippine Data Privacy Act of 2012 (Republic Act No. 10173), individuals may have rights to be informed, access their personal information, request correction, object to certain processing, request erasure or blocking where applicable, exercise data portability, seek damages, and lodge a complaint with the National Privacy Commission."
      },
      {
        "heading": "10. Privacy Inquiries and Policy Updates",
        "text": "Members may direct privacy inquiries, correction requests, and concerns regarding personal information to the authorized platform administrator or designated organizational privacy representative. This policy may be updated to reflect changes in platform operations, organizational requirements, or applicable law."
      }
    ]
  }
};

function hasRegistrationConsent() {
  return (
    document.getElementById('r-terms')?.checked === true &&
    document.getElementById('r-privacy')?.checked === true
  );
}

function updateRegistrationConsent() {
  const accepted = hasRegistrationConsent();

  document.getElementById('register-btn').disabled =
    registrationInProgress || !accepted;

  document.getElementById('r-terms').disabled =
    registrationInProgress;

  document.getElementById('r-privacy').disabled =
    registrationInProgress;

  document.getElementById('r-consent-hint').textContent =
    accepted
      ? 'Both policies accepted.'
      : 'Please accept both policies to continue.';
}

function resetRegistrationConsent() {
  document.getElementById('r-terms').checked = false;
  document.getElementById('r-privacy').checked = false;
  updateRegistrationConsent();
}

function openRegistrationPolicy(type) {
  const policy = registrationPolicies[type];

  if (!policy) return;

  document.getElementById('r-policy-title').textContent =
    policy.title;

  const content = document.getElementById('r-policy-content');

  content.replaceChildren();

  policy.sections.forEach(section => {
    const article = document.createElement('section');
    article.className = 'registration-policy-section';

    const heading = document.createElement('h3');
    heading.textContent = section.heading;

    const paragraph = document.createElement('p');
    paragraph.textContent = section.text;

    article.append(heading, paragraph);
    content.appendChild(article);
  });

  const dialog = document.getElementById('r-policy-dialog');

  if (!dialog.open) dialog.showModal();

  content.scrollTop = 0;
}

function closeRegistrationPolicy() {
  const dialog = document.getElementById('r-policy-dialog');

  if (dialog.open) dialog.close();
}

function showRegisterPage() {
  if (!registrationInProgress) resetRegistrationConsent();
  document.getElementById('login-page').style.display = 'none';
  document.getElementById('register-page').style.display = 'flex';
  document.getElementById('register-err').style.display = 'none';
  window.scrollTo(0, 0);
}
function showLoginPage() {
  closeRegistrationPolicy();
  resetRegistrationConsent();
  document.getElementById('register-page').style.display = 'none';
  document.getElementById('login-page').style.display = 'flex';
  window.scrollTo(0, 0);
}
function showRegisterErr(msg) {
  const el = document.getElementById('register-err');
  el.textContent = msg; el.style.display = 'block';
}

async function handleRegister() {
  if (registrationInProgress) return;

  if (!hasRegistrationConsent()) {
    showRegisterErr(
      'Please accept both the Terms and Conditions and Data Privacy Policy.'
    );
    updateRegistrationConsent();
    return;
  }

  const fullName    = document.getElementById('r-fullname').value.trim();
  const email       = document.getElementById('r-email').value.trim().toLowerCase();
  const pass        = document.getElementById('r-pass').value;
  const pass2       = document.getElementById('r-pass2').value;
  const province    = document.getElementById('r-province').value;
  const company     = document.getElementById('r-company').value.trim();
  const department  = document.getElementById('r-department').value.trim();
  const position    = document.getElementById('r-position').value.trim();

  document.getElementById('register-err').style.display = 'none';

  if (!fullName || !email || !pass || !pass2 || !province || !company || !department || !position) {
    showRegisterErr('Please fill in all fields.');
    return;
  }
  if (pass.length < 6) { showRegisterErr('Password must be at least 6 characters.'); return; }
  if (pass !== pass2)  { showRegisterErr('Passwords do not match.'); return; }

  const btn = document.getElementById('register-btn');
  const origText = btn.textContent;
  registrationInProgress = true;
  btn.textContent = 'Checking email...';
  updateRegistrationConsent();

  try {
    const check = await validateEmail(email, { checkDuplicate: true });
    if (!check.ok) { showRegisterErr(check.msg); return; }

    if (!hasRegistrationConsent()) {
      showRegisterErr('Both policies must be accepted.');
      return;
    }

    btn.textContent = 'Creating account...';

    // Creates the user in Authentication → Users and sends the confirmation email.
    // The extra fields go into user metadata; the SQL trigger copies them
    // into public.profiles and assigns a member ID (HRC-YYYY-NNNN).
    const { data, error } = await sb.auth.signUp({
      email,
      password: pass,
      options: {
        emailRedirectTo: EMAIL_LINK_URL,
        data: { full_name: fullName, province, company, department, position }
      }
    });
    if (error) { showRegisterErr(friendlyAuthError(error)); return; }

    // Supabase hides duplicates by returning a user with no identities
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      showRegisterErr('This email is already registered. Sign in instead, or use "Forgot password?".');
      return;
    }

    if (data.session) {
      // "Confirm email" is switched OFF in Supabase, so nobody verifies the address.
      console.warn('Supabase "Confirm email" is disabled — fake emails can register. Turn it on in Authentication → Sign In / Providers → Email.');
      await sb.auth.signOut();
    }

    ['r-fullname','r-email','r-pass','r-pass2','r-company','r-department','r-position'].forEach(id => {
      document.getElementById(id).value = '';
    });
    document.getElementById('r-province').value = '';
    clearEmailHint();

    showLoginPage();
    document.getElementById('l-cred').value = email;
    detectCredential(email);
    showToast(`Account created! We sent a confirmation link to ${email}. Click it, then sign in.`, 'success', 7000);
  } catch (e) {
    showRegisterErr(friendlyAuthError(e));
  } finally {
    registrationInProgress = false;
    btn.textContent = origText;
    updateRegistrationConsent();
  }
}

// ════════════════════════════════════════════════
// AUTH STARTUP
// Restores a logged-in session, and handles people arriving
// from the "confirm email" or "reset password" links.
// ════════════════════════════════════════════════
sb.auth.onAuthStateChange((event, session) => {
  // Keep this callback synchronous (Supabase recommendation)
  if (event === 'PASSWORD_RECOVERY') openResetModal();

  if (event === 'SIGNED_OUT') {

    hitPayAuthenticatedUserId = null;

    clearHitPayInterface(true);

  }

  if (
    session?.user?.id &&
    (
      (
        hitPayAuthenticatedUserId &&
        session.user.id !== hitPayAuthenticatedUserId
      ) ||
      (
        memberPaymentAuthUserId &&
        session.user.id !== memberPaymentAuthUserId
      ) ||
      (
        loggedInUser?.uid &&
        session.user.id !== loggedInUser.uid
      )
    )
  ) {

    hitPayAuthenticatedUserId = null;

    clearHitPayInterface(true);

  }

});

(async function initAuth() {
  // Registration link shared by an admin: …/index.html#register
  if (window.location.hash === '#register') {
    cleanUrl();
    showRegisterPage();
  }
  if (ARRIVED_FROM.error) {
    showToast(/expired|invalid/i.test(ARRIVED_FROM.error)
      ? 'That link has expired or was already used. If you were confirming your email, try signing in — you can request a new confirmation link there. For a password reset, use "Forgot password?" again.'
      : `Link problem: ${ARRIVED_FROM.error}. Request a new link.`, 'error', 8000);
    cleanUrl();
    return;
  }
  const { data: { session } } = await sb.auth.getSession();

  if (ARRIVED_FROM.type === 'recovery') { openResetModal(); return; }

  // Confirmation link from the sign-up email: Supabase has already confirmed the
  // account at this point. Don't log them in automatically — send them to our
  // login page with their email filled in so they sign in themselves.
  if (ARRIVED_FROM.type === 'signup' || ARRIVED_FROM.type === 'email') {
    const email = session?.user?.email || '';
    if (session) await sb.auth.signOut({ scope: 'local' });
    cleanUrl();
    showLoginPage();
    if (email) { document.getElementById('l-cred').value = email; detectCredential(email); }
    showLoginOk('✅ Your email is confirmed! Your account is now active — sign in with your email and password.');
    setTimeout(() => document.getElementById('l-pass')?.focus(), 100);
    return;
  }

  if (session) {
    try {
      await startSession(session.user, null);
      if (ARRIVED_FROM.type === 'signup') showToast('Email confirmed — your account is active! 🎉', 'success', 5000);
      if (ARRIVED_FROM.type === 'email_change') showToast('Your email address was updated. Use it the next time you sign in.', 'success', 6000);
      if (ARRIVED_FROM.message) showToast(ARRIVED_FROM.message, 'info', 8000);
    } catch (e) {
      console.error(e);
      showLoginErr(friendlyAuthError(e));
    }
  }
  if (ARRIVED_FROM.type || ARRIVED_FROM.message) cleanUrl();
})();

// ════════════════════════════════════════════════
// MEMBER NAVIGATION
// ════════════════════════════════════════════════
function mShowPage(p) {
  // Preserve existing links to the former payment page.
  const showPayments = p === 'payments';
  if (showPayments) p = 'attendance';
  // Career Path now lives inside Session and Attendance (its own tab)
  document.querySelectorAll('#member-app .page').forEach(x=>x.classList.remove('active'));
  document.querySelectorAll('#member-app .nav-item').forEach(x=>x.classList.remove('active'));
  document.getElementById('mp-'+p).classList.add('active');
  const n=document.getElementById('mn-'+p); if(n) n.classList.add('active');
  if (p === 'career') renderSkillTree();
  if (p === 'certificates') {
    renderMemberCerts();
    void refreshEcmClaims();
  }

  const t={home:'Analytical Dashboard',attendance:'Session',career:'Career Path',certificates:'E-Certificate',profile:'My Profile'};
  document.getElementById('m-page-title').textContent = t[p]||p;
  window.scrollTo(0,0);

  if (showPayments) {
    requestAnimationFrame(() => {
      document.getElementById('m-session-payments')
        ?.scrollIntoView({ block: 'start' });
    });
  }
}

// ════════════════════════════════════════════════
// ADMIN NAVIGATION
// ════════════════════════════════════════════════
function aShowPage(p) {
  // Dashboard and Analytics are one page now: "analytics" opens it at the charts
  if (p === 'analytics') { aShowPage('home'); setTimeout(() => document.getElementById('a-analytics-section')?.scrollIntoView({ behavior: 'smooth' }), 30); return; }
  document.querySelectorAll('#admin-app .page').forEach(x=>x.classList.remove('active'));
  document.querySelectorAll('#admin-app .nav-item').forEach(x=>x.classList.remove('active'));
  document.getElementById('ap-'+p).classList.add('active');
  const n=document.getElementById('an-'+p); if(n) n.classList.add('active');
  closeActMenu();
  const t={home:'Analytic Dashboard',members:'Registered Member',sessions:'Session',attendance:'E-Certificate',payments:'Payment Records',profile:'My Profile'};
  document.getElementById('a-page-title').textContent = t[p]||p;
  window.scrollTo(0,0);
}
function aSwitchTab(btn, panelId) {
  btn.closest('.pill-tabs').querySelectorAll('.pt').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  const page = btn.closest('.page');
  (page || document).querySelectorAll('.apanel').forEach(p=>{
    p.classList.toggle('active', p.id===panelId);
  });
}

// ════════════════════════════════════════════════
// MODALS
// ════════════════════════════════════════════════
function openMo(id){ document.getElementById(id).classList.add('open'); }
function closeMo(id){ document.getElementById(id).classList.remove('open'); }
document.addEventListener('click', e => {
  if(e.target.id === 'a-cert-detail') { cancelEcmTemplateUpload(); return; }
  if(e.target.classList.contains('mo')) e.target.classList.remove('open');
  if(e.target.id==='m-cert-detail') e.target.classList.remove('open');
});

// ════════════════════════════════════════════════
// FORMAT HELPERS
// All dates are shown in Philippine time.
// ════════════════════════════════════════════════
const TZ = 'Asia/Manila';
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function setText(id, v) { const el = document.getElementById(id); if (el) el.textContent = v; }
function setHtml(id, v) { const el = document.getElementById(id); if (el) el.innerHTML = v; }
function fmtInt(n) { return Number(n || 0).toLocaleString('en-PH'); }
function fmtMoney(n) { return '₱' + Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 }); }
function fmtCompact(n) {
  n = Number(n || 0);
  if (n < 1000) return String(n);
  return (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k+';
}
function fmtDate(iso)      { return iso ? new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: TZ }) : '—'; }
function fmtDateLong(iso)  { return iso ? new Date(iso).toLocaleDateString('en-PH', { month: 'long', day: 'numeric', year: 'numeric', timeZone: TZ }) : '—'; }
function fmtDateShort(iso) { return iso ? new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', timeZone: TZ }) : '—'; }
function fmtTime(iso)      { return iso ? new Date(iso).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: TZ }) : ''; }
function fmtMonth(iso)     { return new Date(iso).toLocaleDateString('en-PH', { month: 'long', timeZone: TZ }); }
function fmtPct(n)         { return n === null || n === undefined ? '—' : Math.round(Number(n)) + '%'; }
// yyyy-mm-dd and hh:mm of a timestamp, in Philippine time (for form inputs)
function manilaParts(iso) {
  const d = new Date(iso);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour === '24' ? '00' : p.hour}:${p.minute}` };
}
function initialsOf(name) {
  return (name || '').split(' ').filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';
}
function emptyState(icon, text) {
  return `<div style="padding:18px 10px;text-align:center;color:var(--t3);font-size:13px;line-height:1.6;"><div style="font-size:22px;margin-bottom:4px;">${icon}</div>${text}</div>`;
}
function emptyRow(cols, text) {
  return `<tr><td colspan="${cols}" style="text-align:center;color:var(--t3);padding:20px;font-size:13px;">${text}</td></tr>`;
}

const AREA_STYLE = {
  'Recruitment':               { short: 'Recruitment', badge: 'bg-t', color: 'var(--teal)',   light: 'var(--teal-l)',   grad: 'linear-gradient(135deg,#1565C0,#0D47A1)', seal: '🏆' },
  'Compliance':                { short: 'Compliance',  badge: 'bg-r', color: 'var(--red)',    light: 'var(--red-l)',    grad: 'linear-gradient(135deg,#B71C1C,#E53935)', seal: '🏅' },
  'Learning and Development':  { short: 'L&D',         badge: 'bg-g', color: 'var(--green)',  light: 'var(--green-l)',  grad: 'linear-gradient(135deg,#1B5E20,#2E7D32)', seal: '🎓' },
  'HRIS':                      { short: 'HRIS',        badge: 'bg-b', color: 'var(--blue)',   light: 'var(--blue-l)',   grad: 'linear-gradient(135deg,#0D47A1,#1976D2)', seal: '💻' },
  'Compensation and Benefits': { short: 'Comp & Ben',  badge: 'bg-p', color: 'var(--purple)', light: 'var(--purple-l)', grad: 'linear-gradient(135deg,#4A148C,#6A1B9A)', seal: '⭐' },
  'Labor Relations':           { short: 'Labor Rel.',  badge: 'bg-y', color: '#B45309',       light: 'var(--yellow-l)', grad: 'linear-gradient(135deg,#E65100,#F57C00)', seal: '🤝' }
};
function areaStyle(a) { return AREA_STYLE[a] || { short: a || '—', badge: 'bg-gr', color: 'var(--t2)', light: 'var(--bg)', grad: 'linear-gradient(135deg,#37474F,#546E7A)', seal: '🏆' }; }
function areaBadge(a) { return a ? `<span class="badge ${areaStyle(a).badge}">${esc(areaStyle(a).short)}</span>` : '—'; }

async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw error;
  return data;
}
function sessionIsLive(s) { const n = Date.now(); return new Date(s.start) <= n && n < new Date(s.end); }

// ════════════════════════════════════════════════
// LOGIN PAGE NUMBERS
// ════════════════════════════════════════════════
async function loadPublicStats() {
  try {
    const s = await rpc('public_stats');
    setText('lh-stat-members', fmtCompact(s.members));
    setText('lh-stat-provinces', s.provinces);
    setText('lh-stat-tracks', s.tracks);
  } catch (e) {
    console.error('[Supabase] public_stats failed — did you run 05_live_data.sql?', e);
  }
}

// ════════════════════════════════════════════════
// STATE FOR LOADED DATA
// ════════════════════════════════════════════════
let memberData = null;     // result of member_dashboard()
let adminData  = null;     // result of admin_dashboard()
let countdownTimer = null;
let aMembersPage = 1;
const MEMBERS_PER_PAGE = 20;
let editingSessionId = null;
let openCertificate = null;

const ecmDetailsState = {
  revision: 0,
  context: null,
  certificateId: null,
  ready: false,
  busy: false,
};

const ecmClaimState = {
  context: null,
  revision: 0,
  rows: [],
  loading: false,
  claiming: false,
  ready: false,
  message: '',
  messageType: 'info',
};
let adminMe = null;          // result of admin_whoami()   (06_member_management.sql)
let adminMembers = null;     // result of admin_members()  (06_member_management.sql)
let archiveTargetId = null;

// ════════════════════════════════════════════════
// MEMBER: load + render
// ════════════════════════════════════════════════
async function loadMemberData() {
  const context = captureMemberPaymentContext();

  if (!context) return false;

  const requestId = ++memberDashboardLoadGeneration;

  const isCurrent = () =>
    isCurrentMemberPaymentContext(context) &&
    requestId === memberDashboardLoadGeneration;

  lastDataLoad = Date.now();

  if (
    !await verifyMemberPaymentContext(context) ||
    !isCurrent()
  ) {
    return false;
  }

  try {
    const result = await rpc('member_dashboard');

    if (
      !isCurrent() ||
      !await verifyMemberPaymentContext(context) ||
      !isCurrent()
    ) {
      return false;
    }

    memberData = result;

  } catch (error) {
    if (
      !isCurrent() ||
      !await verifyMemberPaymentContext(context) ||
      !isCurrent()
    ) {
      return false;
    }

    memberData = null;

    console.error(
      '[Supabase] member_dashboard failed.'
    );

    showToast(
      'Could not load your dashboard data. ' +
        friendlyAuthError(error),
      'error',
      6000
    );
  }

  if (!isCurrent()) return false;

  renderMemberAll();

  return true;
}

function renderMemberAll() {
  renderMemberHome();
  if (document.getElementById('mp-career')?.classList.contains('active')) renderSkillTree();
  fillMemberFilters();
  renderMemberAttendance();
  renderMemberCerts();
  renderMemberProfile();
  void refreshEcmClaims();
  startCountdown();
  setupMemberBot();
  updateMemberBadges();
  loadMemberPayments();
}
function md() {
  return memberData || { me: {}, stats: {}, upcoming: [], history: [], certificates: [], skill_tree: [], rankings: [], areas: [] };
}
// The session a member should see first: next one they registered for, else the next open one
function memberNextSession() {
  const up = md().upcoming || [];
  return up.find(s => s.is_registered) || up[0] || null;
}
function sessionsNeededFor80(attended, missed) {
  const n = Math.ceil((0.8 * (attended + missed) - attended) / 0.2);
  return Math.max(n, 0);
}

// Display Career Path-derived mastery consistently.
function masteryDisplay(level) {
  return {
    Entry: 'Entry',
    Mid: 'Intermediate',
    Master: 'Mastery'
  }[level] || '—';
}

function renderMemberHome() {
  const d = md(), st = d.stats || {}, me = d.me || {};
  const attended = Number(st.attended || 0), missed = Number(st.missed || 0);
  const hasAttendance = attended + missed > 0;
  const rate = hasAttendance ? Number(st.rate || 0) : null;


  // attendance ring
  const ring = document.getElementById('m-att-ring');
  if (ring) ring.setAttribute('stroke-dashoffset', String(213 * (1 - (rate || 0) / 100)));
  setText('m-att-ring-text', fmtPct(rate));
  setText('m-att-pct', fmtPct(rate));
  const bar = document.getElementById('m-att-bar'); if (bar) bar.style.width = (rate || 0) + '%';
  const warn = document.getElementById('m-att-warn');
  if (warn) {
    if (!hasAttendance) { warn.style.display = 'block'; warn.style.color = 'var(--t3)'; warn.textContent = 'No completed sessions yet'; }
    else if (rate < 80) { const n = sessionsNeededFor80(attended, missed); warn.style.display = 'block'; warn.style.color = ''; warn.textContent = `⚠ ${n} more session${n === 1 ? '' : 's'} needed`; }
    else { warn.style.display = 'block'; warn.style.color = 'var(--green)'; warn.textContent = '✓ Goal reached'; }
  }

  // province rankings
  const ranks = (d.rankings || []).slice(0, 3);
  const medal = ['⭐ #1', '🥈 #2', '🥉 #3'];
  setHtml('m-rankings', ranks.length ? ranks.map((r, i) => `
    <div class="rank-item"><div class="rnum r${i + 1}">${i + 1}</div><div class="ri"><h4>${esc(r.province)}</h4><p>${r.top_area ? esc(areaStyle(r.top_area).short) + ' · ' : ''}${fmtInt(r.members)} member${r.members == 1 ? '' : 's'}</p></div><div class="rs">${medal[i]}</div></div>`).join('')
    : emptyState('📍', 'No province data yet.'));

  // career path summary
  const nodes = d.skill_tree || [];
  const done = nodes.filter(n => n.status === 'COMPLETED');
  const active = nodes.filter(n => n.status === 'IN_PROGRESS');
  const areasWithNodes = [...new Set(nodes.map(n => n.area))];
  const activeAreas = new Set([...done, ...active].map(n => n.area));
  setText('m-cp-level', masteryDisplay(me.mastery_level).toUpperCase());
  setText('m-cp-tracks', nodes.length ? `${activeAreas.size} of ${areasWithNodes.length} tracks active` : 'No tracks yet');
  const preview = [...done.slice(0, 1), ...active.slice(0, 1), ...nodes.filter(n => n.status === 'LOCKED').slice(0, 3)].slice(0, 3);
  setHtml('m-cp-list', preview.length ? preview.map(n => {
    const cls = n.status === 'COMPLETED' ? 'md-done' : n.status === 'IN_PROGRESS' ? 'md-active' : 'md-lock';
    const right = n.status === 'COMPLETED' ? '✓' : n.status === 'IN_PROGRESS' ? Math.round(n.progress) + '%' : '🔒';
    const anim = n.status === 'IN_PROGRESS' ? ' style="animation:pulse 1.8s ease-in-out infinite;"' : '';
    return `<div class="m-mr"><div class="m-md ${cls}"${anim}></div><div class="m-ml">${esc(n.title)}</div><div class="m-mp">${right}</div></div>`;
  }).join('') : emptyState('🗺', 'Your career path will appear here once it is set up.'));
  const pct = nodes.length ? Math.round(100 * done.length / nodes.length) : 0;
  const cpBar = document.getElementById('m-cp-bar'); if (cpBar) cpBar.style.width = pct + '%';
  setText('m-cp-note', nodes.length ? `${pct}% of career path completed` : '—');

  // upcoming sessions
  const next = memberNextSession();
  const upcoming = d.upcoming || [];
  if (next) {
    const s = next, a = areaStyle(s.area);
    setHtml('m-home-next', `
      <div class="stag ${sessionIsLive(s) ? 't-live' : 't-up'}">${sessionIsLive(s) ? '🔴 Live now' : (s.is_registered ? '🕒 Next Up · Registered' : '🕒 Next Up')}</div>
      <div class="m-stitle">${esc(s.title)}</div>
      <div class="m-smeta"><span>📋 ${esc(a.short)}</span><span>👤 ${esc(s.speaker)}</span></div>
      <div style="font-size:12px;color:var(--t2);margin-bottom:5px;">${fmtDate(s.start)} · ${fmtTime(s.start)} · Starts in:</div>
      <div class="cdb">
        <div class="cdu"><div class="cdn" id="m-hh">--</div><div class="cdl">Hrs</div></div>
        <div class="cdu"><div class="cdn" id="m-hm">--</div><div class="cdl">Min</div></div>
        <div class="cdu"><div class="cdn" id="m-hs">--</div><div class="cdl">Sec</div></div>
      </div>
      <button class="btn btn-disabled btn-sm" id="m-join-home" onclick="openJoinModal('${esc(s.session_id)}')">Join Now (Soon)</button>`);
  } else {
    setHtml('m-home-next', emptyState('📅', 'No upcoming sessions yet. New sessions will appear here once an admin publishes them.'));
  }
  const others = upcoming.filter(s => !next || s.session_id !== next.session_id).slice(0, 2);
  setHtml('m-home-upcoming', others.map(s => `
    <div class="m-sm" style="cursor:pointer;" title="View session" onclick="openSessionView('${esc(s.session_id)}')"><div class="m-smd"></div><div><div class="m-smt">${esc(s.title)}</div><div class="m-smm">${fmtDateShort(s.start)} · ${fmtTime(s.start)}${s.type ? ' · ' + esc(s.type) : ''}${s.is_registered ? ' · ✓ Registered' : ''}</div></div></div>`).join(''));

  setHtml('m-home-recs', renderRecCards(recommendedSessions(3), 'No open sessions to recommend right now.'));

  // stat row
  setText('m-st-attended', memberData ? fmtInt(attended) : '—');
  setText('m-st-level', me.mastery_level ? '🏅 ' + masteryDisplay(me.mastery_level) : '—');
  setText('m-st-certs', memberData ? fmtInt(st.certificates) : '—');
  const rk = st.province_rank;
  setText('m-st-rank', rk && rk.rank ? '#' + rk.rank : '—');
  setText('m-st-rank-lbl', me.province ? `${me.province} Ranking` : 'Province Ranking');
}

// Upcoming sessions the member hasn't registered for; their own area first
function recommendedSessions(limit, filterFn) {
  const d = md(), mine = (d.me || {}).expertise;
  let list = (d.upcoming || []).filter(s => !s.is_registered);
  if (filterFn) list = list.filter(filterFn);
  list.sort((a, b) => (b.area === mine) - (a.area === mine) || new Date(a.start) - new Date(b.start));
  return list.slice(0, limit);
}
function renderRecCards(list, emptyText) {
  if (!list.length) return emptyState('💡', emptyText);
  return list.map(s => {
    const a = areaStyle(s.area);
    const full = s.capacity && s.registered_count >= s.capacity;
    return `<div class="rec-card"><div class="rat" style="background:${a.light};color:${a.color};">${esc(a.short)}</div><div class="rtitle">${esc(s.title)}</div><div class="rmeta"><span>${fmtDateShort(s.start)}</span><span>${esc(s.duration)} min</span><span>${Number(s.fee) > 0 ? fmtMoney(s.fee) : 'Free'}</span></div>${full
      ? '<span class="badge bg-gr" style="margin-top:7px;">Full</span>'
      : ''}<button class="btn btn-outline btn-sm" style="margin-top:7px;font-size:11px;" onclick="openSessionView('${esc(s.session_id)}')">👁 View</button></div>`;
  }).join('');
}

// ── Skill tree (drawn from career_nodes + member_skill_progress) ──
// Career Path: authoritative member RPC, scoped to the active account.
async function renderSkillTree() {
  const context = captureMemberPaymentContext();
  const request = ++cpGeneration;
  cpContext = context;
  cpNodes = [];
  ++cpDetailGeneration;
  setText('m-car-level', 'CAREER PATH');
  setText('m-car-position', 'HR Mastery');
  setText('m-car-rank', 'Loading progress…');
  setHtml('m-tree-filters', '');
  setHtml('m-skill-tree', '<p>Loading Career Path…</p>');
  if (!context) return;
  try {
    if (!await verifyMemberPaymentContext(context) || request !== cpGeneration) return;
    const result = await rpc('member_career_path');
    if (!await verifyMemberPaymentContext(context) || request !== cpGeneration) return;
    if (result?.user_id !== context.userId || !Array.isArray(result.nodes)) throw new Error('Invalid Career Path response');
    cpNodes = result.nodes;
    drawCareerPath();
  } catch (error) {
    if (request !== cpGeneration || !isCurrentMemberPaymentContext(context)) return;
    setText('m-car-rank', 'Progress unavailable');
    setHtml('m-skill-tree', '<p>Career Path is unavailable. <button class="btn btn-outline btn-sm" onclick="renderSkillTree()">Retry</button></p>');
  }
}
function drawCareerPath(view = 'permanent') {
 if(!isCurrentMemberPaymentContext(cpContext))return;

 const sandboxEnabled = cpNodes.length > 0 &&
   cpNodes.every(n =>
     n.sandbox_progress?.sandbox_progression_enabled === true
   );

 const sandboxMode = sandboxEnabled && view === 'sandbox';

 setHtml('m-tree-filters', sandboxEnabled ? `
   <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
     <button type="button"
       class="btn btn-sm ${!sandboxMode ? 'btn-primary' : 'btn-outline'}"
       data-career-view="permanent"
       aria-pressed="${!sandboxMode}">
       Permanent Mastery
     </button>
     <button type="button"
       class="btn btn-sm ${sandboxMode ? 'btn-primary' : 'btn-outline'}"
       data-career-view="sandbox"
       aria-pressed="${sandboxMode}">
       Sandbox Progression
     </button>
   </div>
   <p style="font-size:12px;margin-bottom:10px;">
     ${sandboxMode
       ? 'Sandbox test achievements only. Registration follows permanent prerequisites.'
       : 'Permanent mastery achievements only.'}
   </p>
 ` : '');

 const viewContext = cpContext;
 const viewGeneration = cpGeneration;

 document.querySelectorAll(
   '#m-tree-filters [data-career-view]'
 ).forEach(button => {
   button.onclick = () => {
     if (viewGeneration !== cpGeneration ||
         !isCurrentMemberPaymentContext(viewContext)) return;

     ++cpDetailGeneration;
     closeMo('m-node-modal');
     drawCareerPath(button.dataset.careerView);
   };
 });

 const progressCount = n => Number(sandboxMode
   ? n.sandbox_progress.sandbox_qualifying_session_count
   : n.qualifying_session_count) || 0;

 const progressPercent = n => Number(sandboxMode
   ? n.sandbox_progress.sandbox_progress_percentage
   : n.progress_percentage) || 0;

 const tierLocked = n => sandboxMode
   ? n.sandbox_progress.sandbox_is_locked === true
   : n.is_locked === true;

 const tierCompleted = n => sandboxMode
   ? n.sandbox_progress.sandbox_is_completed === true
   : n.status === 'COMPLETED';

 const qualifyingSessions = n => (n.sessions || []).filter(s =>
   sandboxMode
     ? s.qualifies_for_sandbox_progress === true
     : s.qualifies_for_mastery === true
 );

 setText('m-car-position',
   sandboxMode ? 'HR Mastery · Sandbox test mode' : 'HR Mastery'
 );

 setText('m-car-rank',`${cpNodes.filter(tierCompleted).length} of ${cpNodes.length} ${sandboxMode?'sandbox test':'permanent mastery'} tiers completed`);
const palette=[['Recruitment','#176bc2',-1,-.9],['Compliance','#4145a5',1,-.9],['Compensation and Benefits','#a44b35',1.4,0],['Labor Relations','#a52e48',1,.9],['HRIS','#3858a5',-1,.9],['Learning and Development','#7044a1',-1.4,0]];
const normalize=a=>String(a).toLowerCase().replace(/&/g,'and').replace(/[^a-z]/g,'');
const areas=palette.map(a=>{const nodes=cpNodes.filter(n=>normalize(n.area_of_expertise)===normalize(a[0])).sort((a,b)=>a.required_completion_count-b.required_completion_count);return [...a,nodes.map(progressCount),nodes];});
if(areas.some(a=>a[5].length!==3)){setText('m-skill-tree','Career Path configuration unavailable.');return;}
const thresholds=[10,15,20],tiers=['Entry','Intermediate','Mastery'];
const root=document.getElementById('m-skill-tree');
root.innerHTML=`<div class="cp-stage"><svg id="cp-map" viewBox="0 0 1000 720" aria-label="Interactive career path"><defs><pattern id="cp-grid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" stroke="#ffffff" stroke-opacity=".045" fill="none"/></pattern></defs><rect width="1000" height="720" fill="url(#cp-grid)"/><g class="camera"></g></svg><div class="cp-tools"><button type="button" data-zoom="minus" aria-label="Zoom out">−</button><button type="button" data-zoom="plus" aria-label="Zoom in">+</button><button type="button" data-zoom="reset">Reset zoom</button></div><div class="cp-map-hint" aria-live="polite"></div></div>`;
const map=root.querySelector('svg'),cam=map.querySelector('.camera'),hint=root.querySelector('.cp-map-hint');
const context=cpContext,generation=cpGeneration;
const current=()=>generation===cpGeneration&&isCurrentMemberPaymentContext(context)&&root.contains(map);
let selected=-1,zoom=1,panX=0,panY=0,timer,base={x:0,y:0,s:1};
const hex='0,-60 57,-30 57,30 0,60 -57,30 -57,-30';function node(x,y,lines,color,p,attr='',scale=1){return `<g transform="translate(${x} ${y}) scale(${scale})" ${attr}><polygon class="face" points="${hex}" fill="${color}" stroke="#8191b0" stroke-width="4"/><polygon points="${hex}" pathLength="100" fill="none" stroke="${p===100?'#4ade80':'#ffc52f'}" stroke-width="7" pointer-events="none" stroke-dasharray="${p} ${100-p}" opacity="${p?1:0}"/>${lines.map((t,i)=>`<text y="${(i-(lines.length-1)/2)*17+5}" text-anchor="middle" fill="white" font-size="13" font-weight="650" pointer-events="none">${t}</text>`).join('')}</g>`}function line(x,y,a,b,c='#7087b5'){return `<line x1="${x}" y1="${y}" x2="${a}" y2="${b}" stroke="${c}" stroke-width="2"/>`}let html='';areas.forEach(a=>{a.x=500+a[2]*175;a.y=360+a[3]*175;html+=line(500,360,a.x,a.y)});html+=node(500,360,['START'],'#233b75',0,'',1.12);areas.forEach((a,i)=>{let total=a[4].reduce((s,n,j)=>s+Math.min(n,thresholds[j]),0),p=Math.round(total/45*100),labels=a[0].replace(' and ','|& ').replace('Labor Relations','Labor|Relations').split('|');html+=node(a.x,a.y,[...labels,p+'%'],a[1],p,`class="node" data-area="${i}" role="button" tabindex="0" aria-label="${a[0]}"`,1.13);let len=Math.hypot(a[2],a[3]),ux=a[2]/len,uy=a[3]/len;html+=`<g class="branch" id="branch${i}" inert>`;for(let j=0;j<3;j++){let x=a.x+ux*(155+j*210),y=a.y+uy*(155+j*210),n=a[4][j],p=Math.max(0,Math.min(100,progressPercent(a[5][j]))),locked=tierLocked(a[5][j]);html+=`<g class="tier" style="--dx:${-ux*80}px;--dy:${-uy*80}px;transition-delay:${j*100}ms">`+line(x-ux*(j?210:155),y-uy*(j?210:155),x,y);const completed=qualifyingSessions(a[5][j]);for(let k=0;k<completed.length;k++){let side=k%2?1:-1,idx=Math.floor(k/2),row=Math.floor(idx/6),along=(idx%6-2.5)*27,sx=x+ux*along-uy*side*(92+row*28),sy=y+uy*along+ux*side*(92+row*28);html+=line(x,y,sx,sy,'#568b79')+`<g class="node" data-session="${i},${j},${k}" role="button" tabindex="0" aria-label="Completed session ${k+1}"><circle class="face" cx="${sx}" cy="${sy}" r="13" fill="${k>=thresholds[j]?'#b58b20':'#218653'}" stroke="#80e4ad" stroke-width="2"/><text x="${sx}" y="${sy+4}" text-anchor="middle" fill="white" font-size="12" pointer-events="none">✓</text></g>`}html+=node(x,y,[tiers[j],locked?'🔒 Locked':p+'%',Math.min(n,thresholds[j])+'/'+thresholds[j]],locked?'#35435e':p===100?'#176b48':a[1],p,`class="node" data-tier="${i},${j}" tabindex="0" role="button"`,1);html+='</g>'}html+='</g>'});cam.innerHTML=html;
// Separate all connectors from foreground nodes, preserving tier animations.
const ns='http://www.w3.org/2000/svg';
const wires=document.createElementNS(ns,'g');
wires.setAttribute('pointer-events','none');
Array.from(cam.children).forEach(el=>{
 if(el.tagName.toLowerCase()==='line'){wires.appendChild(el);return;}
 if(!el.classList.contains('branch'))return;
 const layer=el.cloneNode(false);layer.removeAttribute('id');layer.dataset.wireBranch=el.id.slice(6);
 Array.from(el.children).forEach(t=>{const copy=t.cloneNode(false);Array.from(t.children).filter(n=>n.tagName.toLowerCase()==='line').forEach(n=>copy.appendChild(n));layer.appendChild(copy);});
 wires.appendChild(layer);
});
cam.prepend(wires);

function transform(){let s=base.s*zoom;cam.style.transform=`translate(${500+panX-(500-base.x)*s}px,${360+panY-(360-base.y)*s}px) scale(${s})`}function select(i){if(!current())return;selected=i;zoom=1;panX=panY=0;cam.querySelectorAll('.branch').forEach(b=>{const j=Number(b.dataset.wireBranch ?? b.id.slice(6));b.classList.toggle('open',i===j);b.inert=i!==j; b.querySelectorAll('[tabindex]').forEach(n=>n.setAttribute('tabindex',i===j?'0':'-1'))});if(i<0)base={x:0,y:0,s:1.18};else{let a=areas[i],l=Math.hypot(a[2],a[3]),cx=a.x+a[2]/l*300,cy=a.y+a[3]/l*300;base={x:500-cx,y:360-cy,s:.65}}transform();hint.textContent=i<0?'Single-click an expertise area to expand · Double-click to collapse · Drag to pan':areas[i][0]+' · Click a mastery hexagon for sessions · Double-click expertise to collapse · Drag to pan'}
cam.querySelectorAll('[data-area]').forEach(el=>{let i=+el.dataset.area;el.onclick=()=>{clearTimeout(timer);timer=setTimeout(()=>select(i),280)};el.ondblclick=e=>{e.preventDefault();clearTimeout(timer);select(-1)};el.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();select(selected===i?-1:i)}}});function showTier(i,j){if(current())openNodeMo(cpNodes.indexOf(areas[i][5][j]));}
cam.querySelectorAll('[data-tier]').forEach(el=>{const f=()=>showTier(...el.dataset.tier.split(',').map(Number));el.onclick=f;el.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();f();}}});
cam.querySelectorAll('[data-session]').forEach(el=>{const f=()=>{if(!current())return;const [i,j,k]=el.dataset.session.split(',').map(Number);const n=areas[i][5][j],session=qualifyingSessions(n)[k];if(!session)return;setText('m-ni-icon','✓');setText('m-ni-title',session.title);setText('m-ni-body',session.description||'');setHtml('m-ni-prog',`<p>${esc(n.area_of_expertise)} · ${esc(n.mastery_label)}</p><p>${esc(fmtDate(session.scheduled_start))} · ${esc(session.duration_minutes)} minutes</p><p>${sandboxMode?'Sandbox test achievement':'Verified qualifying attendance'} · ${k>=thresholds[j]?'Additional accomplishment':sandboxMode?'Test session':'Mastery session'}</p>`);++cpDetailGeneration;openMo('m-node-modal');};el.onclick=f;el.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();f();}}});
root.querySelector('[data-zoom="plus"]').onclick=()=>{zoom=Math.min(2.5,zoom*1.2);transform()};root.querySelector('[data-zoom="minus"]').onclick=()=>{zoom=Math.max(.35,zoom/1.2);transform()};root.querySelector('[data-zoom="reset"]').onclick=()=>{zoom=1;panX=panY=0;transform()};let drag;map.onpointerdown=e=>{if(e.target.closest('.node'))return;drag=[e.clientX,e.clientY,panX,panY];map.setPointerCapture(e.pointerId);cam.classList.add('drag')};map.onpointermove=e=>{if(!drag)return;let r=map.getBoundingClientRect(),factor=Math.max(1000/r.width,720/r.height);panX=drag[2]+(e.clientX-drag[0])*factor;panY=drag[3]+(e.clientY-drag[1])*factor;transform()};map.onpointerup=map.onpointercancel=()=>{drag=null;cam.classList.remove('drag')};select(-1);

}
async function openNodeMo(i) {
  const n = cpNodes[i];
  const context = cpContext;
  const request = ++cpDetailGeneration;

  if (!n || !isCurrentMemberPaymentContext(context)) return;

  setText('m-ni-icon', '');
  setText('m-ni-title', n.mastery_label + ' · ' + n.area_of_expertise);
  setText('m-ni-body', n.description || '');
  setText('m-ni-prog', 'Loading sessions…');

  openMo('m-node-modal');

  try {
    const detail = await rpc(
      'member_career_path_session_details',
      { p_node_id: n.node_id }
    );

    if (!await verifyMemberPaymentContext(context)
        || request !== cpDetailGeneration) return;

    if (detail?.node_id !== n.node_id) {
      throw new Error('Invalid tier response');
    }

    const sandbox = detail.sandbox_progress;
    const testEnabled =
      sandbox?.sandbox_progression_enabled === true;

    const sandboxHtml = testEnabled ? `
      <div class="cp-session">
        <strong>Sandbox test progression</strong>
        <p><strong>${esc(sandbox.sandbox_progress_percentage)}%</strong>
          · ${esc(sandbox.sandbox_qualifying_session_count)}
          / ${esc(sandbox.sandbox_required_completion_count)}
          qualifying test sessions
        </p>
        <p>${esc(sandbox.sandbox_remaining_qualifying_sessions)}
          qualifying test sessions remaining</p>
        <p>${sandbox.sandbox_is_locked
          ? 'Complete the preceding sandbox tier.'
          : 'Sandbox tier unlocked.'}</p>
        <p>Additional test accomplishments:
          ${esc(sandbox.sandbox_additional_accomplishments)}</p>
        <p>Test achievements do not count toward permanent mastery.</p>
      </div>` : '';

    setHtml('m-ni-prog', `
      <p><strong>Permanent mastery:
        ${esc(detail.progress_percentage)}%</strong>
        · ${esc(detail.remaining_qualifying_sessions)}
        qualifying sessions remaining
      </p>
      <p>${detail.is_locked
        ? 'Permanent mastery tier locked.'
        : 'At least 80% verified attendance is required.'}</p>
      <p>Additional accomplishments:
        ${esc(detail.additional_accomplishments)}</p>
      ${sandboxHtml}
      <div class="cp-sessions">
        <h4>Completed sessions</h4>
        <div class="cp-completed-list"></div>
        <h4>Available sessions</h4>
        <div class="cp-available-list"></div>
      </div>
    `);

    const completedHost = document.querySelector(
      '#m-ni-prog .cp-completed-list'
    );

    const availableHost = document.querySelector(
      '#m-ni-prog .cp-available-list'
    );

    for (const s of (detail.sessions || [])) {
      const completed =
        s.session_status === 'Completed'
        && s.is_registered === true;

      const available =
        ['Upcoming', 'Live'].includes(s.session_status)
        && (s.is_available === true || s.is_registered === true);

      if (!completed && !available) continue;

      const card = document.createElement('div');
      card.className = 'cp-session';

      const credit = s.qualifies_for_mastery === true
        ? ' · Mastery credited'
        : testEnabled && s.qualifies_for_sandbox_progress === true
          ? ' · Sandbox progression credited'
          : completed
            ? ' · No mastery credit'
            : '';

      card.innerHTML = `
        <strong>${esc(s.title)}</strong>
        <p>${esc(fmtDate(s.scheduled_start))}
          · ${esc(fmtTime(s.scheduled_start))}</p>
        <p>${esc(s.speaker_name || 'Speaker to be announced')}
          · Capacity ${esc(s.capacity)}
          · ${esc(fmtMoney(s.admission_fee))}</p>
        <p>${esc(s.session_status)}${credit}</p>
      `;

      if (completed) {
        completedHost.append(card);
        continue;
      }

      const b = document.createElement('button');
      b.className = 'btn btn-outline btn-sm';

      b.textContent = s.is_registered
        ? 'View registered session'
        : s.can_request_registration === true
          ? 'View session / Register'
          : 'Unavailable / Locked';

      b.disabled =
        !s.is_registered && s.can_request_registration !== true;

      b.onclick = () => {
        if (!isCurrentMemberPaymentContext(context)
            || request !== cpDetailGeneration) return;

        if (!(md().upcoming || []).some(
          x => x.session_id === s.session_id
        )) {
          showToast(
            'View your Session history or refresh your dashboard.',
            'info'
          );
          return;
        }

        closeMo('m-node-modal');
        openSessionView(s.session_id);
      };

      card.append(b);
      availableHost.append(card);
    }

    if (!completedHost.children.length) {
      completedHost.textContent = 'No completed sessions yet.';
    }

    if (!availableHost.children.length) {
      availableHost.textContent = 'No available sessions for this tier yet.';
    }

  } catch (error) {
    if (request === cpDetailGeneration
        && isCurrentMemberPaymentContext(context)) {
      setText('m-ni-prog', 'Unable to load sessions. Close and retry.');
    }
  }
}

// ── Attendance page ──
function fillMemberFilters() {
  const sel = document.getElementById('m-hist-area');
  if (sel && sel.options.length <= 1) {
    (md().areas || []).forEach(a => sel.add(new Option(areaStyle(a).short, a)));
  }
  const certs = ecmClaimedCertificates();
  const ySel = document.getElementById('m-cert-year');
  if (ySel) {
    const keep = ySel.value;
    ySel.innerHTML = '<option value="">All Years</option>';
    [...new Set(certs.map(c => new Date(c.issued_at).getFullYear()))].sort((a, b) => b - a).forEach(y => ySel.add(new Option(y, y)));
    ySel.value = keep;
  }
  const aSel = document.getElementById('m-cert-acc');
  if (aSel) {
    const keep = aSel.value;
    aSel.innerHTML = '<option value="">All Accreditations</option>';
    [...new Set(certs.map(c => c.accreditation).filter(Boolean))].sort().forEach(a => aSel.add(new Option(a, a)));
    aSel.value = keep;
  }
}
function memberSessionFilter() {
  const area = document.getElementById('m-hist-area')?.value || '';
  const q = (document.getElementById('m-hist-search')?.value || '').trim().toLowerCase();
  const when = document.getElementById('m-hist-date')?.value || '';
  return s => {
    if (area && s.area !== area) return false;
    if (q && !String(s.title).toLowerCase().includes(q)) return false;
    if (when === 'month') { const d = new Date(s.start), n = new Date(); if (d.getMonth() !== n.getMonth() || d.getFullYear() !== n.getFullYear()) return false; }
    if (when === '30') { if (Math.abs(Date.now() - new Date(s.start)) > 30 * 864e5) return false; }
    return true;
  };
}
// REGISTERED_UPCOMING_SESSIONS_V1

function renderRegisteredUpcomingSessions(filterFn) {
  const container = document.getElementById(
    'm-registered-sessions'
  );

  if (!container) return;

  if (
    currentRole !== 'member' ||
    !loggedInUser?.uid ||
    !memberData
  ) {
    container.replaceChildren();
    setText('m-registered-count', '—');
    return;
  }

  const now = Date.now();

  const registered = (md().upcoming || [])
    .filter(s =>
      s.is_registered === true &&
      Number.isFinite(new Date(s.start).getTime()) &&
      Number.isFinite(new Date(s.end).getTime()) &&
      new Date(s.end).getTime() > now &&
      s.status !== 'Cancelled' &&
      s.status !== 'Completed' &&
      s.status !== 'Draft'
    )
    .sort((a, b) =>
      new Date(a.start) - new Date(b.start)
    );

  const visible = registered.filter(
    filterFn || (() => true)
  );

  setText(
    'm-registered-count',
    visible.length === registered.length
      ? `${registered.length} upcoming`
      : `${visible.length} of ${registered.length} upcoming`
  );

  if (!visible.length) {
    setHtml(
      'm-registered-sessions',
      emptyState(
        '📅',
        registered.length
          ? 'No registered sessions match your filters.'
          : 'You have no registered upcoming sessions yet.'
      )
    );
    return;
  }

  const statusLabels = {
    PAID: ['bg-g', 'Paid'],
    FREE: ['bg-g', 'Free'],
    WAIVED: ['bg-g', 'Waived'],
    PENDING_PAYMENT: ['bg-y', 'Payment pending'],
    UNPAID: ['bg-r', 'Unpaid']
  };

  setHtml(
    'm-registered-sessions',
    visible.map(s => {
      const a = areaStyle(s.area);
      const sandbox = isProtectedHitPaySession(
        s.session_id
      );

      const status = statusLabels[s.payment_status] ||
        ['bg-gr', 'Payment status unavailable'];

      const paymentEligible = sandbox
        ? s.payment_status === 'PAID'
        : ['PAID', 'FREE', 'WAIVED'].includes(
            s.payment_status
          );

      const start = new Date(s.start).getTime();
      const opens = start - 15 * 60 * 1000;

      let accessNote;

      if (!paymentEligible) {
        accessNote = 'Payment confirmation required';
      } else if (now < opens) {
        accessNote = '🔒 Join opens 15 min before start';
      } else if (!zoomReady(s)) {
        accessNote = 'Zoom link is not available yet';
      } else {
        accessNote = 'Session joining options available';
      }

      const safeId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        .test(String(s.session_id));

      const actions = safeId
        ? `
          <button class="btn btn-outline btn-sm"
                  onclick="openSessionView('${esc(s.session_id)}')">
            View Session
          </button>
          ${paymentEligible
            ? `<button class="btn btn-ghost btn-sm"
                       onclick="openJoinModal('${esc(s.session_id)}')">
                 Join Options
               </button>`
            : ''}
        `
        : '';

      return `
        <div class="rec-card"
             style="min-width:0;cursor:default;">

          <div class="rat"
               style="background:${a.light};color:${a.color};">
            ${esc(a.short)}
          </div>

          <div class="rtitle" style="margin-top:8px;">
            ${esc(s.title)}
          </div>

          <div style="font-size:12px;color:var(--t2);margin-bottom:8px;">
            📅 ${fmtDate(s.start)} · ${fmtTime(s.start)}
          </div>

          <div style="font-size:11px;color:var(--t3);margin-bottom:9px;">
            ${esc(s.duration)} min ·
            ${Number(s.fee) > 0 ? fmtMoney(s.fee) : 'Free'}
          </div>

          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:9px;">
            <span class="badge bg-g">✓ Registered</span>
            <span class="badge ${status[0]}">
              ${status[1]}
            </span>
          </div>



          <div style="background:var(--bg);border-radius:var(--r2);padding:9px;font-size:11px;color:var(--t2);margin-bottom:10px;">
            ${accessNote}
          </div>

          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${actions}
          </div>

        </div>
      `;
    }).join('')
  );
}


// MEMBER_ATTENDANCE_PAYMENT_INTEGRATION_V1

function attendancePaymentRegistration(history) {
  if (!ownsMemberPaymentCache() || !history) return null;

  const registrations = mp().registrations || [];

  if (history.registration_id) {
    const matches = registrations.filter(r =>
      r.registration_id === history.registration_id &&
      (!history.session_id || r.session_id === history.session_id)
    );

    return matches.length === 1 ? matches[0] : null;
  }

  if (!history.session_id) return null;

  const matches = registrations.filter(r =>
    r.session_id === history.session_id
  );

  return matches.length === 1 ? matches[0] : null;
}

function attendancePaymentTransactions(history) {
  const registration = attendancePaymentRegistration(history);

  if (!registration) return [];

  return (mp().transactions || []).filter(payment =>
    payment.registration_id === registration.registration_id &&
    payment.session_id === registration.session_id
  );
}

function attendancePaymentHtml(history) {
  if (!ownsMemberPaymentCache()) {
    return '<div class="hp-history-note">Payment information loading.</div>';
  }

  if (mp().fallback) {
    return '<div class="hp-history-note">Payment information unavailable.</div>';
  }

  const registration = attendancePaymentRegistration(history);

  if (!registration) {
    return '<div class="hp-history-note">See other payment transactions below.</div>';
  }

  const status = registration.payment_status;

  const label = REG_PAY_LABEL[status] ||
    ['bg-gr', status || 'Unavailable'];

  const transactions = attendancePaymentTransactions(history);

  const sandboxLabel = transactions.some(
    payment => isMemberSandboxPayment(payment)
  ) ? '<span class="hp-history-sandbox">Sandbox</span>' : '';

  const actions = transactions
    .filter(payment => isMemberHitPayTransaction(payment))
    .map(payment => memberPaymentHistoryActions(payment))
    .join('');

  return `<div class="member-attendance-payment">
    <div class="member-attendance-payment-status">
      <strong>Payment:</strong>
      <span class="badge ${label[0]}">${esc(label[1])}</span>
      ${sandboxLabel}
      ${actions}
    </div>
  </div>`;
}

function memberAttendanceTransactionIds() {
  const ids = new Set();

  if (!ownsMemberPaymentCache()) return ids;

  for (const history of md().history || []) {
    for (const payment of attendancePaymentTransactions(history)) {
      if (payment.transaction_id) ids.add(payment.transaction_id);
    }
  }

  return ids;
}


function memberHistoryPaymentMatches(history) {
  const status =
    document.getElementById('mpay-status')?.value || '';

  if (!status) return true;

  const registration = attendancePaymentRegistration(history);
  const transactions = attendancePaymentTransactions(history);

  return registration?.payment_status === status ||
    transactions.some(t =>
      memberPaymentDisplayStatus(t) === status
    );
}

function memberOtherPaymentSessionMatches(payment) {
  const area =
    document.getElementById('m-hist-area')?.value || '';

  const when =
    document.getElementById('m-hist-date')?.value || '';

  const session = [
    ...(md().upcoming || []),
    ...(md().history || [])
  ].find(s => s.session_id === payment.session_id);

  if (area && session?.area !== area) return false;

  const date = new Date(
    session?.start || payment.session_start
  );

  if (when && !Number.isFinite(date.getTime())) {
    return false;
  }

  if (when === 'month') {
    const now = new Date();

    if (
      date.getMonth() !== now.getMonth() ||
      date.getFullYear() !== now.getFullYear()
    ) return false;
  }

  if (
    when === '30' &&
    Math.abs(Date.now() - date.getTime()) > 30 * 864e5
  ) return false;

  return true;
}

function renderMemberAttendance() {
  const next = memberNextSession();
  if (next) {
    const s = next;
    setHtml('m-att-next', `
      <div class="stag ${sessionIsLive(s) ? 't-live' : 't-up'}">${sessionIsLive(s) ? '🔴 Live now' : '📅 Next Session'}</div>
      <div class="m-stitle">${esc(s.title)}</div>
      <div class="m-smeta"><span>👤 ${esc(s.speaker)}</span><span>📋 ${esc(areaStyle(s.area).short)}</span></div>
      <div style="font-size:12px;color:var(--t2);margin-bottom:5px;">📆 ${fmtDate(s.start)} · ${fmtTime(s.start)} · ${esc(s.duration)} min${s.is_registered ? ' · ✓ Registered' : ''}</div>
      <div class="cdb">
        <div class="cdu"><div class="cdn" id="m-ah">--</div><div class="cdl">Hrs</div></div>
        <div class="cdu"><div class="cdn" id="m-am">--</div><div class="cdl">Min</div></div>
        <div class="cdu"><div class="cdn" id="m-as">--</div><div class="cdl">Sec</div></div>
      </div>
      <button class="btn btn-disabled" id="m-join-att" onclick="openJoinModal('${esc(s.session_id)}')" style="margin-top:9px;">Join Now (opens when live)</button>`);
  } else {
    setHtml('m-att-next', emptyState('📅', 'No upcoming sessions yet.'));
  }
  const filter = memberSessionFilter();

  renderRegisteredUpcomingSessions(filter);

  setHtml('m-att-recs', renderRecCards(recommendedSessions(10, filter), 'No open sessions match your filters.'));

  const hist = (md().history || [])
    .filter(filter)
    .filter(memberHistoryPaymentMatches);
  setHtml('m-history', hist.length ? hist.map(h => {
    const a = areaStyle(h.area);
    const pct = h.attendance_pct !== null && h.attendance_pct !== undefined ? ' · ' + Math.round(h.attendance_pct) + '%' : '';
    let icon = '<div class="m-hst hs-miss">✕</div>', action;
    if (h.session_status === 'Cancelled') { icon = '<div class="m-hst" style="background:var(--bg);color:var(--t3);">–</div>'; action = '<span class="badge bg-gr">Session cancelled</span>'; }
    else if (h.attendance_status === 'ATTENDED') {
      icon = '<div class="m-hst hs-done">✓</div>';
      action = ecmMemberHistoryAction(h);
    }
    else if (h.attendance_status === 'INCOMPLETE') action = '<span class="miss-b" title="Certificate locked. Complete required session criteria first.">Locked - Below 80% Threshold</span>';
    else if (h.attendance_status === 'ABSENT') action = '<span class="miss-b">Absent</span>';
    else { icon = '<div class="m-hst" style="background:var(--yellow-l);color:#B45309;">…</div>'; action = '<span class="badge bg-y">Awaiting attendance sync</span>'; }
    return `<div class="m-hitem">${icon}<div class="m-hi"><h4>${esc(h.title)}</h4><p>${fmtDate(h.start)} · ${esc(a.short)} · ${esc(h.duration)} min${pct}</p></div><div class="m-ha">${action}</div>${attendancePaymentHtml(h)}</div>`;
  }).join('') : emptyState('📋', memberData && (memberData.history || []).length ? 'No sessions match your filters.' : 'No attendance history yet. Sessions you register for will show up here after they end.'));

  renderMemberPayments();
}

// ── Certificates ──
function renderMemberCerts() {
  const grid = document.getElementById('m-cert-grid');
  if (!grid) return;
  const y = document.getElementById('m-cert-year')?.value || '';
  const acc = document.getElementById('m-cert-acc')?.value || '';
  const q = (document.getElementById('m-cert-search')?.value || '').trim().toLowerCase();
  const all = ecmClaimedCertificates();
  const list = all.filter(c => (!y || String(new Date(c.issued_at).getFullYear()) === y)
    && (!acc || c.accreditation === acc) && (!q || String(c.title).toLowerCase().includes(q)));
  grid.innerHTML = list.length ? list.map(c => {
    const a = areaStyle(c.area);
    return `
    <div class="card m-cc" onclick="openMCert('${esc(c.certificate_id)}')">
      <div class="m-cthumb" style="background:${a.grad};">
        <div class="m-cthi"><div style="font-size:26px;margin-bottom:5px;">${a.seal}</div><div class="m-ctit">${esc(c.title)}</div></div>
      </div>
      <div class="m-cbody">
        <h4>${esc(c.title)}</h4>
        <p>${fmtDate(c.issued_at)}${c.accreditation ? ' · ' + esc(c.accreditation) : ''}</p>
        <div class="vbadge">${c.status === 'ISSUED' ? '✅ Verified' : '⏳ Being prepared'}</div>
      </div>
    </div>`;
  }).join('') : `<div style="grid-column:1/-1;">${emptyState('🏆', all.length ? 'No certificates match your filters.' : 'No claimed certificates yet. Claim an available certificate above.')}</div>`;
}
function setEcmDetailsMessage(message = '', error = false) {
  const element = document.getElementById(
    'ecm-member-action-message'
  );

  element.textContent = message;
  element.hidden = !message;
  element.style.color = error
    ? 'var(--red-d)'
    : 'var(--t2)';
}

function ecmDetailsCurrent(revision) {
  return revision === ecmDetailsState.revision &&
    ecmClaimContextCurrent(ecmDetailsState.context) &&
    document.getElementById('m-cert-detail')
      .classList.contains('open');
}

function updateEcmDetailsActions() {
  const enabled =
    ecmDetailsCurrent(ecmDetailsState.revision) &&
    ecmDetailsState.ready &&
    !ecmDetailsState.busy &&
    !!openCertificate;

  for (const id of [
    'ecm-member-download',
    'ecm-member-share',
    'ecm-member-copy',
  ]) {
    document.getElementById(id).disabled = !enabled;
  }
}

function clearEcmCertificateDetails() {
  openCertificate = null;

  for (const id of [
    'm-cd-seal',
    'm-cd-title',
    'm-cd-meta',
    'm-cd-date',
    'm-cd-acc',
    'm-cd-code',
    'm-cd-name',
    'm-cd-issued-to',
    'm-cd-status',
  ]) {
    setText(id, '');
  }

  document.getElementById('m-cd-prev')
    .style.background = '#174785';
}

function closeEcmCertificate() {
  ecmDetailsState.revision++;
  ecmDetailsState.context = null;
  ecmDetailsState.certificateId = null;
  ecmDetailsState.ready = false;
  ecmDetailsState.busy = false;

  clearEcmCertificateDetails();

  setEcmDetailsMessage();

  document.getElementById('m-cert-detail')
    .classList.remove('open');

  updateEcmDetailsActions();
}

function validEcmDetails(c, id) {
  return !!c &&
    c.certificate_id === id &&
    c.status === 'ISSUED' &&
    c.verified === true &&
    !!c.released_at &&
    !!c.claimed_at &&
    typeof c.title === 'string' &&
    c.title.trim().length > 0 &&
    typeof c.member_name === 'string' &&
    c.member_name.trim().length > 0 &&
    typeof c.code === 'string' &&
    /^GC-[0-9A-F]{32}$/.test(c.code) &&
    Number.isFinite(new Date(c.issued_at).getTime());
}

function renderEcmCertificateDetails(c) {
  const a = areaStyle(c.area);

  document.getElementById('m-cd-prev')
    .style.background = a.grad;

  setText('m-cd-seal', a.seal);
  setText('m-cd-title', c.title);
  setText('m-cd-meta', c.title);
  setText('m-cd-date', fmtDateLong(c.issued_at));
  setText('m-cd-acc', c.accreditation || '\u2014');
  setText('m-cd-code', c.code);
  setText('m-cd-name', c.member_name);
  setText('m-cd-issued-to', c.member_name);
  setText('m-cd-status', '\u2705 Verified');
}

async function openMCert(id) {
  const context = captureMemberPaymentContext();

  if (
    !context ||
    !ecmClaimContextCurrent(context) ||
    !ecmClaimedCertificates().some(
      c => c.certificate_id === id
    )
  ) {
    showToast('Certificate not found.', 'error');
    return;
  }

  closeEcmCertificate();

  const revision = ++ecmDetailsState.revision;

  ecmDetailsState.context = context;
  ecmDetailsState.certificateId = id;
  ecmDetailsState.ready = false;
  ecmDetailsState.busy = true;

  document.getElementById('m-cert-detail')
    .classList.add('open');

  setEcmDetailsMessage('Retrieving certificate details...');
  updateEcmDetailsActions();

  try {
    if (
      !await verifyMemberPaymentContext(context) ||
      !ecmDetailsCurrent(revision)
    ) {
      return;
    }

    const c = await rpc(
      'member_certificate_details',
      { p_certificate: id }
    );

    if (
      !ecmDetailsCurrent(revision) ||
      !await verifyMemberPaymentContext(context) ||
      !ecmDetailsCurrent(revision)
    ) {
      return;
    }

    if (!validEcmDetails(c, id)) {
      throw new Error('Invalid certificate details.');
    }

    openCertificate = c;

    renderEcmCertificateDetails(c);

    ecmDetailsState.ready = true;

    setEcmDetailsMessage();

  } catch {
    if (!ecmDetailsCurrent(revision)) return;

    clearEcmCertificateDetails();

    ecmDetailsState.ready = false;

    setEcmDetailsMessage(
      'Unable to retrieve certificate details. Close and reopen the certificate to try again.',
      true
    );

  } finally {
    if (ecmDetailsCurrent(revision)) {
      ecmDetailsState.busy = false;
      updateEcmDetailsActions();
    }
  }
}
async function handleDownloadCert(certificateId) {
  const owner = loggedInUser;
  const ownerId = owner?.uid;
  const current = () => currentRole === 'admin' &&
    loggedInUser === owner && loggedInUser?.uid === ownerId;
  if (!ownerId || !current()) {
    showToast('Administrator access required.', 'error');
    return;
  }
  if (typeof certificateId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(certificateId)) {
    showToast('Certificate PDF is unavailable.', 'info');
    return;
  }
  const row = (ad().registrations || []).find(r =>
    r.certificate_id === certificateId && r.cert_status === 'ISSUED');
  if (!row) {
    showToast('Certificate PDF is unavailable.', 'info');
    return;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    const { data, error } = await sb.auth.getSession();
    const session = data?.session;
    if (error || !session?.access_token ||
        session.user?.id !== ownerId || !current()) return;
    const response = await fetch(
      new URL(SUPABASE_URL).origin + '/functions/v1/admin-certificate-download',
      {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY.trim(),
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ certificate_id: certificateId }),
        cache: 'no-store', credentials: 'omit', redirect: 'error',
        signal: controller.signal,
      }
    );
    if (!current()) return;
    if (!response.ok || response.headers.get('Content-Type')
        ?.split(';')[0].trim().toLowerCase() !== 'application/pdf') {
      throw new Error('Certificate PDF unavailable.');
    }
    const disposition = response.headers.get('Content-Disposition') || '';
    const filename = /^attachment; filename="(GameChanger-GC-[0-9A-F]{32}\.pdf)"$/.exec(disposition)?.[1];
    if (!filename) throw new Error('Invalid certificate filename.');
    const blob = await response.blob();
    if (blob.size < 6 || blob.size > 20 * 1024 * 1024 ||
        await blob.slice(0, 5).text() !== '%PDF-') {
      throw new Error('Invalid certificate PDF.');
    }
    const finalSession = await sb.auth.getSession();
    if (finalSession.error || finalSession.data?.session?.user?.id !== ownerId || !current()) return;
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    try {
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      showToast('Certificate PDF download started.', 'success');
    } finally {
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    }
  } catch {
    if (current()) showToast('Unable to download the certificate PDF. Please try again.', 'error');
  } finally {
    clearTimeout(timeout);
  }
}
function getEcmActionSelection() {
  const revision = ecmDetailsState.revision;

  if (
    !ecmDetailsCurrent(revision) ||
    !ecmDetailsState.ready ||
    ecmDetailsState.busy ||
    !validEcmDetails(
      openCertificate,
      ecmDetailsState.certificateId
    )
  ) {
    return null;
  }

  return {
    revision,
    context: ecmDetailsState.context,
    certificate: openCertificate,
  };
}

function buildEcmVerificationUrl(certificate) {
  const url = new URL('verify.html', APP_URL);

  url.searchParams.set('code', certificate.code);

  return url.toString();
}

async function downloadEcmCertificate() {
  const selection = getEcmActionSelection();

  if (!selection) return;

  const {
    revision,
    context,
    certificate,
  } = selection;

  ecmDetailsState.busy = true;
  updateEcmDetailsActions();

  setEcmDetailsMessage('Retrieving original certificate PDF...');

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    60000
  );

  try {
    if (
      !await verifyMemberPaymentContext(context) ||
      !ecmDetailsCurrent(revision)
    ) {
      return;
    }

    const { data, error } = await sb.auth.getSession();

    const session = data?.session;

    if (
      error ||
      !session?.access_token ||
      session.user.id !== context.userId ||
      !ecmDetailsCurrent(revision)
    ) {
      throw new Error('Please sign in again.');
    }

    const endpoint =
      new URL(SUPABASE_URL).origin +
      '/functions/v1/certificate-download';

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY.trim(),
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        certificate_id: certificate.certificate_id,
      }),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });

    if (!ecmDetailsCurrent(revision)) return;

    if (!response.ok) {
      let result = null;

      try {
        result = await response.json();
      } catch {
        // Do not expose raw server responses.
      }

      if (result?.code === 'certificate_locked') {
        throw new Error(
          'Certificate locked. Complete required session criteria first.'
        );
      }

      throw new Error('Unable to download certificate.');
    }

    if (
      response.headers.get('Content-Type')
        ?.split(';')[0].trim().toLowerCase() !==
        'application/pdf'
    ) {
      throw new Error('Unexpected document format.');
    }

    const blob = await response.blob();

    if (
      blob.size < 6 ||
      blob.size > 20 * 1024 * 1024 ||
      await blob.slice(0, 5).text() !== '%PDF-'
    ) {
      throw new Error('Invalid certificate PDF.');
    }

    if (
      !ecmDetailsCurrent(revision) ||
      !await verifyMemberPaymentContext(context) ||
      !ecmDetailsCurrent(revision)
    ) {
      return;
    }

    const objectUrl = URL.createObjectURL(blob);

    const link = document.createElement('a');

    link.href = objectUrl;

    link.download =
      `GameChanger-${certificate.code}.pdf`;

    try {
      document.body.appendChild(link);
      link.click();

    } finally {
      link.remove();

      setTimeout(
        () => URL.revokeObjectURL(objectUrl),
        30000
      );
    }

    setEcmDetailsMessage(
      'Certificate download started.'
    );

    showToast('Certificate download started.', 'success');

  } catch (error) {
    if (!ecmDetailsCurrent(revision)) return;

    const message = error?.message ===
      'Certificate locked. Complete required session criteria first.'
      ? error.message
      : 'Unable to download the certificate. Please try again.';

    setEcmDetailsMessage(message, true);

    showToast(message, 'error');

  } finally {
    clearTimeout(timeout);

    if (ecmDetailsCurrent(revision)) {
      ecmDetailsState.busy = false;
      updateEcmDetailsActions();
    }
  }
}

function handleShareLinkedIn() {
  const selection = getEcmActionSelection();

  if (!selection) return;

  const c = selection.certificate;

  const dateParts = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'numeric',
    timeZone: 'Asia/Manila',
  }).formatToParts(new Date(c.issued_at));

  const year = dateParts.find(
    part => part.type === 'year'
  ).value;

  const month = dateParts.find(
    part => part.type === 'month'
  ).value;

  const url = new URL(
    'https://www.linkedin.com/profile/add'
  );

  url.search = new URLSearchParams({
    startTask: 'CERTIFICATION_NAME',
    name: c.title,
    organizationName: 'HR Calabarzon',
    issueYear: year,
    issueMonth: month,
    certId: c.code,
    certUrl: buildEcmVerificationUrl(c),
  }).toString();

  // Browser-controlled handoff only.
  // Do not claim publication success.

  window.open(
    url.toString(),
    '_blank',
    'noopener,noreferrer'
  );

  setEcmDetailsMessage(
    'LinkedIn credential details prepared. Complete the action on LinkedIn.'
  );
}

async function copyEcmVerificationLink() {
  const selection = getEcmActionSelection();

  if (!selection) return;

  const {
    revision,
    certificate,
  } = selection;

  ecmDetailsState.busy = true;
  updateEcmDetailsActions();

  try {
    if (
      !navigator.clipboard ||
      !window.isSecureContext
    ) {
      throw new Error('Clipboard unavailable.');
    }

    const link = buildEcmVerificationUrl(certificate);

    await navigator.clipboard.writeText(link);

    if (!ecmDetailsCurrent(revision)) return;

    setEcmDetailsMessage(
      'Verification link copied.'
    );

    showToast('Verification link copied.', 'success');

  } catch {
    if (!ecmDetailsCurrent(revision)) return;

    setEcmDetailsMessage(
      'Unable to copy the verification link. Please try again.',
      true
    );

  } finally {
    if (ecmDetailsCurrent(revision)) {
      ecmDetailsState.busy = false;
      updateEcmDetailsActions();
    }
  }
}

// ── Profile ──
function renderMemberProfile() {
  const d = md(), me = d.me || {}, st = d.stats || {};
  const attended = Number(st.attended || 0), missed = Number(st.missed || 0);
  const rate = attended + missed > 0 ? Number(st.rate || 0) : null;
  setText('m-prof-level', masteryDisplay(me.mastery_level));
  setText('m-prof-att', fmtPct(rate));
  const bar = document.getElementById('m-prof-att-bar'); if (bar) bar.style.width = (rate || 0) + '%';
  setText('m-prof-sessions', memberData ? fmtInt(attended) : '—');
  setText('m-prof-certs', memberData ? fmtInt(st.certificates) : '—');
  setText('m-prof-rank', st.province_rank && st.province_rank.rank ? '#' + st.province_rank.rank : '—');
  if (memberData) {
    setText('m-prof-fullname', me.full_name || '—');
    setText('m-prof-email', me.email || '—');
    setText('m-prof-province', me.province || '—');
    setText('m-prof-company', me.company || '—');
    setText('m-prof-department', me.department || '—');
    setText('m-prof-position', me.position || '—');
  }
  const areas = [...new Set([me.expertise, ...(d.skill_tree || []).filter(n => n.status !== 'LOCKED').map(n => n.area)].filter(Boolean))];
  setHtml('m-prof-areas', areas.length ? areas.map(a => {
    const s = areaStyle(a);
    return `<span style="background:${s.light};color:${s.color};padding:5px 13px;border-radius:20px;font-size:12px;font-weight:600;">${esc(a)}</span>`;
  }).join('') : '<span style="font-size:13px;color:var(--t3);">No areas yet — they are added as you progress through sessions.</span>');
}
function handleEditProfile() {
  const me = currentRole === 'admin' ? (adminMe || {}) : (md().me || {});
  document.getElementById('ep-name').value = me.full_name || '';
  document.getElementById('ep-province').value = me.province || 'Cavite';
  document.getElementById('ep-company').value = me.company || '';
  document.getElementById('ep-department').value = me.department || '';
  document.getElementById('ep-position').value = me.position || '';
  document.getElementById('ep-phone').value = me.phone || '';
  document.getElementById('ep-email').value = me.email || loggedInUser?.email || '';
  document.getElementById('ep-err').style.display = 'none';
  clearFormErrors(Object.keys(profileFormRules()));
  attachLiveValidation(profileFormRules);
  openMo('m-edit-profile');
}
async function saveProfile() {
  const val = id => document.getElementById(id).value.trim();
  const err = document.getElementById('ep-err');
  err.style.display = 'none';
  if (!runValidation(profileFormRules())) { err.textContent = 'Please fix the fields marked in red.'; err.style.display = 'block'; return; }
  if (val('ep-phone')) document.getElementById('ep-phone').value = normalizePhPhone(val('ep-phone')).value;
  const btn = document.getElementById('ep-btn'); btn.disabled = true; btn.textContent = 'Saving...';
  try {
    await rpc('member_update_profile', { p_data: { full_name: val('ep-name'), province: val('ep-province'), company: val('ep-company'), department: val('ep-department'), position: val('ep-position'), phone: val('ep-phone') } });
    // sign-in email (this is where "Forgot password?" sends the reset link)
    const newEmail = val('ep-email').toLowerCase();
    const oldEmail = ((currentRole === 'admin' ? adminMe?.email : md().me?.email) || loggedInUser.email || '').toLowerCase();
    if (newEmail && newEmail !== oldEmail) {
      if (currentRole === 'admin' && isSuperAdmin()) {
        await rpc('admin_set_email', { p_user: adminMe.user_id, p_email: newEmail });
        loggedInUser.email = newEmail;
        showToast(`Sign-in email changed to ${newEmail}.`, 'success', 5000);
      } else {
        const check = await validateEmail(newEmail, { checkDuplicate: true });
        if (!check.ok) throw new Error(check.msg);
        const { error } = await sb.auth.updateUser({ email: newEmail }, { emailRedirectTo: EMAIL_LINK_URL });
        if (error) throw error;
        showToast(`To finish, open the confirmation link sent to ${newEmail} (a notice may also go to your current email). Until then, keep using ${oldEmail}.`, 'info', 9000);
      }
    }
    closeMo('m-edit-profile');
    loggedInUser.name = val('ep-name');
    loggedInUser.initials = makeInitials(loggedInUser.name);
    showToast('Profile updated.', 'success');
    if (currentRole === 'admin') {
      ['a-user-name'].forEach(id => setText(id, loggedInUser.name));
      ['a-user-av', 'a-tb-av'].forEach(id => setText(id, loggedInUser.initials));
      await loadAdminData();
    } else {
      ['m-user-name', 'm-prof-name'].forEach(id => setText(id, loggedInUser.name));
      ['m-user-av', 'm-tb-av', 'm-prof-av'].forEach(id => setText(id, loggedInUser.initials));
      await loadMemberData();
    }
  } catch (e) {
    showServerFieldError(e, 'ep');
    err.textContent = friendlyAuthError(e); err.style.display = 'block';
  } finally {
    btn.disabled = false; btn.textContent = 'Save';
  }
}

// ── Sessions: register / join / countdown ──
async function registerForSession(sessionId, btn) {

  // HITPAY_SANDBOX_REGISTRATION_ROUTE
  // Sandbox sessions must not use legacy registration.

  if (isProtectedHitPaySession(sessionId)) {

    if (typeof GameChangerPaymentUI === 'undefined') {

      showToast(
        'The sandbox payment interface is unavailable.',
        'error'
      );

      return false;

    }

    GameChangerPaymentUI.openCheckout(sessionId);

    // Opening checkout does not mean registration succeeded.
    return false;

  }

  // Preserve the original registration flow for other sessions.

  const orig = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Registering...'; }
  try {
    const r = await rpc('member_register_session', { p_session: sessionId });
    if (r.status === 'already registered') showToast("You're already registered for this session.", 'info');
    else if (r.free) showToast("You're registered! Joining opens 15 minutes before the scheduled start.", 'success', 4500);
    else showToast(`Registered! Pay the ${fmtMoney(r.fee)} fee and submit your reference number to unlock the Zoom link.`, 'success', 6000);
    await Promise.all([loadMemberData(), loadMemberPayments()]);
    if (!r.free && r.status !== 'already registered') openSubmitPayment(sessionId);
    return true;
  } catch (e) {
    showToast(friendlyAuthError(e), 'error', 5000);
    if (btn) { btn.disabled = false; btn.textContent = orig || 'Register'; }
    return false;
  }
}

// Session details window: members look at a session first, then go Back or Register
function openSessionView(sessionId) {
  const s = (md().upcoming || []).find(x => x.session_id === sessionId);
  if (!s) { showToast('This session is no longer open.', 'info'); return; }
  const a = areaStyle(s.area);
  const left = Number(s.capacity || 0) - Number(s.registered_count || 0);
  const full = !s.is_registered && Number(s.capacity) > 0 && left <= 0;
  setText('msv-title', s.title);
  setHtml('msv-badges', `<span class="badge ${a.badge}">${esc(a.short)}</span>${s.type ? `<span class="badge bg-gr">${esc(s.type)}</span>` : ''}${sessionIsLive(s) ? '<span class="badge bg-r">🔴 Live now</span>' : ''}${s.is_registered ? '<span class="badge bg-g">✓ Registered</span>' : ''}${s.is_registered && isProtectedHitPaySession(s.session_id) && s.payment_status === 'PAID' ? '<span class="badge bg-g">✓ Paid</span>' : ''}`);
  const row = (k, v) => `<div><div class="mf-lbl">${k}</div><div style="font-size:13px;font-weight:600;">${v}</div></div>`;
  setHtml('msv-details', [
    row('📅 Date', fmtDateLong(s.start)),
    row('🕒 Time', `${fmtTime(s.start)} – ${fmtTime(s.end)} (${esc(s.duration)} min)`),
    row('👤 Speaker', esc(s.speaker || 'To be announced') + (s.speaker_title ? `<div style="font-size:12px;color:var(--t3);font-weight:500;">${esc(s.speaker_title)}</div>` : '')),
    row('💳 Admission fee', Number(s.fee) > 0 ? fmtMoney(s.fee) : 'Free'),
    row('🎟 Slots', Number(s.capacity) > 0 ? `${fmtInt(Math.max(left, 0))} of ${fmtInt(s.capacity)} left` : '—'),
    row('🏅 Accreditation', esc(s.accreditation || '—'))
  ].join(''));
  setText('msv-desc', s.description || 'No description yet.');
  const note = document.getElementById('msv-note');
  let footer = `<button class="btn btn-ghost" onclick="closeMo('m-session-view')">← Back</button>`;
  if (
    s.is_registered &&
    isProtectedHitPaySession(s.session_id) &&
    s.payment_status !== 'PAID'
  ) {
    note.style.display = 'block';
    note.style.background = 'var(--yellow-l)';
    note.style.color = '#B45309';
    note.textContent =
      'Complete your admission payment through HitPay. ' +
      'Your registration will be confirmed automatically ' +
      'after successful payment verification.';

    if (['UNPAID', 'PENDING_PAYMENT'].includes(s.payment_status)) {
      footer += `<button class="btn btn-primary"
        onclick="registerFromView('${esc(s.session_id)}')">
        💳 Pay Now
      </button>`;
    }
  // HITPAY_PAID_SESSION_VIEW_V1
  } else if (
    s.is_registered &&
    isProtectedHitPaySession(s.session_id) &&
    s.payment_status === 'PAID'
  ) {
    note.style.display = 'block';
    note.style.background = 'var(--green-l)';
    note.style.color = 'var(--green)';

    const paymentMessage =
      'Payment confirmed. Your registration is complete. ' +
      'No additional payment is required. ';

    const start = new Date(s.start).getTime();
    const end = new Date(s.end).getTime();
    const now = Date.now();

    let accessMessage;

    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end <= start
    ) {
      accessMessage = 'Session schedule is unavailable.';
    } else if (now >= end) {
      accessMessage = 'This session has ended.';
    } else if (!zoomReady(s)) {
      accessMessage =
        'The Zoom link is not available yet. ' +
        'Joining opens 15 minutes before the scheduled start, ' +
        'once the link is ready.';
    } else if (now < start - 15 * 60 * 1000) {
      accessMessage =
        'Joining opens 15 minutes before the scheduled start.';
    } else {
      accessMessage =
        'Open Join Options to access the session.';
    }

    note.textContent = paymentMessage + accessMessage;

    if (
      Number.isFinite(start) &&
      Number.isFinite(end) &&
      end > start &&
      now < end
    ) {
      footer += `<button class="btn btn-primary"
        onclick="closeMo('m-session-view');openJoinModal('${esc(s.session_id)}')">
        🎯 Join Options
      </button>`;
    }

  } else if (s.is_registered) {
    note.style.display = 'block'; note.style.background = 'var(--green-l)'; note.style.color = 'var(--green)';
    note.textContent = zoomReady(s) ? "You're registered. You can join the session 15 minutes before the scheduled start."
      : s.payment_status === 'PENDING_PAYMENT' ? "You're registered. Your payment is waiting for confirmation."
      : zoomPaymentNeeded(s) ? "You're registered. Complete payment to unlock Zoom access."
      : "You're registered. Zoom access is not ready yet.";
    if (!isProtectedHitPaySession(s.session_id) && zoomPaymentNeeded(s) && s.payment_status !== 'PENDING_PAYMENT') footer += `<button class="btn btn-primary" onclick="closeMo('m-session-view');openSubmitPayment('${esc(s.session_id)}')">💳 Submit payment</button>`;
    if (zoomReady(s)) footer += `<button class="btn btn-primary" onclick="closeMo('m-session-view');openJoinModal('${esc(s.session_id)}')">🎯 Join Session</button>`;
  } else if (full) {
    note.style.display = 'block'; note.style.background = 'var(--red-l)'; note.style.color = 'var(--red-d)';
    note.textContent = 'This session is full.';
  } else {
    note.style.display = Number(s.fee) > 0 ? 'block' : 'none'; note.style.background = 'var(--yellow-l)'; note.style.color = '#B45309';
    note.textContent = `This session has a ${fmtMoney(s.fee)} admission fee. Your seat and Zoom link are confirmed once payment is received.`;
    const isHitPaySandbox =
      isProtectedHitPaySession(s.session_id);

    if (isHitPaySandbox) {

      note.style.display = 'block';

      note.textContent =
        'HitPay Sandbox testing only. Registration is confirmed ' +
        'only after successful backend payment verification.';

    }

    footer += `<button class="btn btn-primary" id="msv-register" onclick="registerFromView('${esc(s.session_id)}')">${isHitPaySandbox ? '💳 Pay to Register' : '✓ Register'}</button>`;
  }
  setHtml('msv-footer', footer);
  openMo('m-session-view');
}
async function registerFromView(sessionId) {

  if (
    isProtectedHitPaySession(sessionId)
  ) {

    if (typeof GameChangerPaymentUI === 'undefined') {

      showToast(
        'The sandbox payment interface is unavailable.',
        'error'
      );

      return;

    }

    const opened =
      GameChangerPaymentUI.openCheckout(sessionId);

    if (opened) {

      closeMo('m-session-view');

    }

    return;

  }

  const ok = await registerForSession(
    sessionId,
    document.getElementById('msv-register')
  );

  if (ok) closeMo('m-session-view');

}
function openJoinModal(sessionId) {
  const s = (md().upcoming || []).find(x => x.session_id === sessionId);
  if (!s) return;
  if (!s.is_registered) { openSessionView(sessionId); return; }
  const live = Date.now() >= new Date(s.start).getTime() - 15 * 60 * 1000
  && Date.now() < new Date(s.end).getTime();
  const joinInstructions = s.zoom_verified === true
  ? "Your individual Zoom access will be prepared automatically when you join. Please use the Zoom account matching your registered GameChanger email."
  : "Use the Zoom link provided for this session.";
  setHtml('m-join-body', `You're joining: <strong>${esc(s.title)}</strong> with ${esc(s.speaker)}<br><br>📅 ${fmtDate(s.start)} · ${fmtTime(s.start)} · ${esc(s.duration)} min<br><br>${joinInstructions}<br><br>You may wait in the Zoom waiting room until the host admits you. Attendance will be verified using Zoom records after the session.`);
  let footer;
  if (!s.is_registered) footer = `<button class="btn btn-primary" onclick="closeMo('m-join-modal');registerForSession('${esc(s.session_id)}')">+ Register</button>`;
  else if (
    isProtectedHitPaySession(s.session_id) &&
    s.payment_status !== 'PAID'
  ) {
    footer = ['UNPAID', 'PENDING_PAYMENT'].includes(s.payment_status)
      ? `<button class="btn btn-primary"
          onclick="closeMo('m-join-modal');openSessionView('${esc(s.session_id)}')">
          💳 Complete Payment
        </button>`
      : `<span class="badge bg-y">Payment verification required</span>`;
  }
  else if (!zoomReady(s) && s.payment_status === 'PENDING_PAYMENT') footer = `<span class="badge bg-y">⏳ Payment sent — waiting for confirmation</span>`;
  else if (!isProtectedHitPaySession(s.session_id) && !zoomReady(s) && zoomPaymentNeeded(s)) footer = `<button class="btn btn-primary" onclick="closeMo('m-join-modal');openSubmitPayment('${esc(s.session_id)}')">💳 Submit payment to unlock Zoom</button>`;
  else if (!zoomReady(s)) footer = `<span class="badge bg-y">⏳ The Zoom link isn't ready yet</span>`;
  else if (live) footer = `<button class="btn btn-primary" onclick="handleJoinSession('${esc(s.session_id)}', this)">🚀 Join Now</button>`;
  else if (Date.now() >= new Date(s.end).getTime()) footer = `<span class="badge bg-gr">Session ended</span>`;
  else footer = `<span class="badge bg-b">🔒 Join opens 15 minutes before the scheduled start</span>`;
  setHtml('m-join-footer', footer + `<button class="btn btn-ghost" onclick="closeMo('m-join-modal')">Close</button>`);
  openMo('m-join-modal');
}
// The Zoom link stays on the server until the start time (15_join_lock.sql);
// it is only handed out when the member presses Join during the session.
function zoomReady(s) { return s.zoom_ready === true; }
function zoomPaymentNeeded(s) {
  return Number(s.fee) > 0 && ['UNPAID', 'PENDING_PAYMENT'].includes(s.payment_status);
}
async function memberZoomRequest(action, sessionId) {
  const { data, error } = await sb.functions.invoke('member-zoom', {
    body: { action, session_id: sessionId }
  });
  if (error) {
    let code = error.context?.status === 401 ? 'unauthorized' : '';
    if (!code) {
      try {
        const body = await error.context.json();
        code = typeof body?.code === 'string' ? body.code : '';
      } catch (_) { /* no JSON */ }
    }
    const messages = {
      join_too_early: 'Joining opens 15 minutes before the scheduled start.',
      access_denied: 'Zoom access is not available for your account or session. Refresh your dashboard and contact the admin if needed.',
      registration_unavailable: 'Zoom registration is already being processed or is unavailable. Please try again later.',
      review_required: 'Zoom registration requires administrator review. Please contact the admin.',
      unauthorized: 'Please sign in again.'
    };
    throw new Error(
      Object.hasOwn(messages, code)
        ? messages[code]
        : 'Zoom access could not be confirmed. Please try again or contact the admin.'
    );
  }
  return data;
}

async function handleJoinSession(sessionId, btn) {
  const s = (md().upcoming || []).find(x => x.session_id === sessionId);
  if (currentRole !== 'member' || !loggedInUser?.uid) {
    showToast('An authenticated member account is required.', 'info');
    return;
  }
  if (isProtectedHitPaySession(sessionId) && s?.payment_status !== 'PAID') {
    showToast('Verified HitPay payment is required.', 'info');
    return;
  }
  if (!s || !s.is_registered || !zoomReady(s)) { showToast('The Zoom link is not available yet.', 'info'); return; }
  if (typeof s.zoom_verified !== 'boolean') { showToast('Zoom access information is unavailable. Refresh your dashboard.', 'error'); return; }
  const now = Date.now(), start = new Date(s.start).getTime(), end = new Date(s.end).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || now >= end) { showToast('This session is no longer available.', 'info'); return; }
  if (now < start - 15 * 60 * 1000) { showToast('Joining opens 15 minutes before the scheduled start.', 'info', 5000); return; }
  const uid = loggedInUser?.uid;
  const tab = window.open('', '_blank');
  if (tab) { try { tab.opener = null; tab.document.write('<p style="font-family:sans-serif;padding:24px;">Opening Zoom…</p>'); } catch (_) { /* ignore */ } }
  if (btn) btn.disabled = true;
  try {
    const r = s.zoom_verified ? await memberZoomRequest('join', sessionId) : await rpc('member_join_link', { p_session: sessionId });
    if (!uid || currentRole !== 'member' || loggedInUser?.uid !== uid) throw new Error('Your sign-in session changed. Please try again.');
    const url = s.zoom_verified ? (r?.status === 'ready' ? r.join_url : null) : r?.url;
    const target = new URL(url || '');
    if (target.protocol !== 'https:' || target.username || target.password || (s.zoom_verified && (!/^(zoom\.us|us[0-9]+web\.zoom\.us)$/i.test(target.hostname) || target.port))) throw new Error('Invalid Zoom link. Please contact the admin.');
    if (tab) tab.location.href = target.href; else window.location.href = target.href;
    closeMo('m-join-modal');
  } catch (e) {
    if (tab) tab.close();
    showToast(e.message || 'Zoom access could not be confirmed.', 'error', 6000);
  } finally { if (btn) btn.disabled = false; }
}
function stopCountdown() {
  if (countdownTimer) clearInterval(countdownTimer);
  countdownTimer = null;
}
function startCountdown() {
  stopCountdown();
  const s = memberNextSession();
  if (!s) return;
  const tick = () => {
    const start = new Date(s.start).getTime(), end = new Date(s.end).getTime(), now = Date.now();
    let left = Math.max(0, Math.floor((start - now) / 1000));
    const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), sec = left % 60;
    const f = n => String(n).padStart(2, '0');
    [['m-hh', 'm-ah', h > 99 ? '99+' : f(h)], ['m-hm', 'm-am', f(m)], ['m-hs', 'm-as', f(sec)]].forEach(([a, b, v]) => { setText(a, v); setText(b, v); });
    ['m-join-home', 'm-join-att'].forEach(id => {
      const el = document.getElementById(id); if (!el) return;
      if (now >= end) { el.className = 'btn btn-disabled btn-sm'; el.textContent = 'Session ended'; }
      else if (!s.is_registered) { el.className = 'btn btn-outline btn-sm'; el.textContent = '👁 View session'; }
      else if (now >= start - 15 * 60 * 1000) {
        el.className = 'btn btn-red btn-sm';
        el.textContent = now < start ? '🎯 Join Now — Early Access' : '🔴 Join Now — LIVE!';
      }
      else {
        el.className = 'btn btn-disabled btn-sm';
        el.textContent = '🔒 Join opens 15 min before start';
      }
    });
    if (now >= end) stopCountdown();
  };
  tick();
  countdownTimer = setInterval(tick, 1000);
}

// ── Member misc ──
function handleFullRankings() {
  const r = md().rankings || [];
  if (!r.length) { showToast('No province rankings yet.', 'info'); return; }
  showToast(r.map((x, i) => `${i + 1}. ${x.province} — ${fmtInt(x.attended)} attended`).join('  ·  '), 'info', 6000);
}
function handleMemberSearch(query) {
  mShowPage('attendance');
  const el = document.getElementById('m-hist-search'); if (el) el.value = query.trim();
  renderMemberAttendance();
}


// ════════════════════════════════════════════════
// ADMIN: load + render
// ════════════════════════════════════════════════
let lastDataLoad = 0;
// HITPAY_ADMIN_PAYMENT_ISOLATION_V1

var adminPaymentOwner = null;
var adminPaymentGeneration = 0;

function invalidateAdminPaymentState() {
  adminPaymentGeneration++;
  adminPaymentOwner = null;
  adminPayments = null;

  for (const id of [
    'a-payments-tbody',
    'a-pay-review',
    'apd-hitpay-details',
    'apd-member',
    'apd-session',
    'apd-amount',
    'apd-method',
    'apd-date',
    'apd-status',
    'apd-extra'
  ]) {
    const element = document.getElementById(id);
    if (element) element.replaceChildren();
  }

  for (const id of [
    'a-pay-collected',
    'a-pay-pending',
    'a-pay-count'
  ]) {
    setText(id, '—');
  }

  closeMo('a-payment-detail');
  closeMo('a-pay-review-mo');
}

function ownsAdminPaymentRecords() {
  return currentRole === 'admin' &&
    !!loggedInUser?.uid &&
    adminPaymentOwner === loggedInUser.uid &&
    Array.isArray(adminPayments);
}

var adminPayments = null;      // admin_payments(): every payment + every unpaid registration
async function loadAdminData() {
  const owner = loggedInUser?.uid;
  const generation = ++adminPaymentGeneration;

  if (currentRole !== 'admin' || !owner) return;

  const before = await sb.auth.getSession();

  if (
    before.error ||
    before.data?.session?.user?.id !== owner ||
    generation !== adminPaymentGeneration
  ) return;

  lastDataLoad = Date.now();
  const [dash, who, list, pays] = await Promise.allSettled([rpc('admin_dashboard'), rpc('admin_whoami'), rpc('admin_members'), rpc('admin_payments')]);
  const after = await sb.auth.getSession();

  if (
    after.error ||
    after.data?.session?.user?.id !== owner ||
    generation !== adminPaymentGeneration ||
    currentRole !== 'admin' ||
    loggedInUser?.uid !== owner
  ) return;

  adminPaymentOwner = owner;

  adminPayments =
    who.status === 'fulfilled' &&
    who.value?.user_id === owner &&
    pays.status === 'fulfilled' &&
    Array.isArray(pays.value)
      ? pays.value
      : null;
  if (pays.status === 'rejected') console.error('[Supabase] admin_payments failed — did you run 13_payments.sql?', pays.reason);
  adminData = dash.status === 'fulfilled' ? dash.value : null;
  adminMe = who.status === 'fulfilled' ? who.value : null;
  adminMembers = list.status === 'fulfilled' ? list.value : null;
  if (dash.status === 'rejected') {
    console.error('[Supabase] admin_dashboard failed:', dash.reason);
    showToast('Could not load dashboard data. ' + friendlyAuthError(dash.reason), 'error', 6000);
  }
  if (who.status === 'rejected' || list.status === 'rejected') {
    console.error('[Supabase] member management failed — did you run 06_member_management.sql?', who.reason || list.reason);
  }
  renderAdminAll();
  autoSyncAttendance();          // fetch Zoom attendance of finished sessions in the background
}
function isSuperAdmin() { return !!(adminMe && adminMe.is_super); }
// Rows for the Data Management table (06 list if available, else the dashboard list)
function membersSource() {
  if (adminMembers) return adminMembers;
  return (ad().members || []).map(m => Object.assign({ role: 'member', archived: false }, m));
}
function ad() {
  return adminData || { overview: {}, members: [], sessions: [], payments: [], registrations: [], by_province: [], by_area: [], cert_status: {}, monthly: [], areas: [], provinces: [] };
}
function renderAdminAll() {
  fillAdminSelects();
  renderAdminIdentity();
  renderAdminProfile();
  renderAdminHome();
  renderAnalytics();
  renderMembersTable();
  renderSessions();
  renderSyncSelect();
  renderAdminCertificates();
  renderCertMonitor();
  renderPayments();
  setupAdminBot();
  updateAdminBadges();
}
function deltaHtml(cur, prev, fmt = fmtInt, suffix = 'vs last month') {
  if (cur === null || cur === undefined || prev === null || prev === undefined) return '';
  const d = Number(cur) - Number(prev);
  if (d === 0) return `<span style="color:var(--t3);">No change ${suffix}</span>`;
  return `<span style="color:${d > 0 ? 'var(--green)' : 'var(--red)'};">${d > 0 ? '↑' : '↓'} ${fmt(Math.abs(d))} ${suffix}</span>`;
}
function sessionStatusBadge(s) {
  if (s.status === 'Draft') return '<span class="badge bg-gr">Draft</span>';
  if (s.status === 'Cancelled') return '<span class="badge bg-gr">Cancelled</span>';
  if (sessionIsLive(s)) return '<span class="badge bg-r">🔴 Live</span>';
  if (new Date(s.end) > Date.now()) return '<span class="badge bg-b">📅 Upcoming</span>';
  if (Number(s.registered) > 0 && Number(s.log_count) === 0) return '<span class="badge bg-y">⏳ Awaiting Sync</span>';
  return '<span class="badge bg-g">✓ Done</span>';
}
function isPastSession(s) { return s.status !== 'Draft' && (s.status === 'Cancelled' || s.status === 'Completed' || new Date(s.end) <= Date.now()); }
function isUpcomingSession(s) { return (s.status === 'Upcoming' || s.status === 'Live') && new Date(s.end) > Date.now(); }

function fillAdminSelects() {
  const d = ad();
  const fill = (id, values, first, labelFn = v => v) => {
    const el = document.getElementById(id); if (!el) return;
    const keep = el.value;
    el.innerHTML = first ? `<option value="">${first}</option>` : '';
    values.forEach(v => el.add(new Option(labelFn(v), v)));
    if ([...el.options].some(o => o.value === keep)) el.value = keep;
  };
  fill('a-mem-province', d.provinces || [], 'All Provinces');
  fill('a-mem-level', ['Entry', 'Mid', 'Master'], 'All Levels');

  // Keep internal mastery values while displaying Career Path labels.
  Array.from(document.getElementById('a-mem-level').options)
    .forEach(option => {
      if (option.value) {
        option.textContent = masteryDisplay(option.value);
      }
    });
  fill('acs-area', d.areas || [], null);
  fill('a-sess-area', d.areas || [], 'All Areas');
  fillReportSelects();
  const roleSel = document.getElementById('a-mem-role'); if (roleSel) roleSel.style.display = isSuperAdmin() ? '' : 'none';
  const certificateAreas = [...new Set([
    ...(d.areas || []),
    ...(d.sessions || [])
      .filter(s => s.status !== 'Draft')
      .map(s => s.area)
  ].filter(Boolean))].sort((a, b) =>
    String(a).localeCompare(String(b))
  );

  fill(
    'a-cert-area',
    certificateAreas,
    'All Areas of Expertise'
  );
  const paySessions = [...new Map((d.payments || []).filter(p => p.session_id).map(p => [p.session_id, p.session])).entries()];
  fill('a-pay-session', paySessions.map(x => x[0]), 'All Sessions', id => (paySessions.find(x => x[0] === id) || [, id])[1]);
}

function renderAdminHome() {
  const o = ad().overview || {}, loaded = !!adminData;
  setText('a-ov-sync', loaded ? fmtInt(o.awaiting_sync) : '—');
  setText('a-ov-pending', loaded ? fmtInt(o.pending_payments) : '—');
  setText('a-ov-active', loaded ? fmtInt(o.active_sessions) : '—');
  setText('a-ov-members', loaded ? fmtInt(o.total_members) : '—');
  setText('a-ov-members-new', loaded ? (Number(o.new_members_month) > 0 ? `↑ ${fmtInt(o.new_members_month)} this month` : 'No new members this month') : '');
  setText('a-ov-sessions', loaded ? fmtInt(o.sessions_year) : '—');
  setHtml('a-ov-sessions-delta', loaded ? deltaHtml(o.sessions_month, o.sessions_prev) : '');
  setText('a-ov-certs', loaded ? fmtInt(o.certs_total) : '—');
  setHtml('a-ov-certs-delta', loaded ? `<span style="color:${Number(o.certs_month) ? 'var(--green)' : 'var(--t3)'};">${Number(o.certs_month) ? '↑ ' + fmtInt(o.certs_month) : 'None'} this month</span>` : '');
  setText('a-ov-revenue', loaded ? fmtMoney(o.revenue_total) : '—');
  setHtml('a-ov-revenue-delta', loaded ? `<span style="color:${Number(o.revenue_month) ? 'var(--green)' : 'var(--t3)'};">${Number(o.revenue_month) ? '↑ ' + fmtMoney(o.revenue_month) : 'None'} this month</span>` : '');
  setText('a-ov-att', loaded ? fmtPct(o.attendance_rate) : '—');
  const m = ad().monthly || [];
  const cur = m[m.length - 1]?.rate, prev = m[m.length - 2]?.rate;
  setHtml('a-ov-att-delta', loaded ? (cur != null && prev != null ? deltaHtml(cur, prev, v => v + '%') : '<span style="color:var(--t3);">Not enough data yet</span>') : '');

  const recent = (ad().sessions || []).filter(s => s.status !== 'Draft').slice(0, 5);
  setHtml('a-home-sessions', recent.length ? recent.map(s => `
    <tr><td class="nc">${esc(s.title)}</td><td>${fmtDateShort(s.start)}</td><td>${areaBadge(s.area)}</td>
    <td>${isUpcomingSession(s) ? `${fmtInt(s.registered)}/${fmtInt(s.capacity)}` : `${fmtInt(s.attended)}/${fmtInt(s.registered)}`}</td><td>${sessionStatusBadge(s)}</td></tr>`).join('')
    : emptyRow(5, 'No sessions yet. Click "+ New Session" to create the first one.'));

  const pays = (ad().payments || []).slice(0, 3);
  setHtml('a-home-payments', pays.length ? pays.map((p, i) => `
    <div style="display:flex;align-items:center;gap:9px;font-size:13px;"><div style="width:27px;height:27px;border-radius:50%;background:${['var(--blue-l)', 'var(--yellow-l)', 'var(--red-l)'][i]};display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:${['var(--blue)', '#B45309', 'var(--red)'][i]};">${esc(initialsOf(p.member))}</div><div style="flex:1;"><div style="font-weight:600;">${esc(p.member || '—')}</div><div style="font-size:11px;color:var(--t3);">${esc(p.session || '—')}</div></div><div style="text-align:right;"><div style="font-weight:700;">${fmtMoney(p.amount)}</div>${paymentBadge(p.status)}</div></div>`).join('')
    : emptyState('💳', 'No payments yet.'));
}

// ── Members (Data Management) ──
function filteredMembers() {
  const q = (document.getElementById('a-mem-search')?.value || '').trim().toLowerCase();
  const prov = document.getElementById('a-mem-province')?.value || '';
  const lvl = document.getElementById('a-mem-level')?.value || '';
  const role = document.getElementById('a-mem-role')?.value || '';
  const st = document.getElementById('a-mem-status')?.value || 'active';
  return membersSource().filter(m =>
    (!q || [m.full_name, m.member_id, m.email].some(v => String(v || '').toLowerCase().includes(q)))
    && (!prov || m.province === prov) && (!lvl || m.level === lvl)
    && (!role || (role === 'member' ? m.role === 'member' : m.role !== 'member'))
    && (st === 'all' || (st === 'archived' ? m.archived : !m.archived)));
}
const ROLE_BADGE = { super_admin: '<span class="badge bg-r">🛡 Super Admin</span>', admin: '<span class="badge bg-p">🛡 Admin</span>' };
function renderMembersTable() {
  const tbody = document.getElementById('a-members-tbody');
  if (!tbody) return;
  const all = filteredMembers();
  const pages = Math.max(1, Math.ceil(all.length / MEMBERS_PER_PAGE));
  aMembersPage = Math.min(Math.max(1, aMembersPage), pages);
  const start = (aMembersPage - 1) * MEMBERS_PER_PAGE;
  const rows = all.slice(start, start + MEMBERS_PER_PAGE);
  const colors = [['var(--blue-l)', 'var(--blue)'], ['var(--green-l)', 'var(--green)'], ['var(--red-l)', 'var(--red)'], ['var(--yellow-l)', '#B45309']];
  const levelBadge = { Entry: 'bg-y', Mid: 'bg-b', Master: 'bg-r' };
  tbody.innerHTML = rows.length ? rows.map((m, i) => {
    const [bg, fg] = colors[(start + i) % colors.length];
    const att = m.attendance || {};
    const hasAtt = Number(att.attended || 0) + Number(att.missed || 0) > 0;
    const rate = hasAtt ? Number(att.rate) : null;
    return `
    <tr class="${m.archived ? 'is-archived' : ''}">
      <td><div style="display:flex;align-items:center;gap:7px;"><div style="width:28px;height:28px;border-radius:50%;background:${bg};display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:${fg};">${esc(initialsOf(m.full_name))}</div><div><div class="nc">${esc(m.full_name)} ${ROLE_BADGE[m.role] || ''}</div><div style="font-size:11px;color:var(--t3);">${esc(m.email)}${m.email_confirmed ? '' : ' · <span style="color:#B45309;">unconfirmed</span>'}</div></div></div></td>
      <td style="color:var(--t3);font-size:12px;">${esc(m.member_id || '—')}</td>
      <td>${esc(m.province || '—')}</td>
      <td>${m.expertise ? areaBadge(m.expertise) : '—'}</td>
      <td><span class="badge ${levelBadge[m.level] || 'bg-gr'}">${esc(masteryDisplay(m.level))}</span></td>
      <td>${rate == null ? '<span style="font-size:12px;color:var(--t3);">No data</span>' : `<div style="display:flex;align-items:center;gap:7px;"><div class="prog" style="width:55px;"><div class="prog-f" style="width:${rate}%;background:${rate >= 80 ? 'var(--green)' : rate >= 70 ? 'var(--red)' : 'var(--yellow)'};"></div></div><span style="font-size:12px;">${rate}%</span></div>`}</td>
      <td>${fmtInt(m.certificates)}</td>
      <td><span class="badge ${m.archived ? 'bg-gr' : m.status === 'Active' ? 'bg-g' : m.status === 'Suspended' ? 'bg-r' : 'bg-y'}">${m.archived ? '🗄 Archived' : esc(m.status)}</span></td>
      <td><button class="btn btn-xs btn-ghost act-btn" onclick="openActMenu(event,'${esc(m.user_id)}')">Actions ▾</button></td>
    </tr>`;
  }).join('') : emptyRow(9, membersSource().length ? 'No members match your filters.' : 'No members yet. Members appear here once they register.');
  setText('a-mem-footer', all.length ? `Showing ${start + 1}–${start + rows.length} of ${fmtInt(all.length)} member${all.length === 1 ? '' : 's'}` : '');
  let btns = `<button class="btn btn-xs btn-ghost" onclick="handlePagination(-1)" ${aMembersPage <= 1 ? 'disabled' : ''}>← Prev</button>`;
  for (let p = Math.max(1, aMembersPage - 2); p <= Math.min(pages, aMembersPage + 2); p++) {
    btns += `<button class="btn btn-xs ${p === aMembersPage ? 'btn-red' : 'btn-ghost'}" onclick="aMembersPage=${p};renderMembersTable()">${p}</button>`;
  }
  btns += `<button class="btn btn-xs btn-ghost" onclick="handlePagination(1)" ${aMembersPage >= pages ? 'disabled' : ''}>Next →</button>`;
  setHtml('a-mem-pages', btns);
}
function handlePagination(dir) { aMembersPage += dir; renderMembersTable(); }
function handleViewMember(userId) {
  const m = membersSource().find(x => x.user_id === userId); if (!m) return;
  const att = m.attendance || {};
  setHtml('a-md-body', [
    ['Account type', { member: 'Member', admin: 'Admin', super_admin: 'Super Admin' }[m.role] || 'Member'],
    ['Member ID', m.member_id], ['Email', m.email + (m.email_confirmed ? ' ✓' : ' (not confirmed)')], ['Province', m.province],
    ['Phone', m.phone], ['Company', m.company], ['Department', m.department], ['Position', m.position], ['Expertise', m.expertise], ['Level', masteryDisplay(m.level)],
    ['Status', m.archived ? `Archived ${fmtDate(m.archived_at)}` : m.status],
    ['Sessions', `${fmtInt(att.registered)} registered · ${fmtInt(att.attended)} attended`], ['Certificates', fmtInt(m.certificates)],
    ['Registered', fmtDate(m.registered_at)], ['Last sign-in', m.last_sign_in ? `${fmtDate(m.last_sign_in)} ${fmtTime(m.last_sign_in)}` : 'Never']
  ].map(([k, v]) => `<div style="display:flex;gap:10px;"><div style="font-size:12px;color:var(--t3);min-width:110px;">${k}</div><div style="font-size:13px;font-weight:600;">${esc(v || '—')}</div></div>`).join(''));
  setText('a-md-title', m.full_name);
  const acts = memberActions(m).filter(a => a.key !== 'view');
  setHtml('a-md-footer', acts.map(a => `<button class="btn ${a.cls === 'danger' ? 'btn-danger' : a.cls === 'good' ? 'btn-green' : 'btn-outline'}" onclick="closeMo('a-member-detail');${a.call}">${a.label}</button>`).join('')
    + `<button class="btn btn-ghost" onclick="closeMo('a-member-detail')">Close</button>`);
  openMo('a-member-detail');
}
let aSessionQuery = '';
const PAST_PAGE = 10;           // past sessions shown at a time (most recent first)
let aPastShown = PAST_PAGE;
function sessionMatches(s, q) {
  return [s.title, s.speaker, s.area, s.type].some(v => String(v || '').toLowerCase().includes(q));
}
function memberMatches(m, q) {
  return [m.full_name, m.member_id, m.email].some(v => String(v || '').toLowerCase().includes(q));
}
// Top search bar: searches the page you are on; from other pages it goes to whichever has matches
function handleAdminSearch(query) {
  const q = query.trim(), lq = q.toLowerCase();
  const on = id => document.getElementById(id)?.classList.contains('active');
  if (!q) { clearSessionSearch(); const el = document.getElementById('a-mem-search'); if (el && el.value) { el.value = ''; renderMembersTable(); } return; }
  const sCount = (ad().sessions || []).filter(s => sessionMatches(s, lq)).length;
  const mCount = membersSource().filter(m => memberMatches(m, lq)).length;
  const toSessions = on('ap-sessions') || (!on('ap-members') && sCount > 0 && mCount === 0);
  if (toSessions) {
    aSessionQuery = q;
    aShowPage('sessions');
    renderSessions();
    if (!sCount) showToast(`No sessions match "${q}".`, 'info', 4000);
    return;
  }
  if (!on('ap-members') && !mCount) { showToast(`Nothing found for "${q}" — no members or sessions match.`, 'info', 4500); return; }
  aShowPage('members');
  const el = document.getElementById('a-mem-search'); if (el) el.value = q;
  aMembersPage = 1;
  renderMembersTable();
}
function clearSessionSearch() {
  aSessionQuery = '';
  const top = document.getElementById('a-search-input'); if (top) top.value = '';
  aPastShown = PAST_PAGE;
  ['a-sess-search', 'a-sess-area', 'a-sess-from', 'a-sess-to'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  const per = document.getElementById('a-sess-period'); if (per) per.value = '';
  const sort = document.getElementById('a-sess-sort'); if (sort) sort.value = 'recent';
  renderSessions();
}
function onSessionSearchInput(v) { aSessionQuery = v; aPastShown = PAST_PAGE; renderSessions(); }
function onSessionFilterChange() { aPastShown = PAST_PAGE; renderSessions(); }
function showMorePastSessions() { aPastShown += PAST_PAGE; renderSessions(); }
// Date window of the "When" filter (Manila days), like a transaction-history filter
function sessionPeriodRange() {
  const per = document.getElementById('a-sess-period')?.value || '';
  const custom = document.getElementById('a-sess-custom'); if (custom) custom.style.display = per === 'custom' ? 'flex' : 'none';
  if (!per) return { from: null, to: null };
  const today = manilaParts(new Date().toISOString()).date;                 // YYYY-MM-DD
  const day = (d, end) => new Date(`${d}T${end ? '23:59:59' : '00:00:00'}+08:00`);
  const shift = n => manilaParts(new Date(day(today).getTime() + n * 864e5 + 432e5).toISOString()).date;
  const [y, m] = today.split('-').map(Number);
  const pad = n => String(n).padStart(2, '0');
  const monthEnd = (yy, mm) => pad(new Date(Date.UTC(yy, mm, 0)).getUTCDate());
  switch (per) {
    case 'today': return { from: day(today), to: day(today, true) };
    case 'next7': return { from: day(today), to: day(shift(7), true) };
    case 'last7': return { from: day(shift(-7)), to: day(today, true) };
    case 'last30': return { from: day(shift(-30)), to: day(today, true) };
    case 'last90': return { from: day(shift(-90)), to: day(today, true) };
    case 'month': return { from: day(`${y}-${pad(m)}-01`), to: day(`${y}-${pad(m)}-${monthEnd(y, m)}`, true) };
    case 'lastmonth': { const yy = m === 1 ? y - 1 : y, mm = m === 1 ? 12 : m - 1; return { from: day(`${yy}-${pad(mm)}-01`), to: day(`${yy}-${pad(mm)}-${monthEnd(yy, mm)}`, true) }; }
    case 'year': return { from: day(`${y}-01-01`), to: day(`${y}-12-31`, true) };
    case 'custom': {
      const f = document.getElementById('a-sess-from')?.value, t = document.getElementById('a-sess-to')?.value;
      const r = { from: f ? day(f) : null, to: t ? day(t, true) : null };
      if (r.from && r.to && r.from > r.to) r.error = 'The From date is later than the To date. Correct the dates to see sessions.';
      return r;
    }
  }
  return { from: null, to: null };
}

// ── Sessions ──
function renderSessions() {
  const sq = aSessionQuery.trim().toLowerCase();
  const box = document.getElementById('a-sess-search'); if (box && box.value !== aSessionQuery && document.activeElement !== box) box.value = aSessionQuery;
  const area = document.getElementById('a-sess-area')?.value || '';
  const sortDir = document.getElementById('a-sess-sort')?.value || 'recent';
  const range = sessionPeriodRange();
  const inRange = s => { const d = new Date(s.start); return !range.error && (!range.from || d >= range.from) && (!range.to || d <= range.to); };
  const all = (ad().sessions || []).filter(s => (!sq || sessionMatches(s, sq)) && (!area || s.area === area) && inRange(s));
  const byDate = (a, b) => new Date(a.start) - new Date(b.start);
  // "Most recent first" = nearest to today first: soonest upcoming, latest past
  const upcoming = all.filter(isUpcomingSession).sort(sortDir === 'oldest' ? (a, b) => byDate(b, a) : byDate);
  const past = all.filter(isPastSession).sort(sortDir === 'oldest' ? byDate : (a, b) => byDate(b, a));
  const drafts = all.filter(s => s.status === 'Draft').sort(sortDir === 'oldest' ? byDate : (a, b) => byDate(b, a));
  const filtering = !!(sq || area || range.from || range.to || range.error);
  ['a-sess-from', 'a-sess-to'].forEach(id => document.getElementById(id)?.classList.toggle('is-invalid', !!range.error));
  const chip = document.getElementById('a-sess-filter');
  if (chip) {
    chip.style.display = filtering ? 'flex' : 'none';
    chip.classList.toggle('is-error', !!range.error);
    if (range.error) chip.innerHTML = `<span>⚠ ${esc(range.error)}</span><button class="btn btn-xs btn-ghost" onclick="clearSessionSearch()">✕ Clear filters</button>`;
    else if (filtering) {
      chip.innerHTML = `<span>🔎 ${all.length} session${all.length === 1 ? '' : 's'} found${sq ? ` for “<strong>${esc(aSessionQuery)}</strong>”` : ''} — ${upcoming.length} upcoming · ${past.length} past · ${drafts.length} draft${drafts.length === 1 ? '' : 's'}</span><button class="btn btn-xs btn-ghost" onclick="clearSessionSearch()">✕ Clear filters</button>`;
      // jump to the first tab that has a match
      const cur = document.querySelector('#ap-sessions .apanel.active')?.id;
      const has = { 'as-upcoming': upcoming.length, 'as-past': past.length, 'as-draft': drafts.length };
      if (!has[cur]) { const t = Object.keys(has).find(k => has[k]); if (t) aSwitchTab(document.getElementById({ 'as-upcoming': 'a-tab-upcoming', 'as-past': 'a-tab-past', 'as-draft': 'a-tab-draft' }[t]), t); }
    }
  }
  setText('a-tab-upcoming', `Upcoming (${upcoming.length})`);
  setText('a-tab-past', `Past Sessions (${past.length})`);
  setText('a-tab-draft', `Drafts (${drafts.length})`);
  const waiting = Number(ad().overview?.awaiting_sync || 0);
  setText('a-tab-sync', `🔄 Attendance Sync${waiting ? ` (${waiting})` : ''}`);

  setHtml('a-sess-upcoming', upcoming.length ? upcoming.map(s => {
    const live = sessionIsLive(s), soon = new Date(s.start) - Date.now() < 864e5;
    const cap = Number(s.capacity) ? Math.round(100 * Number(s.registered) / Number(s.capacity)) : 0;
    return `<div class="card cp" style="border-left:4px solid ${live || soon ? 'var(--red)' : 'var(--blue)'};"><div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:9px;">${live ? '<span class="badge bg-r">🔴 Live now</span>' : soon ? '<span class="badge bg-r">🔴 Live Soon</span>' : '<span class="badge bg-b">📅 Upcoming</span>'}<div style="display:flex;gap:5px;"><button class="btn btn-xs btn-ghost" onclick="openSessionEditor('${esc(s.session_id)}')">✏️ Edit</button><button class="btn btn-xs btn-danger" onclick="handleCancelSession('${esc(s.session_id)}')">Cancel</button></div></div>
      <div style="font-family:var(--font-h);font-size:14px;font-weight:700;margin-bottom:7px;">${esc(s.title)}</div>
      <div style="font-size:12px;color:var(--t2);display:flex;flex-direction:column;gap:3px;"><div>📅 ${fmtDate(s.start)} · ${fmtTime(s.start)} · ${esc(s.duration)} min</div><div>👤 ${esc(s.speaker)} · ${esc(areaStyle(s.area).short)}</div>${s.zoom_join_url ? `<div>🔗 <span style="color:var(--blue);cursor:pointer;" onclick="copyZoomLink('${esc(s.session_id)}')">${esc(String(s.zoom_join_url).replace(/^https?:\/\//, ''))}</span> <button class="btn btn-xs btn-primary" style="margin-left:4px;" title="Opens Zoom and starts the meeting as host" onclick="startZoomAsHost('${esc(s.session_id)}', this)">▶ ${live ? 'Join now' : 'Start Zoom'}</button></div>` : `<div style="color:#B45309;display:flex;align-items:center;gap:6px;">🔗 No Zoom link yet <button class="btn btn-xs btn-ghost" onclick="generateZoomLink('${esc(s.session_id)}', this)">🎥 Generate</button></div>`}<div>💳 ${Number(s.fee) > 0 ? fmtMoney(s.fee) + ' admission fee' : 'Free session'}</div></div>
      <div style="display:flex;gap:14px;margin-top:11px;">${[['Registered', s.registered, 'var(--blue)'], ['Paid', s.paid, 'var(--green)'], ['Pending Pay', s.pending_pay, 'var(--yellow)'], ['Capacity', s.capacity, 'var(--red)']].map(([l, v, c]) => `<div style="text-align:center;"><div style="font-family:var(--font-h);font-size:18px;font-weight:800;color:${c};">${fmtInt(v)}</div><div style="font-size:11px;color:var(--t3);">${l}</div></div>`).join('')}</div>
      <div class="prog" style="margin-top:7px;"><div class="prog-f" style="width:${Math.min(cap, 100)}%;background:var(--blue);"></div></div><div style="font-size:11px;color:var(--t3);margin-top:3px;">${cap}% capacity</div></div>`;
  }).join('') : `<div style="grid-column:1/-1;">${emptyState('📅', filtering ? 'No upcoming sessions match your filters.' : 'No upcoming sessions. Click "+ Create New Session" to add one.')}</div>`);

  const more = document.getElementById('a-past-more');
  if (more) {
    const shown = Math.min(aPastShown, past.length);
    more.style.display = past.length ? 'flex' : 'none';
    more.innerHTML = `<span>Showing the ${shown === past.length ? '' : shown + ' most recent of '}${past.length} past session${past.length === 1 ? '' : 's'}${filtering ? ' that match' : ''}.${shown < past.length ? ' Use the search or date range above to find an older one.' : ''}</span>${shown < past.length ? `<button class="btn btn-sm btn-ghost" onclick="showMorePastSessions()">Show ${Math.min(PAST_PAGE, past.length - shown)} more</button>` : ''}`;
  }
  setHtml('a-sess-past', past.length ? past.slice(0, aPastShown).map(s => {
    const cancelled = s.status === 'Cancelled';
    const synced = Number(s.log_count) > 0;
    const sync = cancelled ? '<span class="badge bg-gr">Cancelled</span>' : synced ? '<span class="badge bg-g">✓ Synced</span>' : Number(s.registered) ? '<span class="badge bg-y">⏳ Awaiting Sync</span>' : '<span class="badge bg-gr">No registrations</span>';
    const action = cancelled ? '—' : `<button class="btn btn-xs ${synced ? 'btn-ghost' : 'btn-red'}" onclick="goToAttendance('${esc(s.session_id)}')">${synced ? 'View Certs' : 'Sync Now'}</button>`;
    return `<tr><td class="nc">${esc(s.title)}</td><td>${fmtDateShort(s.start)}</td><td>${areaBadge(s.area)}</td><td>${fmtInt(s.attended)}/${fmtInt(s.registered)}</td><td><span class="badge ${Number(s.certs) ? 'bg-g' : 'bg-y'}">${Number(s.certs) ? fmtInt(s.certs) : 'None'}</span></td><td>${fmtMoney(s.revenue)}</td><td>${sync}</td><td>${action}</td></tr>`;
  }).join('') : emptyRow(8, filtering ? 'No past sessions match your filters.' : 'No past sessions yet.'));

  setHtml('a-sess-drafts', drafts.length ? drafts.map(s => `
    <div class="card cp" style="border:2px dashed var(--border);"><span class="badge bg-gr" style="margin-bottom:9px;">Draft</span><div style="font-family:var(--font-h);font-size:14px;font-weight:700;margin-bottom:5px;">${esc(s.title)}</div><div style="font-size:12px;color:var(--t3);margin-bottom:11px;">Created ${fmtDate(s.created_at)} · planned for ${fmtDate(s.start)}</div><div style="display:flex;gap:7px;flex-wrap:wrap;"><button class="btn btn-sm btn-red" onclick="openSessionEditor('${esc(s.session_id)}')">Continue Editing</button><button class="btn btn-sm btn-ghost" onclick="publishDraft('${esc(s.session_id)}')">Publish</button><button class="btn btn-sm btn-danger" onclick="handleDeleteDraft('${esc(s.session_id)}')">Delete</button></div></div>`).join('')
    : `<div style="grid-column:1/-1;">${emptyState('📝', filtering ? 'No drafts match your filters.' : 'No drafts.')}</div>`);
}
function goToAttendance(sessionId) {
  const s = (ad().sessions || []).find(x => x.session_id === sessionId);
  if (s && !Number(s.log_count)) { aOpenSync(sessionId); return; }     // not synced yet → sync tab
  aShowPage('attendance');
  if (!s || s.status === 'Draft') return;

  const area = document.getElementById('a-cert-area');
  const search = document.getElementById('a-cert-search');
  const exact = document.getElementById('a-cert-session-id');

  if (area) area.value = s.area || '';
  if (search) search.value = s.title || '';
  if (exact) exact.value = s.session_id;

  renderAdminCertificates();
}
function copyZoomLink(sessionId) {
  const s = (ad().sessions || []).find(x => x.session_id === sessionId);
  if (!s?.zoom_join_url) return;
  navigator.clipboard?.writeText(s.zoom_join_url).catch(() => {});
  showToast('Zoom link copied to clipboard.', 'success', 1800);
}

// Career Path assignment uses the authenticated admin dashboard catalog.
function adminCareerCatalog() {
  const nodes = ad().career_path_nodes;
  return Array.isArray(nodes) ? nodes : [];
}
function renderAdminCareerPreview() {
  const area = document.getElementById('acs-area').value;
  const node = adminCareerCatalog().find(n => n.node_id === document.getElementById('acs-node').value && n.area === area);
  setText('acs-career-preview', node ? `Career Path assignment: ${area} → ${node.mastery_label}` : 'Career Path assignment: Unassigned');
}
function refreshAdminCareerTier(selected) {
  const area = document.getElementById('acs-area');
  const tier = document.getElementById('acs-node');
  const existing = (ad().sessions || []).find(s => s.session_id === editingSessionId);
  const nodes = adminCareerCatalog().filter(n => n.area === area.value);
  const ready = nodes.length === 3 && ['Entry','Mid','Master'].every(t => nodes.filter(n => n.mastery_tier === t && n.node_id).length === 1);
  const locked = !!existing && existing.career_path_assignment_editable !== true;
  const keep = selected ?? tier.value;
  tier.replaceChildren(new Option('Select mastery tier', ''));
  for (const t of ['Entry','Mid','Master']) {
    const n = nodes.find(n => n.mastery_tier === t);
    if (n) tier.add(new Option(n.mastery_label, n.node_id));
  }
  if (existing?.node_id && ![...tier.options].some(o => o.value === existing.node_id) && locked) {
    tier.add(new Option(existing.mastery_label || 'Assigned tier', existing.node_id));
  }
  tier.value = [...tier.options].some(o => o.value === keep) ? keep : '';
  if (existing && existing.status !== 'Draft') tier.options[0].disabled = !!existing.node_id;
  area.disabled = locked || !ready;
  tier.disabled = locked || !ready;
  setText('acs-career-note', !ready ? 'Career Path configuration unavailable. Reload before changing assignment or publishing.' : locked ? 'Assignment is locked for this session.' : 'Required when publishing; drafts may remain unassigned.');
  setFieldError('acs-node', '');
  renderAdminCareerPreview();
}
// Create / edit session form (one modal for both)
function openSessionEditor(sessionId) {
  const s = sessionId ? (ad().sessions || []).find(x => x.session_id === sessionId) : null;
  editingSessionId = s ? s.session_id : null;
  const v = (id, val) => { const el = document.getElementById(id); if (el) el.value = val ?? ''; };
  setText('acs-heading', s ? '✏️ Edit Session' : '📅 Create New Session');
  const parts = s ? manilaParts(s.start) : null;
  v('acs-title', s?.title); v('acs-speaker', s?.speaker === 'To be announced' ? '' : s?.speaker); v('acs-speaker-title', s?.speaker_title);
  v('acs-date', parts?.date); v('acs-time', parts?.time || '14:00'); v('acs-duration', s?.duration ?? 90);
  v('acs-capacity', s?.capacity ?? 200); v('acs-zoom', s?.zoom_join_url); v('acs-fee', s ? Number(s.fee) : 0);
  v('acs-accreditation', s?.accreditation); v('acs-desc', s?.description);
  const area = document.getElementById('acs-area'); if (area) area.value = s?.area || area.options[0]?.value || '';
  refreshAdminCareerTier(s?.node_id || '');
  const type = document.getElementById('acs-type'); if (type) type.value = s?.type || 'Webinar';
  const warn = document.getElementById('acs-warning');
  if (s && Number(s.registered) > 0) { warn.style.display = 'block'; warn.textContent = `⚠ ${fmtInt(s.registered)} member(s) are registered. They are not notified automatically — please let them know about changes.`; }
  else warn.style.display = 'none';
  document.getElementById('acs-err').style.display = 'none';
  SESSION_FIELDS.forEach(id => setFieldError(id, ''));
  renderZoomFieldStatus(s);
  let footer;
  if (!s) footer = `<button class="btn btn-ghost" onclick="saveSession('Draft')">Save as Draft</button><button class="btn btn-red" onclick="saveSession('Upcoming')">Publish Session</button>`;
  else if (s.status === 'Draft') footer = `<button class="btn btn-ghost" onclick="saveSession('Draft')">Save Draft</button><button class="btn btn-red" onclick="saveSession('Upcoming')">Publish</button>`;
  else footer = `<button class="btn btn-ghost" onclick="closeMo('a-create-session')">Cancel</button><button class="btn btn-red" onclick="saveSession(null)">Save Changes</button>`;
  setHtml('acs-footer', footer);
  openMo('a-create-session');
}
// ── Zoom connection (supabase/functions/zoom). Keys stay on the server. ──
// ── Zoom connection (supabase/functions/zoom). Keys stay on the server. ──
// Every failure says which setup step is missing, so the admin knows what to fix.
const ZOOM_FIX = {
  not_deployed:    'The "zoom" Edge Function is not deployed in Supabase yet (Edge Functions → Deploy a new function → name it zoom).',
  secrets_missing: 'The Zoom secrets are missing in Supabase → Edge Functions → Secrets (ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET).',
  sql_missing:     'Run supabase/12_session_fixes.sql in the Supabase SQL Editor.'
};
async function zoomCall(action, sessionId, extra) {
  try {
    const { data, error } = await sb.functions.invoke('zoom', { body: Object.assign({ action, session_id: sessionId }, extra || {}) });
    if (!error) return { ok: true, data: data || {} };
    let msg = '', code = '';
    try { const b = await error.context.json(); if (b && b.error) { msg = b.error; code = b.code || ''; } } catch (_) { /* no JSON body */ }
    const status = error.context && error.context.status;
    if (!msg) {
      // no answer from our function at all → it isn't deployed (or crashed on start)
      if (status === 404 || /Failed to send a request/i.test(error.message || '')) code = 'not_deployed';
      msg = ZOOM_FIX[code] || `Zoom request failed (${status || error.message || 'no response'}). Check Supabase → Edge Functions → zoom → Logs.`;
    }
    return { ok: false, reason: ZOOM_FIX[code] || msg, code };
  } catch (e) {
    return { ok: false, reason: ZOOM_FIX.not_deployed, code: 'not_deployed' };
  }
}
let zoomStatusCache = null;          // { ok, reason, at }
async function zoomConnectionStatus(force) {
  if (!force && zoomStatusCache && Date.now() - zoomStatusCache.at < 300000) return zoomStatusCache;
  const z = await zoomCall('status');
  const missing = z.ok ? (z.data.missing || []) : [];
  const cantCreate = missing.find(m => m.key === 'create');
  zoomStatusCache = { ok: z.ok && !cantCreate, missing, code: z.code || '', at: Date.now(),
    reason: !z.ok ? (z.reason || '') : cantCreate ? `Your Zoom app is not allowed to create meetings. In Zoom Marketplace → your app → Scopes, add: ${missing.map(m => m.add).join(', ')} — then activate the app again.` : '' };
  return zoomStatusCache;
}
// Creates/updates the Zoom meeting of a session and tells the admin what happened
async function ensureZoomMeeting(sessionId, title, force) {
  const z = await zoomCall('upsert_meeting', sessionId, force ? { force: true } : null);
  if (z.ok && z.data.status === 'created') showToast(`🎥 Zoom meeting created for "${title}" — the link is on the session card.`, 'success', 4500);
  else if (z.ok && z.data.status === 'updated') showToast('🎥 Zoom meeting updated to match the session.', 'success', 3500);
  else if (!z.ok) showToast(`The session is saved, but the Zoom link could not be generated. ${z.reason}`, 'error', 10000);
  if (!z.ok) zoomStatusCache = null;       // re-check the connection next time
  return z;
}
// "Start Zoom" button: opens the meeting as host, no copy-pasting the link
async function startZoomAsHost(sessionId, btn) {
  const s = (ad().sessions || []).find(x => x.session_id === sessionId); if (!s || !s.zoom_join_url) return;
  // open the tab right away (browsers block tabs opened after waiting), then point it at Zoom
  const tab = window.open('', '_blank');
  if (tab) { try { tab.document.write('<p style="font-family:sans-serif;padding:24px;">Opening Zoom…</p>'); } catch (_) { /* ignore */ } }
  const orig = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Opening…'; }
  const z = await zoomCall('host_link', sessionId);
  const url = z.ok ? z.data.url : null;
  if (btn) { btn.disabled = false; btn.textContent = orig; }
  if (!/^https:\/\//i.test(url || '')) { if (tab) tab.close(); showToast(z.reason || 'The server did not authorize a Zoom link.', 'error', 6000); return; }
  if (tab) tab.location.href = url; else window.location.href = url;
  if (!(z.ok && z.data.status === 'host')) showToast('Opened the join link. To be the host, sign in to Zoom with the account that owns the meeting.', 'info', 6000);
  logAdminAction('Opened Zoom meeting', s.title, { session_id: sessionId });
}
// "Generate Zoom link" button (session card + editor)
async function generateZoomLink(sessionId, btn) {
  const s = (ad().sessions || []).find(x => x.session_id === sessionId); if (!s) return;
  const orig = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Generating…'; }
  const z = await ensureZoomMeeting(sessionId, s.title, true);
  if (btn) { btn.disabled = false; btn.textContent = orig; }
  if (z.ok) {
    await loadAdminData();
    const fresh = (ad().sessions || []).find(x => x.session_id === sessionId);
    const f = document.getElementById('acs-zoom');
    if (f && editingSessionId === sessionId) { f.value = fresh?.zoom_join_url || z.data.join_url || ''; renderZoomFieldStatus(fresh); }
  }
}
// The line under the (locked) Zoom link field in the session editor
async function renderZoomFieldStatus(s) {
  const box = document.getElementById('acs-zoom-status'); if (!box) return;
  const gen = s ? `<button type="button" class="btn btn-xs btn-ghost" onclick="generateZoomLink('${esc(s.session_id)}', this)">${s.zoom_join_url ? '⟳ Regenerate' : '🎥 Generate Zoom link'}</button>` : '';
  if (s && s.zoom_join_url) { box.innerHTML = `<span style="color:var(--green);">✓ Zoom meeting ready.</span> <button type="button" class="btn btn-xs btn-primary" onclick="startZoomAsHost('${esc(s.session_id)}', this)">▶ Start Zoom</button> ${gen}`; return; }
  box.innerHTML = '<span style="color:var(--t3);">Checking the Zoom connection…</span>';
  const st = await zoomConnectionStatus();
  if (box !== document.getElementById('acs-zoom-status')) return;
  const warn = st.ok && st.missing && st.missing.length ? `<div style="flex-basis:100%;color:#B45309;">⚠ Still missing in your Zoom app (Scopes): ${st.missing.map(m => `${esc(m.label)} → <code>${esc(m.add)}</code>`).join('; ')}</div>` : '';
  box.innerHTML = st.ok
    ? `<span style="color:var(--green);">✓ Zoom is connected.</span> <span style="color:var(--t3);">The meeting link is generated automatically when you save.</span> ${gen}${warn}`
    : `<span style="color:var(--red);">⚠ Zoom is not connected, so the link can't be generated yet.</span> <span style="color:var(--t2);">${esc(st.reason)}</span> ${gen}`;
}
// Creates/updates the Zoom meeting of a published session and tells the admin what happened

// Same rules as 12_session_fixes.sql — wrong values are rejected, never silently changed
function validateSessionForm(publishing, existing) {
  const g = id => (document.getElementById(id)?.value || '').trim();
  const errs = {};
  const num = (id, label, { min, max, whole }) => {
    const v = g(id);
    if (v === '') { errs[id] = `${label} is required.`; return; }
    if (!/^-?\d+(\.\d+)?$/.test(v)) { errs[id] = `${label} must be a number.`; return; }
    const n = Number(v);
    if (whole && !Number.isInteger(n)) errs[id] = `${label} must be a whole number.`;
    else if (n < min) errs[id] = min === 0 ? `${label} cannot be negative. Enter 0 for a free session.` : `${label} must be at least ${min}.`;
    else if (n > max) errs[id] = `${label} is too large (maximum ${max.toLocaleString()}).`;
  };
  if (!g('acs-title')) errs['acs-title'] = 'Session title is required.';
  else if (g('acs-title').length > 150) errs['acs-title'] = 'Session title must be 150 characters or fewer.';
  num('acs-fee', 'Admission fee', { min: 0, max: 1000000 });
  num('acs-capacity', 'Capacity', { min: 1, max: 100000, whole: true });
  num('acs-duration', 'Duration', { min: 1, max: 1440, whole: true });
  if (!errs['acs-capacity'] && existing && Number(g('acs-capacity')) < Number(existing.registered || 0))
    errs['acs-capacity'] = `Capacity cannot be lower than the ${existing.registered} member(s) already registered.`;
  if (publishing) {
    if (!g('acs-speaker')) errs['acs-speaker'] = 'A speaker name is required before publishing.';
    if (!g('acs-date')) errs['acs-date'] = 'Pick a date before publishing.';
    if (!g('acs-time')) errs['acs-time'] = 'Pick a time before publishing.';
    if (g('acs-date') && g('acs-time')) {
      const start = new Date(`${g('acs-date')}T${g('acs-time')}:00+08:00`);
      const changed = !existing || existing.status === 'Draft' || Math.abs(new Date(existing.start) - start) > 59000;
      if (changed && start <= Date.now()) errs['acs-date'] = 'The date and time are in the past.';
    }
  }
  return errs;
}
const SESSION_FIELDS = ['acs-title', 'acs-speaker', 'acs-date', 'acs-time', 'acs-duration', 'acs-capacity', 'acs-fee', 'acs-node'];
async function saveSession(status) {
  const g = id => (document.getElementById(id)?.value || '').trim();
  const err = document.getElementById('acs-err');
  const fail = t => { err.textContent = t; err.style.display = 'block'; };
  err.style.display = 'none';
  const existing = editingSessionId ? (ad().sessions || []).find(x => x.session_id === editingSessionId) : null;
  const publishing = status === 'Upcoming' || (status === null && existing && existing.status !== 'Draft');
  const errs = validateSessionForm(publishing, existing);
  const selectedNode = g('acs-node');
  const areaNodes = adminCareerCatalog().filter(n => n.area === g('acs-area'));
  const catalogReady = areaNodes.length === 3 && ['Entry','Mid','Master'].every(t => areaNodes.filter(n => n.mastery_tier === t && n.node_id).length === 1);
  const requiresAssignment = status === 'Upcoming' || (!existing && status !== 'Draft');
  const assignmentChanged = !existing || g('acs-area') !== existing.area || selectedNode !== (existing.node_id || '');
  if (!catalogReady && (requiresAssignment || assignmentChanged)) errs['acs-node'] = 'Career Path configuration unavailable. Reload before saving.';
  else if ((requiresAssignment || existing?.node_id) && !selectedNode) errs['acs-node'] = 'Select a mastery tier.';
  else if (selectedNode && (assignmentChanged || requiresAssignment) && !areaNodes.some(n => n.node_id === selectedNode)) errs['acs-node'] = 'Select a mastery tier for this expertise area.';
  if (existing && assignmentChanged && existing.career_path_assignment_editable !== true) errs['acs-node'] = 'This session assignment cannot be changed.';
  SESSION_FIELDS.forEach(id => setFieldError(id, errs[id] || ''));
  const bad = Object.keys(errs);
  if (bad.length) { document.getElementById(bad[0])?.focus(); return fail(bad.length === 1 ? errs[bad[0]] : 'Please fix the fields marked in red. Nothing was saved.'); }

  const start = g('acs-date') ? `${g('acs-date')}T${g('acs-time') || '00:00'}:00+08:00` : '';
  const data = {
    title: g('acs-title'), description: g('acs-desc'), area: g('acs-area'), type: g('acs-type'),
    speaker: g('acs-speaker'), speaker_title: g('acs-speaker-title'), accreditation: g('acs-accreditation'),
    start, duration: g('acs-duration'), fee: g('acs-fee'), capacity: g('acs-capacity')
  };
  if (status) data.status = status;
  if (assignmentChanged && catalogReady) data.node_id = selectedNode || null;
  const feeChanged = existing && Number(existing.fee) !== Number(data.fee) && Number(existing.registered) > 0;
  if (feeChanged && !confirm(Number(data.fee) === 0
      ? `Make "${data.title}" free? The ${existing.registered} registered member(s) who haven't paid will no longer owe anything and will get the Zoom link.`
      : `Change the fee from ${fmtMoney(existing.fee)} to ${fmtMoney(data.fee)}? Registered members who haven't paid yet will owe the new amount.`)) return;
  const btns = document.querySelectorAll('#acs-footer button'); btns.forEach(b => b.disabled = true);
  try {
    const wasEditing = !!editingSessionId;
    const id = await rpc('admin_save_session', { p_id: editingSessionId, p_data: data });
    const action = !wasEditing ? (status === 'Draft' ? 'Saved session draft' : 'Published session')
      : status === 'Upcoming' ? 'Published session' : 'Edited session';
    logAdminAction(action, data.title, { session_id: id });
    closeMo('a-create-session');
    showToast(status === 'Draft' ? 'Session saved as draft.' : status === 'Upcoming' ? `"${data.title}" published! Members can now see it.` : 'Session updated.', 'success');
    await ensureZoomMeeting(id, data.title);          // Zoom link is always generated, never typed
    await loadAdminData();
  } catch (e) {
    fail(friendlyAuthError(e));
  } finally {
    btns.forEach(b => b.disabled = false);
  }
}
async function publishDraft(sessionId) {
  const s = (ad().sessions || []).find(x => x.session_id === sessionId); if (!s) return;
  // a draft must be complete before members can see it
  const missing = [];
  if (!adminCareerCatalog().some(n => n.node_id === s.node_id && n.area === s.area)) missing.push('a valid Career Path mastery tier');
  if (!s.speaker || s.speaker === 'To be announced') missing.push('a speaker name');
  if (!s.start) missing.push('a date and time');
  else if (new Date(s.start) <= Date.now()) missing.push('a date in the future');
  if (!(Number(s.duration) >= 1)) missing.push('a duration of at least 1 minute');
  if (!(Number(s.capacity) >= 1)) missing.push('a capacity of at least 1');
  if (!(Number(s.fee) >= 0)) missing.push('a fee of 0 or more');
  if (missing.length) {
    showToast(`"${s.title}" can't be published yet — it needs ${missing.join(', ')}. Complete it, then publish.`, 'error', 7000);
    openSessionEditor(sessionId);
    return;
  }
  try {
    await rpc('admin_set_session_status', { p_id: sessionId, p_status: 'Upcoming' });
    logAdminAction('Published session', s.title, { session_id: sessionId });
    showToast(`"${s.title}" published!`, 'success');
    await ensureZoomMeeting(sessionId, s.title);
    await loadAdminData();
  } catch (e) { showToast(friendlyAuthError(e), 'error', 6000); openSessionEditor(sessionId); }
}
async function handleCancelSession(sessionId) {
  const s = (ad().sessions || []).find(x => x.session_id === sessionId); if (!s) return;
  if (!confirm(`Cancel "${s.title}"?${Number(s.registered) ? ` ${s.registered} member(s) are registered — you will need to inform them.` : ''}`)) return;
  try {
    await rpc('admin_set_session_status', { p_id: sessionId, p_status: 'Cancelled' });
    logAdminAction('Cancelled session', s.title, { session_id: sessionId });
    showToast(`"${s.title}" cancelled.`, 'error');
    const z = await zoomCall('delete_meeting', sessionId);
    if (!z.ok) showToast('Session cancelled, but Zoom cleanup needs administrator review. ' + z.reason, 'error', 10000);
    await loadAdminData();
  } catch (e) { showToast(friendlyAuthError(e), 'error', 5000); }
}
async function handleDeleteDraft(sessionId) {
  const s = (ad().sessions || []).find(x => x.session_id === sessionId); if (!s) return;
  if (!confirm(`Delete the draft "${s.title}"? This cannot be undone.`)) return;
  try {
    if (s.zoom_join_url) { showToast('This draft has a Zoom meeting. Administrator reconciliation is required before deleting it.', 'error', 8000); return; }
    await rpc('admin_delete_session', { p_id: sessionId });
    logAdminAction('Deleted session draft', s.title, { session_id: sessionId });
    showToast('Draft deleted.', 'error');
    await loadAdminData();
  } catch (e) { showToast(friendlyAuthError(e), 'error', 5000); }
}

// ── Attendance sync + certificates ──
function renderSyncSelect() {
  const sel = document.getElementById('a-sync-session'); if (!sel) return;
  const keep = sel.value;
  // every published session is listed, newest first; sessions that haven't started are labelled
  const list = (ad().sessions || []).filter(s => s.status !== 'Draft' && s.status !== 'Cancelled').sort((a, b) => new Date(b.start) - new Date(a.start));
  sel.innerHTML = `<option value="">${list.length ? '-- Select session --' : 'No published sessions yet'}</option>` +
    list.map(s => `<option value="${esc(s.session_id)}">${esc(s.title)} · ${fmtDateShort(s.start)}${new Date(s.start) > Date.now() ? ' (not started)' : Number(s.log_count) === 0 && Number(s.registered) ? ' ⏳ needs sync' : ''}</option>`).join('');
  if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
}
// The attendance log shown after a sync: every registered member, whether Zoom saw them or not
function attendancePercent(value) {
  return value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toFixed(2) + '%';
}
const attendanceSyncInFlight = new Set();
async function syncSavedOrFetchAttendance(id) {
  const before = await rpc('admin_session_attendance', { p_session: id });
  let note = '', imported = false;
  if (!Number(before?.log_count)) {
    const z = await zoomCall('sync_attendance', id);
    imported = z.ok && z.data.status === 'imported';
    if (!z.ok) note = z.reason || 'Zoom import could not be confirmed.';
    else if (z.data.status === 'no_meeting') note = 'No Zoom meeting is linked to this session.';
    else if (z.data.status === 'no_report') note = 'No Zoom participant report is available yet.';
    else if (!imported) note = 'Unexpected Zoom import response.';
    if (!imported) {
      // A concurrent import or a lost response may already have saved evidence.
      const after = await rpc('admin_session_attendance', { p_session: id });
      if (!Number(after?.log_count)) return { result: { no_logs: true }, log: after, note, imported: false };
    }
  } else note = 'Previously saved attendance records were used.';
  const result = await rpc('admin_sync_attendance', { p_session: id });
  return { result, log: await rpc('admin_session_attendance', { p_session: id }), note, imported };
}
function attendanceLogHtml(log) {
  const regs = (log && log.registrants) || [], un = (log && log.unmatched) || [];
  const badge = r => ({ ATTENDED: '<span class="badge bg-g">✓ Attendance approved</span>', INCOMPLETE: '<span class="badge bg-y">Below 80%</span>', ABSENT: '<span class="badge bg-r">Absent</span>' }[r.attendance_status] || '<span class="badge bg-gr">Pending review / Zoom data</span>');
  return `<div style="font-family:var(--font-h);font-size:13px;font-weight:700;margin:14px 0 6px;">📋 Attendance log — ${regs.length} registered member${regs.length === 1 ? '' : 's'}</div>
    <div style="overflow-x:auto;background:white;border:1px solid var(--border);border-radius:var(--r2);"><table class="dt"><thead><tr><th>Member</th><th>Email</th><th>Payment</th><th>In Zoom report</th><th>Attendance</th><th>Result</th></tr></thead><tbody>
    ${regs.length ? regs.map(r => `<tr><td class="nc">${esc(r.member || '—')}</td><td style="font-size:12px;color:var(--t3);">${esc(r.email || '')}</td><td>${esc((REG_PAY_LABEL[r.payment_status] || ['', r.payment_status || '—'])[1])}</td><td>${r.in_zoom ? '✓ Yes' : '—'}</td><td>${r.attendance_pct == null ? '—' : attendancePercent(r.attendance_pct)}</td><td>${badge(r)}</td></tr>`).join('') : emptyRow(6, 'No members have registered for this session.')}
    </tbody></table></div>
    ${un.length ? `<div style="font-size:12px;color:var(--t2);margin-top:8px;">❔ In the Zoom report but not matched to an eligible member account (review required): ${un.map(u => esc(u.email || 'no email')).join(', ')}</div>` : ''}`;
}
async function aSyncAttendance() {
  const id = document.getElementById('a-sync-session').value;
  const box = document.getElementById('a-sync-res');
  if (!id) { showToast('Select a session first.', 'info'); return; }
  const s = (ad().sessions || []).find(x => x.session_id === id);
  const btn = document.getElementById('a-sync-btn'); const orig = btn.textContent;
  if (attendanceSyncInFlight.has(id)) { showToast('Attendance sync is already running.', 'info'); return; }
  attendanceSyncInFlight.add(id);
  btn.textContent = '⏳ Syncing...'; btn.disabled = true;
  const dismiss = `<button class="btn btn-ghost btn-sm" onclick="document.getElementById('a-sync-res').classList.remove('show')">Dismiss</button>`;
  const warn = (title, text, log) => {
    box.style.background = 'var(--yellow-l)'; box.style.borderColor = '#FFE082';
    box.innerHTML = `<div style="font-family:var(--font-h);font-size:13px;font-weight:700;color:#B45309;margin-bottom:7px;">${title}</div><div style="font-size:13px;color:var(--t2);line-height:1.6;">${text}</div>${log ? attendanceLogHtml(log) : ''}<div style="margin-top:11px;">${dismiss}</div>`;
  };
  try {
    const end = Date.parse(s?.end);
    if (!s || !['Upcoming', 'Live', 'Completed'].includes(s.status) || !Number.isFinite(end) || end > Date.now()) {
      warn('Session not ready', 'Attendance can only be synced after an eligible session ends.', null);
      box.classList.add('show');
      return;
    }
    const { result: r, log, note } = await syncSavedOrFetchAttendance(id);
    const zoomNote = esc(note);
    if (r.no_logs) {
      warn('No Zoom attendance found', `${zoomNote || 'There are no Zoom attendance records for this session yet.'}<br>The registered members are listed below — nothing was changed.`, log);
    } else {
      box.style.background = ''; box.style.borderColor = '';
      box.innerHTML = `<div style="font-family:var(--font-h);font-size:13px;font-weight:700;color:var(--green);margin-bottom:7px;">✅ Attendance synced — ${esc(s?.title)}</div>
        <div style="font-size:13px;color:var(--t2);display:flex;flex-direction:column;gap:3px;"><div>👥 <strong>Zoom report rows:</strong> ${fmtInt(r.attendees)}</div><div>✅ <strong>Approved attendance:</strong> ${fmtInt(r.qualified)} member(s)</div><div>❌ <strong>Incomplete / absent:</strong> ${fmtInt(r.below)} member(s)</div>${Number(r.pending_review) ? `<div>Pending review: ${fmtInt(r.pending_review)}</div>` : ''}${Number(r.unmatched) ? `<div>❔ <strong>Zoom rows not matched to an account:</strong> ${fmtInt(r.unmatched)}</div>` : ''}${zoomNote ? `<div style="color:#B45309;">ℹ ${zoomNote}</div>` : ''}</div>
        ${attendanceLogHtml(log)}
        <div style="margin-top:11px;display:flex;gap:7px;">${Number(r.needs_certs) ? `<button class="btn btn-green btn-sm" onclick="handleGenerateCertificates('${esc(id)}')">Review Attendance &amp; Release Certificates</button>` : ''}${dismiss}</div>`;
      logAdminAction('Synced Zoom attendance', s?.title, r);
    }
    box.classList.add('show');
    await loadAdminData();
  } catch (e) {
    showToast(friendlyAuthError(e), 'error', 5000);
  } finally {
    attendanceSyncInFlight.delete(id);
    btn.textContent = orig; btn.disabled = false;
  }
}
async function handleGenerateCertificates(sessionId) {
  if (ecmReleaseState.releasing || ecmTemplateState.uploading) {
    showToast('A certificate operation is currently in progress.', 'info');
    return;
  }

  if (currentRole !== 'admin' || !loggedInUser?.uid) {
    showToast('Administrator access required.', 'error');
    return;
  }

  document.getElementById('a-sync-res')?.classList.remove('show');

  openCertTemplate(sessionId);
}
function onAdminCertificateFilterChange() {
  const exact = document.getElementById('a-cert-session-id');
  if (exact) exact.value = '';

  renderAdminCertificates();
}

function clearAdminCertificateFilters() {
  [
    'a-cert-area',
    'a-cert-search',
    'a-cert-session-id'
  ].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });

  renderAdminCertificates();
}

function renderAdminCertificates() {
  const d = ad();

  const area =
    document.getElementById('a-cert-area')?.value || '';

  const search = (
    document.getElementById('a-cert-search')?.value || ''
  ).trim().toLowerCase();

  const exact =
    document.getElementById('a-cert-session-id')?.value || '';

  const filtering = Boolean(area || search || exact);

  const sessions = (d.sessions || []).filter(s => {
    if (s.status === 'Draft') return false;
    if (exact && s.session_id !== exact) return false;
    if (area && s.area !== area) return false;

    return !search ||
      String(s.title || '').toLowerCase().includes(search);
  });

  const matchingSessionIds = new Set(
    sessions.map(s => s.session_id)
  );
  setHtml('a-cert-minis', sessions.length ? sessions.map(s => {
    const a = areaStyle(s.area);
    const has = Number(s.certs) > 0;
    return `<div class="cert-mini" style="background:${has ? a.grad : 'linear-gradient(135deg,#B71C1C,#E53935)'};" onclick="openCertTemplate('${esc(s.session_id)}')"><div class="cmi"><div style="font-size:18px;margin-bottom:3px;">${has ? a.seal : '⏳'}</div><div class="cmit">${esc(s.title)}</div><div style="font-size:10px;opacity:.7;margin-top:2px;">${has ? fmtInt(s.certs) + (Number(s.certs) === 1 ? ' certificate created' : ' certificates created') : (Number(s.log_count) ? 'Attendance records available' : 'Awaiting Sync')}</div></div></div>`;
  }).join('') : `<div style="grid-column:1/-1;">${emptyState('🏆', filtering
      ? 'No training sessions match your filters.'
      : 'No available training sessions.')}</div>`);

  const regs = (d.registrations || []).filter(r =>
    !filtering || matchingSessionIds.has(r.session_id)
  );
  setHtml('a-cert-tbody', regs.length ? regs.map(r => {
    const pct = r.attendance_pct;
    const attBadge = pct == null ? (r.attendance_status === 'ABSENT' ? '<span class="badge bg-r">Absent</span>' : '<span class="badge bg-gr">No data</span>') : `<span class="badge ${pct >= 80 ? 'bg-g' : 'bg-r'}">${attendancePercent(pct)}</span>`;
    let cert, actions;
    if (r.certificate_id) {
      cert = r.cert_status === 'ISSUED' ? '<span class="badge bg-g">✓ Issued</span>' : r.cert_status === 'FAILED' ? '<span class="badge bg-r">✗ Failed</span>' : '<span class="badge bg-y">⏳ Pending</span>';
      const pdfAction = r.cert_status === 'ISSUED' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(r.certificate_id || ''))
        ? `<button class="btn btn-xs btn-ghost" onclick="handleDownloadCert('${r.certificate_id}')">⬇ PDF</button>`
        : '<button class="btn btn-xs btn-ghost" disabled>⬇ PDF</button>';
      actions = `<div style="display:flex;gap:4px;">${pdfAction}<button class="btn btn-xs btn-ghost" onclick="handleResendCert('${esc(r.registration_id)}')">Resend</button></div>`;
    } else if (r.attendance_status === 'ATTENDED') {
      cert = '<span class="badge bg-y">Not generated</span>';
      actions = `<button class="btn btn-xs btn-green" onclick="handleGenerateCertificates('${esc(r.session_id)}')">Review Release</button> <button class="btn btn-xs btn-ghost" onclick="handleOverrideCert('${esc(r.registration_id)}')">Review Attendance</button>`;
    } else if (r.attendance_status === 'INCOMPLETE' || r.attendance_status === 'ABSENT') {
      cert = '<span class="badge bg-r">✗ Not Qualified</span>';
      actions = `<button class="btn btn-xs btn-ghost" onclick="handleOverrideCert('${esc(r.registration_id)}')">Review Attendance</button>`;
    } else {
      cert = '<span class="badge bg-gr">Pending review / sync</span>';
      const session = (d.sessions || []).find(s => s.session_id === r.session_id);
      actions = session?.status === 'Completed' ? `<button class="btn btn-xs btn-ghost" onclick="handleOverrideCert('${esc(r.registration_id)}')">Review Attendance</button>` : '—';
    }
    return `<tr><td class="nc">${esc(r.member || r.email || '—')}</td><td>${esc(r.session)}</td><td>${attBadge}</td><td>${cert}</td><td>${r.email_sent_at ? '<span class="badge bg-g">✓ Sent</span>' : '—'}</td><td>${actions}</td></tr>`;
  }).join('') : emptyRow(6, filtering
      ? 'No attendance records match your filters.'
      : 'No attendance records yet. They appear after a session starts and members have registered.'));
}
function renderCertMonitor() {
  const d = ad(), cs = d.cert_status || {};
  setText('a-mon-issued', adminData ? fmtInt(cs.issued) : '—');
  setText('a-mon-pending', adminData ? fmtInt(cs.pending) : '—');
  setText('a-mon-failed', adminData ? fmtInt(Number(cs.failed || 0) + Number(cs.below || 0)) : '—');
  const list = (d.sessions || []).filter(s => Number(s.registered) > 0 && isPastSession(s) && s.status !== 'Cancelled');
  setHtml('a-mon-bars', list.length ? list.map((s, i) => {
    const base = Number(s.attended) || 0, certs = Number(s.certs) || 0;
    const c = certs && certs >= base ? 'var(--green)' : Number(s.log_count) ? 'var(--blue)' : 'var(--yellow)';
    const pct = base ? Math.round(100 * Math.min(certs, base) / base) : 0;
    return `<div class="cbr"><div class="cbl">${esc(s.title)}</div><div class="cbt"><div class="cbf" style="width:${pct}%;background:${c};"></div></div><div class="cbv" style="color:${c};">${Number(s.log_count) ? `${fmtInt(certs)}/${fmtInt(base)}` : 'Awaiting Sync'}</div></div>`;
  }).join('') : emptyState('📊', 'No finished sessions yet.'));
}
function openCertTemplate(sessionId) {
  if (ecmTemplateState.uploading || ecmReleaseState.releasing) return;
  if (currentRole !== 'admin' || !loggedInUser?.uid) {
    showToast('Administrator access required.', 'error');
    return;
  }
  const s = (ad().sessions || []).find(x => x.session_id === sessionId); if (!s) return;
  document.getElementById('a-cd-preview').style.background = areaStyle(s.area).grad;
  setText('a-cd-title', s.title);
  setText('a-cd-sub', 'HR Calabarzon' + (s.accreditation ? ' · ' + s.accreditation + ' Accredited' : ''));
  setText('a-cd-issued', `${fmtInt(s.certs)} certificate${Number(s.certs) === 1 ? '' : 's'}`);
  setText('a-cd-date', fmtDate(s.start));
  setText('a-cd-acc', s.accreditation || '—');
  openMo('a-cert-detail');
  void initializeEcmRelease(sessionId);
  void initializeEcmTemplate(sessionId);
}
function handlePendingCert(sessionId) {
  const s = (ad().sessions || []).find(x => x.session_id === sessionId);
  showToast(`${s ? s.title + ' — ' : ''}sync attendance from Zoom first to generate certificates.`, 'info', 4500);
  aOpenSync(sessionId);
}
async function handleOverrideCert(registrationId) {
  const registration = (ad().registrations || []).find(
    item => item.registration_id === registrationId
  );

  if (!registration) return;

  openCertTemplate(registration.session_id);
}
const EMAIL_NOT_READY = 'Emailing certificates is not set up yet — it needs an email service connected to Supabase (for example an Edge Function).';
function handleResendCert() { showToast(EMAIL_NOT_READY, 'info', 6000); }
function handleBulkSend() { showToast(EMAIL_NOT_READY, 'info', 6000); }
function handleDownloadAllZip() { showToast('Downloading all certificates as a ZIP is not set up yet — certificate PDFs are not generated yet.', 'info', 6000); }

// ── Payments (read-only; status comes from the HitPay webhook) ──
const PAYMENT_LABEL = {
  PAID: ['bg-g', '✓ Paid'], PENDING_PAYMENT: ['bg-y', '⏳ To confirm'], UNPAID: ['bg-r', 'Not paid yet'], WAIVED: ['bg-p', '🎁 Waived'],
  FAILED: ['bg-r', '✗ Failed'], CANCELLED: ['bg-gr', 'Cancelled'], REFUNDED: ['bg-b', '↩ Refunded']
};
const CHANNEL_LABEL = { GCASH: 'GCash', MAYA: 'Maya', CARD: 'Card', QR_PH: 'QR Ph', MANUAL_BANK: 'Bank transfer' };
function paymentBadge(status) { const [c, t] = PAYMENT_LABEL[status] || ['bg-gr', status || '—']; return `<span class="badge ${c}">${t}</span>`; }
// rows for the Payment page: admin_payments() when 13_payments.sql has run, else the old list
function paymentRows() {
  if (!ownsAdminPaymentRecords()) return [];

  return adminPayments.map(p => ({
    ...p,
    key: p.transaction_id || 'reg-' + p.registration_id
  }));
}
// HITPAY_ADMIN_PAYMENT_RECORDS_V1

function adminPaymentDisplayStatus(p) {
  if (
    p.reconciliation_required === true ||
    p.checkout_state === 'REVIEW_REQUIRED' ||
    p.display_status === 'REVIEW_REQUIRED'
  ) {
    return 'REVIEW_REQUIRED';
  }

  return p.status;
}

function adminPaymentStatusBadge(p) {
  const status = adminPaymentDisplayStatus(p);

  if (status === 'REVIEW_REQUIRED') {
    return '<span style="color:#B45309;font-weight:700;">Review required</span>';
  }

  const allowed = [
    'PAID', 'PENDING_PAYMENT', 'UNPAID',
    'FAILED', 'CANCELLED', 'REFUNDED',
    'WAIVED', 'FREE'
  ];

  return allowed.includes(status)
    ? paymentBadge(status)
    : 'Unknown';
}

function adminPaymentIsSandbox(p) {
  return p.is_sandbox === true ||
    String(p.payment_provider || '').toUpperCase() === 'HITPAY';
}

function adminPaymentMetadata(p) {
  if (!adminPaymentIsSandbox(p)) return '';

  return '<div style="font-size:11px;color:#B45309;font-weight:600;">' +
    'HitPay Sandbox · Test only</div>';
}

function adminPaymentReference(p) {
  if (adminPaymentIsSandbox(p)) {
    return p.order_ref || '';
  }

  return p.reference || p.hitpay_ref || p.order_ref || '';
}

function adminPaymentAmount(p) {
  const amount = Number(p.amount);

  return Number.isFinite(amount) && amount >= 0
    ? amount
    : 0;
}

function adminPaymentReceiptAvailable(p) {
  return adminPaymentIsSandbox(p) &&
    p.payment_provider === 'HITPAY' &&
    p.is_sandbox === true &&
    p.status === 'PAID' &&
    adminPaymentDisplayStatus(p) === 'PAID' &&
    p.gateway_payment_verified === true &&
    p.registration_completed === true &&
    p.reconciliation_required === false &&
    p.checkout_state === 'CREATED' &&
    p.receipt_available === true;
}

function filteredPayments() {
  const sess = document.getElementById('a-pay-session')?.value || '';
  const st = document.getElementById('a-pay-status')?.value || '';
  const q = (document.getElementById('a-pay-search')?.value || '').trim().toLowerCase();
  return paymentRows().filter(p => (!sess || p.session_id === sess) && (!st || adminPaymentDisplayStatus(p) === st)
    && (!q || [p.member, p.email, p.session, adminPaymentReference(p)].some(v => String(v || '').toLowerCase().includes(q))));
}

// HITPAY_LEGACY_PAYMENT_PROTECTION_V1

// DYNAMIC_HITPAY_SESSION_ROUTING_V1

function isProtectedHitPaySession(sessionId) {
  if (typeof sessionId !== 'string') return false;

  const sessions = currentRole === 'member'
    ? [
        ...(md().upcoming || []),
        ...(mp().registrations || [])
      ]
    : currentRole === 'admin'
      ? (ad().sessions || [])
      : [];

  const session = sessions.find(
    s => s.session_id === sessionId
  );

  const fee = Number(session?.fee);

  return !!session &&
    Number.isFinite(fee) &&
    fee > 0;
}


function isProtectedHitPayPayment(payment) {
  if (!payment || typeof payment !== 'object') {
    return false;
  }

  return (
    isProtectedHitPaySession(payment.session_id) ||
    String(payment.payment_provider || '')
      .trim().toUpperCase() === 'HITPAY' ||
    payment.is_sandbox === true
  );
}

function canUseLegacyPaymentReview(payment) {
  if (
    !payment ||
    typeof payment !== 'object' ||
    typeof payment.session_id !== 'string' ||
    !payment.session_id.trim() ||
    !payment.registration_id ||
    payment.session_status === 'Cancelled' ||
    isProtectedHitPayPayment(payment)
  ) {
    return false;
  }

  return true;
}

function showHitPayManualActionBlocked() {
  showToast(
    'HitPay payments require verified gateway confirmation. ' +
    'Manual payment actions are unavailable.',
    'info',
    5000
  );
}


function paymentActions(p) {
  if (
    typeof p.key !== 'string' ||
    !/^(reg-)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(p.key)
  ) return '';
  const view = `<button class="btn btn-xs btn-ghost" onclick="openPaymentDetail('${esc(p.key)}')">View</button>`;
  if (!canUseLegacyPaymentReview(p)) return view;
  if (p.status === 'PENDING_PAYMENT') return `<button class="btn btn-xs btn-green" onclick="openPaymentReview('${esc(p.key)}','confirm')">✓ Confirm</button><button class="btn btn-xs btn-danger" onclick="openPaymentReview('${esc(p.key)}','reject')">Reject</button>${view}`;
  if (p.status === 'UNPAID' && p.reg_payment_status !== 'PAID') return `<button class="btn btn-xs btn-ghost" onclick="openPaymentReview('${esc(p.key)}','mark')">Mark as paid</button>`;
  return view;
}
function renderPayments() {
  const loaded = ownsAdminPaymentRecords(), rows = paymentRows();
  const sum = list => list
    .filter(p => !adminPaymentIsSandbox(p))
    .reduce((a, p) => a + adminPaymentAmount(p), 0);
  const pendingPayments = rows.filter(
    p => p.status === 'PENDING_PAYMENT'
  );

  const toReview = pendingPayments.filter(
    canUseLegacyPaymentReview
  );

  const unpaid = rows.filter(
    p => p.status === 'UNPAID' && !adminPaymentIsSandbox(p)
  );
  setText('a-pay-collected', loaded ? fmtMoney(sum(rows.filter(p => p.status === 'PAID'))) : '—');
  setText('a-pay-pending', loaded ? fmtMoney(sum(pendingPayments) + sum(unpaid)) : '—');
  setText('a-pay-pending-lbl', loaded ? `To confirm (${fmtInt(toReview.length)}) · Unpaid (${fmtInt(unpaid.length)})` : 'Pending');
  setText('a-pay-count', loaded ? fmtInt(rows.filter(p => p.transaction_id).length) : '—');

  // "Needs your action": payments members submitted and are waiting for an admin
  const box = document.getElementById('a-pay-review');
  if (box) {
    if (!adminPayments && adminData) {
      box.style.display = 'block';
      box.innerHTML = `<div class="rep-msg is-error" style="margin:0 0 14px;"><span>⚠</span><div><strong>Payments can't be confirmed yet.</strong> Payment records are unavailable. Reload or contact the system administrator.</div></div>`;
    } else {
      box.style.display = toReview.length ? 'block' : 'none';
      box.innerHTML = toReview.length ? `<div class="card cp" style="border-left:4px solid var(--yellow);margin-bottom:14px;"><div style="font-family:var(--font-h);font-size:14px;font-weight:700;margin-bottom:9px;">⏳ Waiting for your confirmation (${toReview.length})</div>
        <div style="display:flex;flex-direction:column;gap:8px;">${toReview.map(p => `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:9px 11px;background:var(--bg);border-radius:var(--r2);"><div style="flex:1;min-width:200px;"><div class="nc">${esc(p.member || p.email)}</div><div style="font-size:12px;color:var(--t3);">${esc(p.session)} · ${fmtMoney(p.amount)} · ${esc(CHANNEL_LABEL[p.channel] || p.channel || '—')} · Ref <strong style="color:var(--t1);">${esc(p.reference || '—')}</strong> · sent ${fmtDateShort(p.submitted_at || p.date)}</div></div><div style="display:flex;gap:6px;"><button class="btn btn-xs btn-green" onclick="openPaymentReview('${esc(p.key)}','confirm')">✓ Confirm</button><button class="btn btn-xs btn-danger" onclick="openPaymentReview('${esc(p.key)}','reject')">Reject</button></div></div>`).join('')}</div>
        <div style="font-size:12px;color:var(--t3);margin-top:8px;">Check the reference number against your GCash / Maya / bank records before confirming. Confirming releases the member's Zoom link.</div></div>` : '';
    }
  }
  const colors = [['var(--blue-l)', 'var(--blue)'], ['var(--yellow-l)', '#B45309'], ['var(--green-l)', 'var(--green)'], ['var(--red-l)', 'var(--red)']];
  const list = filteredPayments();
  setHtml('a-payments-tbody', list.length ? list.map((p, i) => {
    const [bg, fg] = colors[i % colors.length];
    return `<tr><td><div style="display:flex;align-items:center;gap:7px;"><div style="width:27px;height:27px;border-radius:50%;background:${bg};display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:${fg};">${esc(initialsOf(p.member))}</div><div class="nc">${esc(p.member || p.email || '—')}</div></div></td><td>${esc(p.session || '—')}${adminPaymentMetadata(p)}</td><td style="font-weight:700;">${fmtMoney(p.amount)}</td><td>${p.channel ? esc(CHANNEL_LABEL[p.channel] || p.channel) : '—'}${p.reference ? `<div style="font-size:11px;color:var(--t3);">Ref ${esc(p.reference)}</div>` : ''}</td><td>${fmtDateShort(p.date)}</td><td>${adminPaymentStatusBadge(p)}</td><td><div style="display:flex;gap:5px;flex-wrap:wrap;">${paymentActions(p)}</div></td></tr>`;
  }).join('') : emptyRow(7, paymentRows().length ? 'No payments match your filters.' : 'No payments yet. Members who register for a paid session appear here.'));
}
function openPaymentDetail(key) {
  if (currentRole !== 'admin' || !loggedInUser?.uid) return;
  const p = paymentRows().find(x => x.key === key); if (!p) return;
  setText('apd-member', p.member || p.email || '—');
  setText('apd-session', p.session || '—');
  setText('apd-amount', fmtMoney(p.amount) + (p.currency && p.currency !== 'PHP' ? ' ' + p.currency : ''));
  setText('apd-method', CHANNEL_LABEL[p.channel] || p.channel || '—');
  setText('apd-date', p.date ? `${fmtDate(p.date)} ${fmtTime(p.date)}` : '—');
  setHtml('apd-status', adminPaymentStatusBadge(p));
  const row = document.getElementById('apd-extra-row');
  const extra = p.status === 'FAILED' && p.rejection_reason ? ['Rejected because', p.rejection_reason]
    : (p.reference || p.hitpay_ref || p.order_ref) ? ['Reference No.', p.reference || p.hitpay_ref || p.order_ref] : null;
  if (extra) { row.style.display = 'flex'; setText('apd-extra-label', extra[0]); setText('apd-extra', extra[1] + (p.reviewed_by ? ` · reviewed by ${p.reviewed_by}` : '')); }
  else row.style.display = 'none';
  const hpDetails = document.getElementById('apd-hitpay-details');

  if (hpDetails) {
    hpDetails.replaceChildren();
    hpDetails.hidden = !adminPaymentIsSandbox(p);

    if (!hpDetails.hidden) {
      const fields = [
        ['Provider', 'HitPay Sandbox'],
        ['Environment', 'Test only — no real funds'],
        ['Order reference', p.order_ref || '—'],
        ['Checkout state', p.checkout_state || '—'],
        ['Recorded gateway evidence',
          p.gateway_payment_verified === true
            ? 'Available' : 'Not confirmed'],
        ['Registration',
          p.registration_completed === true
            ? 'Completed' : 'Not completed'],
        ['Receipt',
          adminPaymentReceiptAvailable(p)
            ? 'Available to member' : 'Unavailable'],
        ['Reconciliation',
          adminPaymentDisplayStatus(p) === 'REVIEW_REQUIRED'
            ? 'Required — contact SU Admin'
            : 'Not flagged']
      ];

      if (p.can_view_gateway_details === true) {
        fields.push(
          ['Gateway request ID', p.gateway_request_id || '—'],
          ['Gateway reference', p.hitpay_ref || '—'],
          ['Gateway verified at', p.gateway_verified_at || '—'],
          ['Reconciliation reason', p.reconciliation_reason || '—']
        );
      }

      for (const [label, value] of fields) {
        const line = document.createElement('div');
        line.style.marginTop = '8px';

        const title = document.createElement('strong');
        title.textContent = label + ': ';

        const detail = document.createElement('span');
        detail.textContent = String(value);

        line.append(title, detail);
        hpDetails.appendChild(line);
      }
    }
  }

  openMo('a-payment-detail');
}

// ── Confirm / reject / mark as paid (13_payments.sql) ──
let reviewingPayment = null;
function openPaymentReview(key, mode) {
  const p = paymentRows().find(x => x.key === key);

  if (
    currentRole !== 'admin' ||
    !loggedInUser ||
    !p ||
    !canUseLegacyPaymentReview(p)
  ) {
    reviewingPayment = null;
    showHitPayManualActionBlocked();
    return;
  }

  const validMode =
    (
      p.status === 'PENDING_PAYMENT' &&
      ['confirm', 'reject'].includes(mode)
    ) ||
    (
      p.status === 'UNPAID' &&
      p.reg_payment_status !== 'PAID' &&
      mode === 'mark'
    );

  if (!validMode) {
    reviewingPayment = null;
    showToast(
      'This payment action is unavailable.',
      'info'
    );
    return;
  }

  reviewingPayment = { p, mode };
  const title = { confirm: '✓ Confirm Payment', reject: 'Reject Payment', mark: 'Mark as Paid' }[mode];
  setText('apr-title', title);
  setHtml('apr-summary', `<div><strong>${esc(p.member || p.email)}</strong></div><div style="color:var(--t2);">${esc(p.session)} · <strong>${fmtMoney(p.amount)}</strong></div>${p.reference ? `<div style="margin-top:4px;">${esc(CHANNEL_LABEL[p.channel] || p.channel || '')} · Ref <strong>${esc(p.reference)}</strong> · sent ${fmtDate(p.submitted_at || p.date)} ${fmtTime(p.submitted_at || p.date)}</div>` : ''}`);
  document.getElementById('apr-mark').style.display = mode === 'mark' ? 'block' : 'none';
  document.getElementById('apr-reject').style.display = mode === 'reject' ? 'block' : 'none';
  setHtml('apr-note', mode === 'confirm' ? 'Only confirm after you have found this reference number in your GCash / Maya / bank records. The member gets their Zoom link right away.'
    : mode === 'mark' ? 'Use this when the member paid some other way (cash, deposit…). The member gets their Zoom link right away.'
    : 'The member will see your reason on their Payment page and can submit a corrected reference.');
  ['apr-channel', 'apr-ref', 'apr-reason'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; setFieldError(id, ''); });
  document.getElementById('apr-err').style.display = 'none';
  const btn = document.getElementById('apr-go');
  btn.className = 'btn ' + (mode === 'reject' ? 'btn-danger' : 'btn-green');
  btn.textContent = mode === 'reject' ? 'Reject payment' : mode === 'mark' ? 'Mark as paid' : 'Confirm payment';
  openMo('a-pay-review-mo');
}
async function submitPaymentReview() {
  if (
    currentRole !== 'admin' ||
    !loggedInUser ||
    !reviewingPayment
  ) return;

  const selectedPayment = reviewingPayment.p;
  const mode = reviewingPayment.mode;

  const p = paymentRows().find(
    row => row.key === selectedPayment.key
  );

  if (
    !p ||
    !canUseLegacyPaymentReview(selectedPayment) ||
    !canUseLegacyPaymentReview(p) ||
    p.registration_id !== selectedPayment.registration_id ||
    p.session_id !== selectedPayment.session_id
  ) {
    reviewingPayment = null;
    closeMo('a-pay-review-mo');
    showHitPayManualActionBlocked();
    return;
  }

  const validMode =
    (
      p.status === 'PENDING_PAYMENT' &&
      ['confirm', 'reject'].includes(mode)
    ) ||
    (
      p.status === 'UNPAID' &&
      p.reg_payment_status !== 'PAID' &&
      mode === 'mark'
    );

  if (!validMode) {
    reviewingPayment = null;
    closeMo('a-pay-review-mo');
    showToast(
      'The payment status has changed. Reload the records.',
      'info'
    );
    return;
  }

  const g = id => (document.getElementById(id)?.value || '').trim();
  const err = document.getElementById('apr-err'); err.style.display = 'none';
  if (mode === 'mark') {
    const ref = g('apr-ref').replace(/\s+/g, '');
    setFieldError('apr-channel', g('apr-channel') ? '' : 'Choose how the member paid.');
    setFieldError('apr-ref', /^[A-Za-z0-9-]{6,40}$/.test(ref) ? '' : 'Enter the receipt / reference number (6–40 letters or numbers).');
    if (!g('apr-channel') || !/^[A-Za-z0-9-]{6,40}$/.test(ref)) return;
  }
  if (mode === 'reject') {
    setFieldError('apr-reason', g('apr-reason') ? '' : 'Tell the member what to fix.');
    if (!g('apr-reason')) return;
  }
  const btn = document.getElementById('apr-go'); btn.disabled = true;
  try {
    if (mode === 'reject') {
      await rpc('admin_reject_payment', { p_registration: p.registration_id, p_reason: g('apr-reason') });
      showToast(`Payment from ${p.member || p.email} rejected. They can resubmit it.`, 'error', 4500);
    } else {
      await rpc('admin_confirm_payment', { p_registration: p.registration_id, p_channel: mode === 'mark' ? g('apr-channel') : null, p_reference: mode === 'mark' ? g('apr-ref') : null });
      showToast(`✓ Payment confirmed — ${p.member || p.email} can now join "${p.session}".`, 'success', 4500);
    }
    closeMo('a-pay-review-mo');
    await loadAdminData();
  } catch (e) {
    err.textContent = friendlyAuthError(e); err.style.display = 'block';
  } finally { btn.disabled = false; }
}

// ════════════════════════════════════════════════
// FORM VALIDATION  (same rules as 08_validation.sql)
// Every field shows its own red message under the input.
// ════════════════════════════════════════════════
const NAME_BAD_CHARS = /[0-9!@#$%^&*()_+=\[\]{};:"\\|<>/?~`,]/;
const ID_REGEX = /^HRC-\d{4}-\d{4}$/i;

// Philippine mobile: +63 and exactly 10 digits starting with 9.
// Accepts 09171234567 · +63 917 123 4567 · 639171234567 · 9171234567
function normalizePhPhone(raw) {
  const s = String(raw || '').trim();
  if (!s) return { ok: false, empty: true, msg: 'Phone number is required.' };
  if (/[^0-9+()\s.-]/.test(s)) return { ok: false, msg: 'Use numbers only, e.g. +63 917 123 4567.' };
  const d = s.replace(/\D/g, '');
  // the 10-digit local part: after +63 / 63, or after the leading 0
  const local = s.startsWith('+') || (d.startsWith('63') && d.length > 10) ? d.replace(/^63/, '') : d.replace(/^0/, '');
  if (s.startsWith('+') && !d.startsWith('63')) return { ok: false, msg: 'Only Philippine numbers are accepted — start with +63 or 09.' };
  if (local.length !== 10) {
    return { ok: false, msg: `Invalid number — it needs +63 followed by exactly 10 digits (you entered ${local.length}). Example: +63 917 123 4567.` };
  }
  if (local[0] !== '9') return { ok: false, msg: 'Invalid number — a PH mobile number starts with 9 after +63 (e.g. +63 917 123 4567).' };
  return { ok: true, value: `+63 ${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}` };
}

const RULES = {
  name(v, { full = true } = {}) {
    v = v.trim().replace(/\s+/g, ' ');
    if (!v) return 'Full name is required.';
    if (v.length < 2 || v.length > 100) return 'Full name must be 2 to 100 characters.';
    if (NAME_BAD_CHARS.test(v)) return 'Use letters only (spaces, periods, apostrophes and hyphens are allowed).';
    if (full && !v.includes(' ')) return 'Please enter both first and last name.';
    return '';
  },
  email(v) {
    v = v.trim().toLowerCase();
    if (!v) return 'Email address is required.';
    if (v.length > 254 || !EMAIL_REGEX.test(v) || v.includes('..')) return 'Enter a valid email address, e.g. name@gmail.com.';
    const dom = v.split('@')[1];
    if (DOMAIN_TYPOS[dom]) return `Did you mean ${v.split('@')[0]}@${DOMAIN_TYPOS[dom]}?`;
    return '';
  },
  password(v, { required = true } = {}) {
    if (!v) return required ? 'Password is required.' : '';
    if (v.length < 8) return `Password must be at least 8 characters (now ${v.length}).`;
    if (v.length > 72) return 'Password must be at most 72 characters.';
    if (!/[A-Za-z]/.test(v) || !/[0-9]/.test(v)) return 'Password must include both letters and numbers.';
    return '';
  },
  phone(v, { required = true } = {}) {
    if (!v.trim()) return required ? 'Phone number is required.' : '';
    const r = normalizePhPhone(v);
    return r.ok ? '' : r.msg;
  },
  select(label) { return v => v ? '' : `Please choose ${label}.`; },
  text(label, { required = true } = {}) {
    return v => {
      v = v.trim();
      if (!v) return required ? `${label} is required.` : '';
      if (v.length < 2 || v.length > 100) return `${label} must be 2 to 100 characters.`;
      return '';
    };
  },
  memberId(v) {
    v = v.trim();
    if (!v) return '';
    return ID_REGEX.test(v) ? '' : 'Member ID must look like HRC-2026-0001 (or leave it blank).';
  }
};

function fieldErrorEl(input) {
  const box = input.closest('.fg2') || input.closest('.fg') || input.parentElement;
  let el = box.querySelector(':scope > .fld-err');
  if (!el) { el = document.createElement('div'); el.className = 'fld-err'; box.appendChild(el); }
  return el;
}
function setFieldError(id, msg) {
  const input = document.getElementById(id); if (!input) return;
  input.classList.toggle('is-invalid', !!msg);
  const el = fieldErrorEl(input);
  el.textContent = msg || '';
  el.style.display = msg ? 'block' : 'none';
}
function clearFormErrors(ids) { ids.forEach(id => setFieldError(id, '')); }

// Rules for the Add / Edit Member page (depends on add vs edit and role)
function profileFormRules() {
  return {
    'ep-name': v => RULES.name(v, { full: false }),
    'ep-email': v => RULES.email(v),
    'ep-phone': v => RULES.phone(v, { required: false }),
    'ep-company': RULES.text('Company', { required: false }),
    'ep-department': RULES.text('Department', { required: false }),
    'ep-position': RULES.text('Position', { required: false })
  };
}
// Checks every field; shows all errors; focuses the first wrong one
function runValidation(rules) {
  let first = null;
  Object.entries(rules).forEach(([id, rule]) => {
    const el = document.getElementById(id); if (!el) return;
    const msg = rule(el.value || '');
    setFieldError(id, msg);
    if (msg && !first) first = el;
  });
  if (first) { first.focus(); first.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  return !first;
}
// Live checks: clear the message while typing, re-check when leaving a field
function attachLiveValidation(rulesFn) {
  Object.keys(rulesFn()).forEach(id => {
    const el = document.getElementById(id);
    if (!el || el.dataset.liveVal) return;
    el.dataset.liveVal = '1';
    el.addEventListener('input', () => { if (el.classList.contains('is-invalid')) setFieldError(id, ''); });
    el.addEventListener('change', () => { const r = rulesFn()[id]; if (r) setFieldError(id, r(el.value || '')); });
    el.addEventListener('blur', () => {
      if (/phone$/.test(id)) { const p = normalizePhPhone(el.value); if (p.ok) el.value = p.value; }
      const r = rulesFn()[id]; if (r && el.value) setFieldError(id, r(el.value || ''));
    });
  });
}
// Server messages (08_validation.sql) → the matching field
function showServerFieldError(e, prefix) {
  const m = (e && e.message) || '';
  const map = [[/phone/i, 'phone'], [/full name/i, 'name'], [/email/i, 'email'], [/password/i, 'pass'], [/province/i, 'province'],
               [/company/i, 'company'], [/department/i, 'department'], [/position/i, 'position'], [/expertise/i, 'expertise'], [/member id/i, 'mid']];
  const hit = map.find(([re]) => re.test(m));
  if (hit && document.getElementById(`${prefix}-${hit[1]}`)) { setFieldError(`${prefix}-${hit[1]}`, m); return true; }
  return false;
}

// ════════════════════════════════════════════════
// MEMBER MANAGEMENT  (functions in 06_member_management.sql)
//   Super admin  → View · Edit · Archive · Restore · add members/admins
//   Normal admin → View · Archive · add members (no editing, no admins)
// ════════════════════════════════════════════════
function renderAdminIdentity() {
  setText('a-sb-role', isSuperAdmin() ? '🛡 Super Admin Panel' : '🛡 Admin Panel');
}
function memberActions(m) {
  const sup = isSuperAdmin(), id = esc(m.user_id);
  const acts = [{ key: 'view', label: '👁 View details', call: `handleViewMember('${id}')` }];
  if (!adminMembers) return acts;                           // 06 not installed yet
  if (m.archived) {
    if (sup) acts.push({ key: 'restore', label: '♻ Restore', cls: 'good', call: `restoreMember('${id}')` });
    return acts;
  }
  if (sup || m.role === 'member') acts.push({ key: 'edit', label: '✏️ Edit', call: `openEditMember('${id}')` });
  if (sup || m.role === 'member') acts.push({ key: 'archive', label: '🗄 Archive', cls: 'danger', call: `openArchiveMember('${id}')` });
  return acts;
}
function openActMenu(ev, userId) {
  ev.stopPropagation();
  const menu = document.getElementById('act-menu');
  const m = membersSource().find(x => x.user_id === userId); if (!m || !menu) return;
  if (menu.classList.contains('open') && menu.dataset.user === userId) { closeActMenu(); return; }
  const acts = memberActions(m);
  menu.innerHTML = `<div class="act-head">${esc(m.full_name || m.email)}</div>` + acts.map((a, i) =>
    (a.cls === 'danger' || a.cls === 'good') && i ? `<div class="act-sep"></div><button class="act-item ${a.cls}" onclick="closeActMenu();${a.call}">${a.label}</button>`
      : `<button class="act-item ${a.cls || ''}" onclick="closeActMenu();${a.call}">${a.label}</button>`).join('');
  menu.dataset.user = userId;
  menu.classList.add('open');
  const r = ev.currentTarget.getBoundingClientRect();
  const w = menu.offsetWidth, h = menu.offsetHeight;
  menu.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + 'px';
  menu.style.top = (r.bottom + h + 8 > window.innerHeight ? r.top - h - 4 : r.bottom + 4) + 'px';
}
function closeActMenu() {
  document.getElementById('act-menu')?.classList.remove('open');
  document.querySelectorAll('.nav-item.dd-open').forEach(x => x.classList.remove('dd-open'));
}

document.addEventListener('click', e => { if (!e.target.closest('#act-menu')) closeActMenu(); });
window.addEventListener('scroll', closeActMenu, true);
window.addEventListener('resize', closeActMenu);

// ── Add / Edit Member page ──

// ── Archive (remove) / Restore ──
function openArchiveMember(userId) {
  const m = membersSource().find(x => x.user_id === userId); if (!m) return;
  archiveTargetId = userId;
  const sup = isSuperAdmin();
  setText('aa-title', `🗄 Archive ${m.full_name}`);
  setText('aa-text', `${m.full_name} (${m.member_id || m.email}) will be hidden from the member list and will no longer be able to sign in. `
    + 'Their attendance and certificates are kept.' + (sup ? ' You can restore the account later from the "Archived" filter.' : ' A super admin can restore the account if needed.'));
  document.getElementById('aa-reason').value = '';
  document.getElementById('aa-err').style.display = 'none';
  setText('aa-btn', 'Archive');
  openMo('a-archive-modal');
}
async function confirmArchiveMember() {
  const btn = document.getElementById('aa-btn'); btn.disabled = true;
  try {
    await rpc('admin_archive_member', { p_user: archiveTargetId, p_reason: document.getElementById('aa-reason').value.trim() || null });
    closeMo('a-archive-modal');
    showToast('Account archived.', 'info');
    await loadAdminData();
  } catch (e) {
    const err = document.getElementById('aa-err'); err.textContent = friendlyAuthError(e); err.style.display = 'block';
  } finally { btn.disabled = false; }
}
async function restoreMember(userId) {
  const m = membersSource().find(x => x.user_id === userId); if (!m) return;
  if (!confirm(`Restore ${m.full_name}? They will be able to sign in again.`)) return;
  try {
    await rpc('admin_restore_member', { p_user: userId });
    showToast(`${m.full_name} was restored.`, 'success');
    await loadAdminData();
  } catch (e) { showToast(friendlyAuthError(e), 'error', 5000); }
}

// ── Admin: My Profile ──
function renderAdminProfile() {
  const me = adminMe;
  if (!me) {
    setText('a-prof-name', loggedInUser?.name || '—'); setText('a-prof-id', loggedInUser?.id || '—');
    setText('a-prof-av', loggedInUser?.initials || '');
    setHtml('a-prof-perms', 'Run <strong>06_member_management.sql</strong> in Supabase to enable profiles and member management.');
    return;
  }
  setText('a-prof-av', initialsOf(me.full_name));
  setText('a-prof-name', me.full_name || '—');
  setText('a-prof-id', me.member_id || '—');
  setHtml('a-prof-role', me.is_super ? ROLE_BADGE.super_admin : ROLE_BADGE.admin);
  setText('a-prof-since', fmtDate(me.created_at));
  setText('a-prof-last', me.last_sign_in ? `${fmtDate(me.last_sign_in)} ${fmtTime(me.last_sign_in)}` : '—');
  [['fullname', me.full_name], ['email', me.email], ['phone', me.phone], ['province', me.province], ['company', me.company],
   ['department', me.department], ['position', me.position]].forEach(([k, v]) => setText('a-prof-' + k, v || '—'));
  setHtml('a-prof-perms', me.is_super
    ? '✅ View all members and admins<br>✅ Edit area of expertise and account status<br>✅ Change account type (Member / Admin / Super Admin)<br>✅ Archive and restore accounts<br>✅ Manage sessions, attendance, certificates and payments'
    : '✅ View members<br>✅ Edit a member\'s area of expertise and account status<br>✅ Archive members<br>✅ Manage sessions, attendance, certificates and payments<br>🔒 Restoring archived accounts is for super admins. Personal details are changed by each member from their own profile.');
}
async function sendMyPasswordReset() {
  const email = adminMe?.email || loggedInUser?.email;
  if (!email) return;
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: EMAIL_LINK_URL });
  if (error) showToast(friendlyAuthError(error), 'error', 6000);
  else showToast(`A password reset link was sent to ${email}.`, 'success', 5000);
}

// ════════════════════════════════════════════════
// MEMBER: PAYMENT page  (member_payments() in 09_member_payments.sql)
// ════════════════════════════════════════════════
let memberPayments = null;   // { transactions: [...], registrations: [...] }
async function loadMemberPayments() {
  const context = captureMemberPaymentContext();

  if (!context) return false;

  const requestId = ++memberPaymentLoadGeneration;

  const isCurrent = () =>
    isCurrentMemberPaymentContext(context) &&
    requestId === memberPaymentLoadGeneration;

  if (
    !await verifyMemberPaymentContext(context) ||
    !isCurrent()
  ) {
    return false;
  }

  let result;

  try {
    result = await rpc('member_payments');

    if (
      !result ||
      typeof result !== 'object' ||
      !Array.isArray(result.transactions) ||
      !Array.isArray(result.registrations) ||
      result.transactions.some(
        t => !t || typeof t !== 'object'
      ) ||
      result.registrations.some(
        r => !r || typeof r !== 'object'
      )
    ) {
      throw new Error(
        'Invalid member payment response.'
      );
    }

  } catch (error) {
    if (
      !isCurrent() ||
      !await verifyMemberPaymentContext(context) ||
      !isCurrent()
    ) {
      return false;
    }

    console.warn(
      '[Supabase] Member payment history unavailable.'
    );

    // Fail closed instead of displaying unverified
    // fallback registrations from another data source.

    result = {
      fallback: true,
      transactions: [],
      registrations: []
    };
  }

  if (
    !isCurrent() ||
    !await verifyMemberPaymentContext(context) ||
    !isCurrent()
  ) {
    return false;
  }

  memberPaymentOwnerId = context.userId;
  memberPayments = result;

  renderMemberAttendance();
  updateMemberBadges();

  return !result.fallback;
}

function mp() {
  return ownsMemberPaymentCache()
    ? memberPayments
    : {
        transactions: [],
        registrations: []
      };
}

let payingSessionId = null;
function openSubmitPayment(sessionId) {

  // Sandbox sessions cannot use manual payment references.

  if (
    isProtectedHitPaySession(sessionId)
  ) {

    showToast(
      'This session requires the HitPay Sandbox payment process.',
      'info'
    );

    return;

  }

  // Preserve the legacy form for ordinary sessions.

  const r = (mp().registrations || []).find(x => x.session_id === sessionId);
  const s = r || (md().upcoming || []).find(x => x.session_id === sessionId);
  if (!s) { showToast('Register for the session first.', 'info'); return; }
  payingSessionId = sessionId;
  setHtml('msp-summary', `<div style="font-family:var(--font-h);font-weight:700;">${esc(s.session || s.title)}</div><div style="color:var(--t2);">${fmtDate(s.start)} · ${fmtTime(s.start)}</div><div style="font-size:20px;font-weight:800;margin-top:6px;">${fmtMoney(s.fee)}</div>`);
  setHtml(
    'msp-accounts',
    `<div style="font-size:12px;color:var(--t2);">
      This form is for ordinary sessions using the existing
      manual payment process. Submit only a reference from
      an actual payment already made through official
      HR Calabarzon instructions.
      This form does not process HitPay payments.
    </div>`
  );
  ['msp-channel', 'msp-ref'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; setFieldError(id, ''); });
  if (r?.pending_reference) document.getElementById('msp-ref').value = r.pending_reference;
  document.getElementById('msp-err').style.display = 'none';
  openMo('m-submit-payment');
}
async function submitMemberPayment() {

  if (
    currentRole !== 'member' ||
    !loggedInUser ||
    !payingSessionId
  ) {
    return;
  }

  if (isProtectedHitPaySession(payingSessionId)) {
    payingSessionId = null;
    closeMo('m-submit-payment');
    showHitPayManualActionBlocked();
    return;
  }

  const ch = document.getElementById('msp-channel').value, ref = document.getElementById('msp-ref').value.trim().replace(/\s+/g, '');
  setFieldError('msp-channel', ch ? '' : 'Choose how you paid.');
  setFieldError('msp-ref', !ref ? 'Enter the reference number from your receipt.' : /^[A-Za-z0-9-]{6,40}$/.test(ref) ? '' : 'The reference number should be 6–40 letters or numbers, exactly as on your receipt.');
  if (!ch || !/^[A-Za-z0-9-]{6,40}$/.test(ref)) return;
  const btn = document.getElementById('msp-go'); btn.disabled = true;
  const err = document.getElementById('msp-err'); err.style.display = 'none';
  try {
    await rpc('member_submit_payment', { p_session: payingSessionId, p_channel: ch, p_reference: ref });
    closeMo('m-submit-payment');
    showToast('Payment sent for confirmation. Your Zoom link unlocks once an admin confirms it.', 'success', 5000);
    await Promise.all([loadMemberPayments(), loadMemberData()]);
  } catch (e) {
    err.textContent = friendlyAuthError(e); err.style.display = 'block';
  } finally { btn.disabled = false; }
}
function memberDues() {
  return (mp().registrations || []).filter(r => ['UNPAID', 'PENDING_PAYMENT'].includes(r.payment_status)
    && r.session_status !== 'Cancelled' && Number(r.fee || 0) > 0);
}
const REG_PAY_LABEL = { UNPAID: ['bg-y', '⏳ Unpaid'], PENDING_PAYMENT: ['bg-y', '⏳ Payment pending'], PAID: ['bg-g', '✓ Paid'], FREE: ['bg-b', 'Free'], WAIVED: ['bg-p', '🎁 Waived'] };

// HITPAY_MEMBER_PAYMENT_HISTORY_V1

function isMemberHitPayTransaction(payment) {
  return !!payment &&
    String(payment.payment_provider || '')
      .trim().toUpperCase() === 'HITPAY';
}

function isMemberSandboxPayment(payment) {
  return !!payment && (
    payment.is_sandbox === true ||
    isMemberHitPayTransaction(payment)
  );
}

function memberPaymentDisplayStatus(payment) {
  if (!payment || typeof payment !== 'object') {
    return 'UNKNOWN';
  }

  if (isMemberHitPayTransaction(payment)) {
    if (
      payment.reconciliation_required === true ||
      payment.checkout_state === 'REVIEW_REQUIRED' ||
      payment.display_status === 'REVIEW_REQUIRED'
    ) {
      return 'REVIEW_REQUIRED';
    }
  }

  return String(payment.status || 'UNKNOWN')
    .trim().toUpperCase();
}

function memberPaymentStatusBadge(payment) {
  const status = memberPaymentDisplayStatus(payment);

  if (status === 'REVIEW_REQUIRED') {
    return '<span class="badge bg-y">Review required</span>';
  }

  if (
    status === 'PENDING_PAYMENT' &&
    isMemberHitPayTransaction(payment)
  ) {
    return '<span class="badge bg-y">Payment pending</span>';
  }

  if (
    Object.prototype.hasOwnProperty.call(
      PAYMENT_LABEL,
      status
    )
  ) {
    return paymentBadge(status);
  }

  return '<span class="badge bg-gr">Unknown</span>';
}

function memberPaymentAmount(value) {
  const amount = Number(value);

  return Number.isFinite(amount) && amount >= 0
    ? amount
    : 0;
}

function memberActualPaidTotal(transactions) {
  return transactions
    .filter(t =>
      t.status === 'PAID' &&
      !isMemberSandboxPayment(t) &&
      !isMemberHitPayTransaction(t)
    )
    .reduce(
      (total, t) =>
        total + memberPaymentAmount(t.amount),
      0
    );
}

function memberActualPaymentDues(dues) {
  return dues.filter(
    r => !isMemberSandboxPayment(r)
  );
}

function memberPaymentMetadata(payment) {
  const hitpay = isMemberHitPayTransaction(payment);
  const sandbox = isMemberSandboxPayment(payment);

  const labels = [];

  if (hitpay) {
    labels.push(
      '<span class="hp-history-provider">HitPay</span>'
    );
  }

  if (sandbox) {
    labels.push(
      '<span class="hp-history-sandbox">Sandbox</span>'
    );
  }

  if (!labels.length) {
    return '';
  }

  return `<div class="hp-history-meta">
    ${labels.join('')}
  </div>`;
}

function memberPaymentReference(payment) {
  const reference = payment.reference || '';
  const order = isMemberHitPayTransaction(payment)
    ? payment.order_reference || ''
    : '';

  const primary = reference || order || '—';

  const secondary = order && order !== primary
    ? `<div class="hp-history-order">
        Order: ${esc(order)}
      </div>`
    : '';

  return `<div class="hp-history-reference">
    ${esc(primary)}
    ${secondary}
  </div>`;
}

function memberPaymentMatchesSearch(payment, query) {
  if (!query) return true;

  return [
    payment.session,
    payment.reference,
    payment.order_reference,
    payment.payment_provider,
    isMemberSandboxPayment(payment)
      ? 'sandbox'
      : ''
  ].some(value =>
    String(value || '')
      .toLowerCase()
      .includes(query)
  );
}


// HITPAY_MEMBER_PAYMENT_ACTIONS_V1

function isMemberPaymentOrderReference(value) {
  return typeof value === 'string' &&
    /^GC-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      .test(value);
}

function isMemberPaymentTransactionId(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      .test(value);
}

function memberPaymentStatusServiceReady() {
  return (
    typeof GameChangerPayment !== 'undefined' &&
    typeof GameChangerPaymentUI !== 'undefined' &&
    GameChangerPayment.CONFIG.paymentStatusEnabled === true &&
    typeof GameChangerPaymentUI.openStatus === 'function'
  );
}

function canCheckMemberHitPayPayment(payment) {
  return (
    !!payment &&
    isMemberHitPayTransaction(payment) &&
    payment.is_sandbox === true &&
    isMemberPaymentTransactionId(
      payment.transaction_id
    ) &&
    isMemberPaymentOrderReference(
      payment.order_reference
    )
  );
}

function canRequestMemberHitPayReceipt(payment) {
  return (
    canCheckMemberHitPayPayment(payment) &&
    memberPaymentDisplayStatus(payment) === 'PAID' &&
    payment.status === 'PAID' &&
    payment.checkout_state === 'CREATED' &&
    payment.reconciliation_required === false &&
    payment.receipt_available === true &&
    isMemberPaymentTransactionId(
      payment.registration_id
    )
  );
}

function memberPaymentHistoryActions(payment) {
  if (!isMemberHitPayTransaction(payment)) {
    return '<span class="hp-history-note">—</span>';
  }

  if (!canCheckMemberHitPayPayment(payment)) {
    return `<span class="hp-history-note">
      Contact administrator
    </span>`;
  }

  const transactionId = payment.transaction_id;

  const disabled = (
    !memberPaymentStatusServiceReady() ||
    !ownsMemberPaymentCache() ||
    !currentMemberPaymentIdentity()
  )
    ? ' disabled'
    : '';

  const receiptButton =
    canRequestMemberHitPayReceipt(payment)
      ? `<button
          type="button"
          class="btn btn-xs btn-primary"
          onclick="openMemberHitPayHistoryAction(
            '${transactionId}', 'receipt'
          )"${disabled}>
          View Receipt
        </button>`
      : '';

  const readinessNote = disabled
    ? `<div class="hp-history-note">
        Status service unavailable
      </div>`
    : '';

  return `<div class="hp-history-actions">

    <button
      type="button"
      class="btn btn-xs btn-ghost"
      onclick="openMemberHitPayHistoryAction(
        '${transactionId}', 'status'
      )"${disabled}>
      View Payment Status
    </button>

    ${receiptButton}
    ${readinessNote}

  </div>`;
}


// Prevent repeated history actions while a status
// request is being opened.

async function openMemberHitPayHistoryAction(
  transactionId,
  action = 'status'
) {
  const context = captureMemberPaymentContext();

  if (
    !context ||
    !ownsMemberPaymentCache() ||
    !isMemberPaymentTransactionId(transactionId) ||
    !['status', 'receipt'].includes(action)
  ) {
    return false;
  }

  if (!memberPaymentStatusServiceReady()) {
    showToast(
      'Payment status services are not available yet.',
      'info',
      5000
    );

    return false;
  }

  if (memberPaymentActiveAction !== null) {
    return false;
  }

  const actionId = ++memberPaymentActionGeneration;

  memberPaymentActiveAction = actionId;

  const isCurrent = () =>
    isCurrentMemberPaymentContext(context) &&
    ownsMemberPaymentCache() &&
    memberPaymentActiveAction === actionId;

  try {
    if (
      !await verifyMemberPaymentContext(context) ||
      !isCurrent()
    ) {
      return false;
    }

    const matches = mp().transactions.filter(
      payment =>
        payment.transaction_id === transactionId
    );

    if (matches.length !== 1) {
      showToast(
        'Payment record is unavailable. Refresh your payment history.',
        'info',
        5000
      );

      return false;
    }

    const payment = matches[0];

    if (!canCheckMemberHitPayPayment(payment)) {
      showToast(
        'This payment requires administrator assistance.',
        'info',
        5000
      );

      return false;
    }

    if (
      action === 'receipt' &&
      !canRequestMemberHitPayReceipt(payment)
    ) {
      showToast(
        'A verified receipt is not available for this payment.',
        'info',
        5000
      );

      return false;
    }

    if (
      !isCurrent() ||
      !memberPaymentStatusServiceReady()
    ) {
      return false;
    }

    const handled =
      await GameChangerPaymentUI.openStatus(
        payment.order_reference,
        action
      );

    if (
      !isCurrent() ||
      !await verifyMemberPaymentContext(context) ||
      !isCurrent()
    ) {
      return false;
    }

    return handled === true;

  } catch (error) {
    if (isCurrent()) {
      showToast(
        'Unable to retrieve payment status. Please try again.',
        'error',
        5000
      );
    }

    return false;

  } finally {
    // An older action must never unlock a newer action.

    if (memberPaymentActiveAction === actionId) {
      memberPaymentActiveAction = null;
    }
  }
}

function renderMemberPaymentHistoryRow(payment) {
  const status = memberPaymentDisplayStatus(payment);

  const method =
    payment.status === 'PAID' ||
    payment.status === 'REFUNDED'
      ? (
          CHANNEL_LABEL[payment.channel] ||
          payment.channel ||
          '—'
        )
      : '—';

  const sandboxNote = isMemberSandboxPayment(payment)
    ? '<div class="hp-history-note">Test amount</div>'
    : '';

  const reviewNote = status === 'REVIEW_REQUIRED'
    ? `<div class="hp-history-note">
        Contact an administrator before retrying.
      </div>`
    : '';

  return `<tr>
    <td class="nc">
      ${esc(payment.session || '—')}
      ${memberPaymentMetadata(payment)}
    </td>

    <td style="font-weight:700;">
      ${fmtMoney(memberPaymentAmount(payment.amount))}
      ${sandboxNote}
    </td>

    <td>${esc(method)}</td>

    <td>${fmtDate(payment.date)}</td>

    <td>
      ${memberPaymentReference(payment)}
    </td>

    <td>
      ${memberPaymentStatusBadge(payment)}
      ${reviewNote}
    </td>

    <td>
      ${memberPaymentHistoryActions(payment)}
    </td>
  </tr>`;
}


function renderMemberPayments() {
  const loaded = ownsMemberPaymentCache();
  const tx = mp().transactions || [];
  const regs = mp().registrations || [];
  const dues = memberDues();

  const pendingTransactions = tx.filter(payment =>
    isMemberHitPayTransaction(payment) &&
    ['PENDING_PAYMENT', 'REVIEW_REQUIRED'].includes(
      memberPaymentDisplayStatus(payment)
    ) &&
    !payment.registration_id
  );

  setHtml('mpay-dues', dues.length ? dues.map(r => {

    if (Number(r.fee) > 0) {
      const session = (md().upcoming || []).find(
        s => s.session_id === r.session_id
      );

      const canPay = !!session &&
        ['Upcoming', 'Live'].includes(r.session_status) &&
        Number.isFinite(Date.parse(session.end)) &&
        Date.parse(session.end) > Date.now();

      return `<div class="m-hitem">
        <div class="m-hst">₱</div>
        <div class="m-hi">
          <h4>${esc(r.session || 'Training session')}</h4>
          <p>${fmtMoney(r.fee)}</p>
          <div style="font-size:12px;color:var(--t3);">
            ${canPay
              ? 'Complete your admission payment through HitPay. Registration is confirmed after payment verification.'
              : 'Payment is currently unavailable for this session.'}
          </div>
        </div>
        <div class="m-ha">
          ${canPay
            ? `<button class="btn btn-primary btn-xs"
                onclick="openSessionView('${esc(r.session_id)}')">
                💳 Pay Now
              </button>`
            : '<span class="badge bg-y">Unavailable</span>'}
        </div>
      </div>`;
    }

    const pending = r.payment_status === 'PENDING_PAYMENT';
    const note = pending ? `<div style="font-size:12px;color:#B45309;margin-top:3px;">⏳ Sent${r.pending_reference ? ` (Ref ${esc(r.pending_reference)})` : ''} — waiting for an admin to confirm.</div>`
      : r.rejected_reason ? `<div style="font-size:12px;color:var(--red);margin-top:3px;">✗ Your last payment was not accepted: ${esc(r.rejected_reason)} — please submit it again.</div>` : '';
    const btn = memberPayments?.fallback ? '' : `<button class="btn btn-xs ${pending ? 'btn-ghost' : 'btn-primary'}" onclick="openSubmitPayment('${esc(r.session_id)}')">${pending ? 'Edit' : 'Submit payment'}</button>`;
    return `<div class="m-hitem"><div class="m-hst" style="background:var(--yellow-l);color:#B45309;">₱</div><div class="m-hi"><h4>${esc(r.session)}</h4><p>${fmtDate(r.start)} · ${fmtTime(r.start)} · ${fmtMoney(r.fee)}</p>${note}</div><div class="m-ha" style="display:flex;flex-direction:column;align-items:flex-end;gap:5px;"><span class="badge ${pending ? 'bg-y' : 'bg-r'}">${pending ? '⏳ Waiting for confirmation' : 'Unpaid'}</span>${btn}</div></div>`;
  }).join('') + `<div style="font-size:12px;color:var(--t3);margin-top:10px;line-height:1.6;">Complete admission payments through HitPay. Your registration and receipt are confirmed automatically after successful payment verification.</div>`
    : pendingTransactions.length
      ? ''
      : emptyState('✅',
          mp().fallback
            ? 'Payment information unavailable.'
            : loaded
              ? 'Nothing to pay right now.'
              : 'Loading…'));

  if (pendingTransactions.length) {
    const container = document.getElementById('mpay-dues');

    if (container) {
      container.insertAdjacentHTML('beforeend',
        pendingTransactions.map(payment => {
          const status = memberPaymentDisplayStatus(payment);

          const session = (md().upcoming || []).find(s =>
            s.session_id === payment.session_id
          );

          const canContinue =
            status === 'PENDING_PAYMENT' &&
            !!session &&
            ['Upcoming', 'Live'].includes(session.session_status || session.status) &&
            Number.isFinite(Date.parse(session.end)) &&
            Date.parse(session.end) > Date.now() &&
            isMemberPaymentTransactionId(payment.session_id);

          return `<div class="member-pending-transaction">
            <div>
              <strong>${esc(payment.session || 'Training session')}</strong>
              <div>${fmtMoney(memberPaymentAmount(payment.amount))}</div>
              ${memberPaymentStatusBadge(payment)}
              ${isMemberSandboxPayment(payment)
                ? '<div class="hp-history-note">Test amount</div>'
                : ''}
            </div>
            <div class="hp-history-actions">
              ${canContinue
                ? `<button type="button" class="btn btn-primary btn-xs"
                    onclick="openSessionView('${payment.session_id}')">
                    Continue Payment
                  </button>`
                : ''}
              ${memberPaymentHistoryActions(payment)}
            </div>
          </div>`;
        }).join('')
      );
    }
  }

  const st =
    document.getElementById('mpay-status')?.value || '';

  const q = (
    document.getElementById('m-hist-search')?.value || ''
  ).trim().toLowerCase();

  const attendanceIds = memberAttendanceTransactionIds();

  const otherTransactions = tx.filter(t =>
    !attendanceIds.has(t.transaction_id)
  );

  const list = otherTransactions.filter(t =>
    (!st || memberPaymentDisplayStatus(t) === st) &&
    memberPaymentMatchesSearch(t, q) &&
    memberOtherPaymentSessionMatches(t)
  );

  const section = document.getElementById('m-other-payments');

  if (section) {
    section.hidden =
      loaded &&
      !mp().fallback &&
      otherTransactions.length === 0;
  }

  setHtml(
    'mpay-tbody',
    list.length
      ? list.map(renderMemberPaymentHistoryRow).join('')
      : emptyRow(
          7,
          memberPayments?.fallback
            ? 'Payment history is currently unavailable.'
            : !loaded
              ? 'Loading payment history…'
              : tx.length
                ? 'No other payment transactions match your filters.'
                : 'No payments yet.'
        )
  );
}

// ════════════════════════════════════════════════
// ADMIN: Zoom attendance sync lives in Session and Attendance → "Attendance Sync" tab
// ════════════════════════════════════════════════
function aOpenSync(sessionId) {
  aShowPage('sessions');
  const tab = document.getElementById('a-tab-sync'); if (tab) aSwitchTab(tab, 'as-sync');
  const sel = document.getElementById('a-sync-session');
  if (sel && sessionId && [...sel.options].some(o => o.value === sessionId)) sel.value = sessionId;
}

// ════════════════════════════════════════════════
// SIDEBAR QUICK VIEW — hover any sidebar item to preview what's inside
// ════════════════════════════════════════════════
function peekRows(rows) {
  return rows.filter(Boolean).map(([k, v, cls]) => `<div class="pk-row"><span>${esc(k)}</span><strong class="${cls || ''}">${esc(v)}</strong></div>`).join('');
}
const NAV_PEEK = {
  // ── member
  'mn-profile': () => { const me = md().me || {}; return { icon: '👤', title: 'My Profile', body: peekRows([['Name', me.full_name || loggedInUser?.name || '—'], ['Member ID', loggedInUser?.id || '—'], ['Level', masteryDisplay(me.mastery_level)], ['Province', me.province || '—']]) }; },
  'mn-home': () => { const st = md().stats || {}, n = memberNextSession(); const has = Number(st.attended || 0) + Number(st.missed || 0) > 0;
    return { icon: '🏠', title: 'Analytical Dashboard', body: peekRows([['Attendance', has ? st.rate + '%' : '—', has && st.rate >= 80 ? 'ok' : ''], ['Certificates', fmtInt(st.certificates)], ['Province rank', st.province_rank?.rank ? '#' + st.province_rank.rank : '—']]) + (n ? `<div class="pk-note">Next: ${esc(n.title)} · ${fmtDateShort(n.start)}</div>` : '') }; },
  'mn-attendance': () => { const d = md(), st = d.stats || {}, n = memberNextSession(), nodes = d.skill_tree || [];
    return { icon: '📅', title: 'Session', body: peekRows([['Upcoming sessions', fmtInt((d.upcoming || []).length)], ['Registered', fmtInt((d.upcoming || []).filter(s => s.is_registered).length)], ['Attended / missed', `${fmtInt(st.attended)} / ${fmtInt(st.missed)}`]]) + (n ? `<div class="pk-note">Next: ${esc(n.title)} · ${fmtDateShort(n.start)} ${fmtTime(n.start)}</div>` : '<div class="pk-note">No upcoming sessions yet.</div>') }; },
  'mn-career': () => { const d = md(), nodes = d.skill_tree || [], act = nodes.filter(x => x.status === 'IN_PROGRESS');
    return { icon: '🗺', title: 'Career Path', body: nodes.length ? peekRows([['Mastery level', masteryDisplay(d.me?.mastery_level)], ['Completed', `${nodes.filter(x => x.status === 'COMPLETED').length} of ${nodes.length}`, 'ok'], ['In progress', fmtInt(act.length)], ['Locked', fmtInt(nodes.filter(x => x.status === 'LOCKED').length)]]) + (act[0] ? `<div class="pk-note">Working on: ${esc(act[0].title)} · ${Math.round(act[0].progress)}%</div>` : '') : '<div class="pk-note">Your career path will appear here once it is set up.</div>' }; },
  'mn-certificates': () => { const c = md().certificates || [];
    return { icon: '🏆', title: 'E-Certificate', body: peekRows([['Earned', fmtInt(c.length)], ['Being prepared', fmtInt(c.filter(x => x.status !== 'ISSUED').length)]]) + (c[0] ? `<div class="pk-note">Latest: ${esc(c[0].title)} · ${fmtDateShort(c[0].issued_at)}</div>` : '<div class="pk-note">Attend ≥80% of a session to earn one.</div>') }; },
  // ── admin / super admin
  'an-profile': () => { const me = adminMe || {}; return { icon: '👤', title: 'My Profile', body: peekRows([['Name', me.full_name || loggedInUser?.name || '—'], ['Admin ID', me.member_id || loggedInUser?.id || '—'], ['Role', me.is_super ? 'Super Admin' : 'Admin'], ['Email', me.email || '—']]) }; },
  'an-members': () => { const all = membersSource(), cur = all.filter(m => !m.archived);
    return { icon: '👥', title: 'Registered Member', body: peekRows([['Members', fmtInt(cur.filter(m => m.role === 'member').length)], isSuperAdmin() ? ['Admins', fmtInt(cur.filter(m => m.role !== 'member').length)] : null, ['New this month', fmtInt(ad().overview?.new_members_month)], ['Unconfirmed email', fmtInt(cur.filter(m => !m.email_confirmed).length), cur.some(m => !m.email_confirmed) ? 'warn' : ''], ['Archived', fmtInt(all.filter(m => m.archived).length)]]) }; },
  'an-home': () => { const o = ad().overview || {};
    return { icon: '📊', title: 'Analytic Dashboard', body: peekRows([['Avg. attendance', fmtPct(o.attendance_rate)], ['Sessions this year', fmtInt(o.sessions_year)], ['Certificates issued', fmtInt(o.certs_total)], ['Payments collected', fmtMoney(o.revenue_total)]]) }; },
  'an-sessions': () => { const all = ad().sessions || [], up = all.filter(isUpcomingSession).sort((a, b) => new Date(a.start) - new Date(b.start)), o = ad().overview || {};
    return { icon: '📅', title: 'Session', body: peekRows([['Upcoming', fmtInt(up.length)], ['Drafts', fmtInt(all.filter(s => s.status === 'Draft').length)], ['Awaiting attendance sync', fmtInt(o.awaiting_sync), Number(o.awaiting_sync) ? 'warn' : 'ok']]) + (up[0] ? `<div class="pk-note">Next: ${esc(up[0].title)} · ${fmtDateShort(up[0].start)} · ${fmtInt(up[0].registered)} registered</div>` : '') }; },
  'an-payments': () => { const o = ad().overview || {};
    return { icon: '💳', title: 'Payment Records', body: peekRows([['Collected', fmtMoney(o.revenue_total)], ['Pending', `${fmtInt(o.pending_payments)} · ${fmtMoney(o.pending_amount)}`, Number(o.pending_payments) ? 'warn' : ''], ['Transactions', fmtInt(o.transactions)]]) }; },
  'an-attendance': () => { const cs = ad().cert_status || {}, ready = (ad().registrations || []).filter(r => r.attendance_status === 'ATTENDED' && !r.certificate_id).length;
    return { icon: '🏆', title: 'E-Certificate', body: peekRows([['Issued', fmtInt(cs.issued)], ['Pending', fmtInt(cs.pending)], ['Ready to generate', fmtInt(ready), ready ? 'warn' : ''], ['Below 80% / failed', fmtInt(Number(cs.below || 0) + Number(cs.failed || 0))]]) }; }
};
let peekTimer = null;
function showNavPeek(item) {
  const fn = NAV_PEEK[item.id], box = document.getElementById('nav-peek');
  if (!fn || !box || item.classList.contains('dd-open')) return;
  const loading = item.id.startsWith('an-') ? !adminData : !memberData;
  let p; try { p = fn(); } catch (e) { return; }
  box.innerHTML = `<div class="pk-head"><span class="pk-ic">${p.icon}</span><span>${esc(p.title)}</span><span class="pk-go">Open →</span></div>${loading ? '<div class="pk-note">Loading…</div>' : p.body}`;
  const r = item.getBoundingClientRect(), sb = item.closest('.sidebar').getBoundingClientRect();
  box.style.left = (sb.right + 10) + 'px';
  box.classList.add('show');
  const h = box.offsetHeight;
  box.style.top = Math.max(10, Math.min(r.top + r.height / 2 - 26, window.innerHeight - h - 10)) + 'px';
  box.style.setProperty('--arrow-top', (r.top + r.height / 2 - parseFloat(box.style.top)) + 'px');
}
function hideNavPeek() { document.getElementById('nav-peek')?.classList.remove('show'); }
document.addEventListener('DOMContentLoaded', () => {
  if (window.matchMedia && !window.matchMedia('(hover: hover)').matches) return;   // phones/tablets: no hover
  document.querySelectorAll('.sidebar .nav-item[id]').forEach(item => {
    item.addEventListener('mouseenter', () => { clearTimeout(peekTimer); peekTimer = setTimeout(() => showNavPeek(item), 120); });
    item.addEventListener('mouseleave', () => { clearTimeout(peekTimer); peekTimer = setTimeout(hideNavPeek, 80); });
    item.addEventListener('click', () => { clearTimeout(peekTimer); hideNavPeek(); });
  });
});
window.addEventListener('scroll', hideNavPeek, true);

// ════════════════════════════════════════════════
// ANALYTICS REPORT  — everything is computed here from admin_dashboard()
// Filters: General (all time) · By year · By date & time · Specific session
//          + optional Area and Province
// ════════════════════════════════════════════════
let trendView = 'chart';
function barRows(rows, emptyText) {
  // single-series magnitude → one hue; values in ink; hover tooltip on every bar
  if (!rows.length) return emptyState('📊', emptyText);
  return rows.map(r => `<div class="cbr" data-tip="${esc(r.tip)}"><div class="cbl">${esc(r.label)}</div><div class="cbt"><div class="cbf rep-bar" style="width:${r.value == null ? 0 : r.value}%;"></div></div><div class="cbv rep-val">${r.value == null ? '—' : r.value + '%'}</div></div>`).join('');
}
function rateOf(regs) {
  const att = regs.filter(r => r.attendance_status === 'ATTENDED').length;
  const done = regs.filter(r => ['ATTENDED', 'INCOMPLETE', 'ABSENT'].includes(r.attendance_status)).length;
  return { att, done, rate: done ? Math.round(100 * att / done) : null };
}
function manilaTs(local) { return local ? new Date(local + ':00+08:00') : null; }   // datetime-local value → Manila time
function toLocalInput(d) { const p = manilaParts(d.toISOString()); return `${p.date}T${p.time}`; }
function yearOf(iso) { return Number(manilaParts(iso).date.slice(0, 4)); }
function monthKey(iso) { return manilaParts(iso).date.slice(0, 7); }

function fillReportSelects() {
  const d = ad(), all = (d.sessions || []).filter(s => s.status !== 'Draft');
  const keep = id => document.getElementById(id)?.value;
  const yearSel = document.getElementById('rep-year');
  if (yearSel) {
    const k = keep('rep-year'), cur = yearOf(new Date().toISOString());
    const years = [...new Set([cur, ...all.map(s => yearOf(s.start))])].sort((a, b) => b - a);
    yearSel.innerHTML = years.map(y => `<option value="${y}">${y}</option>`).join('');
    if (k && years.includes(Number(k))) yearSel.value = k;
  }
  const sesSel = document.getElementById('rep-session');
  if (sesSel) {
    const k = keep('rep-session');
    const list = [...all].sort((a, b) => new Date(b.start) - new Date(a.start));
    sesSel.innerHTML = list.length ? list.map(s => `<option value="${esc(s.session_id)}">${esc(s.title)} · ${fmtDate(s.start)} ${fmtTime(s.start)}${s.status === 'Cancelled' ? ' (cancelled)' : ''}</option>`).join('') : '<option value="">No sessions yet</option>';
    if (k && list.some(s => s.session_id === k)) sesSel.value = k;
  }
  const fillOpt = (id, values, first, label = v => v) => {
    const el = document.getElementById(id); if (!el) return;
    const k = el.value;
    el.innerHTML = `<option value="">${first}</option>` + values.map(v => `<option value="${esc(v)}">${esc(label(v))}</option>`).join('');
    if (values.includes(k)) el.value = k;
  };
  fillOpt('rep-area', d.areas || [], 'All areas');
  fillOpt('rep-province', d.provinces || [], 'All provinces');
  const from = document.getElementById('rep-from'), to = document.getElementById('rep-to');
  if (from && !from.value) { const n = new Date(); const p = manilaParts(n.toISOString()); from.value = `${p.date.slice(0, 8)}01T00:00`; to.value = toLocalInput(n); }
}
function onReportTypeChange() {
  const t = document.getElementById('rep-type').value;
  document.querySelectorAll('#a-analytics-section [data-for]').forEach(el => {
    el.style.display = el.dataset.for.split(' ').includes(t) ? '' : 'none';
  });
  renderAnalytics();
}
function resetReportFilters() {
  document.getElementById('rep-type').value = 'general';
  ['rep-area', 'rep-province'].forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('rep-from').value = '';
  fillReportSelects();
  onReportTypeChange();
}
function setReportRange(preset) {
  const now = new Date(), p = manilaParts(now.toISOString()), today = new Date(`${p.date}T00:00:00+08:00`);
  const day = 864e5; let from, to = now;
  const [y, m] = [Number(p.date.slice(0, 4)), Number(p.date.slice(5, 7))];
  const firstOf = (yy, mm) => new Date(`${yy}-${String(mm).padStart(2, '0')}-01T00:00:00+08:00`);
  if (preset === 'today') from = today;
  else if (preset === '7d') from = new Date(today - 6 * day);
  else if (preset === '30d') from = new Date(today - 29 * day);
  else if (preset === 'month') from = firstOf(y, m);
  else if (preset === 'lastmonth') { from = firstOf(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1); to = new Date(firstOf(y, m) - 60000); }
  else if (preset === 'quarter') from = firstOf(y, Math.floor((m - 1) / 3) * 3 + 1);
  document.getElementById('rep-from').value = toLocalInput(from);
  document.getElementById('rep-to').value = toLocalInput(to);
  renderAnalytics();
}

// Builds the data for the current filters
function reportScope() {
  const d = ad(), g = id => document.getElementById(id)?.value || '';
  const type = g('rep-type') || 'general', area = g('rep-area'), prov = g('rep-province');
  let sessions = (d.sessions || []).filter(s => s.status !== 'Draft');
  let label = 'General report · All time', from = null, to = null, error = '', errorFields = [];
  if (type === 'session') {
    sessions = sessions.filter(s => s.session_id === g('rep-session'));
    label = sessions[0] ? `Session report · ${sessions[0].title} · ${fmtDate(sessions[0].start)} ${fmtTime(sessions[0].start)}` : 'Session report · choose a session';
  } else {
    sessions = sessions.filter(s => s.status !== 'Cancelled');
    if (type === 'year') {
      const y = Number(g('rep-year'));
      sessions = sessions.filter(s => yearOf(s.start) === y);
      from = new Date(`${y}-01-01T00:00:00+08:00`); to = new Date(`${y + 1}-01-01T00:00:00+08:00`);
      label = `Yearly report · ${y}`;
    } else if (type === 'range') {
      from = manilaTs(g('rep-from')); to = manilaTs(g('rep-to'));
      if (!from || !to || isNaN(from) || isNaN(to)) { error = 'Choose both a From and a To date and time to generate this report.'; errorFields = [!from || isNaN(from) ? 'rep-from' : null, !to || isNaN(to) ? 'rep-to' : null]; from = to = null; }
      else if (from > to) { error = `Invalid date range: From (${fmtDate(from.toISOString())} ${fmtTime(from.toISOString())}) is later than To (${fmtDate(to.toISOString())} ${fmtTime(to.toISOString())}). Correct the dates to generate the report.`; errorFields = ['rep-from', 'rep-to']; }
      if (error) sessions = [];
      sessions = sessions.filter(s => (!from || new Date(s.start) >= from) && (!to || new Date(s.start) <= to));
      label = error ? 'Date & time report · invalid date range' : `Date & time report · ${fmtDate(from.toISOString())} ${fmtTime(from.toISOString())} – ${fmtDate(to.toISOString())} ${fmtTime(to.toISOString())}`;
    }
    if (area) { sessions = sessions.filter(s => s.area === area); label += ` · ${area}`; }
  }
  if (prov) label += ` · ${prov}`;
  const ids = new Set(sessions.map(s => s.session_id));
  const people = [...(d.members || []), ...(adminMembers || [])];
  const provOf = new Map(people.map(m => [m.user_id, m.province]));
  const provByEmail = new Map(people.filter(m => m.email).map(m => [String(m.email).toLowerCase(), m.province]));
  let regs = (d.registrations || []).filter(r => ids.has(r.session_id));
  // HITPAY_REPORT_REVENUE_PROTECTION_V1
  let pays = (d.payments || []).filter(p =>
    ids.has(p.session_id) &&
    !adminPaymentIsSandbox(p)
  );
  if (prov) {
    regs = regs.filter(r => provOf.get(r.user_id) === prov);
    pays = pays.filter(p => provByEmail.get(String(p.email || '').toLowerCase()) === prov);
  }
  return { type, area, prov, label, sessions, regs, pays, from, to, provOf, people, error, errorFields, empty: !sessions.length };
}

function renderAnalytics() {
  if (!document.getElementById('rep-type')) return;
  const t = document.getElementById('rep-type').value;
  document.querySelectorAll('#a-analytics-section [data-for]').forEach(el => { el.style.display = el.dataset.for.split(' ').includes(t) ? '' : 'none'; });
  const S = reportScope(), now = Date.now();
  setText('rep-scope', S.label);
  // UC-04: invalid criteria or no matching data → say so and block report generation
  ['rep-from', 'rep-to'].forEach(id => document.getElementById(id)?.classList.toggle('is-invalid', S.errorFields.includes(id)));
  const msg = document.getElementById('rep-msg');
  if (msg) {
    msg.style.display = S.error || S.empty ? 'flex' : 'none';
    msg.className = 'rep-msg ' + (S.error ? 'is-error' : 'is-empty');
    msg.innerHTML = S.error ? `<span>⚠</span><div><strong>${esc(S.error)}</strong></div>`
      : `<span>ℹ</span><div><strong>No data matches the selected report filters.</strong> Change the filters to generate a report.</div>`;
  }
  ['rep-export-btn', 'rep-print-btn'].forEach(id => {
    const b = document.getElementById(id); if (!b) return;
    b.disabled = !!(S.error || S.empty);
    b.title = S.error ? 'Fix the report dates first' : S.empty ? 'No data matches the selected report filters' : '';
  });
  const held = S.sessions.filter(s => new Date(s.start) <= now);
  const r = rateOf(S.regs);
  const registered = S.prov ? S.regs.length : S.sessions.reduce((a, s) => a + Number(s.registered || 0), 0);
  const capacity = S.sessions.reduce((a, s) => a + Number(s.capacity || 0), 0);
  const certs = S.regs.filter(x => x.certificate_id && x.cert_status !== 'FAILED');
  const paid = S.pays.filter(p => p.status === 'PAID').reduce((a, p) => a + Number(p.amount || 0), 0);
  const pend = S.pays.filter(p => p.status === 'PENDING_PAYMENT').reduce((a, p) => a + Number(p.amount || 0), 0);
  const below = S.regs.filter(x => x.attendance_status === 'INCOMPLETE' || x.attendance_status === 'ABSENT').length;
  let sixth;
  if (S.type === 'session') sixth = ['Below 80% / absent', fmtInt(below), `${fmtInt(S.regs.filter(x => x.attendance_status === 'REGISTERED').length)} awaiting sync`];
  else if (S.from || S.to) {
    const nm = S.people.filter(m => m.role !== 'admin' && m.role !== 'super_admin' && m.registered_at && (!S.from || new Date(m.registered_at) >= S.from) && (!S.to || new Date(m.registered_at) <= S.to) && (!S.prov || m.province === S.prov));
    sixth = ['New members', fmtInt(new Map(nm.map(m => [m.user_id, 1])).size), 'joined in this period'];
  } else sixth = ['Members', fmtInt(S.prov ? (ad().members || []).filter(m => m.province === S.prov).length : ad().overview?.total_members), S.prov ? `in ${S.prov}` : 'registered accounts'];
  const kpi = (l, v, sub) => `<div class="rep-kpi"><div class="k-l">${l}</div><div class="k-v">${v}</div><div class="k-s">${sub}</div></div>`;
  setHtml('rep-kpis', [
    kpi('Sessions', fmtInt(S.sessions.length), `${fmtInt(held.length)} held · ${fmtInt(S.sessions.length - held.length)} upcoming`),
    kpi('Registrations', fmtInt(registered), capacity && !S.prov ? `${Math.round(100 * registered / capacity)}% of ${fmtInt(capacity)} seats` : 'across these sessions'),
    kpi('Attendance rate', r.rate == null ? '—' : r.rate + '%', r.done ? `${fmtInt(r.att)} of ${fmtInt(r.done)} attended ≥80%` : 'no synced attendance yet'),
    kpi('Certificates', fmtInt(certs.length), `${fmtInt(certs.filter(x => x.cert_status === 'ISSUED').length)} issued · ${fmtInt(certs.filter(x => x.cert_status === 'PENDING').length)} pending`),
    kpi('Revenue collected', fmtMoney(paid), pend ? `${fmtMoney(pend)} still pending` : 'no pending payments'),
    kpi(...sixth)
  ].join(''));

  // province & area
  const byProv = new Map();
  S.regs.forEach(x => { const p = S.provOf.get(x.user_id); if (!p) return; (byProv.get(p) || byProv.set(p, []).get(p)).push(x); });
  const provRows = [...byProv.entries()].map(([p, rs]) => { const q = rateOf(rs); return { label: p, value: q.rate, tip: `${p}: ${q.att} of ${q.done} attended ≥80%${q.rate == null ? ' (not synced yet)' : ` · ${q.rate}%`} · ${rs.length} registrations` }; })
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  setHtml('a-an-province', barRows(provRows, 'No registrations in this report yet.'));
  const sessById = new Map(S.sessions.map(s => [s.session_id, s]));
  const byArea = new Map();
  S.regs.forEach(x => { const a = sessById.get(x.session_id)?.area; if (!a) return; (byArea.get(a) || byArea.set(a, []).get(a)).push(x); });
  const areaRows = [...byArea.entries()].map(([a, rs]) => { const q = rateOf(rs); const n = S.sessions.filter(s => s.area === a).length; return { label: areaStyle(a).short, value: q.rate, tip: `${a}: ${n} session(s) · ${q.att} of ${q.done} attended ≥80%` }; })
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  setHtml('a-an-area', barRows(areaRows, 'No registrations in this report yet.'));

  // certificate status donut (status colours, always labelled)
  const segs = [
    ['Issued', S.regs.filter(x => x.certificate_id && x.cert_status === 'ISSUED').length, '#2E7D32'],
    ['Pending', S.regs.filter(x => x.certificate_id && x.cert_status === 'PENDING').length, '#1976D2'],
    ['Below 80% / absent', below, '#E0A100'],
    ['Failed', S.regs.filter(x => x.cert_status === 'FAILED').length, '#E53935']
  ].filter((x, i) => i < 3 || x[1] > 0);
  const total = segs.reduce((a, x) => a + x[1], 0);
  if (!total) setHtml('a-an-certs', emptyState('📜', 'No certificate activity in this report.'));
  else {
    const C = 2 * Math.PI * 34; let off = 0;
    const gap = segs.filter(x => x[1] > 0).length > 1 ? 2 : 0;
    const arcs = segs.filter(x => x[1] > 0).map(x => { const len = C * x[1] / total; const a = `<circle cx="48" cy="48" r="34" fill="none" stroke="${x[2]}" stroke-width="11" stroke-dasharray="${Math.max(len - gap, 0.5).toFixed(1)} ${(C - len + gap).toFixed(1)}" stroke-dashoffset="${(-off).toFixed(1)}" transform="rotate(-90 48 48)" data-tip="${esc(`${x[0]}: ${fmtInt(x[1])} (${Math.round(100 * x[1] / total)}%)`)}" style="cursor:default;"/>`; off += len; return a; }).join('');
    setHtml('a-an-certs', `<div style="display:flex;align-items:center;gap:14px;"><svg width="96" height="96" viewBox="0 0 96 96" style="flex-shrink:0;"><circle cx="48" cy="48" r="34" fill="none" stroke="#F1F5F9" stroke-width="11"/>${arcs}<text x="48" y="46" text-anchor="middle" font-size="15" font-weight="800" fill="#0F172A">${fmtInt(total)}</text><text x="48" y="59" text-anchor="middle" font-size="8" fill="#94A3B8">registrations</text></svg>
      <div style="display:flex;flex-direction:column;gap:7px;">${segs.map(x => `<div style="display:flex;align-items:center;gap:7px;font-size:12px;"><div style="width:9px;height:9px;border-radius:50%;background:${x[2]};flex-shrink:0;"></div><div><div style="font-weight:600;color:var(--t1);">${x[0]}</div><div style="font-size:11px;color:var(--t3);">${fmtInt(x[1])} · ${Math.round(100 * x[1] / total)}%</div></div></div>`).join('')}</div></div>`);
  }

  // single session: detail + participants instead of trend / list
  renderReportSessionDetail(S);
  document.getElementById('rep-trend-card').style.display = S.type === 'session' ? 'none' : '';
  renderReportTrend(S);
  renderReportSessions(S);
  renderReportInsights(S, r, provRows, areaRows, paid, pend);
}

function renderReportSessionDetail(S) {
  const s = S.type === 'session' ? S.sessions[0] : null;
  if (!s) { setHtml('rep-session-detail', ''); return; }
  const r = rateOf(S.regs);
  const row = (k, v) => `<div><div class="mf-lbl">${k}</div><div style="font-size:13px;font-weight:600;">${v}</div></div>`;
  const parts = [...S.regs].sort((a, b) => (b.attendance_pct ?? -1) - (a.attendance_pct ?? -1));
  setHtml('rep-session-detail', `<div class="card cp" style="margin-bottom:16px;">
    <div class="ch" style="margin-bottom:12px;"><div><div class="ct">🗓 ${esc(s.title)}</div><div class="rep-sub" style="margin:3px 0 0;">${sessionStatusBadge(s)} ${areaBadge(s.area)}</div></div><button class="btn btn-ghost btn-sm" onclick="openSessionEditor('${esc(s.session_id)}')">✏️ Edit session</button></div>
    <div class="rep-detail-grid">
      ${row('📅 Date', fmtDateLong(s.start))}${row('🕒 Time', `${fmtTime(s.start)} – ${fmtTime(s.end)} · ${esc(s.duration)} min`)}${row('👤 Speaker', esc(s.speaker || '—'))}${row('🏅 Accreditation', esc(s.accreditation || '—'))}
      ${row('🎟 Fill rate', Number(s.capacity) ? `${fmtInt(s.registered)} of ${fmtInt(s.capacity)} seats (${Math.round(100 * Number(s.registered) / Number(s.capacity))}%)` : fmtInt(s.registered))}
      ${row('✅ Attended ≥80%', r.done ? `${fmtInt(r.att)} of ${fmtInt(r.done)} (${r.rate}%)` : 'Not synced yet')}
      ${row('💳 Fee · Revenue', `${Number(s.fee) > 0 ? fmtMoney(s.fee) : 'Free'} · ${fmtMoney(S.pays.filter(p => p.status === 'PAID').reduce((a, p) => a + Number(p.amount || 0), 0))}`)}
      ${row('📜 Certificates', `${fmtInt(S.regs.filter(x => x.certificate_id).length)} generated`)}
    </div>
    <div class="ct" style="margin:18px 0 8px;">👥 Participants${S.prov ? ` · ${esc(S.prov)}` : ''}</div>
    <div style="overflow-x:auto;"><table class="dt"><thead><tr><th>Member</th><th>Province</th><th>Payment</th><th>Attendance</th><th>Status</th><th>Certificate</th></tr></thead><tbody>
    ${parts.length ? parts.map(x => `<tr><td class="nc">${esc(x.member || x.email || '—')}</td><td>${esc(S.provOf.get(x.user_id) || '—')}</td><td>${esc((REG_PAY_LABEL[x.payment_status] || ['', x.payment_status || '—'])[1])}</td><td>${x.attendance_pct == null ? '—' : Math.round(x.attendance_pct) + '%'}</td><td>${{ ATTENDED: '<span class="badge bg-g">Attended</span>', INCOMPLETE: '<span class="badge bg-y">Below 80%</span>', ABSENT: '<span class="badge bg-r">Absent</span>' }[x.attendance_status] || '<span class="badge bg-gr">Awaiting sync</span>'}</td><td>${x.certificate_id ? (x.cert_status === 'ISSUED' ? '✓ Issued' : x.cert_status === 'FAILED' ? '✗ Failed' : '⏳ Pending') : '—'}</td></tr>`).join('')
      : emptyRow(6, new Date(s.start) > Date.now() ? 'Participants appear here once the session starts.' : 'No registrations for this session.')}
    </tbody></table></div></div>`);
}

function renderReportTrend(S) {
  if (S.type === 'session') return;
  // months to show
  let months = [];
  const add = (y, m) => months.push(`${y}-${String(m).padStart(2, '0')}`);
  const nowKey = monthKey(new Date().toISOString());
  if (S.type === 'year') {
    const y = Number(document.getElementById('rep-year').value);
    for (let m = 1; m <= 12; m++) { const k = `${y}-${String(m).padStart(2, '0')}`; if (k <= nowKey || S.sessions.some(s => monthKey(s.start) === k)) add(y, m); }
  } else {
    const keys = S.sessions.map(s => monthKey(s.start));
    if (S.type === 'range' && S.from && S.to) keys.push(monthKey(S.from.toISOString()), monthKey(S.to.toISOString()));
    if (keys.length) {
      keys.sort(); let [y, m] = keys[0].split('-').map(Number); const last = keys[keys.length - 1];
      while (`${y}-${String(m).padStart(2, '0')}` <= last) { add(y, m); m++; if (m > 12) { m = 1; y++; } }
    }
    S.trendCut = S.type === 'general' && months.length > 24;
    if (S.trendCut) months = months.slice(-24);
  }
  const rows = months.map(k => {
    const ss = S.sessions.filter(s => monthKey(s.start) === k), ids = new Set(ss.map(s => s.session_id));
    const rg = S.regs.filter(x => ids.has(x.session_id)), q = rateOf(rg);
    return { k, label: new Date(`${k}-15T00:00:00+08:00`).toLocaleDateString('en-PH', { month: 'short', year: '2-digit', timeZone: TZ }),
      long: new Date(`${k}-15T00:00:00+08:00`).toLocaleDateString('en-PH', { month: 'long', year: 'numeric', timeZone: TZ }),
      sessions: ss.length, registered: S.prov ? rg.length : ss.reduce((a, s) => a + Number(s.registered || 0), 0), attended: q.att, rate: q.rate,
      certs: rg.filter(x => x.certificate_id && x.cert_status === 'ISSUED').length,
      revenue: S.pays.filter(p => p.status === 'PAID' && ids.has(p.session_id)).reduce((a, p) => a + Number(p.amount || 0), 0) };
  });
  S.trend = rows;
  setText('rep-trend-note', S.trendCut ? 'Members who attended ≥80%, per month · showing the last 24 months (use “By year” for older data)' : 'Members who attended ≥80%, per month');
  if (!rows.length || !rows.some(x => x.sessions)) {
    setHtml('rep-trend-chart', emptyState('📈', 'No sessions in this period.'));
  } else {
    const max = Math.max(1, ...rows.map(x => x.attended));
    const peak = rows.reduce((a, x) => x.attended > a.attended ? x : a, rows[0]);
    setHtml('rep-trend-chart', `<div class="rep-bars">${rows.map(x => `<div class="rep-bcol" data-tip="${esc(`${x.long}\n${x.sessions} session(s) · ${x.registered} registered\n${x.attended} attended ≥80%${x.rate == null ? '' : ` (${x.rate}%)`}\n${x.certs} certificates · ${fmtMoney(x.revenue)}`)}"><div class="bv">${x === peak && x.attended ? x.attended : ''}</div><div class="bar" style="height:${Math.round(100 * x.attended / max)}%;"></div></div>`).join('')}</div>
      <div class="rep-blabels">${rows.map(x => `<div>${esc(x.label)}</div>`).join('')}</div>`);
  }
  setHtml('a-an-monthly', rows.length ? rows.map(x => `<tr><td>${esc(x.long)}${x.k === nowKey ? ' (MTD)' : ''}</td><td>${fmtInt(x.sessions)}</td><td>${fmtInt(x.registered)}</td><td>${fmtInt(x.attended)}</td><td>${fmtInt(x.certs)}</td><td>${fmtMoney(x.revenue)}</td><td>${x.rate == null ? '—' : `<span class="badge ${x.rate >= 80 ? 'bg-g' : x.rate >= 70 ? 'bg-y' : 'bg-r'}">${x.rate}%</span>`}</td></tr>`).join('') : emptyRow(7, 'No data for this period.'));
}
function setTrendView(v) {
  trendView = v;
  document.getElementById('rep-trend-chart').style.display = v === 'chart' ? '' : 'none';
  document.getElementById('rep-trend-table').style.display = v === 'table' ? '' : 'none';
  document.getElementById('rep-trend-chart-btn').classList.toggle('active', v === 'chart');
  document.getElementById('rep-trend-table-btn').classList.toggle('active', v === 'table');
}

function reportSessionRows(S) {
  return [...S.sessions].sort((a, b) => new Date(b.start) - new Date(a.start)).map(s => {
    const rg = S.regs.filter(x => x.session_id === s.session_id), q = rateOf(rg);
    return { s, registered: S.prov ? rg.length : Number(s.registered || 0), attended: q.att, rate: q.rate,
      certs: rg.filter(x => x.certificate_id && x.cert_status !== 'FAILED').length,
      revenue: S.pays.filter(p => p.status === 'PAID' && p.session_id === s.session_id).reduce((a, p) => a + Number(p.amount || 0), 0) };
  });
}
function renderReportSessions(S) {
  const card = document.getElementById('rep-sessions-card');
  if (S.type === 'session') { card.style.display = 'none'; return; }
  card.style.display = '';
  const rows = reportSessionRows(S);
  setText('rep-sessions-title', `🗓 Sessions in this report (${rows.length})`);
  setHtml('rep-sessions', rows.length ? rows.map(x => `<tr class="rep-click" onclick="openSessionReport('${esc(x.s.session_id)}')"><td class="nc">${esc(x.s.title)}</td><td>${fmtDate(x.s.start)} · ${fmtTime(x.s.start)}</td><td>${areaBadge(x.s.area)}</td><td>${fmtInt(x.registered)}${Number(x.s.capacity) && !S.prov ? `<span style="color:var(--t3);"> / ${fmtInt(x.s.capacity)}</span>` : ''}</td><td>${fmtInt(x.attended)}</td><td>${x.rate == null ? (new Date(x.s.start) > Date.now() ? '<span class="badge bg-b">Upcoming</span>' : '<span class="badge bg-y">Awaiting sync</span>') : `<span class="badge ${x.rate >= 80 ? 'bg-g' : x.rate >= 70 ? 'bg-y' : 'bg-r'}">${x.rate}%</span>`}</td><td>${fmtInt(x.certs)}</td><td>${fmtMoney(x.revenue)}</td></tr>`).join('')
    : emptyRow(8, 'No sessions match these filters.'));
}
function openSessionReport(sessionId) {
  document.getElementById('rep-type').value = 'session';
  fillReportSelects();
  document.getElementById('rep-session').value = sessionId;
  onReportTypeChange();
  document.getElementById('a-analytics-section').scrollIntoView({ behavior: 'smooth' });
}

function renderReportInsights(S, r, provRows, areaRows, paid, pend) {
  setText('a-an-insight-title', `Insights · ${S.label.split(' · ').slice(0, 2).join(' · ')}`);
  const tips = [];
  const rated = a => a.filter(x => x.value != null);
  if (!S.sessions.length) { setHtml('a-an-insights', 'No sessions match these filters. Try a wider date range or the general report.'); return; }
  if (r.rate != null) tips.push(r.rate >= 80 ? `✅ Attendance is healthy at <strong>${r.rate}%</strong> (goal: 80%).` : `⚠ Attendance is <strong>${r.rate}%</strong>, below the 80% goal — ${fmtInt(r.done - r.att)} registrant(s) missed the threshold.`);
  const pr = rated(provRows); if (pr.length > 1) tips.push(`📍 <strong>${esc(pr[0].label)}</strong> has the best attendance (${pr[0].value}%); <strong>${esc(pr[pr.length - 1].label)}</strong> is lowest (${pr[pr.length - 1].value}%) — consider targeted reminders there.`);
  const ar = rated(areaRows); if (ar.length > 1) tips.push(`🎯 <strong>${esc(ar[0].label)}</strong> sessions draw the best attendance (${ar[0].value}%).`);
  const low = S.sessions.filter(s => Number(s.capacity) && Number(s.registered) / Number(s.capacity) < 0.5 && new Date(s.start) > Date.now());
  if (low.length) tips.push(`📣 ${low.length} upcoming session(s) are under half full (e.g. <strong>${esc(low[0].title)}</strong>) — promote them to members.`);
  const unsynced = S.sessions.filter(s => new Date(s.end) < Date.now() && Number(s.registered) && !Number(s.log_count));
  if (unsynced.length) tips.push(`🔄 ${unsynced.length} finished session(s) still need their Zoom attendance synced — certificates can't be generated until then.`);
  const ready = S.regs.filter(x => x.attendance_status === 'ATTENDED' && !x.certificate_id).length;
  if (ready) tips.push(`📜 ${ready} qualified member(s) are still waiting for their certificate.`);
  if (pend) tips.push(`💳 ${fmtMoney(pend)} in payments is still pending.`);
  if (S.trend && S.trend.filter(x => x.sessions).length > 1) { const best = S.trend.reduce((a, x) => x.attended > a.attended ? x : a, S.trend[0]); if (best.attended) tips.push(`📈 Busiest month: <strong>${esc(best.long)}</strong> with ${fmtInt(best.attended)} members attending.`); }
  setHtml('a-an-insights', tips.length ? tips.join('<br>') : 'Not enough data yet. Insights appear once sessions have registrations and synced attendance.');
}

// ── Export / print the current report
// Always works from fresh data (another tab or admin may have changed something),
// and never generates a report from invalid criteria or with nothing in it.
async function freshReportScope() {
  let S = reportScope();
  if (S.error) { showToast(S.error, 'error', 6000); return null; }
  await loadAdminData();
  S = reportScope(); renderAnalytics();
  if (S.error) { showToast(S.error, 'error', 6000); return null; }
  if (S.empty) { showToast('No data matches the selected report filters — there is nothing to export.', 'error', 5000); return null; }
  return S;
}
async function exportAnalyticsReport() {
  const S = await freshReportScope(); if (!S) return;
  const r = rateOf(S.regs);
  const rows = [['GameChanger — Analytics Report'], [S.label], [`Generated ${fmtDate(new Date().toISOString())} ${fmtTime(new Date().toISOString())}`], [],
    ['Summary'], ['Sessions', S.sessions.length], ['Registrations', S.prov ? S.regs.length : S.sessions.reduce((a, s) => a + Number(s.registered || 0), 0)],
    ['Attendance rate', r.rate == null ? '' : r.rate + '%'], ['Attended ≥80%', r.att],
    ['Certificates', S.regs.filter(x => x.certificate_id && x.cert_status !== 'FAILED').length],
    ['Revenue collected', S.pays.filter(p => p.status === 'PAID').reduce((a, p) => a + Number(p.amount || 0), 0)], [],
    ['Session', 'Date', 'Time', 'Area', 'Registered', 'Attended', 'Attendance %', 'Certificates', 'Revenue'],
    ...reportSessionRows(S).map(x => [x.s.title, fmtDate(x.s.start), fmtTime(x.s.start), x.s.area, x.registered, x.attended, x.rate ?? '', x.certs, x.revenue])];
  if (S.type === 'session') rows.push([], ['Participant', 'Province', 'Payment', 'Attendance %', 'Status', 'Certificate'],
    ...S.regs.map(x => [x.member || x.email, S.provOf.get(x.user_id) || '', x.payment_status, x.attendance_pct ?? '', x.attendance_status, x.cert_status || '']));
  const cell = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `analytics-report-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  logAdminAction('Exported analytics report', S.label);
  showToast('Report exported.', 'success');
}
async function printAnalyticsReport() {
  const S = await freshReportScope(); if (!S) return;
  const r = rateOf(S.regs);
  const w = window.open('', '_blank');
  if (!w) { showToast('Allow pop-ups for this site to print the report.', 'error', 5000); return; }
  const kpis = document.getElementById('rep-kpis').innerText.split('\n').filter(Boolean);
  const kRows = []; for (let i = 0; i + 2 < kpis.length + 1; i += 3) kRows.push(kpis.slice(i, i + 3));
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Analytics Report</title><style>
    body{font-family:Arial,sans-serif;color:#0F172A;margin:28px;} h1{font-size:20px;margin:0;} .sub{color:#475569;font-size:12px;margin:4px 0 18px;}
    .k{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:18px;} .k div{border:1px solid #E2E8F0;border-radius:8px;padding:8px 10px;font-size:11px;color:#475569;} .k b{display:block;font-size:17px;color:#0F172A;margin:2px 0;}
    table{width:100%;border-collapse:collapse;font-size:11px;margin-bottom:16px;} th,td{border-bottom:1px solid #E2E8F0;padding:6px;text-align:left;} th{background:#F4F6FB;}
    h2{font-size:13px;margin:16px 0 6px;} .ins{font-size:12px;line-height:1.7;color:#334155;}</style></head><body>
    <h1>GameChanger — Analytics Report</h1><div class="sub">${esc(S.label)}<br>Generated ${fmtDate(new Date().toISOString())} ${fmtTime(new Date().toISOString())}</div>
    <div class="k">${kRows.map(x => `<div>${esc(x[0] || '')}<b>${esc(x[1] || '')}</b>${esc(x[2] || '')}</div>`).join('')}</div>
    <h2>Insights</h2><div class="ins">${document.getElementById('a-an-insights').innerHTML}</div>
    <h2>Sessions</h2><table><tr><th>Session</th><th>Date &amp; time</th><th>Area</th><th>Registered</th><th>Attended</th><th>Attendance</th><th>Certs</th><th>Revenue</th></tr>
    ${reportSessionRows(S).map(x => `<tr><td>${esc(x.s.title)}</td><td>${fmtDate(x.s.start)} ${fmtTime(x.s.start)}</td><td>${esc(x.s.area)}</td><td>${x.registered}</td><td>${x.attended}</td><td>${x.rate == null ? '—' : x.rate + '%'}</td><td>${x.certs}</td><td>${fmtMoney(x.revenue)}</td></tr>`).join('') || '<tr><td colspan="8">No sessions.</td></tr>'}</table>
    ${S.type === 'session' ? `<h2>Participants</h2><table><tr><th>Member</th><th>Province</th><th>Attendance</th><th>Status</th><th>Certificate</th></tr>${S.regs.map(x => `<tr><td>${esc(x.member || x.email || '')}</td><td>${esc(S.provOf.get(x.user_id) || '—')}</td><td>${x.attendance_pct == null ? '—' : Math.round(x.attendance_pct) + '%'}</td><td>${esc(x.attendance_status)}</td><td>${esc(x.cert_status || '—')}</td></tr>`).join('') || '<tr><td colspan="5">No participants.</td></tr>'}</table>` : ''}
    <script>window.onload=()=>{window.print();}<\/script></body></html>`);
  w.document.close();
  logAdminAction('Printed analytics report', S.label);
}

// ── Attendance goes into Supabase automatically ──
// When an admin has the site open, every finished session that has a Zoom meeting but no
// attendance yet is fetched from Zoom and saved (attendance_logs), then matched to the
// registrations. Zoom needs a few minutes after a meeting ends, so it retries every 10 minutes.
const autoSyncTried = {};
let autoSyncBusy = false;
async function autoSyncAttendance() {
  if (autoSyncBusy || currentRole !== 'admin' || !adminData) return;
  const now = Date.now();
  const pending = new Set((ad().registrations || []).filter(r => r.attendance_status === 'REGISTERED').map(r => r.session_id));
  const due = (ad().sessions || []).filter(s => ['Upcoming', 'Live', 'Completed'].includes(s.status)
    && Number(s.registered) > 0 && (Number(s.log_count) ? (s.status !== 'Completed' || pending.has(s.session_id)) : s.zoom_join_url)
    && !attendanceSyncInFlight.has(s.session_id)
    && new Date(s.end).getTime() + 5 * 60000 < now && now - new Date(s.end).getTime() < 30 * 864e5
    && (!autoSyncTried[s.session_id] || now - autoSyncTried[s.session_id] > 10 * 60000)).slice(0, 3);
  if (!due.length) return;
  autoSyncBusy = true;
  let refresh = false;
  try {
    for (const s of due) {
      if (currentRole !== 'admin' || !loggedInUser) break;
      if (attendanceSyncInFlight.has(s.session_id)) continue;
      autoSyncTried[s.session_id] = now;
      attendanceSyncInFlight.add(s.session_id);
      try {
        const { result: r, imported } = await syncSavedOrFetchAttendance(s.session_id);
        if (!r.no_logs && (imported || Number(r.updated) || s.status !== 'Completed')) {
          refresh = true;
          logAdminAction('Synced Zoom attendance (automatic)', s.title, r);
          showToast(`📋 Attendance for "${s.title}" was synchronized.`, 'success', 5000);
        }
      } catch (_) { refresh = true; /* retry on a later pass; manual sync shows errors */ }
      finally { attendanceSyncInFlight.delete(s.session_id); }
    }
    if (refresh && currentRole === 'admin' && loggedInUser) await loadAdminData();
  } finally { autoSyncBusy = false; }
}

// ── Keep an open tab up to date: reload when the tab is looked at again ──
// (e.g. a session cancelled or a fee changed in another tab / by another admin)
async function refreshIfStale() {
  if (document.hidden || !loggedInUser || Date.now() - lastDataLoad < 10000) return;
  if (document.querySelector('.mo.open')) return;                     // don't disturb an open form
  if (currentRole === 'admin') await loadAdminData(); else await loadMemberData();
}
document.addEventListener('visibilitychange', refreshIfStale);
window.addEventListener('focus', refreshIfStale);
setInterval(refreshIfStale, 60000);
setInterval(autoSyncAttendance, 120000);

// ── Chart tooltips: any element with data-tip shows it on hover
document.addEventListener('mouseover', e => {
  const t = e.target.closest?.('[data-tip]'), tip = document.getElementById('chart-tip');
  if (!tip) return;
  if (!t) { tip.classList.remove('show'); return; }
  tip.innerHTML = esc(t.getAttribute('data-tip')).replace(/\n/g, '<br>');
  tip.classList.add('show');
});
document.addEventListener('mousemove', e => {
  const tip = document.getElementById('chart-tip');
  if (!tip || !tip.classList.contains('show')) return;
  const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8), y = Math.min(e.clientY + 14, window.innerHeight - tip.offsetHeight - 8);
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
});

// ════════════════════════════════════════════════
// EDIT MEMBER — admins & super admins may change ONLY:
//   area of expertise · account status
// (admin_update_member_fields() in 10_member_edit.sql)
// ════════════════════════════════════════════════
let editMemberId = null;
function openEditMember(userId) {
  const m = membersSource().find(x => x.user_id === userId); if (!m) return;
  if (m.archived) { showToast('Restore this account before editing it.', 'info'); return; }
  editMemberId = userId;
  setText('aem-title', `✏️ Edit ${m.full_name || m.email}`);
  setText('aem-sub', `${m.member_id || ''}${m.role && m.role !== 'member' ? ' · ' + (m.role === 'super_admin' ? 'Super Admin' : 'Admin') : ''}`);
  const info = [['Email', m.email], ['Phone', m.phone], ['Province', m.province], ['Company', m.company], ['Department', m.department], ['Position', m.position]];
  setHtml('aem-info', info.map(([k, v]) => `<div><div class="k">${k}</div><div class="v" title="${esc(v || '')}">${esc(v || '—')}</div></div>`).join(''));
  const sel = document.getElementById('aem-expertise');
  sel.innerHTML = '<option value="">— Not set —</option>' + (ad().areas || []).map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join('');
  sel.value = m.expertise && (ad().areas || []).includes(m.expertise) ? m.expertise : '';
  document.getElementById('aem-status').value = ['Active', 'Inactive', 'Suspended'].includes(m.status) ? m.status : 'Active';
  // Account type: super admins only
  document.getElementById('aem-role-wrap').style.display = isSuperAdmin() ? '' : 'none';
  document.getElementById('aem-role').value = m.role || 'member';
  onEditRoleChange();
  document.getElementById('aem-err').style.display = 'none';
  openMo('a-edit-member');
}
const ROLE_NAME = { member: 'Member', admin: 'Admin', super_admin: 'Super Admin' };
function onEditRoleChange() {
  const m = membersSource().find(x => x.user_id === editMemberId) || {};
  const from = m.role || 'member', to = document.getElementById('aem-role')?.value || from;
  let hint = { member: 'Uses the member portal.', admin: 'Manages sessions, attendance, certificates and payments; can view, edit and archive members.', super_admin: 'Full access, including changing account types and restoring archived accounts.' }[to];
  if (to !== from) {
    if (from === 'member') hint += ' They will get a new Admin ID (ADM-YYYY-NNNN) and sign in with it from now on.';
    else if (to === 'member') hint += ' They will get a new member ID (HRC-YYYY-NNNN) and sign in with their email.';
    else hint += ' Their Admin ID stays the same.';
  }
  setText('aem-role-hint', hint);
}
async function saveEditMember() {
  const m = membersSource().find(x => x.user_id === editMemberId); if (!m) return;
  const exp = document.getElementById('aem-expertise').value, st = document.getElementById('aem-status').value;
  const role = isSuperAdmin() ? document.getElementById('aem-role').value : (m.role || 'member');
  const roleChanged = role !== (m.role || 'member');
  if (roleChanged && !confirm(`Change ${m.full_name || m.email} from ${ROLE_NAME[m.role || 'member']} to ${ROLE_NAME[role]}?`)) return;
  const btn = document.getElementById('aem-save'); btn.disabled = true; btn.textContent = 'Saving...';
  try {
    let newId = null;
    if (roleChanged) newId = await rpc('admin_set_account_type', { p_user: editMemberId, p_role: role });
    await rpc('admin_update_member_fields', { p_user: editMemberId, p_expertise: exp || null, p_level: null, p_status: st });
    closeMo('a-edit-member');
    if (roleChanged) showToast(`${m.full_name || m.email} is now ${role === 'admin' ? 'an' : 'a'} ${ROLE_NAME[role]}${newId ? ` — ID ${newId}` : ''}.${role !== 'member' && (m.role || 'member') === 'member' ? ' They sign in with that Admin ID.' : ''}`, 'success', 7000);
    else showToast(`${m.full_name || m.email} was updated.`, 'success');
    await loadAdminData();
  } catch (e) {
    const err = document.getElementById('aem-err'); err.textContent = friendlyAuthError(e); err.style.display = 'block';
  } finally { btn.disabled = false; btn.textContent = 'Save Changes'; }
}

// ════════════════════════════════════════════════
// EXPORT — builds a CSV file from the data on screen
// ════════════════════════════════════════════════
function downloadCSV(filename, headers, rows) {
  const cell = v => {
    let s = String(v ?? '');

    if (
      typeof v !== 'number' &&
      (/^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(s) ||
       /^[\t\r\n]/.test(s))
    ) {
      s = "'" + s;
    }

    return '"' + s.replace(/"/g, '""') + '"';
  };
  const csv = '\uFEFF' + [headers, ...rows].map(r => r.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeMemberPaymentCSVValue(value) {
  if (
    typeof value === 'number' &&
    Number.isFinite(value)
  ) {
    return value;
  }

  const text = String(value ?? '');

  // Protect text cells from spreadsheet formula
  // interpretation, including leading whitespace.

  if (
    /^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(text) ||
    /^[\t\r\n]/.test(text)
  ) {
    return "'" + text;
  }

  return text;
}

async function exportOwnedMemberPayments() {
  const context = captureMemberPaymentContext();

  if (
    !context ||
    !memberData ||
    !ownsMemberPaymentCache() ||
    mp().fallback
  ) {
    showToast('Session records are unavailable for export.', 'info');
    return false;
  }

  if (
    !await verifyMemberPaymentContext(context) ||
    !isCurrentMemberPaymentContext(context) ||
    !ownsMemberPaymentCache() ||
    !memberData ||
    mp().fallback
  ) return false;

  const headers = [
    'Session',
    'Session Date',
    'Area',
    'Duration (min)',
    'Attendance %',
    'Attendance Status',
    'Certificate',
    'Registration Payment Status',
    'Transaction ID',
    'Amount',
    'Currency',
    'Payment Method',
    'Payment Date',
    'Payment Status',
    'Payment Reference',
    'Payment Provider',
    'Environment',
    'Order Reference',
    'Reconciliation Required'
  ];

  const rows = [];
  const included = new Set();

  function makeRow(h, r, t) {
    const environment = !t ? '' :
      isMemberSandboxPayment(t)
        ? 'SANDBOX - TEST ONLY'
        : isMemberHitPayTransaction(t)
          ? 'UNCONFIRMED'
          : 'ORDINARY';

    const sessionDate =
      h?.start || t?.session_start || r?.start;

    return [
      h?.title || t?.session || r?.session || '',
      sessionDate ? fmtDate(sessionDate) : '',
      h?.area || '',
      h?.duration ?? '',
      h?.attendance_pct ?? '',
      h?.attendance_status || '',
      h ? (h.certificate_id ? 'Yes' : 'No') : '',
      r?.payment_status || '',
      t?.transaction_id || '',
      t ? memberPaymentAmount(t.amount) : '',
      t?.currency || '',
      t ? (CHANNEL_LABEL[t.channel] || t.channel || '') : '',
      t?.date ? fmtDate(t.date) : '',
      t ? memberPaymentDisplayStatus(t) : '',
      t?.reference || '',
      t ? (t.payment_provider || 'Legacy') : '',
      environment,
      t?.order_reference || '',
      t ? (
        memberPaymentDisplayStatus(t) === 'REVIEW_REQUIRED'
          ? 'Yes' : 'No'
      ) : ''
    ].map(safeMemberPaymentCSVValue);
  }

  for (const h of md().history || []) {
    const registration = attendancePaymentRegistration(h);

    const transactions = attendancePaymentTransactions(h)
      .filter(t => !included.has(t.transaction_id));

    if (!transactions.length) {
      rows.push(makeRow(h, registration, null));
      continue;
    }

    for (const t of transactions) {
      rows.push(makeRow(h, registration, t));
      included.add(t.transaction_id);
    }
  }

  for (const t of mp().transactions || []) {
    if (included.has(t.transaction_id)) continue;

    const registration = (mp().registrations || []).find(r =>
      r.registration_id === t.registration_id &&
      r.session_id === t.session_id
    );

    rows.push(makeRow(null, registration, t));
    included.add(t.transaction_id);
  }

  if (!rows.length) {
    showToast('There is no data to export yet.', 'info');
    return false;
  }

  if (
    !isCurrentMemberPaymentContext(context) ||
    !ownsMemberPaymentCache()
  ) return false;

  const today = new Date().toISOString().slice(0, 10);

  downloadCSV(
    `my-session-records-${today}.csv`,
    headers,
    rows
  );

  showToast(
    `Exported ${rows.length} session record(s).`,
    'success'
  );

  return true;
}


function handleExport(what) {
  const today = new Date().toISOString().slice(0, 10);
  let file, headers, rows;
  if (
    ['my session records', 'my payments',
     'attendance history', 'all attendance records'].includes(what)
  ) {
    return exportOwnedMemberPayments().catch(() => {
      showToast(
        'Unable to export session records.',
        'error'
      );

      return false;
    });
  } else if (what === 'member CSV') {
    file = `members-${today}.csv`;
    headers = ['Member ID', 'Name', 'Email', 'Province', 'Expertise', 'Company', 'Position', 'Level', 'Status', 'Attendance %', 'Certificates', 'Registered'];
    rows = filteredMembers().map(m => [m.member_id, m.full_name, m.email, m.province, m.expertise, m.company, m.position, masteryDisplay(m.level), m.status, m.attendance?.rate ?? '', m.certificates, fmtDate(m.registered_at)]);
  } else if (what === 'payments Excel') {
    if (!ownsAdminPaymentRecords()) {
      showToast('Payment records are unavailable.', 'error');
      return;
    }

    file = `payments-${today}.csv`;

    headers = [
      'Member', 'Email', 'Session', 'Amount',
      'Currency', 'Method', 'Date', 'Status',
      'Reference', 'Provider', 'Environment',
      'Reconciliation Required', 'Receipt Available'
    ];

    rows = filteredPayments().map(p => [
      p.member,
      p.email,
      p.session,
      adminPaymentAmount(p),
      p.currency || 'PHP',
      CHANNEL_LABEL[p.channel] || p.channel,
      fmtDate(p.date),
      adminPaymentDisplayStatus(p),
      adminPaymentReference(p),
      p.payment_provider || 'Legacy',
      adminPaymentIsSandbox(p)
        ? 'SANDBOX - TEST ONLY'
        : 'ORDINARY',
      adminPaymentDisplayStatus(p) === 'REVIEW_REQUIRED'
        ? 'Yes' : 'No',
      adminPaymentReceiptAvailable(p)
        ? 'Yes' : 'No'
    ]);
  } else if (what === 'monthly report') {
    file = `monthly-report-${today}.csv`;
    headers = ['Month', 'Sessions', 'Attendees', 'Certificates', 'Revenue', 'Avg Attendance %'];
    rows = (ad().monthly || []).map(m => [fmtMonth(m.month), m.sessions, m.attendees, m.certs, m.revenue, m.rate ?? '']);
  } else {
    showToast('Nothing to export.', 'info'); return;
  }
  if (!rows.length) { showToast('There is no data to export yet.', 'info'); return; }
  downloadCSV(file, headers, rows);
  if (currentRole === 'admin') logAdminAction('Exported data', what, { rows: rows.length });
  showToast(`Exported ${rows.length} row${rows.length === 1 ? '' : 's'}.`, 'success');
}

// ════════════════════════════════════════════════
// NOTIFICATIONS — summarised from the loaded data
// ════════════════════════════════════════════════
function notificationItems(role) {
  const items = [];
  if (role === 'member') {
    const d = md();
    const soon = (d.upcoming || []).filter(s => s.is_registered && new Date(s.start) - Date.now() < 7 * 864e5);
    if (soon.length) items.push(`${soon.length} registered session${soon.length === 1 ? '' : 's'} this week`);
    const unpaid = (d.upcoming || []).filter(s => s.is_registered && zoomPaymentNeeded(s));
    if (unpaid.length) items.push(`${unpaid.length} payment${unpaid.length === 1 ? '' : 's'} pending`);
    const recent = (d.certificates || []).filter(c => Date.now() - new Date(c.issued_at) < 7 * 864e5);
    if (recent.length) items.push(`${recent.length} new certificate${recent.length === 1 ? '' : 's'}`);
  } else {
    const o = ad().overview || {};
    if (Number(o.awaiting_sync)) items.push(`${o.awaiting_sync} session(s) awaiting attendance sync`);
    if (Number(o.pending_payments)) items.push(`${o.pending_payments} pending payment(s)`);
    if (Number(o.drafts)) items.push(`${o.drafts} draft session(s)`);
  }
  return items;
}
function toggleNotifications(role) {
  const items = notificationItems(role);
  showToast(items.length ? items.join(' · ') : 'No new notifications.', 'info', 4500);
}
function showBadge(id, value) {
  const el = document.getElementById(id); if (!el) return;
  el.style.display = value ? '' : 'none';
  if (value && el.classList.contains('nb')) el.textContent = value;
}
function updateMemberBadges() {
  showBadge('m-bell-dot', notificationItems('member').length > 0);
  const dueSessions = new Set(
    memberDues().map(r => r.session_id).filter(Boolean)
  );

  for (const payment of mp().transactions || []) {
    if (
      isMemberHitPayTransaction(payment) &&
      ['PENDING_PAYMENT', 'REVIEW_REQUIRED'].includes(
        memberPaymentDisplayStatus(payment)
      ) &&
      payment.session_id
    ) {
      dueSessions.add(payment.session_id);
    }
  }

  showBadge(
    'm-nb-pay',
    dueSessions.size ? String(dueSessions.size) : ''
  );
}
function updateAdminBadges() {
  const o = ad().overview || {};
  const current = adminMembers ? adminMembers.filter(m => m.role === 'member' && !m.archived).length : Number(o.total_members);
  showBadge('a-nb-members', current ? fmtCompact(current).replace('+', '') : '');
  showBadge('a-nb-sync', Number(o.awaiting_sync) ? String(o.awaiting_sync) : '');
  showBadge('a-bell-dot', notificationItems('admin').length > 0);
}

// ════════════════════════════════════════════════
// CONFETTI (pure client-side)
// ════════════════════════════════════════════════
function triggerConfetti(){
  const wrap=document.getElementById('confetti-wrap');
  const cols=['#E53935','#1976D2','#FFC107','#2E7D32','#9C27B0'];
  for(let i=0;i<35;i++){
    const c=document.createElement('div');
    c.className='confetto';
    c.style.cssText=`left:${Math.random()*100}%;top:-10px;background:${cols[Math.floor(Math.random()*cols.length)]};transform:rotate(${Math.random()*360}deg);animation-delay:${Math.random()*0.8}s;animation-duration:${1.4+Math.random()*0.8}s;`;
    wrap.appendChild(c);
  }
  setTimeout(()=>wrap.innerHTML='',3000);
}

// ════════════════════════════════════════════════
// GAMEBOT — answers from the data already loaded
// (no hardcoded facts; everything comes from Supabase)
// ════════════════════════════════════════════════
const BOT_GREETING_HTML = document.getElementById('bot-msgs')?.innerHTML || '';
function resetBot() {
  const msgs = document.getElementById('bot-msgs'); if (msgs) msgs.innerHTML = BOT_GREETING_HTML;
  botOpen = false;
  document.getElementById('bot-panel')?.classList.remove('open');
}
function setupMemberBot(){
  setText('bot-role-label', 'Member Assistant');
  setText('bot-greeting', `Hi ${loggedInUser?.name.split(' ')[0] || 'there'}! 👋 I'm GameBot. I can help you with sessions, career path, and certificates. What do you need?`);
  document.getElementById('bot-qp').innerHTML=`
    <div class="qp" onclick="sendBot('Show my next session')">📅 Next session</div>
    <div class="qp" onclick="sendBot('What is my attendance?')">📊 Attendance</div>
    <div class="qp" onclick="sendBot('Where am I in Skill Tree?')">🗺 Skill Tree</div>
    <div class="qp" onclick="sendBot('Where is my certificate?')">🏆 Certificates</div>
    <div class="qp" onclick="sendBot('How do I unlock the next node?')">🔓 Unlock node</div>`;
}
function setupAdminBot(){
  setText('bot-role-label', 'Admin Assistant');
  setText('bot-greeting', `Hi ${loggedInUser?.name.split(' ')[0] || 'there'}! 👋 I'm GameBot. I can help with session stats, member data, certificate status, and payment summaries. What do you need?`);
  document.getElementById('bot-qp').innerHTML=`
    <div class="qp" onclick="sendBot('Last session stats')">📊 Last session</div>
    <div class="qp" onclick="sendBot('Sessions awaiting sync')">⏳ Awaiting sync</div>
    <div class="qp" onclick="sendBot('Payment summary')">💳 Payments</div>
    <div class="qp" onclick="sendBot('Most popular area')">🎯 Top area</div>
    <div class="qp" onclick="sendBot('Certificates this month')">🏆 Certs</div>`;
}
function memberBotReply(ml) {
  const d = md(), st = d.stats || {};
  if (!memberData) return "I couldn't load your data right now. Please refresh the page.";
  if (/session|next|join/.test(ml)) {
    const s = memberNextSession();
    if (!s) return 'There are no upcoming sessions yet. Check back soon! 📅';
    return `Your next session is **${s.title}** with ${s.speaker} on ${fmtDate(s.start)} at ${fmtTime(s.start)}.${s.is_registered ? " You're registered ✅" : ' You are not registered yet — open the Attendance page to register.'}`;
  }
  if (/attendance|level|mid|progress/.test(ml)) {
    const a = Number(st.attended || 0), m = Number(st.missed || 0);
    if (!a && !m) {
      const level = masteryDisplay(d.me?.mastery_level);
      const summary = level === '—'
        ? 'Your mastery level is not available yet.'
        : `Your current Career Path level is **${level}**.`;
      return `${summary} You have no completed sessions yet — attend a session to start building your attendance rate. 🚀`;
    }
    const need = sessionsNeededFor80(a, m);
    return `Your attendance is **${st.rate}%** (${a} attended, ${m} missed). ${need ? `Attend **${need} more** session${need === 1 ? '' : 's'} to reach the 80% goal. 🎯` : "You're above the 80% goal! 🎉"}`;
  }
  if (/skill|tree|career|node|unlock/.test(ml)) {
    const nodes = d.skill_tree || [];
    if (!nodes.length) return 'Your career path has not been set up yet. 🗺';
    const done = nodes.filter(n => n.status === 'COMPLETED'), act = nodes.filter(n => n.status === 'IN_PROGRESS'), lock = nodes.filter(n => n.status === 'LOCKED');
    return `Your Skill Tree:\n✅ Completed: **${done.length}**${done.length ? ' (' + done.slice(0, 3).map(n => n.title).join(', ') + ')' : ''}\n🟡 In progress: **${act.length}**${act.length ? ' (' + act.slice(0, 3).map(n => `${n.title} ${Math.round(n.progress)}%`).join(', ') + ')' : ''}\n🔒 Locked: **${lock.length}**\n\nAttend sessions in an area to unlock its next node. 💪`;
  }
  if (/cert/.test(ml)) {
    const c = d.certificates || [];
    if (!c.length) return "You don't have certificates yet. Attend at least 80% of a session to earn one! 🏆";
    return `You have **${c.length} certificate${c.length === 1 ? '' : 's'}** 🏆\n` + c.slice(0, 5).map((x, i) => `${i + 1}. ${x.title} (${fmtDateShort(x.issued_at)})`).join('\n') + '\n\nOpen the Certificates page to view them.';
  }
  return 'I can help with your next session, attendance, skill tree, and certificates. Try one of the buttons below! 😊';
}
function adminBotReply(ml) {
  const d = ad(), o = d.overview || {};
  if (!adminData) return "I couldn't load the dashboard data right now. Please refresh the page.";
  if (/last session/.test(ml)) {
    const s = (d.sessions || []).filter(isPastSession).filter(x => x.status !== 'Cancelled')[0];
    if (!s) return 'No session has finished yet. 📅';
    return `The last session was **${s.title}** (${fmtDate(s.start)}). ${fmtInt(s.attended)}/${fmtInt(s.registered)} registered members attended. ${fmtInt(s.certs)} certificate(s) issued. Revenue: ${fmtMoney(s.revenue)}.`;
  }
  if (/sync|pending csv|awaiting/.test(ml)) {
    const list = (d.sessions || []).filter(s => isPastSession(s) && s.status !== 'Cancelled' && Number(s.registered) && !Number(s.log_count));
    if (!list.length) return 'All finished sessions have their attendance synced. ✅';
    return `**${list.length} session(s)** awaiting attendance sync:\n` + list.slice(0, 5).map(s => `• ${s.title} (${fmtDateShort(s.start)})`).join('\n') + '\n\nGo to Session → Attendance Sync.';
  }
  if (/payment|revenue/.test(ml)) {
    return `Payment summary:\n💚 Collected: **${fmtMoney(o.revenue_total)}** (${fmtMoney(o.revenue_month)} this month)\n⏳ Pending: **${fmtMoney(o.pending_amount)}** (${fmtInt(o.pending_payments)} payment(s))\nTotal transactions: ${fmtInt(o.transactions)}`;
  }
  if (/popular|area|expertise/.test(ml)) {
    const a = (d.by_area || []).filter(x => x.rate != null);
    if (!a.length) return 'Not enough attendance data to rank areas yet. 🎯';
    return `The best-attended area is **${a[0].name}** at ${a[0].rate}% attendance.` + (a[1] ? ` ${a[1].name} follows at ${a[1].rate}%.` : '');
  }
  if (/cert/.test(ml)) return `Certificates: **${fmtInt(o.certs_month)}** issued this month, **${fmtInt(o.certs_total)}** in total. 🏆`;
  if (/attendance/.test(ml)) {
    const p = (d.by_province || []).filter(x => x.rate != null);
    return `Average attendance is **${fmtPct(o.attendance_rate)}**.` + (p.length > 1 ? ` ${p[0].name} leads at ${p[0].rate}%, ${p[p.length - 1].name} is lowest at ${p[p.length - 1].rate}%.` : '');
  }
  if (/member/.test(ml)) return `There are **${fmtInt(o.total_members)} members** (${fmtInt(o.new_members_month)} new this month).`;
  return 'I can help with session stats, attendance sync, member numbers, certificates, and payment summaries. Try one of the buttons below! 🤖';
}
function toggleBot(){
  botOpen=!botOpen;
  document.getElementById('bot-panel').classList.toggle('open',botOpen);
}
function sendBot(msg){
  if(!msg?.trim())return;
  const msgs=document.getElementById('bot-msgs');
  msgs.innerHTML+=`<div class="bmsg u">${escapeHtml(msg)}</div>`;
  document.getElementById('bot-in').value='';
  const ml = msg.toLowerCase();
  const reply = currentRole === 'admin' ? adminBotReply(ml) : memberBotReply(ml);
  setTimeout(()=>{
    msgs.innerHTML+=`<div class="bmsg b">${esc(reply).replace(/\n/g,'<br>').replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')}</div>`;
    msgs.scrollTop=msgs.scrollHeight;
  },400);
  msgs.scrollTop=msgs.scrollHeight;
  if(!botOpen)toggleBot();
}
function escapeHtml(s){ return esc(s); }

// ════════════════════════════════════════════════
// INIT
// ════════════════════════════════════════════════
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('m-today').textContent = todayStr();
  document.getElementById('a-date').textContent = todayStr();
});
loadPublicStats();

// ECM: Upload templates through the existing certificate modal.
const ecmTemplateState = {
  sessionId: '',
  owner: null,
  template: null,
  loading: false,
  uploading: false,
  ready: false,
  revision: 0,
};

function ecmTemplateElement(name) {
  return document.getElementById('ecm-template-' + name);
}

function ecmTemplateIsOpen() {
  return document.getElementById('a-cert-detail')
    ?.classList.contains('open') === true;
}

function ecmTemplateOwnerMatches() {
  return currentRole === 'admin' &&
    Boolean(loggedInUser?.uid) &&
    loggedInUser.uid === ecmTemplateState.owner;
}

function setEcmTemplateError(message = '') {
  const element = ecmTemplateElement('error');
  element.textContent = message;
  element.hidden = !message;
}

function updateEcmTemplateControls() {
  const busy = ecmTemplateState.loading ||
    ecmTemplateState.uploading ||
    ecmReleaseState.releasing;

  updateEcmReleaseControls();

  const canEdit = !busy &&
    ecmTemplateState.ready &&
    ecmTemplateOwnerMatches();

  for (const field of ['title', 'speaker', 'file']) {
    ecmTemplateElement(field).disabled = !canEdit;
  }

  ecmTemplateElement('refresh').disabled =
    busy || !ecmTemplateState.sessionId;

  ecmTemplateElement('cancel').disabled =
    ecmTemplateState.uploading;

  ecmTemplateElement('close').disabled =
    ecmTemplateState.uploading;

  const button = ecmTemplateElement('submit');

  button.disabled = !canEdit;

  button.textContent = ecmTemplateState.uploading
    ? 'Uploading...'
    : ecmTemplateState.template
      ? 'Replace Template'
      : 'Upload Template';
}

function showEcmTemplateStatus() {
  const template = ecmTemplateState.template;
  const status = ecmTemplateElement('status');

  if (!template) {
    status.textContent =
      'No PDF template uploaded for this session.';
    return;
  }

  const date = new Date(template.uploaded_at);

  const dateLabel = Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : date.toLocaleString();

  status.textContent =
    'Template uploaded. Title: ' +
    template.session_title +
    ' | Speaker: ' +
    template.speaker_name +
    ' | Uploaded: ' +
    dateLabel;
}

async function initializeEcmTemplate(sessionId) {
  if (ecmTemplateState.uploading) return;

  ecmTemplateState.sessionId = sessionId;
  ecmTemplateState.owner = loggedInUser?.uid || null;
  ecmTemplateState.template = null;
  ecmTemplateState.ready = false;

  ecmTemplateElement('file').value = '';
  ecmTemplateElement('title').value = '';
  ecmTemplateElement('speaker').value = '';

  await refreshEcmTemplate();
}

async function refreshEcmTemplate() {
  if (ecmTemplateState.uploading || ecmReleaseState.releasing) return;

  const revision = ++ecmTemplateState.revision;
  const sessionId = ecmTemplateState.sessionId;

  ecmTemplateState.loading = true;
  ecmTemplateState.ready = false;
  ecmTemplateState.template = null;

  setEcmTemplateError();

  ecmTemplateElement('file').value = '';

  ecmTemplateElement('status').textContent =
    'Checking certificate template...';

  updateEcmTemplateControls();

  try {
    if (!sessionId || !ecmTemplateOwnerMatches()) {
      throw new Error('Administrator access required.');
    }

    const session = (ad().sessions || []).find(
      item => item.session_id === sessionId
    );

    if (!session) {
      throw new Error('Selected session is unavailable.');
    }

    const { data, error } = await sb.rpc(
      'admin_certificate_template',
      { p_session: sessionId }
    );

    if (revision !== ecmTemplateState.revision ||
        !ecmTemplateIsOpen()) return;

    if (!ecmTemplateOwnerMatches()) {
      throw new Error('Administrator session changed.');
    }

    if (error) {
      throw new Error(
        'Unable to retrieve the certificate template.'
      );
    }

    if (data && (
      data.session_id !== sessionId ||
      typeof data.template_storage_path !== 'string' ||
      !data.template_storage_path
    )) {
      throw new Error('Unexpected template response.');
    }

    ecmTemplateState.template = data || null;

    ecmTemplateElement('title').value =
      data?.session_title ?? session.title ?? '';

    ecmTemplateElement('speaker').value =
      data?.speaker_name ?? session.speaker ??
      session.speaker_name ?? '';

    ecmTemplateState.ready = true;

    showEcmTemplateStatus();

  } catch (error) {
    if (revision !== ecmTemplateState.revision) return;

    ecmTemplateState.ready = false;

    ecmTemplateElement('status').textContent =
      'Template status unavailable. Refresh before uploading.';

    setEcmTemplateError(
      error.message || 'Unable to retrieve template status.'
    );

  } finally {
    if (revision === ecmTemplateState.revision) {
      ecmTemplateState.loading = false;
      updateEcmTemplateControls();
    }
  }
}

function cancelEcmTemplateUpload() {
  if (ecmReleaseState.releasing) {
    showToast("Certificate release is currently in progress.", "info");
    return;
  }

  if (ecmTemplateState.uploading) {
    showToast('An upload is currently in progress.', 'info');
    return;
  }

  ecmTemplateState.revision++;
  ecmTemplateState.sessionId = '';
  ecmTemplateState.owner = null;
  ecmTemplateState.template = null;
  ecmTemplateState.ready = false;
  ecmTemplateState.loading = false;

  ecmTemplateElement('file').value = '';
  ecmTemplateElement('title').value = '';
  ecmTemplateElement('speaker').value = '';

  setEcmTemplateError();

  updateEcmTemplateControls();

  resetEcmRelease();
  closeMo('a-cert-detail');
}

async function submitEcmTemplate() {
  if (ecmReleaseState.releasing ||
      ecmTemplateState.uploading ||
      ecmTemplateState.loading ||
      !ecmTemplateState.ready ||
      !ecmTemplateIsOpen()) return;

  setEcmTemplateError();

  if (!ecmTemplateOwnerMatches()) {
    setEcmTemplateError('Administrator access required.');
    return;
  }

  const sessionId = ecmTemplateState.sessionId;

  const title = ecmTemplateElement('title').value.trim();
  const speaker = ecmTemplateElement('speaker').value.trim();

  const file = ecmTemplateElement('file').files[0];

  if (!sessionId || !title || !speaker) {
    setEcmTemplateError(
      'Session title and speaker name are required.'
    );
    return;
  }

  if (!file || !/\.pdf$/i.test(file.name)) {
    setEcmTemplateError('Please select a PDF file.');
    return;
  }

  if (!file.size || file.size > 10 * 1024 * 1024) {
    setEcmTemplateError(
      'Select a non-empty PDF no larger than 10 MiB.'
    );
    return;
  }

  const previousPath =
    ecmTemplateState.template?.template_storage_path || '';

  if (previousPath && !window.confirm(
    'Replace the existing certificate template?\n\n' +
    'The current template remains unchanged if the replacement fails.'
  )) {
    return;
  }

  ecmTemplateState.uploading = true;

  updateEcmTemplateControls();

  try {
    const { data: auth, error: authError } =
      await sb.auth.getSession();

    if (authError ||
        auth?.session?.user?.id !== ecmTemplateState.owner ||
        !ecmTemplateOwnerMatches()) {
      throw new Error('Please sign in again.');
    }

    const form = new FormData();

    form.append('session_id', sessionId);
    form.append('session_title', title);
    form.append('speaker_name', speaker);
    form.append('file', file);

    if (previousPath) {
      form.append('expected_path', previousPath);
    }

    const { data, error } = await sb.functions.invoke(
      'certificate-template-upload',
      { body: form }
    );

    if (!ecmTemplateOwnerMatches()) {
      throw new Error(
        'Administrator session changed. Refresh template status.'
      );
    }

    if (error) {
      let message = 'Certificate template upload failed.';

      if (error.context &&
          typeof error.context.json === 'function') {
        try {
          const response = await error.context.json();

          if (typeof response.error === 'string') {
            message = response.error;
          } else if (typeof response.message === 'string') {
            message = response.message;
          }
        } catch {
          // Preserve generic error message.
        }
      }

      throw new Error(message);
    }

    if (!data?.success ||
        !data.template ||
        data.template.session_id !== sessionId ||
        !data.template.template_storage_path ||
        data.template.template_storage_path === previousPath) {
      throw new Error(
        'Upload outcome could not be verified. Refresh template status.'
      );
    }

    ecmTemplateState.template = data.template;
    ecmTemplateState.ready = true;

    void refreshEcmRelease();

    ecmTemplateElement('title').value =
      data.template.session_title;

    ecmTemplateElement('speaker').value =
      data.template.speaker_name;

    ecmTemplateElement('file').value = '';

    showEcmTemplateStatus();

    showToast(
      previousPath
        ? 'Certificate template replaced successfully.'
        : 'Certificate template uploaded successfully.',
      'success'
    );

  } catch (error) {
    // A network failure may happen after a successful commit.
    // Require a fresh status check before retrying.

    ecmTemplateState.ready = false;

    ecmTemplateElement('status').textContent =
      'Refresh template status before trying again.';

    setEcmTemplateError(
      error.message || 'Unable to upload certificate template.'
    );

    showToast(
      'Template upload could not be confirmed.',
      'error'
    );

  } finally {
    ecmTemplateState.uploading = false;
    updateEcmTemplateControls();
  }
}

// Manage E-Certificates: administrator release workflow.

const ecmReleaseState = {
  sessionId: '',
  owner: null,
  revision: 0,
  report: null,
  selected: new Set(),
  loading: false,
  releasing: false,
};

function ecmReleaseElement(name) {
  return document.getElementById(`ecm-release-${name}`);
}

function ecmReleaseOwnerMatches() {
  return currentRole === 'admin' &&
    !!loggedInUser?.uid &&
    loggedInUser.uid === ecmReleaseState.owner;
}

function ecmReleaseIsCurrent(revision, sessionId, owner) {
  return revision === ecmReleaseState.revision &&
    sessionId === ecmReleaseState.sessionId &&
    owner === ecmReleaseState.owner &&
    ecmReleaseOwnerMatches() &&
    ecmTemplateIsOpen();
}

function setEcmReleaseMessage(message = '', type = 'error') {
  const element = ecmReleaseElement('message');

  element.hidden = !message;
  element.textContent = message;

  element.style.background = type === 'success'
    ? 'var(--green-l)'
    : 'var(--red-l)';

  element.style.color = type === 'success'
    ? 'var(--green)'
    : 'var(--red-d)';
}

function resetEcmRelease() {
  if (ecmReleaseState.releasing) return;

  ecmReleaseState.revision++;
  ecmReleaseState.sessionId = '';
  ecmReleaseState.owner = null;
  ecmReleaseState.report = null;
  ecmReleaseState.selected.clear();
  ecmReleaseState.loading = false;

  setEcmReleaseMessage();
  renderEcmRelease();
}

async function initializeEcmRelease(sessionId) {
  if (ecmReleaseState.releasing) return;

  resetEcmRelease();

  ecmReleaseState.sessionId = sessionId;
  ecmReleaseState.owner = loggedInUser?.uid || null;

  await refreshEcmRelease();
}

function ecmReleaseAvailableRows() {
  const report = ecmReleaseState.report;

  if (!report ||
      report.session_status !== 'Completed' ||
      report.has_attendance !== true ||
      report.has_template !== true) {
    return [];
  }

  return report.attendees.filter(
    item => item.qualified === true &&
      item.selectable === true
  );
}

function ecmReleaseCanSelect() {
  return ecmReleaseOwnerMatches() &&
    ecmTemplateIsOpen() &&
    ecmTemplateState.sessionId === ecmReleaseState.sessionId &&
    ecmTemplateState.ready &&
    !!ecmTemplateState.template &&
    !ecmTemplateState.loading &&
    !ecmTemplateState.uploading &&
    !ecmReleaseState.loading &&
    !ecmReleaseState.releasing;
}

function updateEcmReleaseControls() {
  const submit = ecmReleaseElement('submit');
  if (!submit) return;

  const available = ecmReleaseAvailableRows();
  const allowed = new Set(
    available.map(item => item.registration_id)
  );

  for (const id of ecmReleaseState.selected) {
    if (!allowed.has(id)) {
      ecmReleaseState.selected.delete(id);
    }
  }

  const canSelect = ecmReleaseCanSelect();

  const all = ecmReleaseElement('all');

  all.disabled = !canSelect || available.length === 0;

  all.checked = available.length > 0 &&
    available.every(item =>
      ecmReleaseState.selected.has(item.registration_id)
    );

  all.indeterminate =
    ecmReleaseState.selected.size > 0 && !all.checked;

  const inputs = ecmReleaseElement('attendees')
    .querySelectorAll('input[data-registration]');

  for (const input of inputs) {
    input.disabled =
      !canSelect || !allowed.has(input.dataset.registration);

    input.checked = ecmReleaseState.selected.has(
      input.dataset.registration
    );
  }

  const count = ecmReleaseState.selected.size;

  ecmReleaseElement('selection').textContent =
    `${count} attendee${count === 1 ? '' : 's'} selected`;

  submit.disabled = !canSelect || count === 0;

  submit.textContent = ecmReleaseState.releasing
    ? 'Releasing certificates...'
    : `Release Certificates${count ? ` (${count})` : ''}`;

  ecmReleaseElement('refresh').disabled =
    ecmReleaseState.loading ||
    ecmReleaseState.releasing ||
    ecmTemplateState.uploading ||
    !ecmReleaseOwnerMatches();
}

function renderEcmRelease() {
  const report = ecmReleaseState.report;
  const body = ecmReleaseElement('attendees');

  body.replaceChildren();

  if (!report) {
    ecmReleaseElement('summary').replaceChildren();

    ecmReleaseElement('status').textContent =
      ecmReleaseState.loading
        ? 'Loading attendance report...'
        : 'Attendance report unavailable.';

    updateEcmReleaseControls();
    return;
  }

  const available = ecmReleaseAvailableRows();

  const issued = report.attendees.filter(
    item => item.certificate_status === 'ISSUED' &&
      !!item.released_at
  ).length;

  const summary = [
    `Attendees: ${report.attendees.length}`,
    `Qualified: ${report.qualified_count}`,
    `Not qualified: ${report.attendees.filter(
      item => item.qualified !== true
    ).length}`,
    `Released: ${issued}`,
    `Available: ${available.length}`,
  ];

  ecmReleaseElement('summary').replaceChildren();

  for (const value of summary) {
    const badge = document.createElement('span');
    badge.className = 'badge bg-gr';
    badge.textContent = value;
    ecmReleaseElement('summary').append(badge);
  }

  let status;

  if (report.session_status !== 'Completed') {
    status = 'Certificates may only be released for completed sessions.';
  } else if (!report.has_template) {
    status = 'Certificate template unavailable. Upload a template first.';
  } else if (!report.has_attendance) {
    status = 'Attendance report unavailable. Complete attendance synchronization first.';
  } else if (!report.qualified_count) {
    status = 'No attendees satisfy the certificate eligibility requirements.';
  } else if (!available.length) {
    status = 'No qualified attendees are currently available for release.';
  } else {
    status = 'Review the attendance report and select qualified attendees.';
  }

  ecmReleaseElement('status').textContent = status;

  for (const item of report.attendees) {
    const tr = document.createElement('tr');

    const values = [
      item.member_name || 'Unknown member',
      item.attendance_percentage == null
        ? 'No data'
        : `${Number(item.attendance_percentage).toFixed(2)}%`,
    ];

    let label;
    let badgeClass;

    if (item.released_at &&
        item.certificate_status === 'ISSUED') {
      label = item.claimed_at ? 'Claimed' : 'Already released';
      badgeClass = 'bg-g';
    } else if (item.qualified !== true) {
      label = 'Not qualified';
      badgeClass = 'bg-r';
    } else if (item.certificate_id) {
      label = 'Existing certificate record - review required';
      badgeClass = 'bg-y';
    } else {
      label = 'Qualified';
      badgeClass = 'bg-g';
    }

    const selectionCell = document.createElement('td');
    selectionCell.style.padding = '9px';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.dataset.registration = item.registration_id;
    checkbox.setAttribute(
      'aria-label',
      `Select ${item.member_name || 'attendee'}`
    );

    checkbox.addEventListener('change', () => {
      toggleEcmReleaseSelection(
        item.registration_id,
        checkbox.checked
      );
    });

    selectionCell.append(checkbox);
    tr.append(selectionCell);

    for (const value of values) {
      const td = document.createElement('td');
      td.style.padding = '9px';
      td.textContent = value;
      tr.append(td);
    }

    const statusCell = document.createElement('td');
    statusCell.style.padding = '9px';

    const badge = document.createElement('span');
    badge.className = `badge ${badgeClass}`;
    badge.textContent = label;

    statusCell.append(badge);
    tr.append(statusCell);

    body.append(tr);
  }

  updateEcmReleaseControls();
}

function toggleEcmReleaseSelection(registrationId, checked) {
  if (!ecmReleaseCanSelect()) return;

  const allowed = ecmReleaseAvailableRows().some(
    item => item.registration_id === registrationId
  );

  if (!allowed) return;

  if (checked) {
    ecmReleaseState.selected.add(registrationId);
  } else {
    ecmReleaseState.selected.delete(registrationId);
  }

  updateEcmReleaseControls();
}

function selectAllEcmRelease(checked) {
  if (!ecmReleaseCanSelect()) return;

  ecmReleaseState.selected.clear();

  if (checked) {
    for (const item of ecmReleaseAvailableRows()) {
      ecmReleaseState.selected.add(item.registration_id);
    }
  }

  updateEcmReleaseControls();
}

async function refreshEcmRelease(preserveMessage = false) {
  if (ecmReleaseState.releasing) return;

  const revision = ++ecmReleaseState.revision;
  const sessionId = ecmReleaseState.sessionId;
  const owner = ecmReleaseState.owner;

  ecmReleaseState.loading = true;
  ecmReleaseState.report = null;
  ecmReleaseState.selected.clear();

  if (!preserveMessage) setEcmReleaseMessage();

  renderEcmRelease();

  try {
    if (!sessionId || !ecmReleaseOwnerMatches()) {
      throw new Error('Administrator access required.');
    }

    const { data, error } = await sb.rpc(
      'admin_certificate_release_report',
      { p_session: sessionId }
    );

    if (!ecmReleaseIsCurrent(revision, sessionId, owner)) {
      return;
    }

    if (error) {
      throw new Error(
        'Unable to retrieve the completed session attendance report.'
      );
    }

    if (!data ||
        data.session_id !== sessionId ||
        !Array.isArray(data.attendees)) {
      throw new Error('Unexpected attendance report response.');
    }

    ecmReleaseState.report = data;

  } catch (error) {
    if (ecmReleaseIsCurrent(revision, sessionId, owner)) {
      setEcmReleaseMessage(
        error.message || 'Unable to retrieve attendance report.'
      );
    }
  } finally {
    if (revision === ecmReleaseState.revision) {
      ecmReleaseState.loading = false;

      if (ecmReleaseIsCurrent(revision, sessionId, owner)) {
        renderEcmRelease();
      }
    }
  }
}

async function submitEcmRelease() {
  if (!ecmReleaseCanSelect()) return;

  const sessionId = ecmReleaseState.sessionId;
  const owner = ecmReleaseState.owner;
  const revision = ecmReleaseState.revision;

  const registrations = ecmReleaseAvailableRows()
    .filter(item =>
      ecmReleaseState.selected.has(item.registration_id)
    )
    .map(item => item.registration_id);

  if (!registrations.length) {
    setEcmReleaseMessage('Select qualified attendees first.');
    return;
  }

  if (!window.confirm(
    `Release certificates for ${registrations.length} selected attendee(s)?\n\n` +
    'Certificates will become available for claiming only after the entire batch is successfully released.'
  )) {
    return;
  }

  ecmReleaseState.releasing = true;

  setEcmReleaseMessage();
  updateEcmTemplateControls();

  let successMessage = '';
  let failureMessage = '';

  try {
    const { data: auth, error: authError } =
      await sb.auth.getSession();

    if (authError ||
        auth?.session?.user?.id !== owner ||
        !ecmReleaseIsCurrent(revision, sessionId, owner)) {
      throw new Error('Administrator session changed. Sign in again.');
    }

    const { data, error } = await sb.functions.invoke(
      'certificate-release',
      {
        headers: {
          Authorization: `Bearer ${auth.session.access_token}`
        },
        body: {
          session_id: sessionId,
          registration_ids: registrations,
        },
      }
    );

    if (!ecmReleaseIsCurrent(revision, sessionId, owner)) {
      return;
    }

    if (error) {
      let message =
        'Release result could not be confirmed. Review the refreshed report before retrying.';

      try {
        const response = await error.context?.json();

        if (typeof response?.error === 'string') {
          message = response.error;
        }
      } catch {
        // Preserve the safe fallback message.
      }

      throw new Error(message);
    }

    if (!data ||
        data.success !== true ||
        data.session_id !== sessionId ||
        data.released_count !== registrations.length) {
      throw new Error(
        'Release result could not be confirmed. Review the refreshed report before retrying.'
      );
    }

    successMessage =
      `${data.released_count} certificate(s) successfully released and available for claiming.`;

  } catch (error) {
    failureMessage =
      error.message ||
      'Release could not be confirmed. Refresh the attendance report.';
  } finally {
    ecmReleaseState.releasing = false;

    if (ecmReleaseIsCurrent(revision, sessionId, owner)) {
      ecmReleaseState.selected.clear();
      ecmReleaseState.report = null;

      updateEcmTemplateControls();

      if (successMessage) {
        setEcmReleaseMessage(successMessage, 'success');
        showToast(successMessage, 'success', 5000);
      } else if (failureMessage) {
        setEcmReleaseMessage(failureMessage);
      }

      await refreshEcmRelease(true);

      if (successMessage && ecmReleaseOwnerMatches()) {
        try {
          await loadAdminData();
        } catch {
          showToast(
            'Certificates released. Refresh the dashboard to update its totals.',
            'info'
          );
        }
      }
    }
  }
}

// Manage E-Certificates: member claiming lifecycle.

function ecmClaimContextCurrent(context) {
  return !!context &&
    currentRole === 'member' &&
    isCurrentMemberPaymentContext(context);
}

function ecmClaimedCertificates() {
  if (currentRole !== 'member' || !loggedInUser?.uid) {
    return [];
  }

  return (md().certificates || []).filter(c =>
    c.status === 'ISSUED' &&
    !!c.released_at &&
    !!c.claimed_at &&
    c.verified === true
  );
}

function ecmClaimElement(name) {
  return document.getElementById(`ecm-claim-${name}`);
}

function ecmClaimRows() {
  if (!ecmClaimContextCurrent(ecmClaimState.context)) {
    return [];
  }

  return ecmClaimState.rows;
}

function setEcmClaimMessage(message = '', type = 'info') {
  ecmClaimState.message = message;
  ecmClaimState.messageType = type;
  renderEcmClaims();
}

function renderEcmClaims() {
  const list = ecmClaimElement('list');
  const message = ecmClaimElement('message');
  const refresh = ecmClaimElement('refresh');

  if (!list || !message || !refresh) return;

  list.replaceChildren();

  const current = ecmClaimContextCurrent(
    ecmClaimState.context
  );

  message.hidden = !current || !ecmClaimState.message;
  message.textContent = current
    ? ecmClaimState.message
    : '';

  message.style.background =
    ecmClaimState.messageType === 'success'
      ? 'var(--green-l)'
      : ecmClaimState.messageType === 'error'
        ? 'var(--red-l)'
        : 'var(--bg)';

  message.style.color =
    ecmClaimState.messageType === 'success'
      ? 'var(--green)'
      : ecmClaimState.messageType === 'error'
        ? 'var(--red-d)'
        : 'var(--t2)';

  const busy = current &&
    (ecmClaimState.loading || ecmClaimState.claiming);

  refresh.disabled = busy;

  if (!current || ecmClaimState.loading) {
    list.textContent = 'Loading available certificates...';
    return;
  }

  if (!ecmClaimState.ready) {
    list.textContent =
      'Certificate availability could not be retrieved. Please refresh.';
    return;
  }

  const rows = ecmClaimRows();

  if (!rows.length) {
    list.innerHTML = emptyState(
      '🏆',
      'No released certificates are currently available to claim.'
    );

    return;
  }

  for (const certificate of rows) {
    const card = document.createElement('div');

    card.style.cssText =
      'border:1px solid var(--border);' +
      'border-radius:var(--r2);padding:12px;' +
      'margin-bottom:9px;display:flex;gap:12px;' +
      'align-items:center;justify-content:space-between;' +
      'flex-wrap:wrap;';

    const details = document.createElement('div');
    details.style.flex = '1';

    const title = document.createElement('div');
    title.style.fontWeight = '700';
    title.style.fontSize = '13px';
    title.textContent = certificate.session_title;

    const date = document.createElement('div');
    date.style.cssText =
      'font-size:12px;color:var(--t3);margin-top:4px;';

    date.textContent =
      `Released ${fmtDate(certificate.released_at)}`;

    const status = document.createElement('div');
    status.className = 'badge bg-g';
    status.style.marginTop = '6px';
    status.textContent = 'Available to claim';

    details.append(title, date, status);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-green btn-sm';
    button.disabled = busy;

    button.textContent = ecmClaimState.claiming
      ? 'Processing...'
      : 'Claim E-Certificate';

    button.addEventListener('click', () => {
      void submitEcmClaim(certificate.certificate_id);
    });

    card.append(details, button);
    list.append(card);
  }
}

async function refreshEcmClaims(preserveMessage = false) {
  const context = captureMemberPaymentContext();

  if (!ecmClaimContextCurrent(context)) return;

  const previousCurrent = ecmClaimContextCurrent(
    ecmClaimState.context
  );

  if (previousCurrent && ecmClaimState.claiming) {
    return;
  }

  const revision = ++ecmClaimState.revision;

  ecmClaimState.context = context;
  ecmClaimState.rows = [];
  ecmClaimState.loading = true;
  ecmClaimState.claiming = false;
  ecmClaimState.ready = false;

  if (!preserveMessage || !previousCurrent) {
    ecmClaimState.message = '';
    ecmClaimState.messageType = 'info';
  }

  const isCurrent = () =>
    revision === ecmClaimState.revision &&
    ecmClaimContextCurrent(context);

  renderEcmClaims();

  try {
    if (!await verifyMemberPaymentContext(context) ||
        !isCurrent()) {
      return;
    }

    const result = await rpc(
      'member_claimable_certificates'
    );

    if (!isCurrent() ||
        !await verifyMemberPaymentContext(context) ||
        !isCurrent()) {
      return;
    }

    if (!Array.isArray(result) ||
        result.some(c =>
          !c ||
          typeof c.certificate_id !== 'string' ||
          typeof c.session_id !== 'string' ||
          typeof c.session_title !== 'string' ||
          !c.released_at
        )) {
      throw new Error('Unexpected certificate response.');
    }

    ecmClaimState.rows = result;
    ecmClaimState.ready = true;

  } catch (error) {
    if (!isCurrent()) return;

    ecmClaimState.rows = [];
    ecmClaimState.ready = false;
    ecmClaimState.message =
      'Unable to retrieve available certificates. Please refresh.';
    ecmClaimState.messageType = 'error';

  } finally {
    if (isCurrent()) {
      ecmClaimState.loading = false;
      renderEcmClaims();
      renderMemberAttendance();
    }
  }
}

function ecmMemberHistoryAction(history) {
  const claimed = ecmClaimedCertificates().find(c =>
    c.certificate_id === history.certificate_id
  );

  if (claimed) {
    return `<button class="btn btn-outline btn-sm"
      onclick="openMCert('${esc(claimed.certificate_id)}')">
      View Certificate
    </button>`;
  }

  if (!ecmClaimContextCurrent(ecmClaimState.context) ||
      !ecmClaimState.ready) {
    return '<span class="badge bg-gr">Certificate status unavailable</span>';
  }

  const claimable = ecmClaimRows().find(c =>
    c.certificate_id === history.certificate_id
  );

  if (claimable) {
    return `<button class="btn btn-outline btn-sm"
      onclick="mShowPage('certificates')">
      Certificate available
    </button>`;
  }

  if (history.certificate_id) {
    return '<span class="badge bg-y" title="Certificate locked. Complete required session criteria first.">Certificate unavailable</span>';
  }

  return '<span class="badge bg-y">Awaiting certificate release</span>';
}

async function submitEcmClaim(certificateId) {
  const context = ecmClaimState.context;

  if (!ecmClaimContextCurrent(context) ||
      !ecmClaimState.ready ||
      ecmClaimState.loading ||
      ecmClaimState.claiming) {
    return;
  }

  const selected = ecmClaimRows().find(c =>
    c.certificate_id === certificateId
  );

  if (!selected) {
    setEcmClaimMessage(
      'Certificate locked. Complete required session criteria first.',
      'error'
    );
    return;
  }

  const revision = ++ecmClaimState.revision;

  const isCurrent = () =>
    revision === ecmClaimState.revision &&
    ecmClaimContextCurrent(context);

  ecmClaimState.claiming = true;
  ecmClaimState.message = '';

  renderEcmClaims();
  renderMemberAttendance();

  let confirmed = false;
  let resultMessage = '';
  let resultType = 'error';

  try {
    if (!await verifyMemberPaymentContext(context) ||
        !isCurrent()) {
      return;
    }

    const result = await rpc(
      'member_claim_certificate',
      { p_certificate: certificateId }
    );

    if (!isCurrent() ||
        !await verifyMemberPaymentContext(context) ||
        !isCurrent()) {
      return;
    }

    if (!result ||
        result.certificate_id !== certificateId ||
        result.verified !== true ||
        !result.claimed_at) {
      throw new Error(
        'Claim result could not be confirmed. Refresh your certificates.'
      );
    }

    confirmed = true;
    resultType = 'success';

    resultMessage = result.already_claimed === true
      ? 'This certificate has already been claimed.'
      : 'E-Certificate successfully claimed. It is now in My Claimed Certificates.';

    ecmClaimState.rows = ecmClaimState.rows.filter(c =>
      c.certificate_id !== certificateId
    );

    showToast(resultMessage, 'success', 5000);

    await loadMemberData();

    if (!isCurrent()) return;

    const claimed = ecmClaimedCertificates().find(c =>
      c.certificate_id === certificateId
    );

    if (claimed) {
      renderMemberCerts();
    } else {
      resultMessage =
        'Your claim was recorded. Refresh the dashboard to view your certificate.';

      showToast(resultMessage, 'info', 5000);
    }

  } catch (error) {
    if (!isCurrent()) return;

    const locked =
      error?.message ===
        'Certificate locked. Complete required session criteria first.' ||
      error?.message === 'Certificate not available.';

    resultMessage = locked
      ? 'Certificate locked. Complete required session criteria first.'
      : 'Unable to confirm your claim. Refresh your certificates before trying again.';

    if (confirmed) {
      resultType = 'info';
      resultMessage =
        'Your claim was recorded. Refresh the dashboard to view your certificate.';
    }

    showToast(
      resultMessage,
      confirmed ? 'info' : 'error',
      5000
    );

  } finally {
    if (isCurrent()) {
      ecmClaimState.claiming = false;

      setEcmClaimMessage(resultMessage, resultType);

      await refreshEcmClaims(true);
    }
  }
}


// Manage E-Certificates: invalidate details when overlay closes.
const ecmCertificateOverlay =
  document.getElementById('m-cert-detail');

if (ecmCertificateOverlay) {
  const ecmOverlayObserver = new MutationObserver(() => {
    if (
      !ecmCertificateOverlay.classList.contains('open') &&
      (
        ecmDetailsState.context ||
        openCertificate
      )
    ) {
      closeEcmCertificate();
    }
  });

  ecmOverlayObserver.observe(
    ecmCertificateOverlay,
    {
      attributes: true,
      attributeFilter: ['class'],
    }
  );
}