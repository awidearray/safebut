#!/usr/bin/env node

/**
 * Migration script from MongoDB to PostgreSQL
 * Run with: node migrate-to-postgres.js
 */

require('dotenv').config();
const mongoose = require('mongoose');
const { sequelize, User: PgUser, MagicLinkToken: PgMagicLinkToken, EmailLog: PgEmailLog } = require('./models');

// Import MongoDB models
const MongoUser = require('./models/User');
const MongoEmailLog = require('./models/EmailLog');
const MongoMagicLinkToken = require('./models/MagicLinkToken');

async function migrateUsers() {
    console.log('🔄 Migrating users...');
    
    try {
        const mongoUsers = await MongoUser.find({}).lean();
        console.log(`Found ${mongoUsers.length} users to migrate`);
        
        for (const mongoUser of mongoUsers) {
            try {
                // Check if user already exists in PostgreSQL
                const existingUser = await PgUser.findOne({
                    where: {
                        email: mongoUser.email?.toLowerCase()
                    }
                });
                
                if (existingUser) {
                    console.log(`User ${mongoUser.email} already exists in PostgreSQL, skipping...`);
                    continue;
                }
                
                // Create user in PostgreSQL
                const pgUserData = {
                    id: mongoUser._id.toString(),
                    tonWalletAddress: mongoUser.tonWalletAddress,
                    tonPublicKey: mongoUser.tonPublicKey,
                    tonChain: mongoUser.tonChain,
                    name: mongoUser.name,
                    username: mongoUser.username,
                    email: mongoUser.email?.toLowerCase(),
                    profilePicture: mongoUser.profilePicture,
                    provider: mongoUser.provider,
                    encryptedProfile: mongoUser.encryptedProfile,
                    babyProfiles: mongoUser.babyProfiles || [],
                    searchHistory: mongoUser.searchHistory || [],
                    isPremium: mongoUser.isPremium || false,
                    premiumUntil: mongoUser.premiumUntil,
                    lifetimePremium: mongoUser.lifetimePremium || false,
                    dailySearches: mongoUser.dailySearches || { count: 0, lastReset: new Date() },
                    referredBy: mongoUser.referredBy?.toString(),
                    affiliateCode: mongoUser.affiliateCode,
                    affiliatePoints: mongoUser.affiliatePoints || 0,
                    referrals: mongoUser.referrals || [],
                    activeSessions: mongoUser.activeSessions || [],
                    lastLogin: mongoUser.lastLogin,
                    createdAt: mongoUser.createdAt,
                    updatedAt: mongoUser.updatedAt
                };
                
                await PgUser.create(pgUserData);
                console.log(`✅ Migrated user: ${mongoUser.email || mongoUser.tonWalletAddress}`);
                
            } catch (userError) {
                console.error(`❌ Failed to migrate user ${mongoUser.email}:`, userError.message);
            }
        }
        
        console.log('✅ User migration complete');
        
    } catch (error) {
        console.error('❌ User migration failed:', error);
        throw error;
    }
}

async function migrateMagicLinkTokens() {
    console.log('🔄 Migrating magic link tokens...');
    
    try {
        const mongoTokens = await MongoMagicLinkToken.find({}).lean();
        console.log(`Found ${mongoTokens.length} tokens to migrate`);
        
        for (const mongoToken of mongoTokens) {
            try {
                // Check if token already exists
                const existingToken = await PgMagicLinkToken.findOne({
                    where: {
                        token: mongoToken.token
                    }
                });
                
                if (existingToken) {
                    console.log(`Token ${mongoToken.token.substring(0, 8)}... already exists, skipping...`);
                    continue;
                }
                
                // Create token in PostgreSQL
                await PgMagicLinkToken.create({
                    id: mongoToken._id.toString(),
                    token: mongoToken.token,
                    email: mongoToken.email?.toLowerCase(),
                    referralCode: mongoToken.referralCode,
                    expires: mongoToken.expires,
                    used: mongoToken.used || false,
                    requestId: mongoToken.requestId,
                    usedAt: mongoToken.usedAt,
                    ipAddress: mongoToken.ipAddress,
                    userAgent: mongoToken.userAgent,
                    createdAt: mongoToken.createdAt,
                    updatedAt: mongoToken.updatedAt
                });
                
                console.log(`✅ Migrated token: ${mongoToken.token.substring(0, 8)}...`);
                
            } catch (tokenError) {
                console.error(`❌ Failed to migrate token:`, tokenError.message);
            }
        }
        
        console.log('✅ Magic link token migration complete');
        
    } catch (error) {
        console.error('❌ Magic link token migration failed:', error);
        throw error;
    }
}

async function migrateEmailLogs() {
    console.log('🔄 Migrating email logs...');
    
    try {
        const mongoLogs = await MongoEmailLog.find({}).lean();
        console.log(`Found ${mongoLogs.length} email logs to migrate`);
        
        for (const mongoLog of mongoLogs) {
            try {
                // Check if log already exists
                const existingLog = await PgEmailLog.findOne({
                    where: {
                        requestId: mongoLog.requestId
                    }
                });
                
                if (existingLog) {
                    console.log(`Email log ${mongoLog.requestId} already exists, skipping...`);
                    continue;
                }
                
                // Create log in PostgreSQL
                await PgEmailLog.create({
                    id: mongoLog._id.toString(),
                    requestId: mongoLog.requestId,
                    type: mongoLog.type || 'magic_link',
                    recipient: mongoLog.recipient?.toLowerCase(),
                    subject: mongoLog.subject,
                    status: mongoLog.status || 'pending',
                    provider: mongoLog.provider || 'brevo',
                    messageId: mongoLog.messageId,
                    smtpResponse: mongoLog.smtpResponse,
                    error: mongoLog.error,
                    metadata: mongoLog.metadata || {},
                    brevoDetails: mongoLog.brevoDetails,
                    events: mongoLog.events || [],
                    retryCount: mongoLog.retryCount || 0,
                    nextRetryAt: mongoLog.nextRetryAt,
                    deliveredAt: mongoLog.deliveredAt,
                    openedAt: mongoLog.openedAt,
                    clickedAt: mongoLog.clickedAt,
                    bouncedAt: mongoLog.bouncedAt,
                    failedAt: mongoLog.failedAt,
                    createdAt: mongoLog.createdAt,
                    updatedAt: mongoLog.updatedAt
                });
                
                console.log(`✅ Migrated email log: ${mongoLog.requestId}`);
                
            } catch (logError) {
                console.error(`❌ Failed to migrate email log:`, logError.message);
            }
        }
        
        console.log('✅ Email log migration complete');
        
    } catch (error) {
        console.error('❌ Email log migration failed:', error);
        throw error;
    }
}

async function migrate() {
    console.log('🚀 Starting MongoDB to PostgreSQL migration...\n');
    
    try {
        // Connect to MongoDB
        console.log('Connecting to MongoDB...');
        await mongoose.connect(
            process.env.MONGODB_URI || 
            process.env.mongodb_uri || 
            'mongodb://localhost:27017/safematernity'
        );
        console.log('✅ Connected to MongoDB\n');
        
        // Connect to PostgreSQL
        console.log('Connecting to PostgreSQL...');
        await sequelize.authenticate();
        console.log('✅ Connected to PostgreSQL\n');
        
        // Sync PostgreSQL schema
        console.log('Syncing PostgreSQL schema...');
        await sequelize.sync({ alter: true });
        console.log('✅ PostgreSQL schema synced\n');
        
        // Run migrations
        await migrateUsers();
        console.log('');
        
        await migrateMagicLinkTokens();
        console.log('');
        
        await migrateEmailLogs();
        console.log('');
        
        console.log('🎉 Migration completed successfully!');
        
        // Get counts
        const pgUserCount = await PgUser.count();
        const pgTokenCount = await PgMagicLinkToken.count();
        const pgLogCount = await PgEmailLog.count();
        
        console.log('\n📊 Final counts in PostgreSQL:');
        console.log(`  - Users: ${pgUserCount}`);
        console.log(`  - Magic Link Tokens: ${pgTokenCount}`);
        console.log(`  - Email Logs: ${pgLogCount}`);
        
    } catch (error) {
        console.error('\n❌ Migration failed:', error);
        process.exit(1);
    } finally {
        // Close connections
        await mongoose.connection.close();
        await sequelize.close();
        console.log('\n👋 Database connections closed');
    }
}

// Run migration if called directly
if (require.main === module) {
    migrate().catch(error => {
        console.error('Fatal error:', error);
        process.exit(1);
    });
}

module.exports = migrate;