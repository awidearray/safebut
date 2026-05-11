const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const User = require('../models/User');
const EmailLog = require('../models/EmailLog');
const MagicLinkToken = require('../models/MagicLinkToken');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');

// Email transporter setup for Brevo (formerly Sendinblue)
const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp-relay.brevo.com',
    port: parseInt(process.env.SMTP_PORT) || 587,
    secure: false, // true for 465, false for other ports
    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
    },
    tls: {
        rejectUnauthorized: true
    }
});

// Note: Magic link tokens are now stored in MongoDB via MagicLinkToken model
// This ensures tokens persist across serverless function invocations

// Generate JWT token
const generateToken = (userId) => {
    return jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn: '30d' });
};

// Request magic link
router.post('/request-magic-link', async (req, res) => {
    const requestId = crypto.randomBytes(8).toString('hex');
    const startTime = Date.now();
    
    try {
        const { email, referralCode } = req.body;
        
        console.log(`[${requestId}] Magic link request initiated for email: ${email}`);
        
        if (!email || !email.includes('@')) {
            console.log(`[${requestId}] Invalid email format: ${email}`);
            return res.status(400).json({ success: false, error: 'Valid email required' });
        }
        
        // Create and store token in database
        const ipAddress = req.ip || req.headers['x-forwarded-for'] || req.connection.remoteAddress;
        const userAgent = req.headers['user-agent'];
        
        const tokenDoc = await MagicLinkToken.createToken(
            email,
            referralCode || null,
            requestId,
            ipAddress,
            userAgent
        );
        
        const token = tokenDoc.token;
        const expires = tokenDoc.expires;
        
        console.log(`[${requestId}] Generated token: ${token.substring(0, 8)}...`);
        console.log(`[${requestId}] Token expires at: ${expires.toISOString()}`);
        console.log(`[${requestId}] Token stored in database with ID: ${tokenDoc._id}`);
        
        // Create magic link with correct base URL (production-safe)
        // Always use https://safe-maternity.com for production magic links
        const baseUrl = process.env.BASE_URL || 'https://safe-maternity.com';
        const magicLink = `${baseUrl}/auth/verify-magic-link?token=${token}`;
        
        console.log(`[${requestId}] Magic link generated: ${magicLink.substring(0, 50)}...`);
        
        // Create email log entry
        let emailLog = null;
        try {
            emailLog = await EmailLog.create({
                requestId,
                type: 'magic_link',
                recipient: email,
                subject: '🤰 Your Safe Maternity Login Link',
                status: 'pending',
                provider: 'brevo',
                metadata: {
                    from: process.env.SMTP_FROM || 'noreply@safe-maternity.com',
                    magicLinkToken: token,
                    userAgent: req.headers['user-agent'],
                    ipAddress: req.ip || req.headers['x-forwarded-for'] || req.connection.remoteAddress
                }
            });
            console.log(`[${requestId}] Created email log entry: ${emailLog._id}`);
        } catch (logError) {
            console.error(`[${requestId}] Failed to create email log:`, logError);
        }
        
        // Send email via Brevo
        let emailSent = false;
        let emailAttemptDetails = {};
        
        if (process.env.SMTP_USER && process.env.SMTP_PASS) {
            try {
                const smtpConfig = {
                    host: process.env.SMTP_HOST || 'smtp-relay.brevo.com',
                    port: process.env.SMTP_PORT || 587,
                    from: process.env.SMTP_FROM || process.env.SMTP_USER || 'noreply@safe-maternity.com',
                    user: process.env.SMTP_USER,
                    pass: process.env.SMTP_PASS
                };
                
                console.log(`[${requestId}] Attempting to send magic link email via Brevo`);
                console.log(`[${requestId}] SMTP Config:`, {
                    host: smtpConfig.host,
                    port: smtpConfig.port,
                    from: smtpConfig.from,
                    user: smtpConfig.user ? `${smtpConfig.user.substring(0, 10)}...` : 'Missing',
                    pass: smtpConfig.pass ? 'Configured' : 'Missing',
                    to: email
                });
                
                const mailOptions = {
                    from: `"Safe Maternity" <${process.env.SMTP_FROM || 'noreply@safe-maternity.com'}>`,
                    to: email,
                    subject: '🤰 Your Safe Maternity Login Link',
                    html: `
                        <!DOCTYPE html>
                        <html>
                        <head>
                            <meta charset="UTF-8">
                            <meta name="viewport" content="width=device-width, initial-scale=1.0">
                            <title>Safe Maternity Login Link</title>
                        </head>
                        <body style="margin: 0; padding: 0; background-color: #f4f4f4;">
                            <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 20px auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,0.1);">
                                <!-- Header with Safe Maternity branding -->
                                <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; text-align: center;">
                                    <h1 style="color: white; margin: 0; font-size: 28px; font-weight: 600;">
                                        🤰 Safe Maternity
                                    </h1>
                                    <p style="color: rgba(255,255,255,0.9); margin: 10px 0 0 0; font-size: 16px;">
                                        Your Trusted Pregnancy Safety Companion
                                    </p>
                                </div>
                                
                                <!-- Main Content -->
                                <div style="padding: 40px 30px;">
                                    <h2 style="color: #333; margin: 0 0 20px 0; font-size: 24px; font-weight: 600;">
                                        Welcome to Safe Maternity! 👋
                                    </h2>
                                    
                                    <p style="color: #555; font-size: 16px; line-height: 1.6; margin: 0 0 30px 0;">
                                        Click the button below to securely access your Safe Maternity account. 
                                        This magic link will expire in <strong>15 minutes</strong> for your security.
                                    </p>
                                    
                                    <!-- CTA Button -->
                                    <div style="text-align: center; margin: 35px 0;">
                                        <a href="${magicLink}" style="
                                            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                                            color: white;
                                            padding: 16px 40px;
                                            text-decoration: none;
                                            border-radius: 50px;
                                            font-weight: 600;
                                            font-size: 16px;
                                            display: inline-block;
                                            box-shadow: 0 4px 15px rgba(102, 126, 234, 0.4);
                                            transition: all 0.3s ease;
                                        ">
                                            ✨ Access Safe Maternity Now
                                        </a>
                                    </div>
                                    
                                    <!-- Security Notice -->
                                    <div style="background-color: #f8f9fa; border-radius: 8px; padding: 20px; margin: 30px 0;">
                                        <p style="color: #666; font-size: 14px; line-height: 1.5; margin: 0;">
                                            <strong style="color: #333;">🔒 Security Notice:</strong><br>
                                            If you didn't request this login link, you can safely ignore this email. 
                                            Your Safe Maternity account remains secure.
                                        </p>
                                    </div>
                                    
                                    <!-- Alternative Link -->
                                    <div style="border-top: 1px solid #e0e0e0; padding-top: 20px; margin-top: 30px;">
                                        <p style="color: #888; font-size: 13px; text-align: center; line-height: 1.5;">
                                            Having trouble with the button? Copy and paste this link into your browser:<br>
                                            <a href="${magicLink}" style="color: #667eea; word-break: break-all;">
                                                ${magicLink}
                                            </a>
                                        </p>
                                    </div>
                                </div>
                                
                                <!-- Footer -->
                                <div style="background-color: #f8f9fa; padding: 20px; text-align: center; border-top: 1px solid #e0e0e0;">
                                    <p style="color: #888; font-size: 12px; margin: 0;">
                                        © 2024 Safe Maternity - Your pregnancy safety companion<br>
                                        <a href="https://safe-maternity.com" style="color: #667eea; text-decoration: none;">
                                            www.safe-maternity.com
                                        </a>
                                    </p>
                                </div>
                            </div>
                        </body>
                        </html>
                    `,
                    text: `
Safe Maternity - Login Link

Welcome to Safe Maternity!

Click this link to log in to your account:
${magicLink}

This link will expire in 15 minutes for your security.

If you didn't request this login link, you can safely ignore this email.

© 2024 Safe Maternity
www.safe-maternity.com
                    `.trim()
                };
                
                console.log(`[${requestId}] Sending email with transporter...`);
                const sendStartTime = Date.now();
                
                const info = await transporter.sendMail(mailOptions);
                const sendDuration = Date.now() - sendStartTime;
                
                emailSent = true;
                emailAttemptDetails = {
                    messageId: info.messageId,
                    accepted: info.accepted,
                    rejected: info.rejected || [],
                    response: info.response,
                    envelope: info.envelope,
                    duration: sendDuration
                };
                
                console.log(`[${requestId}] ✅ Magic link email sent successfully via Brevo in ${sendDuration}ms`);
                console.log(`[${requestId}] Email details:`, emailAttemptDetails);
                console.log(`[${requestId}] Full Brevo response:`, JSON.stringify(info, null, 2));
                
                // Update email log
                if (emailLog) {
                    await emailLog.markAsSent(info.messageId, info.response, {
                        accepted: info.accepted,
                        rejected: info.rejected || [],
                        envelope: info.envelope,
                        response: info.response
                    });
                    emailLog.metadata.duration = sendDuration;
                    await emailLog.save();
                }
            } catch (emailError) {
                const errorDetails = {
                    message: emailError.message,
                    code: emailError.code,
                    command: emailError.command,
                    responseCode: emailError.responseCode,
                    response: emailError.response,
                    stack: process.env.NODE_ENV === 'development' ? emailError.stack : undefined
                };
                
                console.error(`[${requestId}] ❌ Failed to send email via Brevo:`, errorDetails);
                console.error(`[${requestId}] Current SMTP Config:`, {
                    host: process.env.SMTP_HOST || 'Not set',
                    port: process.env.SMTP_PORT || 'Not set', 
                    from: process.env.SMTP_FROM || 'Not set',
                    user: process.env.SMTP_USER ? 'Set' : 'Not set',
                    pass: process.env.SMTP_PASS ? 'Set' : 'Not set'
                });
                
                // Store failed attempt for debugging
                emailAttemptDetails = {
                    error: errorDetails,
                    timestamp: new Date().toISOString(),
                    requestId
                };
                
                // Update email log as failed
                if (emailLog) {
                    await emailLog.markAsFailed(emailError);
                }
                
                return res.status(502).json({
                    success: false,
                    error: 'Failed to send magic link email',
                    requestId,
                    details: process.env.NODE_ENV === 'development' ? errorDetails : undefined
                });
            }
        } else {
            if (process.env.NODE_ENV === 'production') {
                return res.status(503).json({
                    success: false,
                    error: 'Email service is not configured'
                });
            }

            // In non-production, allow local development flow.
            emailSent = true;
            console.log('⚠️ SMTP credentials not configured. Magic link:', magicLink);
            console.log('To enable email sending, configure SMTP_USER and SMTP_PASS environment variables');
        }
        
        const totalDuration = Date.now() - startTime;
        console.log(`[${requestId}] Request completed in ${totalDuration}ms, emailSent: ${emailSent}`);
        
        return res.json({
            success: emailSent,
            message: emailSent 
                ? 'Magic link sent to your email. Check your inbox!'
                : 'Magic link generated but email service unavailable.',
            requestId,
            duration: totalDuration,
            // In development, return additional debug info
            ...(process.env.NODE_ENV === 'development' && { 
                magicLink,
                emailDetails: emailAttemptDetails
            })
        });
        
    } catch (error) {
        const totalDuration = Date.now() - startTime;
        console.error(`[${requestId}] Magic link request error after ${totalDuration}ms:`, error);
        console.error(`[${requestId}] Stack trace:`, error.stack);
        
        res.status(500).json({ 
            success: false, 
            error: 'Failed to send magic link',
            requestId,
            message: error.message
        });
    }
});

// Verify magic link
router.get('/verify-magic-link', async (req, res) => {
    try {
        const { token } = req.query;
        
        // Log the verification attempt
        console.log('Magic link verification attempt:', {
            token: token ? `${token.substring(0, 8)}...` : 'missing',
            userAgent: req.headers['user-agent'],
            referer: req.headers['referer']
        });
        
        if (!token) {
            console.error('No token provided in magic link');
            return res.redirect('/login?error=invalid_token');
        }
        
        // Verify token from database
        const verifyResult = await MagicLinkToken.verifyToken(token);
        
        if (!verifyResult.valid) {
            console.error('Token verification failed:', token.substring(0, 8), verifyResult.error);
            return res.redirect(`/login?error=${verifyResult.error}`);
        }
        
        const tokenData = verifyResult.data;
        
        // Mark token as used in database
        await MagicLinkToken.markAsUsed(token);
        console.log('Token marked as used in database:', token.substring(0, 8));
        
        // Find or create user by email
        let user = await User.findOne({ email: tokenData.email.toLowerCase() });
        let isNewUser = false;
        
        if (!user) {
            isNewUser = true;
            // Create new user with email
            user = new User({
                email: tokenData.email.toLowerCase(),
                name: tokenData.email.split('@')[0], // Use email prefix as name
                provider: 'email',
                referredBy: tokenData.referralCode || null
            });
            await user.save();
            console.log('Created new user:', user.email);
            
            // Handle referral if referralCode provided
            if (tokenData.referralCode) {
                try {
                    const referrer = await User.findOne({ affiliateCode: tokenData.referralCode });
                    if (referrer && referrer.isPremium) {
                        // Award points to referrer (10 points for signup)
                        await referrer.addReferral(user, 10);
                        console.log(`Referral tracked: ${referrer.email} referred ${user.email}`);
                    } else {
                        console.log('Referral code invalid or referrer not premium:', tokenData.referralCode);
                    }
                } catch (referralError) {
                    console.error('Referral processing error:', referralError);
                }
            }
        } else {
            console.log('Found existing user:', user.email);
        }
        
        // Generate JWT token
        const jwtToken = generateToken(user._id);
        
        // Try to add session with device tracking
        try {
            const sessionId = uuidv4();
            const deviceInfo = User.parseUserAgent(req.headers['user-agent']);
            const ipAddress = req.ip || req.headers['x-forwarded-for'] || req.connection.remoteAddress;
            
            await user.addSession({
                sessionId,
                token: jwtToken,
                deviceInfo: {
                    userAgent: req.headers['user-agent'],
                    ...deviceInfo
                },
                ipAddress,
                location: {} // You can add geo-location later if needed
            });
            
            // Save session with explicit save to ensure it persists
            req.session.token = jwtToken;
            req.session.sessionId = sessionId;
            req.session.userId = user._id.toString();
            req.session.userEmail = user.email;
            req.session.loginKeyType = 'email';
            req.session.loginKeyValue = tokenData.email;
        } catch (sessionError) {
            console.error('Session limit error:', sessionError.message);
            return res.redirect(`/login?error=session_limit&message=${encodeURIComponent(sessionError.message)}`);
        }
        
        // Force session save before redirect
        await new Promise((resolve, reject) => {
            req.session.save((err) => {
                if (err) {
                    console.error('Session save error:', err);
                    reject(err);
                } else {
                    console.log('Session saved successfully');
                    resolve();
                }
            });
        });
        
        // Update last login
        user.lastLogin = new Date();
        await user.save();
        
        // Token cleanup is handled by MongoDB TTL index
        
        console.log('Magic link verified successfully, redirecting user:', user.email);
        
        // Use encodeURIComponent for token in URL to handle special characters
        const encodedToken = encodeURIComponent(jwtToken);
        const redirectUrl = `/app?token=${encodedToken}&premium=${user.isPremium}&auth=success`;
        
        // Send HTML with JavaScript redirect as fallback for email clients
        return res.send(`
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <title>Login Successful</title>
                <meta http-equiv="refresh" content="0;url=${redirectUrl}">
            </head>
            <body>
                <div style="text-align: center; padding: 50px; font-family: Arial, sans-serif;">
                    <h2>✅ Login Successful!</h2>
                    <p>Redirecting to the app...</p>
                    <p>If you are not redirected automatically, <a href="${redirectUrl}">click here</a>.</p>
                </div>
                <script>
                    // Store auth data in localStorage as backup
                    localStorage.setItem('authToken', '${jwtToken}');
                    localStorage.setItem('isPremium', '${user.isPremium}');
                    localStorage.setItem('userEmail', '${user.email}');
                    // Redirect
                    window.location.href = '${redirectUrl}';
                </script>
            </body>
            </html>
        `);
        
    } catch (error) {
        console.error('Magic link verification error:', error);
        res.redirect('/login?error=auth_failed');
    }
});


// TON Wallet login
router.post('/ton-wallet', async (req, res) => {
    try {
        const { address, publicKey, chain } = req.body;
        
        if (!address) {
            return res.status(400).json({ success: false, error: 'Wallet address required' });
        }
        
        // Find or create user based on TON wallet address
        let user = await User.findOne({ tonWalletAddress: address });
        
        if (!user) {
            user = new User({
                tonWalletAddress: address,
                tonPublicKey: publicKey,
                tonChain: chain,
                provider: 'ton',
                name: `TON User ${address.slice(0, 6)}...${address.slice(-4)}`,
                isPremium: false // Default to free tier, can be updated after payment
            });
            await user.save();
        }
        
        // Generate JWT token
        const token = generateToken(user._id);
        
        // Try to add session with device tracking
        try {
            const sessionId = uuidv4();
            const deviceInfo = User.parseUserAgent(req.headers['user-agent']);
            const ipAddress = req.ip || req.headers['x-forwarded-for'] || req.connection.remoteAddress;
            
            await user.addSession({
                sessionId,
                token,
                deviceInfo: {
                    userAgent: req.headers['user-agent'],
                    ...deviceInfo
                },
                ipAddress,
                location: {} // You can add geo-location later if needed
            });
            
            // Update session
            req.session.token = token;
            req.session.sessionId = sessionId;
            req.session.userId = user._id;
            
            // Update last login
            user.lastLogin = new Date();
            await user.save();
            
            res.json({
                success: true,
                token,
                isPremium: user.isPremium || false,
                walletAddress: address
            });
        } catch (sessionError) {
            console.error('Session limit error:', sessionError.message);
            res.status(403).json({ 
                success: false, 
                error: 'Session limit reached',
                message: sessionError.message 
            });
        }
    } catch (error) {
        console.error('TON wallet auth error:', error);
        res.status(500).json({ success: false, error: 'Authentication failed' });
    }
});

// Test email configuration (development only)
router.post('/test-email', async (req, res) => {
    try {
        // Only allow in development or with admin token
        if (process.env.NODE_ENV === 'production' && req.body.adminToken !== process.env.ADMIN_TOKEN) {
            return res.status(403).json({ error: 'Not authorized' });
        }
        
        const testEmail = req.body.email || process.env.TEST_EMAIL;
        
        if (!testEmail) {
            return res.status(400).json({ error: 'Test email address required' });
        }
        
        console.log('Testing Brevo email configuration...');
        
        // Verify transporter configuration
        try {
            await transporter.verify();
            console.log('✅ Brevo SMTP connection verified successfully');
        } catch (verifyError) {
            console.error('❌ Brevo SMTP verification failed:', verifyError);
            return res.status(500).json({ 
                error: 'SMTP verification failed', 
                details: verifyError.message,
                config: {
                    host: process.env.SMTP_HOST || 'Not set',
                    port: process.env.SMTP_PORT || 'Not set',
                    from: process.env.SMTP_FROM || 'Not set',
                    userConfigured: !!process.env.SMTP_USER,
                    passConfigured: !!process.env.SMTP_PASS
                }
            });
        }
        
        // Send test email
        const testMailOptions = {
            from: `"Safe Maternity Test" <${process.env.SMTP_FROM || 'noreply@safe-maternity.com'}>`,
            to: testEmail,
            subject: '✅ Safe Maternity Email Test',
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
                    <h2 style="color: #667eea;">Safe Maternity Email Test</h2>
                    <p>This is a test email to verify that your Brevo email configuration is working correctly.</p>
                    <p><strong>Configuration Details:</strong></p>
                    <ul>
                        <li>SMTP Host: ${process.env.SMTP_HOST || 'Not configured'}</li>
                        <li>SMTP Port: ${process.env.SMTP_PORT || 'Not configured'}</li>
                        <li>From Address: ${process.env.SMTP_FROM || 'Not configured'}</li>
                        <li>Timestamp: ${new Date().toISOString()}</li>
                    </ul>
                    <p style="color: #666; margin-top: 20px;">If you received this email, your Brevo configuration is working! 🎉</p>
                </div>
            `,
            text: `Safe Maternity Email Test\n\nThis is a test email to verify that your Brevo email configuration is working correctly.\n\nIf you received this email, your configuration is working!`
        };
        
        const info = await transporter.sendMail(testMailOptions);
        
        console.log('✅ Test email sent successfully:', info);
        
        res.json({
            success: true,
            message: `Test email sent to ${testEmail}`,
            info: {
                messageId: info.messageId,
                accepted: info.accepted,
                response: info.response
            }
        });
        
    } catch (error) {
        console.error('Test email error:', error);
        res.status(500).json({ 
            error: 'Failed to send test email',
            details: error.message
        });
    }
});

// Logout
router.post('/logout', async (req, res) => {
    try {
        const token = req.header('Authorization')?.replace('Bearer ', '') || 
                     req.session?.token;
        const sessionId = req.session?.sessionId;
        const userId = req.session?.userId;
        
        // Remove session from user's active sessions
        if (userId && sessionId) {
            const user = await User.findById(userId);
            if (user) {
                await user.removeSession(sessionId);
            }
        }
        
        req.logout((err) => {
            if (err) {
                return res.status(500).json({ error: 'Failed to logout' });
            }
            req.session.destroy();
            res.json({ success: true });
        });
    } catch (error) {
        console.error('Logout error:', error);
        res.status(500).json({ error: 'Failed to logout' });
    }
});


// Get current user
router.get('/me', async (req, res) => {
    try {
        const token = req.header('Authorization')?.replace('Bearer ', '') || 
                     req.session?.token;

        if (!token) {
            return res.status(401).json({ authenticated: false });
        }

        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const user = await User.findById(decoded.userId).select('-searchHistory');

        if (!user) {
            return res.status(401).json({ authenticated: false });
        }

        // Check daily limit for free users
        const hasFreebies = await user.checkDailyLimit();
        
        // Get decrypted profile data
        const profile = user.getProfile();
        
        res.json({
            authenticated: true,
            id: user._id,
            name: user.name,
            email: user.email,
            profilePicture: user.profilePicture,
            isPremium: user.isPremium,
            provider: user.provider,
            dailySearchesRemaining: user.isPremium ? 'unlimited' : (1 - user.dailySearches.count),
            canSearch: user.isPremium || hasFreebies,
            profile: profile,
            affiliateCode: user.affiliateCode,
            affiliatePoints: user.affiliatePoints,
            createdAt: user.createdAt
        });
    } catch (error) {
        res.status(401).json({ authenticated: false });
    }
});

// Get Google Calendar API configuration
router.get('/google-calendar-config', (req, res) => {
    // Only provide config to authenticated premium users
    if (!req.session?.userId) {
        return res.status(401).json({ error: 'Authentication required' });
    }
    
    res.json({
        apiKey: process.env.GOOGLE_CALENDAR_API_KEY || '',
        clientId: process.env.GOOGLE_CALENDAR_CLIENT_ID || '',
        configured: !!(process.env.GOOGLE_CALENDAR_API_KEY && process.env.GOOGLE_CALENDAR_CLIENT_ID)
    });
});

// Get active sessions for the current user
router.get('/sessions', async (req, res) => {
    try {
        const token = req.header('Authorization')?.replace('Bearer ', '') || 
                     req.session?.token;
        const userId = req.session?.userId;
        
        if (!token || !userId) {
            return res.status(401).json({ error: 'Authentication required' });
        }
        
        const user = await User.findById(userId);
        
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }
        
        // Clean expired sessions
        user.cleanExpiredSessions();
        await user.save();
        
        // Format sessions for response
        const sessions = user.activeSessions.map(session => ({
            sessionId: session.sessionId,
            device: session.deviceInfo?.device || 'Unknown',
            browser: session.deviceInfo?.browser || 'Unknown',
            os: session.deviceInfo?.os || 'Unknown',
            ipAddress: session.ipAddress || 'Unknown',
            location: session.location?.city ? 
                `${session.location.city}, ${session.location.country}` : 'Unknown',
            createdAt: session.createdAt,
            lastActivity: session.lastActivity,
            isCurrent: session.token === token
        }));
        
        res.json({
            sessions,
            maxSessions: user.getMaxSessions(),
            accountType: user.isPremium ? 'Premium' : 'Free'
        });
    } catch (error) {
        console.error('Get sessions error:', error);
        res.status(500).json({ error: 'Failed to get sessions' });
    }
});

// Revoke a specific session
router.delete('/sessions/:sessionId', async (req, res) => {
    try {
        const token = req.header('Authorization')?.replace('Bearer ', '') || 
                     req.session?.token;
        const userId = req.session?.userId;
        const { sessionId } = req.params;
        
        if (!token || !userId) {
            return res.status(401).json({ error: 'Authentication required' });
        }
        
        const user = await User.findById(userId);
        
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }
        
        // Check if session exists
        const sessionToRemove = user.activeSessions.find(s => s.sessionId === sessionId);
        if (!sessionToRemove) {
            return res.status(404).json({ error: 'Session not found' });
        }
        
        // Don't allow removing current session through this endpoint
        if (sessionToRemove.token === token) {
            return res.status(400).json({ error: 'Cannot revoke current session. Use logout instead.' });
        }
        
        // Remove the session
        await user.removeSession(sessionId);
        
        res.json({ success: true, message: 'Session revoked successfully' });
    } catch (error) {
        console.error('Revoke session error:', error);
        res.status(500).json({ error: 'Failed to revoke session' });
    }
});

// Revoke all sessions except current
router.post('/sessions/revoke-all', async (req, res) => {
    try {
        const token = req.header('Authorization')?.replace('Bearer ', '') || 
                     req.session?.token;
        const userId = req.session?.userId;
        
        if (!token || !userId) {
            return res.status(401).json({ error: 'Authentication required' });
        }
        
        const user = await User.findById(userId);
        
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }
        
        // Remove all sessions except the current one
        await user.removeAllSessions(token);
        
        res.json({ success: true, message: 'All other sessions revoked successfully' });
    } catch (error) {
        console.error('Revoke all sessions error:', error);
        res.status(500).json({ error: 'Failed to revoke sessions' });
    }
});

// Email diagnostics endpoint (admin only)
router.get('/email-diagnostics', async (req, res) => {
    try {
        const adminToken = req.query.token || req.headers['x-admin-token'];
        
        // Simple admin authentication - in production, use proper admin auth
        if (process.env.NODE_ENV === 'production' && adminToken !== process.env.ADMIN_TOKEN) {
            return res.status(403).json({ error: 'Unauthorized' });
        }
        
        // Get magic link token stats from database
        let tokenStats = {
            total: 0,
            active: 0,
            expired: 0,
            used: 0
        };
        let recentTokens = [];
        
        try {
            const now = new Date();
            tokenStats.total = await MagicLinkToken.countDocuments();
            tokenStats.active = await MagicLinkToken.countDocuments({ 
                expires: { $gt: now },
                used: false
            });
            tokenStats.expired = await MagicLinkToken.countDocuments({ 
                expires: { $lte: now }
            });
            tokenStats.used = await MagicLinkToken.countDocuments({ 
                used: true
            });
            
            // Get recent tokens
            const tokens = await MagicLinkToken.find()
                .sort({ createdAt: -1 })
                .limit(10)
                .lean();
            
            recentTokens = tokens.map(t => ({
                token: t.token.substring(0, 8) + '...',
                email: t.email,
                requestId: t.requestId,
                createdAt: t.createdAt,
                expires: t.expires,
                used: t.used,
                expired: new Date() >= t.expires
            }));
        } catch (dbError) {
            console.error('Failed to fetch token stats:', dbError);
        }
        
        const diagnostics = {
            timestamp: new Date().toISOString(),
            environment: process.env.NODE_ENV,
            configuration: {
                smtp: {
                    host: process.env.SMTP_HOST || 'Not configured',
                    port: process.env.SMTP_PORT || 'Not configured',
                    from: process.env.SMTP_FROM || 'Not configured',
                    user: process.env.SMTP_USER ? `${process.env.SMTP_USER.substring(0, 15)}...` : 'Not configured',
                    pass: process.env.SMTP_PASS ? 'Configured' : 'Not configured',
                    secure: false,
                    tls: true
                },
                baseUrl: process.env.BASE_URL || 'https://safe-maternity.com',
                jwtSecret: process.env.JWT_SECRET ? 'Configured' : 'Not configured',
                sessionSecret: process.env.SESSION_SECRET ? 'Configured' : 'Not configured'
            },
            magicLinkTokens: tokenStats,
            recentTokens: recentTokens,
            transporterStatus: 'Unknown',
            testResults: {}
        };
        
        // Test transporter connection
        try {
            console.log('Testing SMTP connection for diagnostics...');
            await transporter.verify();
            diagnostics.transporterStatus = 'Connected';
            diagnostics.testResults.smtpConnection = {
                success: true,
                message: 'SMTP connection verified successfully'
            };
        } catch (verifyError) {
            diagnostics.transporterStatus = 'Failed';
            diagnostics.testResults.smtpConnection = {
                success: false,
                error: verifyError.message,
                code: verifyError.code,
                command: verifyError.command
            };
        }
        
        // Check for common issues
        diagnostics.issues = [];
        
        if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
            diagnostics.issues.push({
                severity: 'critical',
                issue: 'SMTP credentials not configured',
                solution: 'Set SMTP_USER and SMTP_PASS environment variables'
            });
        }
        
        if (!process.env.JWT_SECRET) {
            diagnostics.issues.push({
                severity: 'critical',
                issue: 'JWT_SECRET not configured',
                solution: 'Set JWT_SECRET environment variable'
            });
        }
        
        const fromDomain = (process.env.SMTP_FROM || '').split('@')[1];
        const baseUrlDomain = (process.env.BASE_URL || '').replace(/https?:\/\//, '').replace(/\/.*/,'');
        
        if (fromDomain && baseUrlDomain && fromDomain !== baseUrlDomain && !fromDomain.includes(baseUrlDomain)) {
            diagnostics.issues.push({
                severity: 'warning',
                issue: `Domain mismatch: FROM address uses ${fromDomain} but BASE_URL uses ${baseUrlDomain}`,
                solution: 'Use matching domains or verify sender domain in Brevo',
                current: {
                    from: process.env.SMTP_FROM,
                    baseUrl: process.env.BASE_URL
                }
            });
        }
        
        if (process.env.SMTP_FROM && !process.env.SMTP_FROM.includes('@')) {
            diagnostics.issues.push({
                severity: 'critical',
                issue: 'Invalid SMTP_FROM email address',
                solution: 'Set a valid email address for SMTP_FROM'
            });
        }
        
        // Database usage
        diagnostics.memory = {
            magicLinkTokensInDB: tokenStats.total,
            recommendation: 'Magic link tokens are now stored in MongoDB for serverless compatibility'
        };
        
        // Email logs statistics
        try {
            const emailStats = await EmailLog.getStats(24); // Last 24 hours
            diagnostics.emailStats = {
                last24Hours: emailStats,
                recentFailures: await EmailLog.getFailedLogs(1), // Last hour
                totalLogsInDB: await EmailLog.countDocuments()
            };
            
            // Get recent email attempts
            const recentLogs = await EmailLog.getRecentLogs(10);
            diagnostics.recentEmailAttempts = recentLogs.map(log => ({
                requestId: log.requestId,
                recipient: log.recipient,
                status: log.status,
                messageId: log.messageId,
                error: log.error ? log.error.message : null,
                createdAt: log.createdAt,
                duration: log.metadata?.duration
            }));
        } catch (dbError) {
            console.error('Failed to fetch email logs:', dbError);
            diagnostics.emailStats = { error: 'Failed to fetch email statistics' };
        }
        
        res.json(diagnostics);
        
    } catch (error) {
        console.error('Email diagnostics error:', error);
        res.status(500).json({ 
            error: 'Failed to run diagnostics',
            message: error.message
        });
    }
});

// Send test email directly (admin only)
router.post('/send-test-email', async (req, res) => {
    try {
        const { to, adminToken } = req.body;
        
        // Admin authentication
        if (process.env.NODE_ENV === 'production' && adminToken !== process.env.ADMIN_TOKEN) {
            return res.status(403).json({ error: 'Unauthorized' });
        }
        
        if (!to || !to.includes('@')) {
            return res.status(400).json({ error: 'Valid email address required' });
        }
        
        const requestId = crypto.randomBytes(8).toString('hex');
        console.log(`[${requestId}] Admin test email requested to: ${to}`);
        
        const testToken = crypto.randomBytes(32).toString('hex');
        const baseUrl = process.env.BASE_URL || 'https://safe-maternity.com';
        const testMagicLink = `${baseUrl}/auth/verify-magic-link?token=${testToken}&test=true`;
        
        const mailOptions = {
            from: `"Safe Maternity Test" <${process.env.SMTP_FROM || 'noreply@safe-maternity.com'}>`,
            to: to,
            subject: `[TEST] Safe Maternity Email Diagnostics - ${new Date().toISOString()}`,
            html: `
                <!DOCTYPE html>
                <html>
                <head>
                    <meta charset="UTF-8">
                    <title>Safe Maternity Email Test</title>
                </head>
                <body style="font-family: Arial, sans-serif; padding: 20px;">
                    <div style="max-width: 600px; margin: 0 auto; border: 2px solid #667eea; padding: 20px; border-radius: 10px;">
                        <h2 style="color: #667eea;">Safe Maternity Email Diagnostics Test</h2>
                        <p><strong>Request ID:</strong> ${requestId}</p>
                        <p><strong>Timestamp:</strong> ${new Date().toISOString()}</p>
                        <p><strong>Environment:</strong> ${process.env.NODE_ENV}</p>
                        <hr style="margin: 20px 0;">
                        <h3>Configuration Details:</h3>
                        <ul>
                            <li><strong>SMTP Host:</strong> ${process.env.SMTP_HOST || 'Not configured'}</li>
                            <li><strong>SMTP Port:</strong> ${process.env.SMTP_PORT || 'Not configured'}</li>
                            <li><strong>From Address:</strong> ${process.env.SMTP_FROM || 'Not configured'}</li>
                            <li><strong>Base URL:</strong> ${baseUrl}</li>
                        </ul>
                        <hr style="margin: 20px 0;">
                        <h3>Test Magic Link:</h3>
                        <p>The following is a TEST magic link (not functional):</p>
                        <a href="${testMagicLink}" style="display: inline-block; padding: 10px 20px; background: #667eea; color: white; text-decoration: none; border-radius: 5px;">
                            Test Magic Link
                        </a>
                        <p style="margin-top: 10px; font-size: 12px; color: #666;">
                            Link URL: ${testMagicLink}
                        </p>
                        <hr style="margin: 20px 0;">
                        <p style="color: #666; font-size: 14px;">
                            This is a diagnostic email to verify email delivery functionality. 
                            If you received this email, the SMTP configuration is working correctly.
                        </p>
                    </div>
                </body>
                </html>
            `,
            text: `Safe Maternity Email Diagnostics Test
            
Request ID: ${requestId}
Timestamp: ${new Date().toISOString()}
Environment: ${process.env.NODE_ENV}

Configuration:
- SMTP Host: ${process.env.SMTP_HOST || 'Not configured'}
- SMTP Port: ${process.env.SMTP_PORT || 'Not configured'}
- From Address: ${process.env.SMTP_FROM || 'Not configured'}
- Base URL: ${baseUrl}

Test Magic Link: ${testMagicLink}

This is a diagnostic email to verify email delivery functionality.`
        };
        
        const startTime = Date.now();
        const info = await transporter.sendMail(mailOptions);
        const duration = Date.now() - startTime;
        
        console.log(`[${requestId}] Test email sent successfully in ${duration}ms`);
        console.log(`[${requestId}] Response:`, info);
        
        res.json({
            success: true,
            requestId,
            duration,
            result: {
                messageId: info.messageId,
                accepted: info.accepted,
                rejected: info.rejected,
                response: info.response,
                envelope: info.envelope
            }
        });
        
    } catch (error) {
        console.error('Send test email error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to send test email',
            message: error.message,
            code: error.code,
            command: error.command,
            response: error.response
        });
    }
});

module.exports = router;