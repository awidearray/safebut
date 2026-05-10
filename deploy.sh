#!/bin/bash

# Safe Maternity Production Deployment Script
# Complete deployment automation with health checks

set -euo pipefail

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Configuration
APP_NAME="safematernity"
APP_DIR="/opt/safematernity"
LOG_DIR="/var/log/safematernity"
BACKUP_DIR="/var/backups/safematernity"
NGINX_SITES="/etc/nginx/sites-available"
SYSTEMD_SERVICE="/etc/systemd/system/${APP_NAME}.service"

# Functions
log_info() {
    echo -e "${GREEN}[INFO]${NC} $1"
}

log_warn() {
    echo -e "${YELLOW}[WARN]${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# Pre-deployment checks
pre_deploy_checks() {
    log_info "Running pre-deployment checks..."
    
    # Check Node.js version
    NODE_VERSION=$(node --version | cut -d'v' -f2 | cut -d'.' -f1)
    if [ "$NODE_VERSION" -lt "18" ]; then
        log_error "Node.js version 18+ required (found: $NODE_VERSION)"
        exit 1
    fi
    
    # Check MongoDB
    if ! systemctl is-active --quiet mongod; then
        log_warn "MongoDB is not running. Starting MongoDB..."
        sudo systemctl start mongod
    fi
    
    # Check Redis
    if ! systemctl is-active --quiet redis; then
        log_warn "Redis is not running. Starting Redis..."
        sudo systemctl start redis
    fi
    
    # Check disk space
    DISK_USAGE=$(df / | awk 'NR==2 {print $5}' | sed 's/%//')
    if [ "$DISK_USAGE" -gt 80 ]; then
        log_warn "Disk usage is above 80% ($DISK_USAGE%)"
    fi
    
    log_info "Pre-deployment checks completed"
}

# Backup current deployment
backup_current() {
    log_info "Creating backup of current deployment..."
    
    TIMESTAMP=$(date +%Y%m%d_%H%M%S)
    BACKUP_PATH="${BACKUP_DIR}/${TIMESTAMP}"
    
    mkdir -p "$BACKUP_PATH"
    
    # Backup application files
    if [ -d "$APP_DIR" ]; then
        cp -r "$APP_DIR" "$BACKUP_PATH/"
    fi
    
    # Backup database
    mongodump --db safematernity_prod --out "$BACKUP_PATH/mongodb"
    
    # Backup environment files
    if [ -f "$APP_DIR/.env" ]; then
        cp "$APP_DIR/.env" "$BACKUP_PATH/"
    fi
    
    log_info "Backup created at: $BACKUP_PATH"
}

# Deploy application
deploy_app() {
    log_info "Deploying application..."
    
    # Create directories
    sudo mkdir -p "$APP_DIR"
    sudo mkdir -p "$LOG_DIR"
    sudo mkdir -p "$BACKUP_DIR"
    
    # Copy application files
    sudo rsync -av --exclude='node_modules' --exclude='.git' ./ "$APP_DIR/"
    
    # Install dependencies
    cd "$APP_DIR"
    npm ci --production
    
    # Copy production environment
    if [ -f ".env.production" ]; then
        sudo cp .env.production .env
    fi
    
    # Build assets if needed
    if [ -f "package.json" ] && grep -q "\"build\"" package.json; then
        npm run build
    fi
    
    # Set permissions
    sudo chown -R www-data:www-data "$APP_DIR"
    sudo chmod -R 755 "$APP_DIR"
    
    log_info "Application deployed successfully"
}

# Configure Nginx
setup_nginx() {
    log_info "Configuring Nginx..."
    
    cat << 'EOF' | sudo tee "${NGINX_SITES}/${APP_NAME}" > /dev/null
upstream safematernity_backend {
    least_conn;
    server 127.0.0.1:3000 max_fails=3 fail_timeout=30s;
    keepalive 32;
}

# Rate limiting zones
limit_req_zone $binary_remote_addr zone=general:10m rate=10r/s;
limit_req_zone $binary_remote_addr zone=api:10m rate=30r/s;
limit_req_zone $binary_remote_addr zone=auth:10m rate=5r/m;

# HTTP to HTTPS redirect
server {
    listen 80;
    listen [::]:80;
    server_name safematernity.com www.safematernity.com;
    
    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }
    
    location / {
        return 301 https://$server_name$request_uri;
    }
}

# HTTPS configuration
server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name safematernity.com www.safematernity.com;
    
    # SSL certificates
    ssl_certificate /etc/letsencrypt/live/safematernity.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/safematernity.com/privkey.pem;
    
    # SSL configuration
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES128-GCM-SHA256;
    ssl_prefer_server_ciphers off;
    ssl_session_timeout 1d;
    ssl_session_cache shared:SSL:50m;
    ssl_stapling on;
    ssl_stapling_verify on;
    
    # Security headers
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-XSS-Protection "1; mode=block" always;
    
    # Logging
    access_log /var/log/nginx/safematernity_access.log combined;
    error_log /var/log/nginx/safematernity_error.log warn;
    
    # Root directory
    root /opt/safematernity/public;
    index index.html;
    
    # Compression
    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/plain text/css text/xml text/javascript application/javascript application/json application/xml+rss;
    
    # Static files
    location /static/ {
        expires 30d;
        add_header Cache-Control "public, immutable";
    }
    
    # API endpoints with rate limiting
    location /api/ {
        limit_req zone=api burst=20 nodelay;
        limit_req_status 429;
        
        proxy_pass http://safematernity_backend;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
        proxy_connect_timeout 60s;
        proxy_send_timeout 60s;
        proxy_read_timeout 60s;
    }
    
    # Authentication endpoints with strict rate limiting
    location ~ ^/(api/auth|api/login|api/register|api/reset-password) {
        limit_req zone=auth burst=2 nodelay;
        limit_req_status 429;
        
        proxy_pass http://safematernity_backend;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
    
    # WebSocket support for baby monitor
    location /socket.io/ {
        proxy_pass http://safematernity_backend;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
    }
    
    # Health check endpoint
    location /health {
        proxy_pass http://safematernity_backend;
        access_log off;
    }
    
    # Default location
    location / {
        limit_req zone=general burst=10 nodelay;
        
        try_files $uri $uri/ /index.html;
    }
}
EOF
    
    # Enable site
    sudo ln -sf "${NGINX_SITES}/${APP_NAME}" /etc/nginx/sites-enabled/
    
    # Test configuration
    sudo nginx -t
    
    # Reload Nginx
    sudo systemctl reload nginx
    
    log_info "Nginx configured successfully"
}

# Configure systemd service
setup_systemd() {
    log_info "Setting up systemd service..."
    
    cat << EOF | sudo tee "$SYSTEMD_SERVICE" > /dev/null
[Unit]
Description=Safe Maternity Node.js Application
Documentation=https://safematernity.com/docs
After=network.target mongod.service redis.service

[Service]
Type=simple
User=www-data
WorkingDirectory=${APP_DIR}
ExecStart=/usr/bin/node server-final.js
Restart=always
RestartSec=10

# Environment
Environment=NODE_ENV=production
EnvironmentFile=${APP_DIR}/.env

# Limits
LimitNOFILE=65535
LimitNPROC=512

# Security
PrivateTmp=true
NoNewPrivileges=true

# Logging
StandardOutput=append:${LOG_DIR}/app.log
StandardError=append:${LOG_DIR}/error.log

[Install]
WantedBy=multi-user.target
EOF
    
    # Reload systemd
    sudo systemctl daemon-reload
    
    # Enable service
    sudo systemctl enable "$APP_NAME"
    
    log_info "Systemd service configured"
}

# Setup SSL certificates
setup_ssl() {
    log_info "Setting up SSL certificates..."
    
    # Check if certbot is installed
    if ! command -v certbot &> /dev/null; then
        log_info "Installing Certbot..."
        sudo apt-get update
        sudo apt-get install -y certbot python3-certbot-nginx
    fi
    
    # Get SSL certificate
    read -p "Enter domain name (e.g., safematernity.com): " DOMAIN
    read -p "Enter email for SSL notifications: " EMAIL
    
    sudo certbot certonly --nginx \
        --non-interactive \
        --agree-tos \
        --email "$EMAIL" \
        -d "$DOMAIN" \
        -d "www.$DOMAIN"
    
    # Setup auto-renewal
    (crontab -l 2>/dev/null; echo "0 0,12 * * * certbot renew --quiet --post-hook 'systemctl reload nginx'") | crontab -
    
    log_info "SSL certificates configured"
}

# Database migrations
run_migrations() {
    log_info "Running database migrations..."
    
    cd "$APP_DIR"
    
    # Create indexes for performance
    mongo safematernity_prod << 'EOF'
db.users.createIndex({ email: 1 }, { unique: true });
db.users.createIndex({ createdAt: 1 });
db.users.createIndex({ isPremium: 1 });
db.sessions.createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
db.safetychecks.createIndex({ userId: 1, createdAt: -1 });
db.safetychecks.createIndex({ type: 1, result: 1 });
db.pregnancyprofiles.createIndex({ userId: 1 }, { unique: true });
db.babymonitors.createIndex({ userId: 1, startTime: -1 });
EOF
    
    log_info "Database migrations completed"
}

# Health checks
health_check() {
    log_info "Running health checks..."
    
    sleep 5
    
    # Check if service is running
    if systemctl is-active --quiet "$APP_NAME"; then
        log_info "Service is running"
    else
        log_error "Service is not running"
        sudo journalctl -u "$APP_NAME" -n 50
        exit 1
    fi
    
    # Check HTTP endpoint
    HTTP_STATUS=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/health)
    if [ "$HTTP_STATUS" = "200" ]; then
        log_info "Health check passed (HTTP: $HTTP_STATUS)"
    else
        log_error "Health check failed (HTTP: $HTTP_STATUS)"
        exit 1
    fi
    
    # Check WebSocket
    WS_CHECK=$(curl -s http://localhost:3000/socket.io/?EIO=4&transport=polling | grep -c "0{" || true)
    if [ "$WS_CHECK" -gt 0 ]; then
        log_info "WebSocket is accessible"
    else
        log_warn "WebSocket check failed"
    fi
    
    log_info "All health checks passed"
}

# Monitoring setup
setup_monitoring() {
    log_info "Setting up monitoring..."
    
    # Install PM2 for process management
    npm install -g pm2
    
    # Configure PM2
    cat << 'EOF' > ecosystem.config.js
module.exports = {
    apps: [{
        name: 'safematernity',
        script: './server-final.js',
        instances: 'max',
        exec_mode: 'cluster',
        env: {
            NODE_ENV: 'production'
        },
        error_file: '/var/log/safematernity/pm2-error.log',
        out_file: '/var/log/safematernity/pm2-out.log',
        log_file: '/var/log/safematernity/pm2-combined.log',
        time: true,
        max_memory_restart: '1G',
        min_uptime: '10s',
        max_restarts: 10,
        autorestart: true,
        watch: false,
        ignore_watch: ['node_modules', 'logs'],
        merge_logs: true,
        vizion: false
    }]
};
EOF
    
    # Setup PM2 as systemd service
    pm2 startup systemd -u www-data --hp /home/www-data
    
    log_info "Monitoring configured"
}

# Rollback function
rollback() {
    log_error "Deployment failed. Rolling back..."
    
    # Find latest backup
    LATEST_BACKUP=$(ls -t "$BACKUP_DIR" | head -1)
    
    if [ -z "$LATEST_BACKUP" ]; then
        log_error "No backup found for rollback"
        exit 1
    fi
    
    BACKUP_PATH="${BACKUP_DIR}/${LATEST_BACKUP}"
    
    # Restore application files
    sudo rm -rf "$APP_DIR"
    sudo cp -r "${BACKUP_PATH}/safematernity" "$APP_DIR"
    
    # Restore database
    mongorestore --db safematernity_prod --drop "${BACKUP_PATH}/mongodb/safematernity_prod"
    
    # Restore environment
    if [ -f "${BACKUP_PATH}/.env" ]; then
        sudo cp "${BACKUP_PATH}/.env" "$APP_DIR/.env"
    fi
    
    # Restart service
    sudo systemctl restart "$APP_NAME"
    
    log_info "Rollback completed"
}

# Main deployment flow
main() {
    log_info "Starting Safe Maternity deployment..."
    
    # Set error trap
    trap rollback ERR
    
    # Run deployment steps
    pre_deploy_checks
    backup_current
    deploy_app
    setup_nginx
    setup_systemd
    run_migrations
    
    # Start application
    log_info "Starting application..."
    sudo systemctl stop "$APP_NAME" 2>/dev/null || true
    sudo systemctl start "$APP_NAME"
    
    # Run health checks
    health_check
    
    # Setup monitoring
    setup_monitoring
    
    # Setup SSL (optional)
    read -p "Setup SSL certificates? (y/n): " SETUP_SSL
    if [ "$SETUP_SSL" = "y" ]; then
        setup_ssl
    fi
    
    # Clear trap on success
    trap - ERR
    
    log_info "======================================"
    log_info "Deployment completed successfully!"
    log_info "Application: https://safematernity.com"
    log_info "Health: https://safematernity.com/health"
    log_info "Logs: $LOG_DIR"
    log_info "======================================"
}

# Run main function
main "$@"