import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { type Transporter } from 'nodemailer';

export type PasswordResetEmailInput = {
  to: string;
  resetUrl: string;
  expiresInMinutes: number;
};

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter | null;
  private readonly from: string | null;

  constructor(private readonly config: ConfigService) {
    const host = this.config.get<string>('SMTP_HOST')?.trim();
    const user = this.config.get<string>('SMTP_USER')?.trim();
    const pass = this.config.get<string>('SMTP_PASS')?.trim();
    const from = this.config.get<string>('MAIL_FROM')?.trim();
    this.from = from || null;

    if (host && user && pass && from) {
      const port = Number(this.config.get<string>('SMTP_PORT') ?? 587);
      this.transporter = nodemailer.createTransport({
        host,
        port: Number.isFinite(port) ? port : 587,
        secure: false,
        auth: { user, pass },
      });
    } else {
      this.transporter = null;
    }
  }

  isConfigured(): boolean {
    return this.transporter !== null && Boolean(this.from);
  }

  async sendPasswordResetEmail(input: PasswordResetEmailInput): Promise<void> {
    if (!this.transporter || !this.from) {
      throw new Error('Mail service is not configured');
    }

    const subject = 'Reset your password';
    const text = [
      'You requested a password reset for your Time Tracking account.',
      '',
      `Open this link to choose a new password (expires in ${input.expiresInMinutes} minutes):`,
      input.resetUrl,
      '',
      'If you did not request this, you can ignore this email.',
    ].join('\n');

    const html = `
      <p>You requested a password reset for your Time Tracking account.</p>
      <p><a href="${input.resetUrl}">Reset your password</a></p>
      <p>This link expires in ${input.expiresInMinutes} minutes.</p>
      <p>If you did not request this, you can ignore this email.</p>
    `.trim();

    await this.transporter.sendMail({
      from: this.from,
      to: input.to,
      subject,
      text,
      html,
    });

    this.logger.log(`Password reset email queued for ${input.to}`);
  }
}
