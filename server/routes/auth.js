const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const { v4: uuidv4 } = require('uuid');
const { passport, requireAuth } = require('../middleware/auth');
const db = require('../db');
const authHooks = require('../hooks/auth');
const { loginWithFreshSession, destroySessionsForUser } = require('../utils/sessionRegistry');
const mailer = require('../utils/mailer');
const passwordReset = require('../utils/passwordReset');
const telemetry = require('../utils/telemetry');

const router = express.Router();

// Brute-force protection on the credential surface. Keyed on the caller IP
// (Express's `trust proxy 1` in production makes `req.ip` use X-Forwarded-For
// from the reverse proxy). `skipSuccessfulRequests` means a successful login
// resets nothing but ALSO doesn't count toward the limit — so a user who
// typos a few times then gets it right isn't penalised by the prior misses.
// Numbers: bcrypt at cost 10 is ~80ms/hash, so 10 attempts/15min already
// caps an online attacker far below what an offline attack would manage;
// the visible 429 also surfaces a brute-force burst to the admin via logs.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Too many login attempts. Try again in a few minutes.' },
});

// Tighter limit on /register — it's an enumeration vector (the 409 leaks
// whether an email exists in the DB) AND a mass-account-creation vector
// (especially in cloud mode where every register provisions an org). 5/h/IP
// is generous for a legitimate signup flow (the user only does it once)
// while killing bot-driven account farming.
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many registration attempts. Try again later.' },
});

// Length is the only rule that matters — composition requirements push people
// towards "Password1!" and nothing else. Applies to new passwords only, so
// nobody with an existing shorter one is locked out.
const MIN_PASSWORD_LENGTH = 12;
function validatePassword(password) {
  if (typeof password !== 'string') return 'Password must be text';
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  }
  if (password.length > 200) return 'Password is too long (max 200 characters)';
  return null;
}

router.post('/register', registerLimiter, async (req, res) => {
  const { password, displayName } = req.body;
  // Store one canonical form. RLS patterns, workspace shares and the SSO
  // lookup all compare emails case-insensitively, so letting "Bob@x.io" and
  // "bob@x.io" be two accounts would give the second one the first one's
  // row-level grants.
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }
  const passwordError = validatePassword(password);
  if (passwordError) return res.status(400).json({ error: passwordError });

  const existing = db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE').get(email);
  if (existing) {
    return res.status(409).json({ error: 'Email already registered' });
  }

  const id = uuidv4();
  const passwordHash = bcrypt.hashSync(password, 10);
  const name = displayName || email.split('@')[0];
  // First user becomes admin
  const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get();
  const role = userCount.c === 0 ? 'admin' : 'viewer';

  db.prepare('INSERT INTO users (id, email, password_hash, display_name, role) VALUES (?, ?, ?, ?, ?)').run(
    id, email, passwordHash, name, role
  );

  const user = { id, email, display_name: name, role };

  // The first admin may tick "email me security alerts and new releases" on this
  // form. Sent in the background: a server without internet still signs up.
  if (userCount.c === 0 && req.body.updates === true) {
    telemetry.subscribe(email).catch(() => { /* never block the first sign-up */ });
  }

  // Post-register hooks (cloud edition uses these to provision a personal
  // organization, send a verification email, and consume pending invitations).
  // Errors are caught inside the registry — never break the signup response.
  await authHooks.runPostRegister({ user, req });

  // In cloud mode email verification is required before login. We DON'T
  // auto-log-in here — the frontend shows a "Check your email" screen and
  // the user comes back through /login once they've clicked the link.
  if (process.env.OPENREPORT_CLOUD === '1') {
    return res.status(201).json({
      user,
      verificationRequired: true,
      message: 'Account created. Check your email to verify your address before signing in.',
    });
  }

  loginWithFreshSession(req, user, (err) => {
    if (err) return res.status(500).json({ error: 'Login failed after registration' });
    res.status(201).json({ user });
  });
});

router.post('/login', loginLimiter, (req, res, next) => {
  passport.authenticate('local', (err, user, info) => {
    if (err) return next(err);
    if (!user) {
      // Surface the structured info from the strategy when present so the
      // frontend can branch on `code` (e.g. EMAIL_UNVERIFIED → resend button).
      const body = { error: info?.message || 'Invalid email or password' };
      if (info?.code) body.code = info.code;
      if (info?.email) body.email = info.email;
      return res.status(401).json(body);
    }

    // Rotate the session id first: a cookie planted before the login must not
    // survive it as an authenticated session (fixation).
    loginWithFreshSession(req, user, (err) => {
      if (err) return next(err);
      // Stamp the last-seen timestamp so the platform supervisor can spot
      // inactive accounts. Cheap UPDATE, no impact on the response.
      try { db.prepare("UPDATE users SET last_seen_at = datetime('now') WHERE id = ?").run(user.id); } catch { /* ignore */ }
      res.json({ user });
    });
  })(req, res, next);
});

router.post('/logout', (req, res) => {
  req.logout((err) => {
    if (err) return res.status(500).json({ error: 'Logout failed' });
    // req.logout only drops passport's key from the session — the sid and its
    // stored row survive, so the cookie a user just "logged out" stays usable.
    // Destroy the session and retire the cookie with it.
    if (req.session && typeof req.session.destroy === 'function') {
      return req.session.destroy(() => {
        res.clearCookie('connect.sid');
        res.json({ message: 'Logged out' });
      });
    }
    return res.json({ message: 'Logged out' });
  });
});

// "Forgot password". By mail only when the instance can send one AND knows its
// public address; otherwise the login page says to ask an administrator
// (Admin › Users › Reset password), with the support address when one is set.
const forgotLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Try again in a few minutes.' },
});
const resetByMail = () => mailer.isConfigured() && Boolean(mailer.publicUrl());

router.get('/password-reset', (req, res) => {
  const { getSupportEmail } = require('../utils/settingsHelper');
  res.json({ byEmail: resetByMail(), supportEmail: getSupportEmail() });
});

router.post('/forgot-password', forgotLimiter, (req, res) => {
  if (!resetByMail()) return res.status(404).json({ error: 'Password reset by email is not set up on this server' });
  const email = typeof req.body.email === 'string' ? req.body.email.trim() : '';
  if (!email) return res.status(400).json({ error: 'Email is required' });
  // Same answer, same timing, whether the account exists or not: the mail
  // goes out after the response, so this is no way to list who has an account.
  res.json({ message: 'If an account exists for this address, a reset link is on its way.' });
  const user = db.prepare('SELECT id, email FROM users WHERE email = ? COLLATE NOCASE').get(email);
  if (!user) return;
  const token = passwordReset.issue(user.id);
  if (!token) return;
  const link = `${mailer.publicUrl()}/reset-password?token=${encodeURIComponent(token)}`;
  mailer.sendMail({
    to: user.email,
    subject: 'Reset your Open Report password',
    text: `Someone asked to reset the password of your Open Report account.\n\nSet a new password: ${link}\n\nThe link works once, for ${passwordReset.TTL_MINUTES} minutes. If it wasn't you, ignore this email: your password stays as it is.`,
    html: `<p>Someone asked to reset the password of your Open Report account.</p><p><a href="${link}">Set a new password</a></p><p style="color:#666">The link works once, for ${passwordReset.TTL_MINUTES} minutes. If it wasn't you, ignore this email: your password stays as it is.</p>`,
  }).catch((err) => console.error(`[auth] reset mail failed: ${err.message}`));
});

router.post('/reset-password', forgotLimiter, (req, res) => {
  const { token, password } = req.body || {};
  const passwordError = validatePassword(password);
  if (passwordError) return res.status(400).json({ error: passwordError });
  const userId = passwordReset.consume(token);
  if (!userId) return res.status(400).json({ error: 'This link is invalid or has expired. Ask for a new one.' });
  // Opening the mailed link proves the address too (cloud signs-in only verified ones).
  db.prepare('UPDATE users SET password_hash = ?, email_verified = 1 WHERE id = ?').run(bcrypt.hashSync(password, 10), userId);
  // Whoever made the reset necessary may hold a live cookie; it goes with the old password.
  destroySessionsForUser(userId);
  res.json({ message: 'Password changed' });
});

// Build or Chat (client components/AppShell/ModeSwitch): the face of the app
// this account opens on, kept here so it follows the user from one browser
// to the next.
const UI_MODES = ['build', 'chat'];
router.put('/me/ui-mode', requireAuth, (req, res) => {
  const mode = req.body && req.body.mode;
  if (!UI_MODES.includes(mode)) return res.status(400).json({ error: `Mode must be one of: ${UI_MODES.join(', ')}` });
  db.prepare('UPDATE users SET ui_mode = ? WHERE id = ?').run(mode, req.user.id);
  res.json({ ui_mode: mode });
});

// The colors of Let's Talk for this account (utils/ai/talkTheme.js), set by
// the card the assistant hands over when asked for other colors; null goes
// back to Open Report's.
router.put('/me/talk-theme', requireAuth, (req, res) => {
  const { cleanTalkTheme } = require('../utils/ai/talkTheme');
  const sent = req.body && req.body.theme;
  const theme = sent === null ? null : cleanTalkTheme(sent);
  if (sent !== null && !theme) return res.status(400).json({ error: 'A theme is { base: "#rrggbb", harmony }, or null' });
  db.prepare('UPDATE users SET talk_theme = ? WHERE id = ?').run(theme ? JSON.stringify(theme) : null, req.user.id);
  res.json({ talk_theme: theme });
});

router.get('/me', requireAuth, (req, res) => {
  // `instance` = non-sensitive instance-wide policy the client UI adapts to
  // (e.g. hiding the "Share public link" action). Enforcement stays server-side.
  const { getPublicSharingPolicy, isApiEnabled, canUseApi } = require('../utils/settingsHelper');
  res.json({
    // The Let's Talk colors as an object, never the stored text.
    user: { ...req.user, talk_theme: require('../utils/ai/talkTheme').cleanTalkTheme(req.user.talk_theme) },
    instance: {
      publicSharingPolicy: getPublicSharingPolicy(),
      // Drives whether the account menu shows an API tokens entry at all —
      // no point offering a door this account cannot open.
      apiEnabled: isApiEnabled(),
      apiAllowed: canUseApi(req.user),
    },
  });
});

// Autocomplete for user discovery (RLS assignment, workspace invites). To keep
// it from being a bulk email-enumeration endpoint, a *partial* query only matches
// users the caller already shares a workspace with; a *full email* query does an
// exact lookup (so you can still invite someone new by typing their exact
// address — which isn't enumeration). Rate-limited on top.
const userSearchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many searches. Try again in a few minutes.' },
});

// "Looks like a complete email" — cheap structural check (no backtracking-prone
// regex): exactly one '@' not at the edges, with a '.' somewhere after it.
const isFullEmail = (s) => {
  const at = s.indexOf('@');
  return at > 0 && at === s.lastIndexOf('@') && at < s.length - 1 && s.indexOf('.', at + 1) > at + 1;
};

// Workspaces the caller belongs to (owns or is a member of).
const MY_WORKSPACES = `
  SELECT id FROM workspaces WHERE owner_id = @me
  UNION
  SELECT workspace_id FROM workspace_members WHERE user_id = @me
`;

router.get('/users/search', requireAuth, userSearchLimiter, (req, res) => {
  const q = (req.query.q || '').trim();
  if (q.length < 3) return res.json({ users: [] });

  // Group suggestions ride along for the RLS dialog, under the same rule as
  // users: a non-admin only sees groups that touch their collaboration circle
  // (a group they belong to, or one with a member they share a workspace with).
  // The table is instance-global, so without this filter a cloud tenant could
  // enumerate every other tenant's group names and sizes — names are sometimes
  // telling («Direction-ClientX»). Instance admins keep full sight: they manage
  // the groups themselves in /admin, hiding them here would only break the
  // RLS-authoring flow.
  const matchGroups = (needle) => db.prepare(`
    SELECT g.id, g.name, COUNT(gm.user_id) AS member_count
    FROM groups g LEFT JOIN group_members gm ON gm.group_id = g.id
    WHERE g.name LIKE @like
      AND (@isAdmin = 1 OR EXISTS (
        SELECT 1 FROM group_members gm2
        WHERE gm2.group_id = g.id
          AND (gm2.user_id = @me
            OR gm2.user_id IN (SELECT user_id FROM workspace_members WHERE workspace_id IN (${MY_WORKSPACES}))
            OR gm2.user_id IN (SELECT owner_id FROM workspaces WHERE id IN (${MY_WORKSPACES})))
      ))
    GROUP BY g.id ORDER BY g.name LIMIT 5
  `).all({ like: `%${needle}%`, me: req.user.id, isAdmin: req.user.role === 'admin' ? 1 : 0 });

  // Full email → exact lookup, allowed even for someone you don't share a
  // workspace with (that's the "invite a new collaborator" path).
  if (isFullEmail(q)) {
    const user = db.prepare('SELECT id, email, display_name FROM users WHERE email = ? COLLATE NOCASE').get(q);
    return res.json({ users: user ? [user] : [], groups: [] });
  }

  // Partial query → only users who share a workspace with the caller.
  const users = db.prepare(`
    SELECT DISTINCT u.id, u.email, u.display_name
    FROM users u
    WHERE (u.email LIKE @like OR u.display_name LIKE @like)
      AND (
        u.id IN (SELECT user_id FROM workspace_members WHERE workspace_id IN (${MY_WORKSPACES}))
        OR u.id IN (SELECT owner_id FROM workspaces WHERE id IN (${MY_WORKSPACES}))
      )
    LIMIT 10
  `).all({ me: req.user.id, like: `%${q}%` });
  res.json({ users, groups: matchGroups(q.replace(/^group:/i, '')) });
});

// ─── OIDC single sign-on ────────────────────────────────────
// Whole flow lives in utils/oidc (env-driven, PKCE); these routes only wire
// it to the session + passport login. All three are no-ops until the OIDC_*
// env vars are set, so OSS deploys without an IdP see no behaviour change.
const oidc = require('../utils/oidc');

// Public: the login page probes this to decide whether to show the SSO button.
// Public: whether the next account will be the first one (and the admin), so the
// sign-up form can offer security alerts to that admin only. Never on our hosted
// editions, where nobody becomes the instance's admin by signing up.
router.get('/first-account', (req, res) => {
  if (telemetry.forcedOff() === 'hosted') return res.json({ firstAccount: false });
  const { c } = db.prepare('SELECT COUNT(*) AS c FROM users').get();
  res.json({ firstAccount: c === 0 });
});

router.get('/oidc/config', (req, res) => {
  res.json({ enabled: oidc.isEnabled(), label: oidc.buttonLabel() });
});

router.get('/oidc/login', async (req, res) => {
  if (!oidc.isEnabled()) return res.status(404).json({ error: 'SSO is not configured' });
  try {
    res.redirect(await oidc.buildAuthUrl(req.session));
  } catch (err) {
    res.status(502).json({ error: `SSO provider unreachable: ${err.message}` });
  }
});

router.get('/oidc/callback', async (req, res) => {
  if (!oidc.isEnabled()) return res.status(404).json({ error: 'SSO is not configured' });
  try {
    const { user, created } = await oidc.completeLogin(req, db);
    // A FIRST SSO login is a signup, and must be provisioned like one. The
    // cloud edition hangs a personal organization, the cloud role and any
    // pending invitations off this hook; without it an SSO arrival lands with
    // no organization at all and every tenant route answers "pick one first".
    // `emailVerified` tells the hook the IdP already proved the address, so it
    // skips the verification mail and grants invitations straight away.
    if (created) await authHooks.runPostRegister({ user, req, emailVerified: true });
    loginWithFreshSession(req, user, (err) => {
      if (err) return res.redirect('/login?sso_error=' + encodeURIComponent('Session could not be established'));
      res.redirect('/');
    });
  } catch (err) {
    // Message goes back to the login page banner — our own texts plus
    // openid-client's terse protocol errors, truncated either way.
    res.redirect('/login?sso_error=' + encodeURIComponent(String(err.message || 'SSO failed').slice(0, 140)));
  }
});

module.exports = router;
// Shared with the admin routes so both password entry points enforce one rule.
module.exports.validatePassword = validatePassword;
