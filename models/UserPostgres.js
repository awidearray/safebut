const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

// Encryption helper functions
const algorithm = 'aes-256-gcm';
const getKey = () => crypto.scryptSync(process.env.ENCRYPTION_KEY || 'default-key-change-this', 'salt', 32);

function encrypt(text) {
    if (!text) return null;
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(algorithm, getKey(), iv);
    let encrypted = cipher.update(JSON.stringify(text), 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const authTag = cipher.getAuthTag();
    return JSON.stringify({ iv: iv.toString('hex'), authTag: authTag.toString('hex'), encrypted });
}

function decrypt(encryptedData) {
    if (!encryptedData) return null;
    try {
        const { iv, authTag, encrypted } = JSON.parse(encryptedData);
        const decipher = crypto.createDecipheriv(algorithm, getKey(), Buffer.from(iv, 'hex'));
        decipher.setAuthTag(Buffer.from(authTag, 'hex'));
        let decrypted = decipher.update(encrypted, 'hex', 'utf8');
        decrypted += decipher.final('utf8');
        return JSON.parse(decrypted);
    } catch (error) {
        console.error('Decryption error:', error);
        return null;
    }
}

const User = sequelize.define('User', {
    id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true
    },
    
    // TON Wallet info
    tonWalletAddress: {
        type: DataTypes.STRING,
        unique: true,
        allowNull: true
    },
    tonPublicKey: {
        type: DataTypes.STRING,
        allowNull: true
    },
    tonChain: {
        type: DataTypes.STRING,
        allowNull: true
    },
    
    // User profile
    name: {
        type: DataTypes.STRING,
        allowNull: false
    },
    username: {
        type: DataTypes.STRING,
        allowNull: true
    },
    email: {
        type: DataTypes.STRING,
        unique: true,
        allowNull: true,
        validate: {
            isEmail: true
        }
    },
    profilePicture: {
        type: DataTypes.STRING,
        allowNull: true
    },
    provider: {
        type: DataTypes.ENUM('email', 'ton'),
        allowNull: false
    },
    
    // Encrypted health profile
    encryptedProfile: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    
    // Baby profiles stored as JSONB
    babyProfiles: {
        type: DataTypes.JSONB,
        defaultValue: []
    },
    
    // Search history stored as JSONB
    searchHistory: {
        type: DataTypes.JSONB,
        defaultValue: []
    },
    
    // Premium features
    isPremium: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    },
    premiumUntil: {
        type: DataTypes.DATE,
        allowNull: true
    },
    lifetimePremium: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    },
    
    // Daily limits
    dailySearches: {
        type: DataTypes.JSONB,
        defaultValue: {
            count: 0,
            lastReset: new Date()
        }
    },
    
    // Referral system
    referredBy: {
        type: DataTypes.UUID,
        allowNull: true
    },
    affiliateCode: {
        type: DataTypes.STRING,
        unique: true,
        allowNull: true
    },
    affiliatePoints: {
        type: DataTypes.INTEGER,
        defaultValue: 0
    },
    referrals: {
        type: DataTypes.JSONB,
        defaultValue: []
    },
    
    // Sessions stored as JSONB (will move to separate table later)
    activeSessions: {
        type: DataTypes.JSONB,
        defaultValue: []
    },
    
    // Timestamps
    lastLogin: {
        type: DataTypes.DATE,
        allowNull: true
    }
}, {
    tableName: 'users',
    timestamps: true,
    hooks: {
        beforeCreate: async (user) => {
            // Generate affiliate code for premium users
            if (user.isPremium && !user.affiliateCode) {
                user.affiliateCode = crypto.randomBytes(4).toString('hex').toUpperCase();
            }
        }
    }
});

// Instance methods
User.prototype.setProfile = function(profileData) {
    if (!profileData) {
        this.encryptedProfile = null;
        return;
    }
    this.encryptedProfile = encrypt(profileData);
};

User.prototype.getProfile = function() {
    if (!this.encryptedProfile) return null;
    return decrypt(this.encryptedProfile);
};

User.prototype.addSearchToHistory = async function(searchData) {
    if (!this.searchHistory) this.searchHistory = [];
    
    const searchEntry = {
        id: crypto.randomBytes(16).toString('hex'),
        query: searchData.query,
        category: searchData.category,
        result: searchData.result,
        timestamp: new Date(),
        responseTime: searchData.responseTime,
        cached: searchData.cached || false
    };
    
    // Keep only last 100 searches
    this.searchHistory = [searchEntry, ...this.searchHistory].slice(0, 100);
    await this.save();
    return searchEntry;
};

User.prototype.checkDailyLimit = async function() {
    if (this.isPremium || this.lifetimePremium) return true;
    
    const now = new Date();
    const lastReset = new Date(this.dailySearches.lastReset);
    const hoursSinceReset = (now - lastReset) / (1000 * 60 * 60);
    
    if (hoursSinceReset >= 24) {
        this.dailySearches = {
            count: 0,
            lastReset: now
        };
        await this.save();
        return true;
    }
    
    return this.dailySearches.count < 1;
};

User.prototype.incrementDailySearches = async function() {
    if (this.isPremium || this.lifetimePremium) return;
    
    const now = new Date();
    const lastReset = new Date(this.dailySearches.lastReset);
    const hoursSinceReset = (now - lastReset) / (1000 * 60 * 60);
    
    if (hoursSinceReset >= 24) {
        this.dailySearches = {
            count: 1,
            lastReset: now
        };
    } else {
        this.dailySearches.count += 1;
    }
    
    await this.save();
};

User.prototype.addSession = async function(sessionData) {
    // Check session limit (2 for free, 5 for premium)
    const maxSessions = this.isPremium ? 5 : 2;
    
    if (!this.activeSessions) this.activeSessions = [];
    
    // Clean expired sessions
    this.cleanExpiredSessions();
    
    if (this.activeSessions.length >= maxSessions) {
        const accountType = this.isPremium ? 'Premium' : 'Free';
        throw new Error(`Maximum ${maxSessions} concurrent sessions allowed for ${accountType} accounts. Please logout from another device.`);
    }
    
    const session = {
        ...sessionData,
        createdAt: new Date(),
        lastActivity: new Date(),
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) // 30 days
    };
    
    this.activeSessions.push(session);
    await this.save();
    return session;
};

User.prototype.removeSession = async function(sessionId) {
    if (!this.activeSessions) return;
    
    this.activeSessions = this.activeSessions.filter(s => s.sessionId !== sessionId);
    await this.save();
};

User.prototype.cleanExpiredSessions = function() {
    if (!this.activeSessions) return;
    
    const now = new Date();
    this.activeSessions = this.activeSessions.filter(session => {
        const expiresAt = new Date(session.expiresAt);
        return expiresAt > now;
    });
};

User.prototype.getMaxSessions = function() {
    return this.isPremium ? 5 : 2;
};

// Static methods
User.findByEmail = function(email) {
    return this.findOne({ 
        where: { 
            email: email.toLowerCase() 
        } 
    });
};

User.findByTonWallet = function(address) {
    return this.findOne({ 
        where: { 
            tonWalletAddress: address 
        } 
    });
};

User.parseUserAgent = function(userAgent) {
    if (!userAgent) return { device: 'Unknown', browser: 'Unknown', os: 'Unknown' };
    
    // Simple parsing - can be enhanced with a proper user-agent parser
    let device = 'Desktop';
    let browser = 'Unknown';
    let os = 'Unknown';
    
    // Detect device
    if (/Mobile|Android|iPhone|iPad/i.test(userAgent)) {
        device = /iPad/i.test(userAgent) ? 'Tablet' : 'Mobile';
    }
    
    // Detect browser
    if (/Chrome/i.test(userAgent) && !/Edge/i.test(userAgent)) browser = 'Chrome';
    else if (/Safari/i.test(userAgent) && !/Chrome/i.test(userAgent)) browser = 'Safari';
    else if (/Firefox/i.test(userAgent)) browser = 'Firefox';
    else if (/Edge/i.test(userAgent)) browser = 'Edge';
    
    // Detect OS
    if (/Windows/i.test(userAgent)) os = 'Windows';
    else if (/Mac OS|Macintosh/i.test(userAgent)) os = 'macOS';
    else if (/Linux/i.test(userAgent)) os = 'Linux';
    else if (/Android/i.test(userAgent)) os = 'Android';
    else if (/iOS|iPhone|iPad/i.test(userAgent)) os = 'iOS';
    
    return { device, browser, os };
};

module.exports = User;