const fs = require('fs');
const path = require('path');
const logger = require('./logger');

class SSLConfig {
    constructor() {
        this.enabled = process.env.SSL_ENABLED === 'true';
        this.certPath = process.env.SSL_CERT_PATH;
        this.keyPath = process.env.SSL_KEY_PATH;
        this.caPath = process.env.SSL_CA_PATH;
    }
    
    getCredentials() {
        if (!this.enabled) {
            return null;
        }
        
        try {
            const credentials = {
                key: fs.readFileSync(this.keyPath),
                cert: fs.readFileSync(this.certPath)
            };
            
            if (this.caPath && fs.existsSync(this.caPath)) {
                credentials.ca = fs.readFileSync(this.caPath);
            }
            
            logger.info('SSL certificates loaded successfully');
            return credentials;
        } catch (error) {
            logger.error('Failed to load SSL certificates', error);
            throw new Error('SSL configuration failed: ' + error.message);
        }
    }
    
    generateSelfSignedCert() {
        const { execSync } = require('child_process');
        const sslDir = path.join(__dirname, '../ssl');
        
        if (!fs.existsSync(sslDir)) {
            fs.mkdirSync(sslDir, { recursive: true });
        }
        
        const keyPath = path.join(sslDir, 'server.key');
        const certPath = path.join(sslDir, 'server.crt');
        
        if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
            logger.info('Generating self-signed SSL certificate...');
            
            execSync(`openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
                -keyout ${keyPath} \
                -out ${certPath} \
                -subj "/C=US/ST=State/L=City/O=SafeMaternity/CN=localhost"`,
                { stdio: 'ignore' }
            );
            
            logger.info('Self-signed SSL certificate generated');
        }
        
        return {
            key: fs.readFileSync(keyPath),
            cert: fs.readFileSync(certPath)
        };
    }
}

module.exports = new SSLConfig();