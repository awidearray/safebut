const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

const EmailLog = sequelize.define('EmailLog', {
    id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true
    },
    
    requestId: {
        type: DataTypes.STRING,
        allowNull: false,
        index: true
    },
    
    type: {
        type: DataTypes.ENUM('magic_link', 'test', 'notification', 'other'),
        defaultValue: 'magic_link'
    },
    
    recipient: {
        type: DataTypes.STRING,
        allowNull: false,
        index: true
    },
    
    subject: {
        type: DataTypes.STRING,
        allowNull: false
    },
    
    status: {
        type: DataTypes.ENUM('pending', 'sent', 'delivered', 'failed', 'bounced', 'rejected'),
        defaultValue: 'pending',
        index: true
    },
    
    provider: {
        type: DataTypes.STRING,
        defaultValue: 'brevo'
    },
    
    messageId: {
        type: DataTypes.STRING,
        index: true,
        allowNull: true
    },
    
    smtpResponse: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    
    error: {
        type: DataTypes.JSONB,
        allowNull: true
    },
    
    metadata: {
        type: DataTypes.JSONB,
        defaultValue: {}
    },
    
    brevoDetails: {
        type: DataTypes.JSONB,
        allowNull: true
    },
    
    events: {
        type: DataTypes.JSONB,
        defaultValue: []
    },
    
    retryCount: {
        type: DataTypes.INTEGER,
        defaultValue: 0
    },
    
    nextRetryAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    
    deliveredAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    
    openedAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    
    clickedAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    
    bouncedAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    
    failedAt: {
        type: DataTypes.DATE,
        allowNull: true
    }
}, {
    tableName: 'email_logs',
    timestamps: true,
    indexes: [
        {
            fields: ['createdAt']
        },
        {
            fields: ['status', 'createdAt']
        },
        {
            fields: ['recipient', 'createdAt']
        }
    ]
});

// Instance methods
EmailLog.prototype.markAsSent = async function(messageId, response, brevoDetails) {
    this.status = 'sent';
    this.messageId = messageId;
    this.smtpResponse = response;
    if (brevoDetails) {
        this.brevoDetails = brevoDetails;
    }
    
    const events = this.events || [];
    events.push({
        type: 'sent',
        timestamp: new Date(),
        details: { messageId, response }
    });
    this.events = events;
    
    return this.save();
};

EmailLog.prototype.markAsFailed = async function(error) {
    this.status = 'failed';
    this.failedAt = new Date();
    this.error = {
        message: error.message,
        code: error.code,
        stack: error.stack,
        response: error.response
    };
    
    const events = this.events || [];
    events.push({
        type: 'failed',
        timestamp: new Date(),
        details: { error: error.message }
    });
    this.events = events;
    
    return this.save();
};

EmailLog.prototype.markAsDelivered = async function() {
    this.status = 'delivered';
    this.deliveredAt = new Date();
    
    const events = this.events || [];
    events.push({
        type: 'delivered',
        timestamp: new Date()
    });
    this.events = events;
    
    return this.save();
};

EmailLog.prototype.markAsOpened = async function() {
    if (!this.openedAt) {
        this.openedAt = new Date();
        
        const events = this.events || [];
        events.push({
            type: 'opened',
            timestamp: new Date()
        });
        this.events = events;
        
        return this.save();
    }
};

EmailLog.prototype.markAsClicked = async function() {
    if (!this.clickedAt) {
        this.clickedAt = new Date();
        
        const events = this.events || [];
        events.push({
            type: 'clicked',
            timestamp: new Date()
        });
        this.events = events;
        
        return this.save();
    }
};

EmailLog.prototype.markAsBounced = async function(reason) {
    this.status = 'bounced';
    this.bouncedAt = new Date();
    
    const events = this.events || [];
    events.push({
        type: 'bounced',
        timestamp: new Date(),
        details: { reason }
    });
    this.events = events;
    
    return this.save();
};

EmailLog.prototype.scheduleRetry = async function(delayMinutes = 5) {
    this.retryCount++;
    this.nextRetryAt = new Date(Date.now() + delayMinutes * 60 * 1000);
    return this.save();
};

// Static methods
EmailLog.getRecentLogs = function(limit = 50) {
    return this.findAll({
        order: [['createdAt', 'DESC']],
        limit,
        attributes: {
            exclude: ['events', 'brevoDetails']
        }
    });
};

EmailLog.getLogsByRecipient = function(recipient, limit = 20) {
    return this.findAll({
        where: { 
            recipient: recipient.toLowerCase() 
        },
        order: [['createdAt', 'DESC']],
        limit
    });
};

EmailLog.getFailedLogs = function(hours = 24) {
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);
    return this.findAll({
        where: {
            status: 'failed',
            createdAt: {
                [sequelize.Sequelize.Op.gte]: since
            }
        },
        order: [['createdAt', 'DESC']]
    });
};

EmailLog.getStats = async function(hours = 24) {
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);
    
    const stats = await this.findAll({
        where: {
            createdAt: {
                [sequelize.Sequelize.Op.gte]: since
            }
        },
        attributes: [
            'status',
            [sequelize.Sequelize.fn('COUNT', sequelize.Sequelize.col('id')), 'count']
        ],
        group: ['status'],
        raw: true
    });
    
    const result = {
        total: 0,
        sent: 0,
        delivered: 0,
        failed: 0,
        bounced: 0,
        pending: 0
    };
    
    stats.forEach(stat => {
        result[stat.status] = parseInt(stat.count);
        result.total += parseInt(stat.count);
    });
    
    return result;
};

EmailLog.cleanOldLogs = async function(daysToKeep = 30) {
    const cutoffDate = new Date(Date.now() - daysToKeep * 24 * 60 * 60 * 1000);
    return this.destroy({
        where: {
            createdAt: {
                [sequelize.Sequelize.Op.lt]: cutoffDate
            },
            status: {
                [sequelize.Sequelize.Op.in]: ['delivered', 'bounced', 'failed']
            }
        }
    });
};

module.exports = EmailLog;