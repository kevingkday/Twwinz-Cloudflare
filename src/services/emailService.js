/**
 * SendGrid Transactional Email Service for Twwinz
 *
 * Handles:
 * - Account email verification (6-digit code + 1-click verification link)
 * - Creator onboarding welcome emails (Hosted Twin URL + Dashboard URL)
 * - Automatic verified-sender resolution when SENDGRID_FROM_EMAIL is not explicitly set
 */

const SENDGRID_MAIL_SEND_URL = 'https://api.sendgrid.com/v3/mail/send';
const SENDGRID_VERIFIED_SENDERS_URL = 'https://api.sendgrid.com/v3/verified_senders';
const SENDGRID_DOMAINS_URL = 'https://api.sendgrid.com/v3/whitelabel/domains';

let cachedFromEmail = null;

/**
 * Resolve the best verified "From" email address for SendGrid.
 */
export async function resolveSendGridFromEmail(env = {}, fetchImpl = fetch) {
  if (env.SENDGRID_FROM_EMAIL) {
    return env.SENDGRID_FROM_EMAIL;
  }
  if (cachedFromEmail) {
    return cachedFromEmail;
  }
  if (!env.SENDGRID_API_KEY) {
    return 'noreply@twwinz.com';
  }

  const headers = {
    'Authorization': `Bearer ${env.SENDGRID_API_KEY}`,
    'Accept': 'application/json'
  };

  // 1. Check SendGrid Single Sender Verification list if API key has read permission
  try {
    const res = await fetchImpl(SENDGRID_VERIFIED_SENDERS_URL, { method: 'GET', headers });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const verified = (data.results || []).find(s => s && s.verified && s.from_email);
      if (verified?.from_email) {
        cachedFromEmail = verified.from_email;
        return cachedFromEmail;
      }
    }
  } catch (_) {}

  // 2. Check SendGrid Authenticated Domains if API key has read permission
  try {
    const res = await fetchImpl(SENDGRID_DOMAINS_URL, { method: 'GET', headers });
    if (res.ok) {
      const domains = await res.json().catch(() => []);
      const validDomain = (Array.isArray(domains) ? domains : []).find(d => d && d.valid && d.domain);
      if (validDomain?.domain) {
        cachedFromEmail = `noreply@${validDomain.domain}`;
        return cachedFromEmail;
      }
    }
  } catch (_) {}

  return 'noreply@twwinz.com';
}

/**
 * Send an email via SendGrid v3 Mail Send API.
 * If the default fromEmail is rejected due to sender verification and no explicit SENDGRID_FROM_EMAIL was set,
 * retries candidate verified sender addresses.
 */
export async function sendEmailViaSendGrid({
  to,
  subject,
  html,
  text,
  fromEmail,
  fromName = 'Twwinz AI Twin Platform',
  env = {},
  fetchImpl = fetch
}) {
  if (!env.SENDGRID_API_KEY) {
    return {
      success: false,
      isSimulated: true,
      error: 'SENDGRID_API_KEY is not configured'
    };
  }

  const primaryFrom = fromEmail || await resolveSendGridFromEmail(env, fetchImpl);
  const candidateFroms = Array.from(new Set([
    primaryFrom,
    'noreply@twwinz.com',
    'kevin@twwinz.com',
    'kevin@mobilizedentertainment.com',
    'kevingkday@gmail.com',
    'kevin@risebiz.com'
  ]));

  let lastError = null;
  let lastStatus = 0;

  for (const candidateFrom of candidateFroms) {
    const payload = {
      personalizations: [
        {
          to: [{ email: to }]
        }
      ],
      from: {
        email: candidateFrom,
        name: fromName
      },
      subject,
      content: [
        ...(text ? [{ type: 'text/plain', value: text }] : []),
        ...(html ? [{ type: 'text/html', value: html }] : [])
      ]
    };

    try {
      const res = await fetchImpl(SENDGRID_MAIL_SEND_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${env.SENDGRID_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      if (res.status === 202 || res.ok) {
        cachedFromEmail = candidateFrom;
        return {
          success: true,
          status: res.status,
          fromEmail: candidateFrom,
          to,
          messageId: res.headers.get('x-message-id') || null
        };
      }

      lastStatus = res.status;
      const errData = await res.json().catch(() => ({}));
      const errMsg = errData?.errors?.map(e => e.message).join('; ') || `HTTP ${res.status}`;
      lastError = `${candidateFrom}: ${errMsg}`;

      // Only retry next candidate if error is specifically about sender identity verification
      if (!errMsg.toLowerCase().includes('from address does not match a verified sender')) {
        break;
      }
    } catch (err) {
      lastError = err.message;
      break;
    }
  }

  return {
    success: false,
    status: lastStatus,
    error: lastError || 'SendGrid delivery failed'
  };
}

/**
 * Send an Account Verification email with both a 6-digit verification code and 1-click verification link.
 */
export async function sendVerificationEmail({ to, name, code, verifyUrl, fromEmail, env = {}, fetchImpl = fetch }) {
  const displayName = name || to.split('@')[0];
  const subject = `${code} is your Twwinz verification code`;
  const text = `Hi ${displayName},\n\nWelcome to Twwinz! Your email verification code is: ${code}\n\nOr click this link to verify your email address immediately:\n${verifyUrl}\n\nIf you did not create a Twwinz account, you can safely ignore this email.`;
  const html = `
    <div style="font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; background-color: #0e0e11; color: #f1f5f9; padding: 36px 24px; border-radius: 16px; max-width: 540px; margin: 0 auto; border: 1px solid rgba(255,255,255,0.1);">
      <div style="font-size: 20px; font-weight: 700; color: #60a5fa; margin-bottom: 16px;">Twwinz.com</div>
      <h1 style="font-size: 22px; font-weight: 700; color: #ffffff; margin: 0 0 12px;">Verify your email address</h1>
      <p style="font-size: 14px; line-height: 1.6; color: #cbd5e1; margin: 0 0 24px;">
        Hi ${displayName}, welcome to Twwinz! Enter this 6-digit verification code or click the button below to confirm your account:
      </p>
      <div style="background: rgba(59,130,246,0.12); border: 1px solid rgba(59,130,246,0.35); border-radius: 12px; padding: 16px; text-align: center; font-family: monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #ffffff; margin-bottom: 24px;">
        ${code}
      </div>
      <div style="text-align: center; margin-bottom: 24px;">
        <a href="${verifyUrl}" style="display: inline-block; background-color: #2563eb; color: #ffffff; font-weight: 600; font-size: 14px; text-decoration: none; padding: 12px 24px; border-radius: 10px;">
          Verify Email in 1 Click
        </a>
      </div>
      <p style="font-size: 12px; color: #64748b; margin: 0;">
        If you didn't request this email, you can safely ignore it.
      </p>
    </div>
  `;

  return sendEmailViaSendGrid({ to, subject, text, html, fromEmail, env, fetchImpl });
}
