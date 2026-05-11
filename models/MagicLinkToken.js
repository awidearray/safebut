const mongoose = require('mongoose');

const magicLinkTokenSchema = new mongoose.Schema({
    token: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    email: {
        type: String,
        required: true,
        lowercase: true
    },
    referralCode: {
        type: String,
        default: null
    },
    expires: {
        type: Date,
        required: true,
        index: true
    },
    used: {
        type: Boolean,
        default: false
    },
    requestId: {
        type: String,
        required: true
    },
    createdAt: {
        type: Date,
        default: Date.now
    },
    usedAt: {
        type: Date,
        default: null
    },
    ipAddress: {
        type: String
    },
    userAgent: {
        type: String
    }
});

// Auto-delete expired tokens after 24 hours
magicLinkTokenSchema.index({ expires: 1 }, { expireAfterSeconds: 86400 });

// Static methods
magicLinkTokenSchema.statics.createToken = async function(email, referralCode, requestId, ipAddress, userAgent) {
    const crypto = require('crypto');
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes
    
    const tokenDoc = await this.create({
        token,
        email,
        referralCode,
        expires,
        requestId,
        ipAddress,
        userAgent
    });
    
    return tokenDoc;
};

magicLinkTokenSchema.statics.verifyToken = async function(token) {
    const tokenDoc = await this.findOne({ token });
    
    if (!tokenDoc) {
        return { valid: false, error: 'invalid_token' };
    }
    
    if (tokenDoc.used) {
        return { valid: false, error: 'token_used' };
    }
    
    if (new Date() > tokenDoc.expires) {
        return { valid: false, error: 'token_expired' };
    }
    
    return { valid: true, data: tokenDoc };
};

magicLinkTokenSchema.statics.markAsUsed = async function(token) {
    return this.findOneAndUpdate(
        { token },
        { 
            used: true,
            usedAt: new Date()
        },
        { new: true }
    );
};

magicLinkTokenSchema.statics.cleanupExpired = async function() {
    const now = new Date();
    return this.deleteMany({
        expires: { $lt: now }
    });
};

const MagicLinkToken = mongoose.model('MagicLinkToken', magicLinkTokenSchema);

module.exports = MagicLinkToken;