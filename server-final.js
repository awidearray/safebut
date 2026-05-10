require('dotenv').config();

// Core modules
const express = require('express');
const https = require('https');
const http = require('http');
const cors = require('cors');
const path = require('path');
const axios = require('axios');

// Database
const mongoose = require('mongoose');

// Session management
const session = require('express-session');
const MongoStore = require('connect-mongo');
const RedisStore = require('connect-redis').default;
const { createClient } = require('redis');

// Security
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');

// Utilities
const compression = require('compression');
const morgan = require('morgan');

// Services
const logger = require('./config/logger');
const sslConfig = require('./config/ssl');
const BabyMonitorService = require('./services/babyMonitor');
const emailService = require('./services/emailService');
const stripeService = require('./services/stripeService');

// Models
const User = require('./models/User');

// Create Express app
const app = express();
const PORT = process.env.PORT || 3000;
const HTTPS_PORT = process.env.HTTPS_PORT || 3443;

// ====== MIDDLEWARE CONFIGURATION ======

// Security headers
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", "https://js.stripe.com"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:", "blob:", "https:"],
            fontSrc: ["'self'", "data:"],
            connectSrc: ["'self'", "http://localhost:*", "https://dev.shroud.us", "wss:"]
        }
    }
}));

// Compression
app.use(compression());

// Logging
app.use(morgan('combined', { stream: logger.stream }));

// Trust proxy
app.set('trust proxy', true);

// CORS
app.use(cors({
    origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : true,
    credentials: true
}));

// ====== RATE LIMITING ======

const createRateLimiter = (windowMs, max, message) => rateLimit({
    windowMs,
    max,
    message,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
        logger.warn('Rate limit exceeded', { 
            ip: req.ip,
            path: req.path,
            userId: req.userId 
        });
        res.status(429).json({ error: message });
    }
});

const apiLimiter = createRateLimiter(60000, 60, 'Too many API requests');
const authLimiter = createRateLimiter(900000, 5, 'Too many authentication attempts');
const strictLimiter = createRateLimiter(60000, 10, 'Too many requests to sensitive endpoint');

// ====== DATABASE CONNECTION ======

const connectDatabase = async () => {
    const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/safematernity';
    
    const options = {
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 45000,
        maxPoolSize: 10,
        minPoolSize: 2
    };
    
    try {
        await mongoose.connect(mongoUri, options);
        logger.info('MongoDB connected successfully');
    } catch (error) {
        logger.error('MongoDB connection failed:', error);
        setTimeout(connectDatabase, 5000);
    }
};

connectDatabase();

mongoose.connection.on('error', err => {
    logger.error('MongoDB error:', err);
});

mongoose.connection.on('disconnected', () => {
    logger.warn('MongoDB disconnected, attempting reconnection...');
    connectDatabase();
});

// ====== SESSION CONFIGURATION ======

const getSessionStore = async () => {
    // Try Redis first
    if (process.env.REDIS_URL) {
        try {
            const redisClient = createClient({
                url: process.env.REDIS_URL,
                legacyMode: false
            });
            
            await redisClient.connect();
            
            redisClient.on('error', err => logger.error('Redis error:', err));
            
            logger.info('Redis connected for session storage');
            
            return new RedisStore({
                client: redisClient,
                prefix: 'sess:',
                ttl: 86400
            });
        } catch (error) {
            logger.warn('Redis connection failed, falling back to MongoDB:', error.message);
        }
    }
    
    // Fall back to MongoDB if connected
    if (mongoose.connection.readyState === 1) {
        return MongoStore.create({
            client: mongoose.connection.getClient(),
            touchAfter: 24 * 3600
        });
    }
    
    // Default to memory store (development only)
    logger.warn('Using memory store for sessions (not suitable for production)');
    return null;
};

// Configure session
(async () => {
    const sessionStore = await getSessionStore();
    
    app.use(session({
        secret: process.env.SESSION_SECRET || (() => {
            if (process.env.NODE_ENV === 'production') {
                throw new Error('SESSION_SECRET is required in production');
            }
            return 'dev-secret';
        })(),
        resave: false,
        saveUninitialized: false,
        store: sessionStore,
        cookie: {
            secure: process.env.NODE_ENV === 'production',
            httpOnly: true,
            maxAge: 24 * 60 * 60 * 1000,
            sameSite: 'lax'
        },
        name: 'sid'
    }));
})();

// ====== BODY PARSING ======

app.use(express.json({ 
    limit: '10mb',
    verify: (req, res, buf) => {
        req.rawBody = buf.toString('utf8');
    }
}));

app.use(express.urlencoded({ 
    limit: '10mb', 
    extended: true 
}));

// ====== STATIC FILES ======

app.use(express.static(path.join(__dirname), {
    maxAge: '1d',
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
        }
    }
}));

// ====== AUTHENTICATION MIDDLEWARE ======

const authenticateUser = async (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    
    if (!token) {
        return res.status(401).json({ error: 'Authentication required' });
    }
    
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
        logger.error('JWT_SECRET not configured');
        return res.status(503).json({ error: 'Authentication service unavailable' });
    }
    
    jwt.verify(token, jwtSecret, async (err, decoded) => {
        if (err) {
            logger.warn('Invalid JWT token', { error: err.message });
            return res.status(401).json({ error: 'Invalid or expired token' });
        }
        
        req.userId = decoded.userId || decoded.id;
        req.user = decoded;
        
        // Fetch full user data if available
        if (mongoose.connection.readyState === 1) {
            try {
                const user = await User.findById(req.userId).lean();
                if (user) {
                    req.user = user;
                }
            } catch (error) {
                logger.error('Error fetching user data:', error);
            }
        }
        
        next();
    });
};

// ====== RESPONSE CACHE ======

class LRUCache {
    constructor(maxSize = 100) {
        this.cache = new Map();
        this.maxSize = maxSize;
    }
    
    get(key) {
        if (!this.cache.has(key)) return null;
        const value = this.cache.get(key);
        this.cache.delete(key);
        this.cache.set(key, value);
        return value;
    }
    
    set(key, value) {
        if (this.cache.has(key)) {
            this.cache.delete(key);
        } else if (this.cache.size >= this.maxSize) {
            const firstKey = this.cache.keys().next().value;
            this.cache.delete(firstKey);
        }
        this.cache.set(key, value);
    }
}

const responseCache = new LRUCache(500);
const CACHE_DURATION = 3600000;

// ====== ROUTES ======

// Health check
app.get('/api/health', (req, res) => {
    const health = {
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        environment: process.env.NODE_ENV || 'development',
        services: {
            mongodb: mongoose.connection.readyState === 1,
            redis: !!process.env.REDIS_URL,
            email: !!process.env.SMTP_HOST,
            stripe: !!process.env.STRIPE_SECRET_KEY,
            websocket: !!global.babyMonitor
        },
        memory: process.memoryUsage(),
        cache: {
            size: responseCache.cache.size
        }
    };
    
    const allHealthy = health.services.mongodb || process.env.NODE_ENV !== 'production';
    res.status(allHealthy ? 200 : 503).json(health);
});

// Main safety check endpoint
app.post('/api/check-safety', apiLimiter, async (req, res) => {
    const startTime = Date.now();
    
    try {
        if (!process.env.SHROUD_API_KEY) {
            throw new Error('AI service not configured');
        }
        
        const { item, preferences } = req.body;
        
        // Validation
        if (!item || typeof item !== 'string' || !item.trim()) {
            return res.status(400).json({ error: 'Valid item required' });
        }
        
        const sanitizedItem = item
            .trim()
            .substring(0, 500)
            .replace(/[\x00-\x1F\x7F]/g, '')
            .normalize('NFC');
        
        // Check cache
        const cacheKey = `${sanitizedItem.toLowerCase()}_${JSON.stringify(preferences || {})}`;
        const cached = responseCache.get(cacheKey);
        
        if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
            logger.info('Cache hit', { item: sanitizedItem, duration: Date.now() - startTime });
            return res.json(cached.data);
        }
        
        // Build AI prompt
        const isPremium = req.user?.isPremium || req.session?.isPremium;
        const prompt = buildPrompt(sanitizedItem, preferences, isPremium);
        
        // Call AI API
        const response = await callAIAPI(prompt);
        
        // Parse and cache response
        const result = parseAIResponse(response);
        responseCache.set(cacheKey, { timestamp: Date.now(), data: result });
        
        logger.info('Safety check completed', { 
            item: sanitizedItem,
            duration: Date.now() - startTime,
            cached: false
        });
        
        res.json(result);
    } catch (error) {
        logger.error('Safety check error:', error);
        res.status(503).json({
            error: 'Service temporarily unavailable',
            fallback: {
                result: 'Please consult your healthcare provider for safety information.',
                riskScore: 5
            }
        });
    }
});

// Authentication routes
app.post('/api/auth/register', authLimiter, async (req, res) => {
    const { email, password, name } = req.body;
    
    if (!email || !password) {
        return res.status(400).json({ error: 'Email and password required' });
    }
    
    try {
        const existingUser = await User.findOne({ email });
        if (existingUser) {
            return res.status(409).json({ error: 'Email already registered' });
        }
        
        const user = new User({ email, password, name });
        await user.save();
        
        const token = jwt.sign(
            { userId: user._id, email: user.email },
            process.env.JWT_SECRET,
            { expiresIn: '7d' }
        );
        
        await emailService.sendWelcomeEmail(user);
        
        logger.info('User registered', { userId: user._id, email });
        
        res.json({ token, user: user.toJSON() });
    } catch (error) {
        logger.error('Registration error:', error);
        res.status(500).json({ error: 'Registration failed' });
    }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
    const { email, password } = req.body;
    
    try {
        const user = await User.findOne({ email });
        
        if (!user || !await user.comparePassword(password)) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }
        
        const token = jwt.sign(
            { userId: user._id, email: user.email, isPremium: user.isPremium },
            process.env.JWT_SECRET,
            { expiresIn: '7d' }
        );
        
        req.session.userId = user._id;
        req.session.isPremium = user.isPremium;
        
        logger.info('User logged in', { userId: user._id });
        
        res.json({ token, user: user.toJSON() });
    } catch (error) {
        logger.error('Login error:', error);
        res.status(500).json({ error: 'Login failed' });
    }
});

// Password reset
app.post('/api/auth/reset-password', authLimiter, async (req, res) => {
    const { email } = req.body;
    
    try {
        const user = await User.findOne({ email });
        if (!user) {
            // Don't reveal if email exists
            return res.json({ message: 'If email exists, reset link has been sent' });
        }
        
        await emailService.sendPasswordResetEmail(user);
        
        logger.info('Password reset requested', { userId: user._id });
        
        res.json({ message: 'If email exists, reset link has been sent' });
    } catch (error) {
        logger.error('Password reset error:', error);
        res.status(500).json({ error: 'Password reset failed' });
    }
});

// Stripe webhook
app.post('/api/stripe/webhook', 
    express.raw({ type: 'application/json' }), 
    async (req, res) => {
        const signature = req.headers['stripe-signature'];
        
        try {
            await stripeService.handleWebhook(req.body, signature);
            res.json({ received: true });
        } catch (error) {
            logger.error('Stripe webhook error:', error);
            res.status(400).json({ error: 'Webhook processing failed' });
        }
    }
);

// Payment routes
app.post('/api/payment/create-checkout', authenticateUser, async (req, res) => {
    const { priceType } = req.body;
    
    try {
        const session = await stripeService.createCheckoutSession(
            req.user,
            priceType
        );
        
        res.json({ sessionId: session.id, url: session.url });
    } catch (error) {
        logger.error('Checkout creation failed:', error);
        res.status(500).json({ error: 'Checkout creation failed' });
    }
});

// Mount route modules safely
try {
    app.use('/api/auth', require('./routes/auth'));
} catch (error) {
    logger.warn('Auth routes not available:', error.message);
}

try {
    app.use('/api/payment', require('./routes/payment'));
} catch (error) {
    logger.warn('Payment routes not available:', error.message);
}

try {
    app.use('/api/affiliate', require('./routes/affiliate'));
} catch (error) {
    logger.warn('Affiliate routes not available:', error.message);
}

// 404 handler
app.use((req, res) => {
    res.status(404).json({ error: 'Endpoint not found' });
});

// Error handler
app.use((err, req, res, next) => {
    logger.error('Unhandled error:', err);
    
    res.status(err.status || 500).json({
        error: process.env.NODE_ENV === 'production' 
            ? 'An error occurred' 
            : err.message
    });
});

// ====== HELPER FUNCTIONS ======

function buildPrompt(item, preferences, isPremium) {
    let context = '';
    
    if (preferences) {
        if (preferences.measurementSystem === 'metric') {
            context += '\nUse metric units.';
        }
        if (preferences.detailLevel === 'detailed') {
            context += '\nProvide detailed explanation.';
        }
    }
    
    if (isPremium) {
        return `Analyze "${item}" for pregnancy and breastfeeding safety.${context}
Format:
PREGNANCY_RISK_SCORE: [1-10]
BREASTFEEDING_RISK_SCORE: [1-10]
PREGNANCY_SAFETY: [Safe/Caution/Avoid]
BREASTFEEDING_SAFETY: [Safe/Caution/Avoid]
EXPLANATION: [Brief explanation]
TIPS: [2-3 tips]`;
    }
    
    return `Is "${item}" safe during pregnancy?${context}
Format:
RISK_SCORE: [1-10]
SAFETY: [Safe/Caution/Avoid]
EXPLANATION: [Brief]
TIPS: [2-3 tips]`;
}

async function callAIAPI(prompt) {
    const response = await axios.post(
        `${process.env.SHROUD_HTTP_URL || 'https://dev.shroud.us'}/v1/chat/completions`,
        {
            model: process.env.SHROUD_MODEL || 'Qwen/Qwen3-32B',
            messages: [
                { role: 'system', content: 'Medical expert. Brief, factual responses.' },
                { role: 'user', content: prompt }
            ],
            temperature: 0.1,
            max_tokens: 200
        },
        {
            headers: {
                'Authorization': `Bearer ${process.env.SHROUD_API_KEY}`,
                'Content-Type': 'application/json'
            },
            timeout: 20000
        }
    );
    
    return response.data.choices[0].message.content;
}

function parseAIResponse(content) {
    const riskMatch = content.match(/RISK_SCORE:\s*(\d+)/);
    const riskScore = riskMatch ? parseInt(riskMatch[1]) : 5;
    
    return {
        result: content,
        riskScore: Math.min(10, Math.max(1, riskScore)),
        references: [
            { title: 'Mayo Clinic', url: 'https://www.mayoclinic.org' },
            { title: 'CDC', url: 'https://www.cdc.gov' }
        ]
    };
}

// ====== SERVER STARTUP ======

// Create servers
const httpServer = http.createServer(app);

// Initialize WebSocket service
global.babyMonitor = new BabyMonitorService(httpServer);

// Start HTTP server
httpServer.listen(PORT, '0.0.0.0', () => {
    logger.info(`HTTP server running on port ${PORT}`);
});

// Start HTTPS server if configured
if (process.env.SSL_ENABLED === 'true') {
    try {
        const credentials = sslConfig.getCredentials() || sslConfig.generateSelfSignedCert();
        const httpsServer = https.createServer(credentials, app);
        
        httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
            logger.info(`HTTPS server running on port ${HTTPS_PORT}`);
        });
    } catch (error) {
        logger.error('Failed to start HTTPS server:', error);
    }
}

// ====== GRACEFUL SHUTDOWN ======

const gracefulShutdown = (signal) => {
    logger.info(`${signal} received, starting graceful shutdown...`);
    
    httpServer.close(() => {
        logger.info('HTTP server closed');
        
        mongoose.connection.close(false, () => {
            logger.info('MongoDB connection closed');
            process.exit(0);
        });
    });
    
    setTimeout(() => {
        logger.error('Forced shutdown after timeout');
        process.exit(1);
    }, 30000);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Handle errors
process.on('uncaughtException', (error) => {
    logger.error('Uncaught exception:', error);
    gracefulShutdown('uncaughtException');
});

process.on('unhandledRejection', (reason, promise) => {
    logger.error('Unhandled rejection:', { reason, promise });
});

module.exports = app;