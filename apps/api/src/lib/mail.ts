// 메일 보내기 (이메일 인증 · 비밀번호 재설정).
// - SMTP_URL 이 있으면 그 SMTP 서버로 보낸다 (Gmail 앱 비밀번호, Brevo, Resend 등 어느 업체든)
// - 없으면 개발용: 실제로 보내지 않고 로그와 STORAGE_DIR/dev-mail/ 파일에 남긴다 (테스트는 devOutbox 로 읽는다)
//   운영(NODE_ENV=production)에서 SMTP_URL 이 없으면 보내기를 실패로 처리한다 (메일이 사라지지 않게)

import fs from 'node:fs/promises';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { env } from '../config/env.ts';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export class MailNotConfiguredError extends Error {}

const transport = env.SMTP_URL ? nodemailer.createTransport(env.SMTP_URL) : null;
const outbox: Mail[] = [];

/** 개발·테스트: 보낸(척한) 메일 목록 (최근 50통) */
export const devOutbox = (): readonly Mail[] => outbox;

export async function sendMail(mail: Mail): Promise<void> {
  if (transport) {
    await transport.sendMail({ from: env.MAIL_FROM, ...mail });
    return;
  }
  if (env.NODE_ENV === 'production') throw new MailNotConfiguredError('메일 발송이 설정되지 않았어요 (SMTP_URL).');
  outbox.push(mail);
  if (outbox.length > 50) outbox.shift();
  if (env.NODE_ENV === 'development') {
    console.log(`[메일 · 개발용, 실제로 보내지 않음] ${mail.to} · ${mail.subject}\n${mail.text}\n`);
    const dir = path.join(env.STORAGE_DIR, 'dev-mail');
    await fs.mkdir(dir, { recursive: true });
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${mail.to.replace(/[^\w.@-]/g, '_')}.txt`;
    await fs.writeFile(path.join(dir, name), `To: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
  }
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** 버튼 하나짜리 간단한 메일 (글자만 보는 메일 앱을 위해 text 도 함께) */
export function linkMail(to: string, subject: string, intro: string, button: string, url: string, outro: string): Mail {
  return {
    to,
    subject,
    text: `${intro}\n\n${button}: ${url}\n\n${outro}\n\n— OutPaly`,
    html: `<div style="font-family:sans-serif;max-width:480px;line-height:1.6;color:#18181c">
<p>${escape(intro)}</p>
<p><a href="${escape(url)}" style="display:inline-block;padding:12px 20px;background:#f26a2e;color:#1a0b03;border-radius:10px;font-weight:600;text-decoration:none">${escape(button)}</a></p>
<p style="font-size:13px;color:#53525c">버튼이 안 눌리면 이 주소를 복사해 열어 주세요:<br>${escape(url)}</p>
<p style="font-size:13px;color:#53525c">${escape(outro)}</p>
<p style="font-size:13px;color:#53525c">— OutPaly</p>
</div>`
  };
}
