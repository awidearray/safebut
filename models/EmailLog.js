const mongoose = require('mongoose');

const emailLogSchema = new mongoose.Schema({
    requestId: {
        type: String,
        required: true,
        index: true
    },
    type: {
        type: String,
        enum: ['magic_link', 'test', 'notification', 'other'],
        default: 'magic_link'
    },
    recipient: {
        type: String,
        required: true,
        lowercase: true,
        index: true
    },
    subject: {
        type: String,
        required: true
    },
    status: {
        type: String,
        enum: ['pending', 'sent', 'delivered', 'failed', 'bounced', 'rejected'],
        default: 'pending',
        index: true
    },
    provider: {
        type: String,
        default: 'brevo'
    },
    messageId: {
        type: String,
        index: true
    },
    smtpResponse: {
        type: String
    },
    error: {
        message: String,
        code: String,
        stack: String,
        response: String
    },
    metadata: {
        from: String,
        magicLinkToken: String,
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User'
        },
        userAgent: String,
        ipAddress: String,
        duration: Number,
        attempts: {
            type: Number,
            default: 1
        }
    },
    brevoDetails: {
        accepted: [String],
        rejected: [String],
        envelope: mongoose.Schema.Types.Mixed,
        response: String
    },
    events: [{
        type: {
            type: String,
            enum: ['queued', 'sent', 'delivered', 'opened', 'clicked', 'bounced', 'failed', 'deferred', 'spam']
        },
        timestamp: {
            type: Date,
            default: Date.now
        },
        details: mongoose.Schema.Types.Mixed
    }],
    retryCount: {
        type: Number,
        default: 0
    },
    nextRetryAt: {
        type: Date
    },
    deliveredAt: {
        type: Date
    },
    openedAt: {
        type: Date
    },
    clickedAt: {
        type: Date
    },
    bouncedAt: {
        type: Date
    },
    failedAt: {
        type: Date
    }
}, {
    timestamps: true
});

// Indexes for efficient querying
emailLogSchema.index({ createdAt: -1 });
emailLogSchema.index({ status: 1, createdAt: -1 });
emailLogSchema.index({ recipient: 1, createdAt: -1 });
emailLogSchema.index({ messageId: 1 });
emailLogSchema.index({ 'metadata.magicLinkToken': 1 });
emailLogSchema.index({ 'metadata.userId': 1, createdAt: -1 });

// Methods
emailLogSchema.methods.markAsSent = async function(messageId, response, brevoDetails) {
    this.status = 'sent';
    this.messageId = messageId;
    this.smtpResponse = response;
    if (brevoDetails) {
        this.brevoDetails = brevoDetails;
    }
    this.events.push({
        type: 'sent',
        timestamp: new Date(),
        details: { messageId, response }
    });
    return this.save();
};

emailLogSchema.methods.markAsFailed = async function(error) {
    this.status = 'failed';
    this.failedAt = new Date();
    this.error = {
        message: error.message,
        code: error.code,
        stack: error.stack,
        response: error.response
    };
    this.events.push({
        type: 'failed',
        timestamp: new Date(),
        details: { error: error.message }
    });
    return this.save();
};

emailLogSchema.methods.markAsDelivered = async function() {
    this.status = 'delivered';
    this.deliveredAt = new Date();
    this.events.push({
        type: 'delivered',
        timestamp: new Date()
    });
    return this.save();
};

emailLogSchema.methods.markAsOpened = async function() {
    if (!this.openedAt) {
        this.openedAt = new Date();
        this.events.push({
            type: 'opened',
            timestamp: new Date()
        });
        return this.save();
    }
};

emailLogSchema.methods.markAsClicked = async function() {
    if (!this.clickedAt) {
        this.clickedAt = new Date();
        this.events.push({
            type: 'clicked',
            timestamp: new Date()
        });
        return this.save();
    }
};

emailLogSchema.methods.markAsBounced = async function(reason) {
    this.status = 'bounced';
    this.bouncedAt = new Date();
    this.events.push({
        type: 'bounced',
        timestamp: new Date(),
        details: { reason }
    });
    return this.save();
};

emailLogSchema.methods.scheduleRetry = async function(delayMinutes = 5) {
    this.retryCount++;
    this.nextRetryAt = new Date(Date.now() + delayMinutes * 60 * 1000);
    return this.save();
};

// Static methods
emailLogSchema.statics.getRecentLogs = function(limit = 50) {
    return this.find()
        .sort({ createdAt: -1 })
        .limit(limit)
        .select('-events -brevoDetails')
        .lean();
};

emailLogSchema.statics.getLogsByRecipient = function(recipient, limit = 20) {
    return this.find({ recipient: recipient.toLowerCase() })
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();
};

emailLogSchema.statics.getFailedLogs = function(hours = 24) {
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);
    return this.find({
        status: 'failed',
        createdAt: { $gte: since }
    })
    .sort({ createdAt: -1 })
    .lean();
};

emailLogSchema.statics.getStats = async function(hours = 24) {
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);
    
    const stats = await this.aggregate([
        {
            $match: {
                createdAt: { $gte: since }
            }
        },
        {
            $group: {
                _id: '$status',
                count: { $sum: 1 }
            }
        }
    ]);
    
    const result = {
        total: 0,
        sent: 0,
        delivered: 0,
        failed: 0,
        bounced: 0,
        pending: 0
    };
    
    stats.forEach(stat => {
        result[stat._id] = stat.count;
        result.total += stat.count;
    });
    
    return result;
};

emailLogSchema.statics.cleanOldLogs = async function(daysToKeep = 30) {
    const cutoffDate = new Date(Date.now() - daysToKeep * 24 * 60 * 60 * 1000);
    return this.deleteMany({
        createdAt: { $lt: cutoffDate },
        status: { $in: ['delivered', 'bounced', 'failed'] }
    });
};

const EmailLog = mongoose.model('EmailLog', emailLogSchema);

module.exports = EmailLog;