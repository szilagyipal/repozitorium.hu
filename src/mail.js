'use strict';

const nodemailer = require('nodemailer');
const { query } = require('./db');
const { nowSql } = require('./crypto-util');

function createMailer(config) {
  async function send({ to, subject, text }) {
    if (config.previewMode || !config.mail.host) {
      await query(
        `INSERT INTO preview_emails (to_email, from_email, subject, body_text, created_at)
         VALUES (:to, :from, :subject, :text, :created)`,
        {
          to,
          from: config.mail.from,
          subject,
          text,
          created: nowSql(),
        }
      );
      return { preview: true };
    }

    if (!config.mail.secure && config.mail.port !== 587 && config.mail.port !== 465) {
      throw new Error('SMTP must use an encrypted port (587 STARTTLS or 465 SMTPS)');
    }

    const transporter = nodemailer.createTransport({
      host: config.mail.host,
      port: config.mail.port,
      secure: config.mail.secure || config.mail.port === 465,
      requireTLS: !config.mail.secure,
      auth: config.mail.user
        ? { user: config.mail.user, pass: config.mail.password }
        : undefined,
    });

    await transporter.sendMail({
      from: config.mail.from,
      to,
      subject,
      text,
    });
    return { preview: false };
  }

  return { send };
}

module.exports = { createMailer };
