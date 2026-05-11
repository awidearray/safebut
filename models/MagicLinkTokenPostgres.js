const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const crypto = require('crypto');

const MagicLinkToken = sequelize.define('MagicLinkToken', {
    id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true
    },
    
    token: {
        type: DataTypes.STRING,
        allowNull: false,
        unique: true,
        index: true
    },
    
    email: {
        type: DataTypes.STRING,
        allowNull: false,
        validate: {
            isEmail: true
        }
    },
    
    referralCode: {
        type: DataTypes.STRING,
        allowNull: true
    },
    
    expires: {
        type: DataTypes.DATE,
        allowNull: false,
        index: true
    },
    
    used: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    },
    
    requestId: {
        type: DataTypes.STRING,
        allowNull: false
    },
    
    usedAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    
    ipAddress: {
        type: DataTypes.STRING,
        allowNull: true
    },
    
    userAgent: {
        type: DataTypes.TEXT,
        allowNull: true
    }
}, {
    tableName: 'magic_link_tokens',
    timestamps: true,
    indexes: [
        {
            fields: ['expires']
        },
        {
            fields: ['email', 'createdAt']
        }
    ]
});

// Static methods
MagicLinkToken.createToken = async function(email, referralCode, requestId, ipAddress, userAgent) {
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes
    
    const tokenDoc = await this.create({
        token,
        email: email.toLowerCase(),
        referralCode,
        expires,
        requestId,
        ipAddress,
        userAgent
    });
    
    return tokenDoc;
};

MagicLinkToken.verifyToken = async function(token) {
    const tokenDoc = await this.findOne({ 
        where: { 
            token 
        } 
    });
    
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

MagicLinkToken.markAsUsed = async function(token) {
    const result = await this.update(
        { 
            used: true,
            usedAt: new Date()
        },
        { 
            where: { token },
            returning: true
        }
    );
    
    return result[1] ? result[1][0] : null;
};

MagicLinkToken.cleanupExpired = async function() {
    const now = new Date();
    const result = await this.destroy({
        where: {
            expires: {
                [sequelize.Sequelize.Op.lt]: now
            }
        }
    });
    
    return result;
};

// Cleanup expired tokens periodically (every hour)
if (process.env.NODE_ENV !== 'test') {
    setInterval(async () => {
        try {
            const deleted = await MagicLinkToken.cleanupExpired();
            if (deleted > 0) {
                console.log(`Cleaned up ${deleted} expired magic link tokens`);
            }
        } catch (error) {
            console.error('Error cleaning up expired tokens:', error);
        }
    }, 60 * 60 * 1000); // 1 hour
}

module.exports = MagicLinkToken;