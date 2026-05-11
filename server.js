require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const axios = require('axios');
const session = require('express-session');
const jwt = require('jsonwebtoken');
const { testConnection, syncDatabase, User } = require('./models');

const app = express();
const PORT = process.env.PORT || 3000;

// Simple in-memory rate limiter
const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW = 60000; // 1 minute
const RATE_LIMIT_MAX_REQUESTS = 10; // 10 requests per minute

const rateLimit = (req, res, next) => {
    const ip = req.ip || req.connection.remoteAddress;
    const now = Date.now();
    
    if (!rateLimitMap.has(ip)) {
        rateLimitMap.set(ip, { count: 1, resetTime: now + RATE_LIMIT_WINDOW });
        return next();
    }
    
    const limit = rateLimitMap.get(ip);
    
    if (now > limit.resetTime) {
        limit.count = 1;
        limit.resetTime = now + RATE_LIMIT_WINDOW;
        return next();
    }
    
    if (limit.count >= RATE_LIMIT_MAX_REQUESTS) {
        return res.status(429).json({ 
            error: 'Too many requests. Please wait a minute and try again.' 
        });
    }
    
    limit.count++;
    next();
};

// Clean up old entries every 5 minutes
setInterval(() => {
    const now = Date.now();
    for (const [ip, limit] of rateLimitMap.entries()) {
        if (now > limit.resetTime + RATE_LIMIT_WINDOW) {
            rateLimitMap.delete(ip);
        }
    }
}, 5 * 60000);

// Behind a proxy (e.g., Vercel/Heroku), trust proxy to get correct protocol/host
app.set('trust proxy', true);

// Connect to PostgreSQL
let dbConnected = false;
(async () => {
    try {
        await testConnection();
        await syncDatabase();
        dbConnected = true;
        console.log('PostgreSQL connected and synchronized successfully');
    } catch (err) {
        console.warn('PostgreSQL connection failed:', err.message);
        console.warn('Note: User authentication features will not work without database');
        if (process.env.NODE_ENV === 'production' && !process.env.ALLOW_NO_DB) {
            console.error('Failed to connect to database in production. Exiting...');
            process.exit(1);
        }
    }
})();

// Simple in-memory cache
const responseCache = new Map();
const CACHE_DURATION = 60 * 60 * 1000; // 1 hour in milliseconds

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// Session middleware with memory store (fallback when MongoDB is not available)
const sessionConfig = {
    secret: process.env.SESSION_SECRET || (() => { throw new Error('SESSION_SECRET environment variable is required'); })(),
    resave: false,
    saveUninitialized: false,
    cookie: { 
        secure: false, // Set to true if using HTTPS
        maxAge: 24 * 60 * 60 * 1000 // 24 hours
    }
};

// Use PostgreSQL session store if available
if (process.env.DATABASE_URL || process.env.DB_HOST) {
    const pgSession = require('connect-pg-simple')(session);
    sessionConfig.store = new pgSession({
        conString: process.env.DATABASE_URL || 
                  `postgresql://${process.env.DB_USER || 'postgres'}:${process.env.DB_PASSWORD || 'postgres'}@${process.env.DB_HOST || 'localhost'}:${process.env.DB_PORT || 5432}/${process.env.DB_NAME || 'safematernity'}`,
        tableName: 'session',
        ttl: 24 * 60 * 60 // 1 day
    });
}

app.use(session(sessionConfig));

// Add CSP headers middleware
app.use((req, res, next) => {
    res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; " +
        "script-src 'self' 'unsafe-inline' 'unsafe-eval'; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob: https:; " +
        "font-src 'self' data:; " +
        "connect-src 'self' http://localhost:* https://dev.shroud.us;"
    );
    next();
});

// Serve static files with correct MIME types and cache control
app.use(express.static(path.join(__dirname), {
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.css')) {
            res.setHeader('Content-Type', 'text/css');
        } else if (filePath.endsWith('.js')) {
            res.setHeader('Content-Type', 'application/javascript');
        } else if (filePath.endsWith('.json')) {
            res.setHeader('Content-Type', 'application/json');
        } else if (filePath.endsWith('.webmanifest') || filePath.endsWith('manifest.json')) {
            res.setHeader('Content-Type', 'application/manifest+json');
        }
        // Prevent caching of HTML files
        if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
        }
    }
}));

// Authentication middleware
const authenticateUser = async (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    
    if (!token) {
        return res.status(401).json({ error: 'No token provided' });
    }
    
    // First try JWT validation
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
        console.error('JWT_SECRET not configured, authentication disabled');
        return res.status(503).json({ error: 'Authentication service unavailable' });
    }
    
    try {
        // Try to verify as JWT first
        const decoded = jwt.verify(token, jwtSecret);
        
        // Check if database is connected to fetch full user data
        if (dbConnected) {
            try {
                const user = await User.findByPk(decoded.userId || decoded.id);
                if (user) {
                    req.userId = user.id;
                    req.user = user;
                    return next();
                }
            } catch (dbError) {
                console.error('Database lookup failed:', dbError.message);
            }
        }
        
        // Fall back to decoded JWT data if DB unavailable
        req.userId = decoded.userId || decoded.id;
        req.user = {
            id: decoded.userId || decoded.id,
            email: decoded.email,
            isPremium: decoded.isPremium || false
        };
        return next();
        
    } catch (jwtError) {
        // JWT validation failed, try legacy session token if database connected
        if (dbConnected) {
            try {
                // Search for user with matching session token in JSONB
                const { Op } = require('sequelize');
                const user = await User.findOne({
                    where: {
                        activeSessions: {
                            [Op.contains]: [{ token }]
                        }
                    }
                });
                if (user) {
                    req.userId = user.id;
                    req.user = user;
                    return next();
                }
            } catch (dbError) {
                console.error('Legacy token lookup failed:', dbError.message);
            }
        }
        
        // All validation methods failed
        return res.status(401).json({ error: 'Invalid or expired token' });
    }
};

// Import and mount auth routes
const authRoutes = require('./routes/auth');
const affiliateRoutes = require('./routes/affiliate');
app.use('/auth', authRoutes);
app.use('/api/affiliate', affiliateRoutes);

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/app', (req, res) => {
    res.sendFile(path.join(__dirname, 'app.html'));
});

app.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, 'login.html'));
});

app.get('/policy', (req, res) => {
    res.sendFile(path.join(__dirname, 'policy.html'));
});

app.get('/terms', (req, res) => {
    res.sendFile(path.join(__dirname, 'terms.html'));
});

app.get('/safety', (req, res) => {
    res.sendFile(path.join(__dirname, 'safety.html'));
});

app.get('/delete-my-data', (req, res) => {
    res.sendFile(path.join(__dirname, 'delete-my-data.html'));
});

app.get('/guide', (req, res) => {
    res.sendFile(path.join(__dirname, 'guide.html'));
});

// Serve static files explicitly for Vercel
app.get('/styles.css', (req, res) => {
    res.setHeader('Content-Type', 'text/css');
    res.sendFile(path.join(__dirname, 'styles.css'));
});

app.get('/app.js', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript');
    res.sendFile(path.join(__dirname, 'app.js'));
});

app.get('/logo.png', (req, res) => {
    res.setHeader('Content-Type', 'image/png');
    res.sendFile(path.join(__dirname, 'logo.png'));
});

// Keep SVG route for backward compatibility
app.get('/logo.svg', (req, res) => {
    res.setHeader('Content-Type', 'image/svg+xml');
    res.sendFile(path.join(__dirname, 'logo.svg'));
});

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
        rateLimit: {
            activeIPs: rateLimitMap.size,
            maxRequests: RATE_LIMIT_MAX_REQUESTS,
            windowMs: RATE_LIMIT_WINDOW
        }
    };
    
    // Return 503 if critical services are down
    const statusCode = health.mongodb.connected || process.env.NODE_ENV === 'development' ? 200 : 503;
    res.status(statusCode).json(health);
});

app.post('/api/check-safety', rateLimit, async (req, res) => {
    try {
        if (!process.env.SHROUD_API_KEY) {
            console.error('SHROUD_API_KEY is not set in environment variables');
            return res.status(500).json({ error: 'Shroud API key not configured' });
        }

        // API key is loaded but not logged for security

        const { item } = req.body;
        
        // Validate input
        if (!item || typeof item !== 'string') {
            return res.status(400).json({ error: 'Invalid request: item is required and must be a string' });
        }
        
        if (item.trim().length === 0) {
            return res.status(400).json({ error: 'Invalid request: item cannot be empty' });
        }
        
        if (item.length > 500) {
            return res.status(400).json({ error: 'Invalid request: item too long (max 500 characters)' });
        }
        
        // Sanitize input to prevent XSS
        const sanitizedItem = item
            .replace(/[<>]/g, '') // Remove HTML brackets
            .replace(/javascript:/gi, '') // Remove javascript: protocol
            .replace(/on\w+\s*=/gi, '') // Remove event handlers
            .trim();
        
        // Check cache first
        const cacheKey = sanitizedItem.toLowerCase();
        const cached = responseCache.get(cacheKey);
        
        if (cached && (Date.now() - cached.timestamp < CACHE_DURATION)) {
            console.log('Returning cached response for:', cacheKey);
            return res.json(cached.data);
        }

        // Get user profile for preferences from session or request
        let profile = {};
        
        // Try to get profile from session first
        if (req.session && req.session.profile) {
            profile = req.session.profile;
        }
        // Fall back to checking if user sent preferences in request
        else if (req.body.preferences) {
            profile = { preferences: req.body.preferences };
        }
        
        let preferenceContext = '';
        
        if (profile.preferences) {
            const prefs = profile.preferences;
            
            // Measurement preferences
            if (prefs.measurementSystem === 'metric') {
                preferenceContext += '\nUse metric units (kg, °C, ml, cm).';
            } else {
                preferenceContext += '\nUse imperial units (lbs, °F, cups, inches).';
            }
            
            // Caffeine preferences
            if (prefs.caffeineMeasurement === 'milligrams') {
                preferenceContext += '\nFor caffeine, use milligrams (e.g., "200mg limit" instead of "1-2 cups").';
            } else {
                preferenceContext += '\nFor caffeine, use cups/servings (e.g., "1-2 cups" instead of mg amounts).';
            }
            
            // Temperature preferences
            if (prefs.temperatureUnit === 'celsius') {
                preferenceContext += '\nUse Celsius for temperatures.';
            } else {
                preferenceContext += '\nUse Fahrenheit for temperatures.';
            }
            
            // Detail level
            if (prefs.detailLevel === 'detailed') {
                preferenceContext += '\nProvide comprehensive explanations.';
            } else {
                preferenceContext += '\nKeep explanations brief.';
            }
            
            // Language style
            if (prefs.languageStyle === 'scientific') {
                preferenceContext += '\nUse medical terminology.';
            } else {
                preferenceContext += '\nUse simple language.';
            }
            
            // Risk communication
            if (prefs.riskStyle === 'reassuring') {
                preferenceContext += '\nEmphasize safety where appropriate.';
            } else if (prefs.riskStyle === 'cautious') {
                preferenceContext += '\nEmphasize potential risks.';
            } else {
                preferenceContext += '\nPresent balanced information.';
            }
        }

        // Local server: support dual output if the caller is premium via session
        const isPremium = req.session?.userId ? true : false; // local dev heuristic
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
            : `Is "${sanitizedItem}" safe during pregnancy?${preferenceContext} Give risk score 1-10 (1=safest, 10=most dangerous). Follow user preferences for units and style. Be brief:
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
            max_tokens: 150
        };

        console.log('Making request to:', apiUrl);
        console.log('Request body:', JSON.stringify(requestBody, null, 2));

        const response = await axios.post(apiUrl, requestBody, {
            headers: {
                'Authorization': `Bearer ${process.env.SHROUD_API_KEY}`,
                'Content-Type': 'application/json'
            }
        });

        const aiResponse = response.data.choices[0].message.content;
        
        // Parse the response to extract risk score
        // Parse single or dual format
        const pregMatch = aiResponse.match(/PREGNANCY_RISK_SCORE:\s*(\d+)/i);
        const bfMatch = aiResponse.match(/BREASTFEEDING_RISK_SCORE:\s*(\d+)/i);
        if (pregMatch) {
            const pregnancyRiskScore = parseInt(pregMatch[1]) || 5;
            const breastfeedingRiskScore = bfMatch ? parseInt(bfMatch[1]) : null;
            const responseData = {
                result: aiResponse,
                hasBothSections: true,
                pregnancyRiskScore,
                breastfeedingRiskScore,
                references
            };
            // Cache the response
            responseCache.set(cacheKey, {
                data: responseData,
                timestamp: Date.now()
            });
            return res.json(responseData);
        }

        const riskScoreMatch = aiResponse.match(/RISK_SCORE:\s*(\d+)/);
        const riskScore = riskScoreMatch ? parseInt(riskScoreMatch[1]) : 5;
        
        // Generate general pregnancy safety reference links
        const references = [
            { title: 'Mayo Clinic - Pregnancy Week by Week', url: 'https://www.mayoclinic.org/healthy-lifestyle/pregnancy-week-by-week/basics/pregnancy-week-by-week/hlv-20049471' },
            { title: 'American Pregnancy Association', url: 'https://americanpregnancy.org/healthy-pregnancy/' },
            { title: 'CDC - Pregnancy Safety', url: 'https://www.cdc.gov/pregnancy/index.html' }
        ];
        
        const responseData = { 
            result: aiResponse,
            riskScore: riskScore,
            references: references
        };
        
        // Cache the response
        responseCache.set(cacheKey, {
            data: responseData,
            timestamp: Date.now()
        });
        
        // Clean old cache entries periodically
        if (responseCache.size > 100) {
            const now = Date.now();
            for (const [key, value] of responseCache.entries()) {
                if (now - value.timestamp > CACHE_DURATION) {
                    responseCache.delete(key);
                }
            }
        }
        
        res.json(responseData);
    } catch (error) {
        console.error('Shroud AI API error:', error.response?.data || error.message);
        console.error('Status:', error.response?.status);
        console.error('Headers:', error.response?.headers);
        
        // Return a graceful fallback response instead of an error
        const fallbackResponse = `RISK_SCORE: 5
SAFETY: Caution  
WHY: Unable to analyze "${item}" right now due to a temporary service issue.
TIPS: Please try again in a moment, Consult your healthcare provider for specific guidance, Err on the side of caution`;
        
        return res.json({ 
            result: fallbackResponse,
            riskScore: 5,
            references: [
                { title: 'Mayo Clinic - Pregnancy Week by Week', url: 'https://www.mayoclinic.org/healthy-lifestyle/pregnancy-week-by-week/basics/pregnancy-week-by-week/hlv-20049471' },
                { title: 'American Pregnancy Association', url: 'https://americanpregnancy.org/healthy-pregnancy/' },
                { title: 'CDC - Pregnancy Safety', url: 'https://www.cdc.gov/pregnancy/index.html' }
            ]
        });
    }
});

app.post('/api/check-image-safety', async (req, res) => {
    try {
        if (!process.env.SHROUD_API_KEY) {
            return res.status(500).json({ error: 'Shroud API key not configured' });
        }

        const { image } = req.body;
        
        if (!image) {
            return res.status(400).json({ error: 'No image provided' });
        }
        
        const apiUrl = (process.env.SHROUD_HTTP_URL || 'https://dev.shroud.us') + '/v1/chat/completions';
        
        const visionModels = [
            process.env.SHROUD_MODEL || 'Qwen/Qwen3-32B'
        ];

        let lastError = null;
        
        for (const modelName of visionModels) {
            try {
                console.log(`🔍 Attempting image analysis with model: ${modelName}`);
                
                const visionRequestBody = {
                    model: modelName,
                    messages: [
                        {
                            role: 'system',
                            content: 'You are a medical expert analyzing images for pregnancy safety. Provide accurate, evidence-based assessments.'
                        },
                        {
                            role: 'user',
                            content: [
                                {
                                    type: 'text',
                                    text: `Analyze this image and determine if what's shown is safe during pregnancy. Provide:
RISK_SCORE: [1-10, where 1 is safest and 10 is most dangerous]
SAFETY: [Safe/Caution/Avoid]
WHY: [1 sentence explanation of what you see and why it's safe or not]
TIPS: [2-3 short practical tips based on what's in the image]`
                                },
                                {
                                    type: 'image_url',
                                    image_url: {
                                        url: image  // The base64 image data from client
                                    }
                                }
                            ]
                        }
                    ],
                    temperature: 0.3,
                    max_tokens: 200
                };
                
                const response = await axios.post(apiUrl, visionRequestBody, {
                    headers: {
                        'Authorization': `Bearer ${process.env.SHROUD_API_KEY}`,
                        'Content-Type': 'application/json'
                    }
                });

                console.log(`✅ Image analysis successful with model: ${modelName}`);
                
                const aiResponse = response.data.choices[0].message.content;
                const riskScoreMatch = aiResponse.match(/RISK_SCORE:\s*(\d+)/);
                const riskScore = riskScoreMatch ? parseInt(riskScoreMatch[1]) : 5;
                
                const references = [
                    { title: 'Mayo Clinic - Pregnancy Week by Week', url: 'https://www.mayoclinic.org/healthy-lifestyle/pregnancy-week-by-week/basics/pregnancy-week-by-week/hlv-20049471' },
                    { title: 'American Pregnancy Association', url: 'https://americanpregnancy.org/healthy-pregnancy/' },
                    { title: 'CDC - Pregnancy Safety', url: 'https://www.cdc.gov/pregnancy/index.html' }
                ];
                
                return res.json({ 
                    result: aiResponse,
                    riskScore: riskScore,
                    references: references
                });
                
            } catch (visionError) {
                lastError = visionError;
                console.error(`❌ Model ${modelName} failed:`, visionError.response?.data || visionError.message);
            }
        }
        
        // If all models failed, provide a graceful fallback
        console.log('All vision models failed for image analysis, returning graceful fallback');
        const helpfulResponse = `RISK_SCORE: 5
SAFETY: Caution
WHY: We couldn't analyze this image right now. Please try another photo or type what you want to check.
TIPS:
- Use a clear, well-lit photo focusing on one item
- Or type the name of the item (e.g., "coffee", "sushi", "ibuprofen")
- Include brand/type when relevant`;
        
        return res.json({ 
            result: helpfulResponse,
            riskScore: 5,
            references: [
                { title: 'Mayo Clinic - Pregnancy Week by Week', url: 'https://www.mayoclinic.org/healthy-lifestyle/pregnancy-week-by-week/basics/pregnancy-week-by-week/hlv-20049471' },
                { title: 'American Pregnancy Association', url: 'https://americanpregnancy.org/healthy-pregnancy/' },
                { title: 'CDC - Pregnancy Safety', url: 'https://www.cdc.gov/pregnancy/index.html' }
            ]
        });
            
            // Skip the text fallback API call since it won't help
            /*
            try {
                const fallbackRequestBody = {
                    model: 'llama-3.3-70b',
                    messages: [
                        {
                            role: 'system',
                            content: 'Medical expert. Answer pregnancy safety questions about items shown in images. Brief, factual only.'
                        },
                        {
                            role: 'user',
                            content: `An image was uploaded for pregnancy safety analysis. Since I cannot see the image, please provide general guidance:
RISK_SCORE: 5
SAFETY: Caution
WHY: Unable to analyze image directly - please describe what you want to check for specific guidance
TIPS: Take a clear photo in good lighting, or type what you want to check instead of uploading an image`
                        }
                    ],
                    temperature: 0.1,
                    max_tokens: 150
                };
            */
    } catch (error) {
        console.error('Image analysis setup error:', error.message);
        // Final catch-all graceful response
        const generic = `RISK_SCORE: 5\nSAFETY: Caution\nWHY: Unable to analyze the image right now.\nTIPS: Try again with a clearer photo, Good lighting helps, You can also type what you want to check`;
        return res.json({
            result: generic,
            riskScore: 5,
            references: [
                { title: 'Mayo Clinic - Pregnancy Week by Week', url: 'https://www.mayoclinic.org/healthy-lifestyle/pregnancy-week-by-week/basics/pregnancy-week-by-week/hlv-20049471' },
                { title: 'American Pregnancy Association', url: 'https://americanpregnancy.org/healthy-pregnancy/' },
                { title: 'CDC - Pregnancy Safety', url: 'https://www.cdc.gov/pregnancy/index.html' }
            ]
        });
    }
});

// Log Entries API (Premium feature)
app.post('/api/log-entry', async (req, res) => {
    try {
        const authHeader = req.headers.authorization;
        const token = authHeader && authHeader.split(' ')[1];
        
        if (!token) {
            return res.status(401).json({ error: 'Authentication required' });
        }
        
        // Get user from session
        const userId = req.session.userId;
        if (!userId) {
            return res.status(401).json({ error: 'User not found' });
        }
        
        const user = await User.findById(userId);
        
        if (!user || !user.isPremium) {
            return res.status(403).json({ error: 'Premium subscription required' });
        }
        
        const { text, type, audioUrl } = req.body;
        const entry = {
            id: Date.now().toString(),
            date: new Date(),
            text,
            type: type || 'text',
            audioUrl,
            createdAt: new Date()
        };
        
        user.logEntries.push(entry);
        await user.save();
        
        res.json(entry);
    } catch (error) {
        console.error('Error saving log entry:', error);
        res.status(500).json({ error: 'Failed to save log entry' });
    }
});

app.get('/api/log-entries', async (req, res) => {
    try {
        const authHeader = req.headers.authorization;
        const token = authHeader && authHeader.split(' ')[1];
        
        if (!token) {
            return res.status(401).json({ error: 'Authentication required' });
        }
        
        const userId = req.session.userId;
        if (!userId) {
            return res.status(401).json({ error: 'User not found' });
        }
        
        const user = await User.findById(userId);
        
        if (!user || !user.isPremium) {
            return res.status(403).json({ error: 'Premium subscription required' });
        }
        
        res.json(user.logEntries || []);
    } catch (error) {
        console.error('Error loading log entries:', error);
        res.status(500).json({ error: 'Failed to load log entries' });
    }
});

app.post('/api/analyze-log-entry', async (req, res) => {
    try {
        const authHeader = req.headers.authorization;
        const token = authHeader && authHeader.split(' ')[1];
        
        if (!token) {
            return res.status(401).json({ error: 'Authentication required' });
        }
        
        const { text } = req.body;
        
        if (!text) {
            return res.status(400).json({ error: 'Text required for analysis' });
        }
        
        const prompt = `Analyze this pregnancy log entry and provide detailed health insights:
        
Entry: "${text}"

Please provide:
1. Health Assessment - What this might indicate about the pregnancy
2. Important Observations - Key things to note
3. Recommendations - What actions to consider
4. When to Contact Doctor - Any concerning signs

Format as HTML with clear sections and bullet points.`;

        const apiUrl = (process.env.SHROUD_HTTP_URL || 'https://dev.shroud.us') + '/v1/chat/completions';
        const requestBody = {
            model: process.env.SHROUD_MODEL || 'Qwen/Qwen3-32B',
            messages: [
                {
                    role: 'system',
                    content: 'You are a pregnancy health expert providing detailed analysis of pregnancy diary entries. Be thorough, supportive, and medically accurate.'
                },
                {
                    role: 'user',
                    content: prompt
                }
            ],
            temperature: 0.3,
            max_tokens: 500
        };
        
        const response = await axios.post(apiUrl, requestBody, {
            headers: {
                'Authorization': `Bearer ${process.env.SHROUD_API_KEY}`,
                'Content-Type': 'application/json'
            }
        });
        
        const aiResponse = response.data.choices[0].message.content;
        
        res.json({ result: aiResponse });
    } catch (error) {
        console.error('Shroud AI analysis error:', error);
        res.status(500).json({ error: 'Failed to analyze entry' });
    }
});

// Baby profiles API endpoints for Baibai Doula
app.get('/api/baby-profiles', authenticateUser, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        res.json({ profiles: user.babyProfiles || [] });
    } catch (error) {
        console.error('Error fetching baby profiles:', error);
        res.status(500).json({ error: 'Failed to fetch baby profiles' });
    }
});

app.post('/api/baby-profiles', authenticateUser, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        await user.addBabyProfile(req.body);
        res.json({ success: true, profiles: user.babyProfiles });
    } catch (error) {
        console.error('Error adding baby profile:', error);
        res.status(500).json({ error: 'Failed to add baby profile' });
    }
});

app.put('/api/baby-profiles/:id', authenticateUser, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        await user.updateBabyProfile(req.params.id, req.body);
        res.json({ success: true, profiles: user.babyProfiles });
    } catch (error) {
        console.error('Error updating baby profile:', error);
        res.status(500).json({ error: 'Failed to update baby profile' });
    }
});

app.delete('/api/baby-profiles/:id', authenticateUser, async (req, res) => {
    try {
        const user = await User.findById(req.userId);
        await user.removeBabyProfile(req.params.id);
        res.json({ success: true });
    } catch (error) {
        console.error('Error deleting baby profile:', error);
        res.status(500).json({ error: 'Failed to delete baby profile' });
    }
});

// Baby safety check API
app.post('/api/baby-safety', async (req, res) => {
    try {
        if (!process.env.SHROUD_API_KEY) {
            return res.status(500).json({ error: 'Shroud API key not configured' });
        }
        
        const { item, babyAgeMonths, isBreastfeeding } = req.body;
        
        // Construct age-appropriate prompt
        let ageContext = '';
        if (babyAgeMonths !== null && babyAgeMonths !== undefined) {
            if (babyAgeMonths < 1) {
                ageContext = 'newborn (less than 1 month old)';
            } else if (babyAgeMonths < 6) {
                ageContext = `${babyAgeMonths} month${babyAgeMonths > 1 ? 's' : ''} old infant`;
            } else if (babyAgeMonths < 12) {
                ageContext = `${babyAgeMonths} month old baby`;
            } else {
                const years = Math.floor(babyAgeMonths / 12);
                ageContext = `${years} year${years > 1 ? 's' : ''} old toddler`;
            }
        }
        
        const breastfeedingContext = isBreastfeeding ? 
            ' The parent is currently breastfeeding, so also mention if this affects the breastfeeding parent.' : '';
        
        const prompt = `Is "${item}" safe for a ${ageContext || 'baby'}?${breastfeedingContext} 
        
        Provide a detailed safety assessment including:
        1. Overall safety rating (1-10 where 1 is very safe and 10 is very dangerous)
        2. Age-specific recommendations (when it becomes safe if not currently)
        3. Potential risks or concerns
        4. Safe alternatives if applicable
        5. Guidelines for safe use if applicable
        
        Be specific about choking hazards, allergen risks, developmental appropriateness, and any other safety concerns.`;
        
        const apiUrl = (process.env.SHROUD_HTTP_URL || 'https://dev.shroud.us') + '/v1/chat/completions';
        const requestBody = {
            model: process.env.SHROUD_MODEL || 'Qwen/Qwen3-32B',
            messages: [
                {
                    role: 'system',
                    content: 'You are a pediatric safety expert providing detailed, accurate information about baby and child safety. Focus on evidence-based recommendations from pediatric organizations.'
                },
                {
                    role: 'user',
                    content: prompt
                }
            ],
            temperature: 0.3,
            max_tokens: 800
        };
        
        const response = await axios.post(apiUrl, requestBody, {
            headers: {
                'Authorization': `Bearer ${process.env.SHROUD_API_KEY}`,
                'Content-Type': 'application/json'
            }
        });
        
        const aiResponse = response.data.choices[0].message.content;
        
        // Extract risk score from response
        const riskMatch = aiResponse.match(/(?:safety rating|risk score|rating)[:\s]+(\d+)/i);
        const riskScore = riskMatch ? parseInt(riskMatch[1]) : 5;
        
        // Extract age recommendation if present
        let ageRecommendation = null;
        const ageMatch = aiResponse.match(/(?:safe (?:from|after|at)|appropriate (?:from|after|at)|recommended (?:from|after|at))[\s:]+(\d+[\s-]?\w+)/i);
        if (ageMatch) {
            ageRecommendation = `Recommended from: ${ageMatch[1]}`;
        }
        
        res.json({ 
            result: aiResponse,
            riskScore: riskScore,
            ageRecommendation: ageRecommendation
        });
        
    } catch (error) {
        console.error('Shroud AI error:', error);
        res.status(500).json({ error: 'Failed to check baby safety' });
    }
});

// Baby image safety check API
app.post('/api/baby-image-safety', async (req, res) => {
    try {
        if (!process.env.SHROUD_API_KEY) {
            return res.status(500).json({ error: 'Shroud API key not configured' });
        }
        
        const { image, babyAgeMonths, isBreastfeeding } = req.body;
        
        // Construct age context
        let ageContext = '';
        if (babyAgeMonths !== null && babyAgeMonths !== undefined) {
            if (babyAgeMonths < 1) {
                ageContext = 'newborn (less than 1 month old)';
            } else if (babyAgeMonths < 6) {
                ageContext = `${babyAgeMonths} month${babyAgeMonths > 1 ? 's' : ''} old infant`;
            } else if (babyAgeMonths < 12) {
                ageContext = `${babyAgeMonths} month old baby`;
            } else {
                const years = Math.floor(babyAgeMonths / 12);
                ageContext = `${years} year${years > 1 ? 's' : ''} old toddler`;
            }
        }
        
        const breastfeedingContext = isBreastfeeding ? 
            ' The parent is currently breastfeeding, so also mention if this affects the breastfeeding parent.' : '';
        
        const apiUrl = (process.env.SHROUD_HTTP_URL || 'https://dev.shroud.us') + '/v1/chat/completions';
        const requestBody = {
            model: process.env.SHROUD_MODEL || 'Qwen/Qwen3-32B',
            messages: [
                {
                    role: 'system',
                    content: 'You are a pediatric safety expert analyzing images for baby and child safety. Focus on identifying potential hazards, age-appropriateness, and safety concerns.'
                },
                {
                    role: 'user',
                    content: [
                        {
                            type: 'text',
                            text: `Analyze this image for safety for a ${ageContext || 'baby'}.${breastfeedingContext}
                            
                            Provide:
                            1. Identification of what's in the image
                            2. Safety rating (1-10 where 1 is very safe and 10 is very dangerous)
                            3. Specific safety concerns for this age group
                            4. Recommendations for safe use or alternatives
                            5. Age when this becomes appropriate (if not currently safe)`
                        },
                        {
                            type: 'image_url',
                            image_url: {
                                url: image
                            }
                        }
                    ]
                }
            ],
            temperature: 0.3,
            max_tokens: 800
        };
        
        const response = await axios.post(apiUrl, requestBody, {
            headers: {
                'Authorization': `Bearer ${process.env.SHROUD_API_KEY}`,
                'Content-Type': 'application/json'
            }
        });
        
        const aiResponse = response.data.choices[0].message.content;
        
        // Extract risk score
        const riskMatch = aiResponse.match(/(?:safety rating|risk score|rating)[:\s]+(\d+)/i);
        const riskScore = riskMatch ? parseInt(riskMatch[1]) : 5;
        
        res.json({ 
            result: aiResponse,
            riskScore: riskScore
        });
        
    } catch (error) {
        console.error('Shroud AI image analysis error:', error);
        res.status(500).json({ error: 'Failed to analyze image for baby safety' });
    }
});

// Baibai Doula page route
app.get('/baibai', (req, res) => {
    res.sendFile(path.join(__dirname, 'baibai.html'));
});

app.listen(PORT, () => {
    console.log(`Pregnancy Safety Checker is running on http://localhost:${PORT}`);
    console.log(`Open your browser and navigate to http://localhost:${PORT}`);
});