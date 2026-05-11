const { sequelize, Sequelize } = require('../config/database');

// Import models
const User = require('./UserPostgres');
const MagicLinkToken = require('./MagicLinkTokenPostgres');
const EmailLog = require('./EmailLogPostgres');

// Define associations if needed
// For example:
// User.hasMany(EmailLog, { foreignKey: 'userId' });
// EmailLog.belongsTo(User, { foreignKey: 'userId' });

// Sync database function
const syncDatabase = async (options = {}) => {
    try {
        await sequelize.sync(options);
        console.log('Database synced successfully');
    } catch (error) {
        console.error('Error syncing database:', error);
        throw error;
    }
};

module.exports = {
    sequelize,
    Sequelize,
    User,
    MagicLinkToken,
    EmailLog,
    syncDatabase
};