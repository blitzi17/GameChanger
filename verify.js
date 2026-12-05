'use strict';

// This page uses only the browser-safe public API key.
// It does not access or persist a member authentication session.

const VERIFY_API_URL = "https://xszowbctpuqbszagzdwa.supabase.co";
const VERIFY_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inhzem93YmN0cHVxYnN6YWd6ZHdhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk5NTcyOTMsImV4cCI6MjEwNTUzMzI5M30.oeNCiiRMqnyDWzrwoE5AJldK_83UiqU728aLUk_xdrQ";

const CODE_PATTERN = /^GC-[0-9A-F]{32}$/;

const elements = {
  status: document.getElementById('verification-status'),
  heading: document.getElementById('verification-heading'),
  message: document.getElementById('verification-message'),
  symbol: document.getElementById('verification-symbol'),
  details: document.getElementById('verification-details'),
  member: document.getElementById('verification-member'),
  session: document.getElementById('verification-session'),
  date: document.getElementById('verification-date'),
  code: document.getElementById('verification-code'),
  retry: document.getElementById('verification-retry'),
};

let verificationGeneration = 0;

function clearDetails() {
  elements.details.hidden = true;

  for (const key of ['member', 'session', 'date', 'code']) {
    elements[key].textContent = '';
  }
}

function showVerificationState(
  state,
  heading,
  message,
  symbol,
  retry = false
) {
  elements.status.dataset.state = state;
  elements.heading.textContent = heading;
  elements.message.textContent = message;
  elements.symbol.textContent = symbol;
  elements.retry.hidden = !retry;

  if (state !== 'verified') {
    clearDetails();
  }
}

function getVerificationCode() {
  const params = new URLSearchParams(window.location.search);
  const codes = params.getAll('code');

  if (codes.length !== 1 || codes[0].length > 64) {
    return null;
  }

  const code = codes[0].trim().toUpperCase();

  return CODE_PATTERN.test(code) ? code : null;
}

function validPublicDetails(data, code) {
  if (!data || typeof data !== 'object') {
    return false;
  }

  const keys = Object.keys(data).sort().join(',');

  return keys ===
    'issue_date,member_name,session_title,verification_code,verified' &&
    data.verified === true &&
    data.verification_code === code &&
    typeof data.member_name === 'string' &&
    data.member_name.trim().length > 0 &&
    typeof data.session_title === 'string' &&
    data.session_title.trim().length > 0 &&
    typeof data.issue_date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(data.issue_date);
}

async function verifyCertificate() {
  const generation = ++verificationGeneration;

  clearDetails();

  const code = getVerificationCode();

  if (!code) {
    showVerificationState(
      'invalid',
      'Invalid verification link',
      'The certificate verification link is missing or invalid.',
      '!'
    );

    return;
  }

  showVerificationState(
    'loading',
    'Verifying certificate',
    'Checking the issued certificate record.',
    '...'
  );

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    15000
  );

  try {
    const response = await fetch(
      `${VERIFY_API_URL}/rest/v1/rpc/verify_ecertificate`,
      {
        method: 'POST',
        headers: {
          apikey: VERIFY_ANON_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_code: code }),
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      }
    );

    if (generation !== verificationGeneration) return;

    if (!response.ok) {
      throw new Error('Verification service unavailable.');
    }

    const data = await response.json();

    if (generation !== verificationGeneration) return;

    if (
      data &&
      data.verified === false &&
      Object.keys(data).length === 1
    ) {
      showVerificationState(
        'invalid',
        'Certificate not verified',
        'No available certificate matches this verification code.',
        '!'
      );

      return;
    }

    if (!validPublicDetails(data, code)) {
      throw new Error('Unexpected verification response.');
    }

    const date = new Date(`${data.issue_date}T00:00:00Z`);

    if (
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== data.issue_date
    ) {
      throw new Error('Invalid certificate issue date.');
    }

    const formattedDate = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(date);

    // Render database text safely, without inserting HTML.

    elements.member.textContent = data.member_name;
    elements.session.textContent = data.session_title;
    elements.date.textContent = formattedDate;
    elements.code.textContent = data.verification_code;

    showVerificationState(
      'verified',
      'Verified Certificate',
      'This certificate matches an issued and claimed certificate record in GameChanger.',
      '\u2713'
    );

    elements.details.hidden = false;

  } catch {
    if (generation !== verificationGeneration) return;

    showVerificationState(
      'error',
      'Verification unavailable',
      'Unable to verify this certificate right now. Please try again.',
      '!',
      true
    );

  } finally {
    clearTimeout(timeout);
  }
}

elements.retry.addEventListener('click', verifyCertificate);

void verifyCertificate();