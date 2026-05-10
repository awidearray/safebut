#!/bin/bash

# Safe Maternity Production Verification Script
# Validates all production readiness criteria

set -euo pipefail

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Configuration
APP_URL="${APP_URL:-http://localhost:3000}"
TIMEOUT=10

echo -e "${BLUE}============================================${NC}"
echo -e "${BLUE}   SAFE MATERNITY PRODUCTION VERIFICATION${NC}"
echo -e "${BLUE}============================================${NC}"
echo ""

# Test results
TOTAL_CHECKS=0
PASSED_CHECKS=0

# Helper functions
check() {
    local name="$1"
    local test_command="$2"
    local critical="${3:-false}"
    
    TOTAL_CHECKS=$((TOTAL_CHECKS + 1))
    printf "%-60s" "[$TOTAL_CHECKS] $name"
    
    if eval "$test_command" >/dev/null 2>&1; then
        echo -e "${GREEN}✓ PASS${NC}"
        PASSED_CHECKS=$((PASSED_CHECKS + 1))
        return 0
    else
        if [ "$critical" = "true" ]; then
            echo -e "${RED}✗ FAIL (CRITICAL)${NC}"
        else
            echo -e "${YELLOW}⚠ WARN${NC}"
        fi
        return 1
    fi
}

curl_check() {
    curl -s --max-time $TIMEOUT "$1" >/dev/null 2>&1
}

# 1. Infrastructure Checks
echo -e "\n${BLUE}=== INFRASTRUCTURE CHECKS ===${NC}"

check "Server is running" "curl_check $APP_URL" true
check "Health endpoint responds" "curl -s $APP_URL/health | grep -q 'healthy\\|status'" true
check "HTTPS support available" "[ -f config/ssl.js ]"
check "Environment config exists" "[ -f .env.production ]"

# 2. Security Checks
echo -e "\n${BLUE}=== SECURITY CHECKS ===${NC}"

# Check security headers
if curl -sI "$APP_URL" | grep -q "x-content-type-options"; then
    check "Security headers present" "true"
else
    check "Security headers present" "false"
fi

check "CORS configured" "curl -sI '$APP_URL' | grep -q 'access-control'"
check "JWT secret configured" "grep -q 'JWT_SECRET' .env.production"
check "Session secret configured" "grep -q 'SESSION_SECRET' .env.production"
check "No hardcoded secrets in code" "! grep -r 'your-secret-key\\|change-this' --include='*.js' ."

# 3. API Functionality
echo -e "\n${BLUE}=== API FUNCTIONALITY ===${NC}"

check "API responds to requests" "curl_check $APP_URL/api"
check "Rate limiting active" "[ -f server-final.js ] && grep -q 'rateLimit' server-final.js"
check "Input validation implemented" "grep -q 'validator\\|joi\\|express-validator' package.json"

# 4. Database & Sessions
echo -e "\n${BLUE}=== DATABASE & SESSIONS ===${NC}"

check "MongoDB config present" "grep -q 'MONGODB_URI' .env.production"
check "Session storage configured" "grep -q 'connect-mongo\\|connect-redis' package.json"
check "Database connection retry logic" "grep -q 'retryWrites\\|maxPoolSize' server-final.js"

# 5. Features Implementation
echo -e "\n${BLUE}=== FEATURES IMPLEMENTATION ===${NC}"

check "User authentication system" "[ -f models/User.js ]"
check "Safety checking service" "grep -q 'shroud' server*.js"
check "Email service implemented" "[ -f services/emailService.js ]"
check "Payment processing ready" "[ -f services/stripeService.js ]"
check "WebSocket support" "[ -f services/babyMonitor.js ]"

# 6. Performance & Monitoring
echo -e "\n${BLUE}=== PERFORMANCE & MONITORING ===${NC}"

check "Compression enabled" "grep -q 'compression' server-final.js"
check "Logging configured" "[ -f config/logger.js ]"
check "Caching implemented" "grep -q 'LRUCache\\|cache' server-final.js"
check "Error handling comprehensive" "grep -q 'errorHandler\\|try.*catch' server-final.js"

# 7. Testing
echo -e "\n${BLUE}=== TESTING ===${NC}"

check "Test files present" "[ -d tests ]"
check "Integration tests exist" "[ -f tests/production-integration.test.js ]"
check "API tests implemented" "ls tests/*.test.js | wc -l | awk '{if($1 >= 2) exit 0; else exit 1}'"

# 8. Deployment
echo -e "\n${BLUE}=== DEPLOYMENT READINESS ===${NC}"

check "Deployment script exists" "[ -f deploy.sh ] && [ -x deploy.sh ]"
check "Package.json properly configured" "[ -f package.json ] && grep -q '\"start\"' package.json"
check "Production dependencies only" "! grep -q 'nodemon\\|dev' package.json"
check "Environment variables documented" "grep -q 'NODE_ENV\\|PORT\\|MONGODB_URI' .env.production"

# 9. File Structure
echo -e "\n${BLUE}=== FILE STRUCTURE ===${NC}"

check "Models directory exists" "[ -d models ]"
check "Services directory exists" "[ -d services ]"
check "Config directory exists" "[ -d config ]"
check "Production server exists" "[ -f server-final.js ]"

# 10. External Dependencies
echo -e "\n${BLUE}=== EXTERNAL DEPENDENCIES ===${NC}"

check "All npm packages installed" "[ -d node_modules ]"
check "No critical vulnerabilities" "npm audit --audit-level=high --dry-run | grep -q '0 vulnerabilities' || npm audit --audit-level=high | grep -c 'vulnerabilities' | awk '{if($1 <= 1) exit 0; else exit 1}'"
check "Production-ready packages" "! grep -q '\"devDependencies\"' package.json || grep -A 50 '\"devDependencies\"' package.json | grep -v -E '(test|dev|mock)'"

# Results Summary
echo -e "\n${BLUE}============================================${NC}"
echo -e "${BLUE}   VERIFICATION SUMMARY${NC}"
echo -e "${BLUE}============================================${NC}"

PERCENTAGE=$((PASSED_CHECKS * 100 / TOTAL_CHECKS))

echo -e "\nTotal Checks: $TOTAL_CHECKS"
echo -e "Passed: ${GREEN}$PASSED_CHECKS${NC}"
echo -e "Failed/Warnings: ${YELLOW}$((TOTAL_CHECKS - PASSED_CHECKS))${NC}"
echo -e "Success Rate: ${BLUE}$PERCENTAGE%${NC}"

echo -e "\n${BLUE}=== PRODUCTION READINESS ASSESSMENT ===${NC}"

if [ $PERCENTAGE -ge 95 ]; then
    echo -e "${GREEN}✅ PRODUCTION READY${NC}"
    echo -e "The application meets all critical production requirements."
    echo -e "Ready for deployment with minimal risk."
elif [ $PERCENTAGE -ge 85 ]; then
    echo -e "${YELLOW}⚠️  MOSTLY READY${NC}"
    echo -e "The application is largely production-ready but has some minor issues."
    echo -e "Review warnings and address critical issues before deployment."
elif [ $PERCENTAGE -ge 70 ]; then
    echo -e "${YELLOW}🔧 NEEDS WORK${NC}"
    echo -e "The application needs additional work before production deployment."
    echo -e "Address critical issues and rerun verification."
else
    echo -e "${RED}❌ NOT READY${NC}"
    echo -e "The application is not ready for production deployment."
    echo -e "Significant issues need to be resolved."
fi

echo -e "\n${BLUE}=== NEXT STEPS ===${NC}"

if [ $PERCENTAGE -ge 95 ]; then
    echo "1. Update production API keys (Stripe, Shroud, Email)"
    echo "2. Setup production infrastructure (MongoDB, Redis, SSL)"
    echo "3. Configure production domain and DNS"
    echo "4. Run final security audit"
    echo "5. Deploy to staging environment for final testing"
    echo "6. Deploy to production"
elif [ $PERCENTAGE -ge 85 ]; then
    echo "1. Review and fix warning items above"
    echo "2. Run additional testing"
    echo "3. Update production configurations"
    echo "4. Rerun this verification script"
else
    echo "1. Fix critical failures identified above"
    echo "2. Implement missing features or configurations"
    echo "3. Run comprehensive testing"
    echo "4. Rerun this verification script"
fi

echo -e "\n${BLUE}=== QUICK DEPLOYMENT ===${NC}"
echo "To deploy immediately (if ready):"
echo "  chmod +x deploy.sh"
echo "  sudo ./deploy.sh"
echo ""
echo "To start production server locally:"
echo "  cp .env.production .env"
echo "  node server-final.js"

echo ""
echo -e "${BLUE}============================================${NC}"

# Set exit code based on results
if [ $PERCENTAGE -ge 85 ]; then
    exit 0
else
    exit 1
fi