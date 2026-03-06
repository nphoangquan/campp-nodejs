import nodemailer from 'nodemailer';
import { env } from '../config/env';

let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter | null {
  if (transporter) return transporter;
  const host = env.SMTP_HOST;
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASS?.replace(/\s/g, '').trim();
  if (!host || !user || !pass) return null;
  transporter = nodemailer.createTransport({
    host,
    port: env.SMTP_PORT ? Number(env.SMTP_PORT) : 587,
    secure: env.SMTP_SECURE === 'true',
    auth: { user, pass },
  });
  return transporter;
}

export async function sendOtpEmail(to: string, code: string): Promise<void> {
  const trans = getTransporter();
  if (!trans) {
    throw new Error('SMTP is not configured. Set SMTP_HOST, SMTP_USER, SMTP_PASS in .env');
  }
  const from = env.MAIL_FROM || env.SMTP_USER || 'noreply@camp.local';
  await trans.sendMail({
    from: `"Camp" <${from}>`,
    to,
    subject: 'Mã xác minh quên mật khẩu',
    text: `Mã xác minh của bạn là: ${code}. Mã có hiệu lực 10 phút.`,
    html: `
      <p>Bạn đã yêu cầu đặt lại mật khẩu.</p>
      <p>Mã xác minh của bạn: <strong>${code}</strong></p>
      <p>Mã có hiệu lực 10 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.</p>
    `,
  });
}
