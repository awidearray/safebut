const { Sequelize } = require('sequelize');

// Parse DATABASE_URL for Railway PostgreSQL
const getDatabaseConfig = () => {
  const databaseUrl = process.env.DATABASE_URL;
  
  if (databaseUrl) {
    // Railway provides DATABASE_URL in production
    return {
      url: databaseUrl,
      dialect: 'postgres',
      dialectOptions: {
        ssl: {
          require: true,
          rejectUnauthorized: false
        }
      },
      pool: {
        max: 5,
        min: 0,
        acquire: 30000,
        idle: 10000
      },
      logging: process.env.NODE_ENV === 'development' ? console.log : false
    };
  }
  
  // Fallback for local development
  return {
    database: process.env.DB_NAME || 'safematernity',
    username: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'postgres',
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 5432,
    dialect: 'postgres',
    pool: {
      max: 5,
      min: 0,
      acquire: 30000,
      idle: 10000
    },
    logging: process.env.NODE_ENV === 'development' ? console.log : false
  };
};

// Create Sequelize instance
let sequelize;

if (process.env.DATABASE_URL) {
  sequelize = new Sequelize(process.env.DATABASE_URL, getDatabaseConfig());
} else {
  const config = getDatabaseConfig();
  sequelize = new Sequelize(config.database, config.username, config.password, config);
}

// Test connection
const testConnection = async () => {
  try {
    await sequelize.authenticate();
    console.log('PostgreSQL connection has been established successfully.');
    return true;
  } catch (error) {
    console.error('Unable to connect to PostgreSQL:', error);
    return false;
  }
};

module.exports = {
  sequelize,
  Sequelize,
  testConnection,
  getDatabaseConfig
};