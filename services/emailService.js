const nodemailer = require('nodemailer');
const crypto = require('crypto');
const logger = require('../config/logger');

class EmailService {
    constructor() {
        // Configure email transporter
        this.transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST || 'smtp.gmail.com',
            port: process.env.SMTP_PORT || 587,
            secure: false,
            auth: {
                user: process.env.SMTP_USER,
                pass: process.env.SMTP_PASS
            },
            tls: {
                rejectUnauthorized: false
            }
        });
        
        // Verify connection
        this.transporter.verify((error, success) => {
            if (error) {
                logger.error('Email service connection failed:', error);
            } else {
                logger.info('Email service ready');
            }
        });
        
        // Store reset tokens (in production, use Redis)
        this.resetTokens = new Map();
    }
    
    async sendEmail(to, subject, html, text) {
        const mailOptions = {
            from: process.env.EMAIL_FROM || '"Safe Maternity" <noreply@safematernity.com>',
            to,
            subject,
            text,
            html
        };
        
        const info = await this.transporter.sendMail(mailOptions);
        logger.info('Email sent', { messageId: info.messageId, to });
        return info;
    }
    
    async sendWelcomeEmail(user) {
        const subject = 'Welcome to Safe Maternity';
        const html = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h1 style="color: #4A5568;">Welcome to Safe Maternity, ${user.name || 'Mom'}!</h1>
                <p style="color: #718096; font-size: 16px;">
                    We're excited to help you navigate your pregnancy journey safely.
                </p>
                <div style="background: #F7FAFC; padding: 20px; border-radius: 8px; margin: 20px 0;">
                    <h2 style="color: #2D3748;">Getting Started:</h2>
                    <ul style="color: #4A5568;">
                        <li>Check food and medication safety instantly</li>
                        <li>Track your baby's development</li>
                        <li>Monitor important health metrics</li>
                        <li>Get personalized recommendations</li>
                    </ul>
                </div>
                <p style="color: #718096;">
                    If you have any questions, feel free to reach out to our support team.
                </p>
                <div style="margin-top: 30px; padding-top: 20px; border-top: 1px solid #E2E8F0;">
                    <p style="color: #A0AEC0; font-size: 14px;">
                        Safe Maternity | Your Pregnancy Safety Companion
                    </p>
                </div>
            </div>
        `;
        
        const text = `Welcome to Safe Maternity, ${user.name || 'Mom'}!
        
We're excited to help you navigate your pregnancy journey safely.

Getting Started:
- Check food and medication safety instantly
- Track your baby's development
- Monitor important health metrics
- Get personalized recommendations

If you have any questions, feel free to reach out to our support team.

Safe Maternity | Your Pregnancy Safety Companion`;
        
        return this.sendEmail(user.email, subject, html, text);
    }
    
    async sendPasswordResetEmail(user) {
        // Generate reset token
        const resetToken = crypto.randomBytes(32).toString('hex');
        const hashedToken = crypto.createHash('sha256').update(resetToken).digest('hex');
        
        // Store token with expiration (1 hour)
        this.resetTokens.set(hashedToken, {
            userId: user._id.toString(),
            email: user.email,
            expires: Date.now() + 3600000
        });
        
        const resetUrl = `${process.env.BASE_URL || 'http://localhost:3000'}/reset-password?token=${resetToken}`;
        
        const subject = 'Password Reset Request';
        const html = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h1 style="color: #4A5568;">Password Reset Request</h1>
                <p style="color: #718096; font-size: 16px;">
                    We received a request to reset your password for your Safe Maternity account.
                </p>
                <div style="background: #FFF5F5; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid #FEB2B2;">
                    <p style="color: #C53030; margin: 0;">
                        If you didn't request this, please ignore this email.
                    </p>
                </div>
                <div style="text-align: center; margin: 30px 0;">
                    <a href="${resetUrl}" style="background: #4299E1; color: white; padding: 12px 30px; text-decoration: none; border-radius: 6px; display: inline-block;">
                        Reset Password
                    </a>
                </div>
                <p style="color: #718096; font-size: 14px;">
                    Or copy this link: <br>
                    <code style="background: #F7FAFC; padding: 5px; display: inline-block; margin-top: 5px; word-break: break-all;">
                        ${resetUrl}
                    </code>
                </p>
                <p style="color: #A0AEC0; font-size: 14px; margin-top: 20px;">
                    This link will expire in 1 hour.
                </p>
            </div>
        `;
        
        const text = `Password Reset Request

We received a request to reset your password for your Safe Maternity account.

If you didn't request this, please ignore this email.

Reset your password: ${resetUrl}

This link will expire in 1 hour.`;
        
        await this.sendEmail(user.email, subject, html, text);
        
        return hashedToken;
    }
    
    async sendAlertEmail(user, alert) {
        const subject = `Alert: ${alert.title}`;
        const html = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <div style="background: #FFF5F5; padding: 20px; border-radius: 8px; border: 1px solid #FEB2B2;">
                    <h1 style="color: #C53030; margin-top: 0;">${alert.title}</h1>
                    <p style="color: #742A2A; font-size: 16px;">
                        ${alert.message}
                    </p>
                </div>
                <div style="margin-top: 20px;">
                    <h2 style="color: #2D3748;">Details:</h2>
                    <p style="color: #4A5568;">${alert.details || 'No additional details available.'}</p>
                    <p style="color: #718096; font-size: 14px;">
                        Time: ${new Date(alert.timestamp).toLocaleString()}
                    </p>
                </div>
                <div style="background: #F0FFF4; padding: 15px; border-radius: 8px; margin-top: 20px; border: 1px solid #9AE6B4;">
                    <h3 style="color: #276749; margin-top: 0;">What to do:</h3>
                    <p style="color: #22543D;">
                        ${alert.action || 'Please check your Safe Maternity app for more information.'}
                    </p>
                </div>
            </div>
        `;
        
        const text = `${alert.title}

${alert.message}

Details: ${alert.details || 'No additional details available.'}
Time: ${new Date(alert.timestamp).toLocaleString()}

What to do: ${alert.action || 'Please check your Safe Maternity app for more information.'}`;
        
        return this.sendEmail(user.email, subject, html, text);
    }
    
    async sendDailyDigest(user, data) {
        const subject = 'Your Daily Pregnancy Update';
        const html = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h1 style="color: #4A5568;">Your Daily Update</h1>
                <p style="color: #718096;">Here's what happened today in your pregnancy journey.</p>
                
                ${data.babySize ? `
                <div style="background: #EDF2F7; padding: 20px; border-radius: 8px; margin: 20px 0;">
                    <h2 style="color: #2D3748; margin-top: 0;">Baby's Development</h2>
                    <p style="color: #4A5568;">
                        Your baby is now about the size of a ${data.babySize}!
                    </p>
                    <p style="color: #718096;">
                        ${data.developmentNote || ''}
                    </p>
                </div>
                ` : ''}
                
                ${data.safetyChecks ? `
                <div style="margin: 20px 0;">
                    <h2 style="color: #2D3748;">Today's Safety Checks</h2>
                    <ul style="color: #4A5568;">
                        ${data.safetyChecks.map(check => `
                            <li>${check.item}: ${check.result}</li>
                        `).join('')}
                    </ul>
                </div>
                ` : ''}
                
                ${data.tip ? `
                <div style="background: #F0FFF4; padding: 15px; border-radius: 8px; margin: 20px 0;">
                    <h3 style="color: #276749; margin-top: 0;">Tip of the Day</h3>
                    <p style="color: #22543D;">
                        ${data.tip}
                    </p>
                </div>
                ` : ''}
            </div>
        `;
        
        return this.sendEmail(user.email, subject, html, html);
    }
    
    validateResetToken(token) {
        const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
        const tokenData = this.resetTokens.get(hashedToken);
        
        if (!tokenData) {
            return { valid: false, error: 'Invalid token' };
        }
        
        if (Date.now() > tokenData.expires) {
            this.resetTokens.delete(hashedToken);
            return { valid: false, error: 'Token expired' };
        }
        
        return { valid: true, userId: tokenData.userId, email: tokenData.email };
    }
    
    clearResetToken(token) {
        const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
        this.resetTokens.delete(hashedToken);
    }
}

module.exports = new EmailService();