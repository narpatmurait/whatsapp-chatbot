const nodemailer = require('nodemailer');
const env = require('../config/env');

let cachedTransporter = null;
let cachedKey = '';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getTransporter() {
  if (!env.email?.enabled) return null;
  const key = `${env.email.host}:${env.email.port}:${env.email.secure}:${env.email.user}:${env.email.pass}`;
  if (!cachedTransporter || cachedKey !== key) {
    cachedTransporter = nodemailer.createTransport({
      host: env.email.host,
      port: env.email.port,
      secure: env.email.secure,
      auth: {
        user: env.email.user,
        pass: env.email.pass
      }
    });
    cachedKey = key;
  }
  return cachedTransporter;
}

const EmailService = {
  isConfigured() {
    return Boolean(env.email?.enabled);
  },

  async sendMail({ to, subject, text, html }) {
    const recipient = String(to || '').trim();
    if (!recipient) {
      return { sent: false, skipped: true, reason: 'Missing recipient email' };
    }
    const transporter = getTransporter();
    if (!transporter) {
      return { sent: false, skipped: true, reason: 'SMTP_USER or SMTP_PASS not configured' };
    }

    const fromAddress = env.email.from || `ABC Consultants <${env.email.user}>`;
    const info = await transporter.sendMail({
      from: fromAddress,
      to: recipient,
      subject,
      text,
      html
    });
    return { sent: true, messageId: info.messageId };
  },

  async sendPasswordResetCode({ to, fullName, resetCode, expiryMinutes = 15 }) {
    const safeName = String(fullName || 'Team Member').trim();
    const subject = 'ABC Consultants — Your 6-Digit Password Reset Code';
    const text = [
      `Hello ${safeName},`,
      '',
      `Your 6-digit password reset code is: ${resetCode}`,
      `This code expires in ${expiryMinutes} minutes.`,
      '',
      'If you did not request a password reset, please ignore this email.',
      '',
      '— ABC Consultants Admin Console'
    ].join('\n');

    const html = `
      <div style="font-family: Arial, sans-serif; color: #09292F; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #D6E3E1; border-radius: 12px;">
        <p style="font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: #4A6A70; margin: 0 0 8px;">ABC Consultants · Admin Console</p>
        <h2 style="margin: 0 0 16px; color: #0B3942; font-size: 20px;">Password Reset Verification</h2>
        <p style="font-size: 14px; line-height: 1.5; margin: 0 0 16px;">Hello ${escapeHtml(safeName)},</p>
        <p style="font-size: 14px; line-height: 1.5; margin: 0 0 16px;">Use the 6-digit verification code below to reset your password. This code expires in <strong>${expiryMinutes} minutes</strong>.</p>
        <div style="background: #EDF3F2; border: 1px solid #B2EBE2; border-radius: 8px; padding: 14px 18px; text-align: center; margin: 0 0 20px;">
          <span style="font-family: monospace; font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #07282F;">${escapeHtml(resetCode)}</span>
        </div>
        <p style="font-size: 12px; color: #4A6A70; margin: 0;">If you did not request this reset, you can safely ignore this message.</p>
      </div>
    `;

    return this.sendMail({ to, subject, text, html });
  },

  async sendCustomerAlertEmail({ to, customerName, title, message }) {
    const safeName = String(customerName || 'Client').trim();
    const subject = `ABC Consultants — ${title}`;
    const text = [
      `Hello ${safeName},`,
      '',
      message,
      '',
      '— ABC Consultants'
    ].join('\n');

    const html = `
      <div style="font-family: Arial, sans-serif; color: #09292F; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #D6E3E1; border-radius: 12px;">
        <p style="font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: #4A6A70; margin: 0 0 8px;">ABC Consultants · Compliance Update</p>
        <h2 style="margin: 0 0 12px; color: #0B3942; font-size: 18px;">${escapeHtml(title)}</h2>
        <p style="font-size: 14px; line-height: 1.5; margin: 0 0 12px;">Hello ${escapeHtml(safeName)},</p>
        <p style="font-size: 14px; line-height: 1.5; margin: 0 0 16px;">${escapeHtml(message)}</p>
        <p style="font-size: 12px; color: #4A6A70; margin: 0;">Reply on WhatsApp anytime for documents or assistance.</p>
      </div>
    `;

    return this.sendMail({ to, subject, text, html });
  }
};

module.exports = EmailService;
