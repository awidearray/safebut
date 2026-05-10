require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const axios = require('axios');
const mongoose = require('mongoose');
const session = require('express-session');
const MongoStore = require('connect-mongo');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const User = require('./models/User');

const app = express();
const PORT = process.env.PORT || 3000;

// Production middleware
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:", "blob:", "https:"],
            fontSrc: ["'self'", "data:"],
            connectSrc: ["'self'", "http://localhost:*", "https://dev.shroud.us"]
        }
    }
}));
app.use(compression());
app.use(morgan('combined'));

// Behind a proxy settings
app.set('trust proxy', true);

// Enhanced rate limiters
const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    message: 'Too many requests from this IP, please try again later.',
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => {
        // Skip rate limiting for health checks
        return req.path === '/api/health';
    }
});

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5,
    skipSuccessfulRequests: true
});

// MongoDB connection with retry logic
const connectWithRetry = () => {
    const mongoUri = process.env.MONGODB_URI || process.env.mongodb_uri || 'mongodb://localhost:27017/safematernity';
    
    mongoose.connect(mongoUri, {
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 45000,
    }).then(() => {
        console.log('MongoDB connected successfully');
    }).catch(err => {
        console.error('MongoDB connection error:', err.message);
        console.log('Retrying MongoDB connection in 5 seconds...');
        setTimeout(connectWithRetry, 5000);
    });
};

connectWithRetry();

mongoose.connection.on('disconnected', () => {
    console.log('MongoDB disconnected. Attempting to reconnect...');
    connectWithRetry();
});

mongoose.connection.on('error', (err) => {
    console.error('MongoDB error:', err.message);
});

// Response cache with size limit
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
    
    clear() {
        this.cache.clear();
    }
}

const responseCache = new LRUCache(100);
const CACHE_DURATION = 60 * 60 * 1000;

// Body parsing middleware
app.use(cors());
app.use(express.json({ 
    limit: '10mb',
    verify: (req, res, buf) => {
        req.rawBody = buf.toString('utf8');
    }
}));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// Session configuration
const sessionConfig = {
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { 
        secure: process.env.NODE_ENV === 'production',
        httpOnly: true,
        maxAge: 24 * 60 * 60 * 1000
    }
};

// Use MongoDB store if connected
if (mongoose.connection.readyState === 1) {
    sessionConfig.store = MongoStore.create({
        client: mongoose.connection.getClient(),
        touchAfter: 24 * 3600
    });
}

app.use(session(sessionConfig));

// Serve static files
app.use(express.static(path.join(__dirname), {
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.css')) {
            res.setHeader('Content-Type', 'text/css');
        } else if (filePath.endsWith('.js')) {
            res.setHeader('Content-Type', 'application/javascript');
        } else if (filePath.endsWith('.json')) {
            res.setHeader('Content-Type', 'application/json');
        }
        if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
    }
}));

// Enhanced authentication middleware
const authenticateUser = async (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    
    if (!token) {
        return res.status(401).json({ error: 'No token provided' });
    }
    
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
        return res.status(503).json({ error: 'Authentication service unavailable' });
    }
    
    jwt.verify(token, jwtSecret, async (err, decoded) => {
        if (err) {
            return res.status(401).json({ error: 'Invalid or expired token' });
        }
        
        req.userId = decoded.userId || decoded.id;
        req.user = {
            _id: decoded.userId || decoded.id,
            email: decoded.email,
            isPremium: decoded.isPremium || false
        };
        
        // Try to fetch full user data if MongoDB is available
        if (mongoose.connection.readyState === 1) {
            const user = await User.findById(req.userId).lean();
            if (user) {
                req.user = user;
            }
        }
        
        next();
    });
};

// Import routes
const authRoutes = require('./routes/auth');
const affiliateRoutes = require('./routes/affiliate');
const paymentRoutes = require('./routes/payment');

app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/affiliate', apiLimiter, affiliateRoutes);
app.use('/api/payment', apiLimiter, paymentRoutes);

// Health check endpoint
app.get('/api/health', (req, res) => {
    const health = {
        status: 'ok',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        environment: process.env.NODE_ENV || 'development',
        mongodb: {
            connected: mongoose.connection.readyState === 1,
            state: ['disconnected', 'connected', 'connecting', 'disconnecting'][mongoose.connection.readyState]
        },
        memory: process.memoryUsage(),
        cache: {
            size: responseCache.cache.size,
            maxSize: responseCache.maxSize
        }
    };
    
    const statusCode = health.mongodb.connected || process.env.NODE_ENV === 'development' ? 200 : 503;
    res.status(statusCode).json(health);
});

// Main safety check endpoint with enhanced error handling
app.post('/api/check-safety', apiLimiter, async (req, res) => {
    // Validate API key
    if (!process.env.SHROUD_API_KEY) {
        return res.status(503).json({ 
            error: 'Service temporarily unavailable',
            details: 'AI service not configured'
        });
    }

    const { item } = req.body;
    
    // Enhanced input validation
    if (!item || typeof item !== 'string') {
        return res.status(400).json({ 
            error: 'Invalid request: item is required and must be a string' 
        });
    }
    
    const trimmedItem = item.trim();
    if (trimmedItem.length === 0) {
        return res.status(400).json({ 
            error: 'Invalid request: item cannot be empty' 
        });
    }
    
    if (trimmedItem.length > 500) {
        return res.status(400).json({ 
            error: 'Invalid request: item too long (max 500 characters)' 
        });
    }
    
    // Enhanced sanitization for Unicode and special characters
    const sanitizedItem = trimmedItem
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '') // Remove control characters
        .replace(/[<>]/g, '')
        .replace(/javascript:/gi, '')
        .replace(/on\w+\s*=/gi, '')
        .normalize('NFC'); // Normalize Unicode
    
    // Check cache
    const cacheKey = sanitizedItem.toLowerCase();
    const cached = responseCache.get(cacheKey);
    
    if (cached && (Date.now() - cached.timestamp < CACHE_DURATION)) {
        return res.json(cached.data);
    }
    
    // Get user preferences
    let preferences = req.body.preferences || {};
    if (req.session && req.session.profile) {
        preferences = { ...req.session.profile.preferences, ...preferences };
    }
    
    // Build preference context
    let preferenceContext = '';
    if (preferences.measurementSystem === 'metric') {
        preferenceContext += '\nUse metric units (kg, °C, ml, cm).';
    }
    if (preferences.detailLevel === 'detailed') {
        preferenceContext += '\nProvide comprehensive explanations.';
    }
    
    const isPremium = req.session?.userId || req.user?.isPremium;
    const prompt = isPremium
        ? `Provide a concise, dual safety assessment of "${sanitizedItem}" for both pregnancy and breastfeeding.${preferenceContext}

Respond EXACTLY in this structured format:
PREGNANCY_RISK_SCORE: [1-10]
BREASTFEEDING_RISK_SCORE: [1-10]
PREGNANCY:
SAFETY: [Safe/Caution/Avoid]
WHY: [1 sentence]
TIPS:
- [short tip 1]
- [short tip 2]

BREASTFEEDING:
SAFETY: [Safe/Caution/Avoid]
WHY: [1 sentence]
TIPS:
- [short tip 1]
- [short tip 2]`
        : `Is "${sanitizedItem}" safe during pregnancy?${preferenceContext} Give risk score 1-10 (1=safest, 10=most dangerous). Be brief:
RISK_SCORE: [1-10]
SAFETY: [Safe/Caution/Avoid]
WHY: [1 sentence explanation]
TIPS: [2-3 short practical tips]`;

    const apiUrl = (process.env.SHROUD_HTTP_URL || 'https://dev.shroud.us') + '/v1/chat/completions';
    const requestBody = {
        model: process.env.SHROUD_MODEL || 'Qwen/Qwen3-32B',
        messages: [
            {
                role: 'system',
                content: 'Medical expert. Answer pregnancy safety questions. Brief, factual only.'
            },
            {
                role: 'user',
                content: prompt
            }
        ],
        temperature: 0.1,
        max_tokens: 200
    };

    const startTime = Date.now();
    
    axios.post(apiUrl, requestBody, {
        headers: {
            'Authorization': `Bearer ${process.env.SHROUD_API_KEY}`,
            'Content-Type': 'application/json'
        },
        timeout: 20000, // 20 second timeout
        validateStatus: (status) => status < 500
    }).then(response => {
        const duration = Date.now() - startTime;
        console.log(`AI response received in ${duration}ms`);
        
        if (!response.data?.choices?.[0]?.message?.content) {
            throw new Error('Invalid AI response structure');
        }
        
        const result = response.data.choices[0].message.content;
        
        // Parse risk score
        let riskScore = 5;
        const riskMatch = result.match(/(?:PREGNANCY_)?RISK_SCORE:\s*(\d+)/);
        if (riskMatch) {
            riskScore = Math.min(10, Math.max(1, parseInt(riskMatch[1])));
        }
        
        const responseData = {
            result: result,
            riskScore: riskScore,
            references: [
                { title: 'Mayo Clinic - Pregnancy Week by Week', url: 'https://www.mayoclinic.org/healthy-lifestyle/pregnancy-week-by-week' },
                { title: 'American Pregnancy Association', url: 'https://americanpregnancy.org/healthy-pregnancy/' },
                { title: 'CDC - Pregnancy Safety', url: 'https://www.cdc.gov/pregnancy/index.html' }
            ]
        };
        
        // Cache the response
        responseCache.set(cacheKey, {
            timestamp: Date.now(),
            data: responseData
        });
        
        res.json(responseData);
    }).catch(error => {
        console.error('AI API Error:', error.message);
        
        // Return a safe default response
        const fallbackResponse = {
            result: `RISK_SCORE: 5\nSAFETY: Caution\nWHY: Unable to analyze "${sanitizedItem}" right now. Please consult your healthcare provider.\nTIPS: Always consult your doctor for personalized advice.`,
            riskScore: 5,
            references: [
                { title: 'Mayo Clinic', url: 'https://www.mayoclinic.org' },
                { title: 'CDC', url: 'https://www.cdc.gov' }
            ],
            error: 'Service temporarily unavailable. Please try again.'
        };
        
        res.status(503).json(fallbackResponse);
    });
});

// Baby profile endpoints
app.get('/api/baby-profiles', authenticateUser, async (req, res) => {
    if (mongoose.connection.readyState !== 1) {
        return res.status(503).json({ error: 'Database unavailable' });
    }
    
    const user = await User.findById(req.userId);
    res.json(user?.babyProfiles || []);
});

app.post('/api/baby-profiles', authenticateUser, async (req, res) => {
    if (mongoose.connection.readyState !== 1) {
        return res.status(503).json({ error: 'Database unavailable' });
    }
    
    const user = await User.findById(req.userId);
    if (!user) {
        return res.status(404).json({ error: 'User not found' });
    }
    
    user.babyProfiles.push(req.body);
    await user.save();
    res.json(user.babyProfiles[user.babyProfiles.length - 1]);
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error('Unhandled error:', err);
    
    // Don't leak error details in production
    const message = process.env.NODE_ENV === 'production' 
        ? 'An error occurred processing your request'
        : err.message;
    
    res.status(err.status || 500).json({
        error: message,
        requestId: req.id
    });
});

// 404 handler
app.use((req, res) => {
    res.status(404).json({ error: 'Endpoint not found' });
});

// Start server with proper configuration
const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Production server running on port ${PORT}`);
    console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
});

// Configure server timeouts
server.timeout = 30000;
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.maxHeadersCount = 100;

// Graceful shutdown
const gracefulShutdown = () => {
    console.log('Shutting down gracefully...');
    
    server.close(() => {
        console.log('HTTP server closed');
        
        if (mongoose.connection.readyState === 1) {
            mongoose.connection.close(false, () => {
                console.log('MongoDB connection closed');
                process.exit(0);
            });
        } else {
            process.exit(0);
        }
    });
    
    // Force shutdown after 10 seconds
    setTimeout(() => {
        console.error('Could not close connections in time, forcefully shutting down');
        process.exit(1);
    }, 10000);
};

process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

// Handle uncaught errors
process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err);
    gracefulShutdown();
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

module.exports = app;