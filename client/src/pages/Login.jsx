import { useState, useEffect } from 'react';
import api from '../utils/api';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';

const _hs0 = { marginBottom: 4 };
const updatesRow = { display: 'flex', alignItems: 'flex-start', gap: 8, margin: '-4px 0 14px', fontSize: 12, lineHeight: 1.45, color: 'var(--text-muted)', textAlign: 'left', cursor: 'pointer' };
const updatesBox = { marginTop: 2, accentColor: 'var(--accent-primary)' };
const _hs1 = { height: 36 };
const _hs2 = { color: 'var(--text-primary)', marginBottom: 8, fontSize: 16, fontWeight: 600 };
const _hs3 = { color: 'var(--text-muted)', marginBottom: 20, fontSize: 14, lineHeight: 1.5 };
const _hs4 = { color: 'var(--text-primary)' };
const _hs5 = { fontSize: 12, color: 'var(--text-muted)', marginTop: 12, lineHeight: 1.5 };
const _hs6 = { textAlign: 'center', marginTop: 16, fontSize: 13 };
const _hs7 = { color: 'var(--accent-primary)', border: '1px solid transparent', background: 'transparent', cursor: 'pointer', fontWeight: 500, padding: '4px 8px', borderRadius: 4 };
const _hs8 = { marginBottom: 4 };
const _hs9 = { height: 36 };
const _hs10 = { color: 'var(--text-muted)', marginBottom: 24, fontSize: 14 };
const _hs11 = { background: '#fef2f2', color: 'var(--state-danger)', padding: '8px 12px', borderRadius: 6, fontSize: 13, marginBottom: 16 };
const _hs12 = { textAlign: 'center', marginTop: 16, fontSize: 13, color: 'var(--text-muted)' };
const _hs13 = { color: 'var(--accent-primary)', border: '1px solid transparent', background: 'transparent', cursor: 'pointer', fontWeight: 500, padding: '4px 8px', borderRadius: 4 };

export default function Login() {
  const { login, register } = useAuth();
  const { resolved: themeResolved } = useTheme();
  const logoSrc = themeResolved === 'dark' ? '/logo-dark.png' : '/logo.png';
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  // Only the instance's first account (its admin) is offered security alerts and
  // release news; the box starts unticked — nothing leaves without that tick.
  const [firstAccount, setFirstAccount] = useState(false);
  const [updates, setUpdates] = useState(false);
  // Seed from ?sso_error=<message> (the OIDC callback bounces failures back
  // here) — read at init so the effect below never has to setState.
  const [error, setError] = useState(() => {
    const ssoError = new URLSearchParams(window.location.search).get('sso_error');
    if (!ssoError) return '';
    return ssoError === '1' ? 'SSO sign-in failed' : ssoError;
  });
  // Email-verification flow state (cloud only):
  //   pendingEmail = the email that needs to confirm — set after register,
  //                  or after a login attempt that returned EMAIL_UNVERIFIED.
  //   resendStatus = 'idle' | 'sending' | 'sent' | 'error'
  const [pendingEmail, setPendingEmail] = useState(null);
  const [resendStatus, setResendStatus] = useState('idle');
  // SSO: { enabled, label } from the server (env-driven). Button renders only
  // when the deploy actually configured an IdP.
  const [sso, setSso] = useState(null);

  useEffect(() => {
    api.get('/auth/oidc/config')
      .then((res) => setSso(res.data))
      .catch(() => { /* endpoint missing on older servers — no button */ });
    api.get('/auth/first-account')
      .then((res) => setFirstAccount(!!res.data?.firstAccount))
      .catch(() => { /* older server or locked demo: no offer */ });
    // Drop a consumed ?sso_error from the URL so a reload doesn't re-show it.
    if (window.location.search.includes('sso_error')) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      if (isRegister) {
        const result = await register(email, password, displayName, firstAccount && updates);
        if (result && result.verificationRequired) {
          setPendingEmail(email);
        }
      } else {
        await login(email, password);
      }
    } catch (err) {
      const data = err.response?.data;
      if (data?.code === 'EMAIL_UNVERIFIED') {
        setPendingEmail(data.email || email);
        setError('');
      } else {
        setError(data?.error || 'An error occurred');
      }
    }
  };

  const handleResend = async () => {
    if (!pendingEmail) return;
    setResendStatus('sending');
    try {
      await api.post('/auth/resend-verification', { email: pendingEmail });
      setResendStatus('sent');
    } catch {
      setResendStatus('error');
    }
  };

  const resetFlow = () => {
    setPendingEmail(null);
    setResendStatus('idle');
    setError('');
  };

  // Forgot password: null = sign-in form; { byEmail, supportEmail, status } otherwise.
  const [forgot, setForgot] = useState(null);
  const openForgot = async () => {
    setError('');
    setForgot({ status: 'loading' });
    try {
      const { data } = await api.get('/auth/password-reset');
      setForgot({ ...data, status: 'idle' });
    } catch {
      setForgot({ byEmail: false, status: 'idle' });
    }
  };
  const sendReset = async (e) => {
    e.preventDefault();
    setForgot((f) => ({ ...f, status: 'sending', error: '' }));
    try {
      await api.post('/auth/forgot-password', { email });
      setForgot((f) => ({ ...f, status: 'sent' }));
    } catch (err) {
      setForgot((f) => ({ ...f, status: 'idle', error: err.response?.data?.error || 'Something went wrong' }));
    }
  };

  if (forgot) {
    return (
      <div style={containerStyle}>
        <div style={cardStyle}>
          <div style={_hs0}>
            <img src={logoSrc} alt="Open Report" style={_hs1} />
          </div>
          <p style={_hs2}>Reset your password</p>
          {forgot.status === 'loading' ? null : !forgot.byEmail ? (
            <p style={_hs3}>
              Ask your administrator to set a new password for you
              {forgot.supportEmail
                ? <> (<a href={`mailto:${forgot.supportEmail}`} style={linkStyle}>{forgot.supportEmail}</a>).</>
                : '.'}
            </p>
          ) : forgot.status === 'sent' ? (
            <p style={_hs3}>
              If an account exists for <strong style={_hs4}>{email.trim()}</strong>, we sent it a link to set a new password.
              The link works once, for one hour. Check your spam folder if nothing arrives.
            </p>
          ) : (
            <form onSubmit={sendReset}>
              <p style={_hs3}>Enter the email of your account and we'll send you a link to set a new password.</p>
              {forgot.error && <div style={_hs11}>{forgot.error}</div>}
              <input
                type="email"
                placeholder="Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoFocus
                {...emailInputProps}
                style={inputStyle}
              />
              <button type="submit" className="btn-hover btn-hover-primary" disabled={forgot.status === 'sending'} style={buttonStyle}>
                {forgot.status === 'sending' ? 'Sending…' : 'Send the link'}
              </button>
            </form>
          )}
          <div style={_hs6}>
            <button className="btn-hover btn-hover-accent" onClick={() => setForgot(null)} style={_hs7}>
              ← Back to sign in
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Verification-pending screen — shown after register or after a login
  // attempt that hit EMAIL_UNVERIFIED.
  if (pendingEmail) {
    return (
      <div style={containerStyle}>
        <div style={cardStyle}>
          <div style={_hs0}>
            <img src={logoSrc} alt="Open Report" style={_hs1} />
          </div>
          <p style={_hs2}>Check your email</p>
          <p style={_hs3}>
            We sent a verification link to <strong style={_hs4}>{pendingEmail}</strong>.
            Click the link to confirm your address, then sign in.
          </p>
          <button className="btn-hover btn-hover-primary" onClick={handleResend} disabled={resendStatus === 'sending' || resendStatus === 'sent'} style={{ ...buttonStyle, opacity: resendStatus === 'sent' ? 0.6 : 1 }}>
            {resendStatus === 'sending' ? 'Sending…' :
              resendStatus === 'sent' ? 'Email sent — check your inbox' :
              resendStatus === 'error' ? 'Retry — something went wrong' :
              'Resend verification email'}
          </button>
          <p style={_hs5}>
            Didn't receive anything? Check your spam folder. The resend button is rate-limited to once per minute.
          </p>
          <div style={_hs6}>
            <button className="btn-hover btn-hover-accent" onClick={resetFlow} style={_hs7}>
              ← Back to sign in
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={containerStyle}>
      <div style={cardStyle}>
        <div style={_hs8}>
          <img src={logoSrc} alt="Open Report" style={_hs9} />
        </div>
        <p style={_hs10}>
          {isRegister ? 'Create your account' : 'Sign in to your account'}
        </p>

        {error && (
          <div style={_hs11}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {isRegister && (
            <input
              type="text"
              placeholder="Display name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              style={inputStyle}
            />
          )}
          <input
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            {...emailInputProps}
            style={inputStyle}
          />
          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete={isRegister ? 'new-password' : 'current-password'}
            style={inputStyle}
          />
          {isRegister && firstAccount && (
            <label style={updatesRow}>
              <input type="checkbox" checked={updates} onChange={(e) => setUpdates(e.target.checked)} style={updatesBox} />
              <span>Email me about security fixes and new releases of Open Report (a few emails a year, optional).</span>
            </label>
          )}
          {!isRegister && (
            <div style={forgotRowStyle}>
              <button type="button" className="btn-hover btn-hover-accent" onClick={openForgot} style={_hs7}>
                Forgot password?
              </button>
            </div>
          )}
          <button type="submit" className="btn-hover btn-hover-primary" style={buttonStyle}>
            {isRegister ? 'Register' : 'Sign in'}
          </button>
        </form>

        {sso?.enabled && !isRegister && (
          <>
            <div style={ssoDividerStyle}>
              <span style={ssoDividerLine} />
              <span style={ssoDividerText}>or</span>
              <span style={ssoDividerLine} />
            </div>
            <button
              type="button"
              className="btn-hover"
              onClick={() => { window.location.href = '/api/auth/oidc/login'; }}
              style={ssoButtonStyle}
            >
              {sso.label}
            </button>
          </>
        )}

        <div style={_hs12}>
          {isRegister ? 'Already have an account?' : "Don't have an account?"}{' '}
          <button
            className="btn-hover btn-hover-accent"
            onClick={() => { setIsRegister(!isRegister); setError(''); }}
            style={_hs13}
          >
            {isRegister ? 'Sign in' : 'Register'}
          </button>
        </div>
      </div>
    </div>
  );
}

// Phones capitalise the first letter of a field by default.
const emailInputProps = { autoComplete: 'email', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false };
const forgotRowStyle = { display: 'flex', justifyContent: 'flex-end', marginTop: -6, marginBottom: 10, fontSize: 12 };
const linkStyle = { color: 'var(--accent-primary)' };

const ssoDividerStyle ={ display: 'flex', alignItems: 'center', gap: 10, margin: '16px 0 12px' };
const ssoDividerLine = { flex: 1, height: 1, background: 'var(--border-default)' };
const ssoDividerText = { fontSize: 11, color: 'var(--text-disabled)', textTransform: 'uppercase', letterSpacing: '0.08em' };
const ssoButtonStyle = {
  width: '100%', padding: '10px 12px', fontSize: 14, fontWeight: 600,
  background: 'var(--bg-panel)', color: 'var(--text-primary)',
  border: '1px solid var(--border-default)', borderRadius: 6, cursor: 'pointer',
};

const containerStyle = {
  minHeight: 'var(--app-h)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: 'var(--bg-app)',
};

const cardStyle = {
  backgroundColor: 'var(--bg-panel)',
  padding: 40,
  borderRadius: 12,
  boxShadow: '0 4px 6px rgba(0,0,0,0.07)',
  width: 380,
};

const inputStyle = {
  width: '100%',
  padding: '10px 12px',
  border: '1px solid var(--border-default)',
  borderRadius: 6,
  fontSize: 14,
  marginBottom: 12,
  outline: 'none',
  boxSizing: 'border-box',
};

const buttonStyle = {
  width: '100%',
  padding: '10px 0',
  backgroundColor: 'var(--accent-primary)',
  color: '#fff',
  border: 'none',
  borderRadius: 6,
  fontSize: 14,
  fontWeight: 600,
  cursor: 'pointer',
};
