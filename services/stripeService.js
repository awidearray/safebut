const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const logger = require('../config/logger');

class StripeService {
    constructor() {
        this.stripe = stripe;
        this.products = {
            monthly: process.env.STRIPE_MONTHLY_PRICE_ID || 'price_monthly',
            annual: process.env.STRIPE_ANNUAL_PRICE_ID || 'price_annual',
            lifetime: process.env.STRIPE_LIFETIME_PRICE_ID || 'price_lifetime'
        };
    }
    
    async createCustomer(user) {
        const customer = await this.stripe.customers.create({
            email: user.email,
            name: user.name,
            metadata: {
                userId: user._id.toString(),
                createdAt: new Date().toISOString()
            }
        });
        
        logger.info('Stripe customer created', { 
            customerId: customer.id,
            userId: user._id 
        });
        
        return customer;
    }
    
    async createCheckoutSession(user, priceType = 'monthly', successUrl, cancelUrl) {
        // Get or create customer
        let customerId = user.stripeCustomerId;
        
        if (!customerId) {
            const customer = await this.createCustomer(user);
            customerId = customer.id;
            
            // Save to user record
            user.stripeCustomerId = customerId;
            await user.save();
        }
        
        const priceId = this.products[priceType];
        
        const sessionConfig = {
            payment_method_types: ['card'],
            customer: customerId,
            line_items: [{
                price: priceId,
                quantity: 1
            }],
            mode: priceType === 'lifetime' ? 'payment' : 'subscription',
            success_url: successUrl || `${process.env.BASE_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: cancelUrl || `${process.env.BASE_URL}/payment/cancel`,
            metadata: {
                userId: user._id.toString(),
                priceType
            }
        };
        
        // Add subscription trial for monthly/annual
        if (priceType !== 'lifetime') {
            sessionConfig.subscription_data = {
                trial_period_days: 7,
                metadata: {
                    userId: user._id.toString()
                }
            };
        }
        
        // Add discount for annual
        if (priceType === 'annual') {
            sessionConfig.discounts = [{
                coupon: process.env.STRIPE_ANNUAL_COUPON_ID
            }];
        }
        
        const session = await this.stripe.checkout.sessions.create(sessionConfig);
        
        logger.info('Checkout session created', {
            sessionId: session.id,
            userId: user._id,
            priceType
        });
        
        return session;
    }
    
    async createPaymentIntent(amount, currency = 'usd', metadata = {}) {
        const paymentIntent = await this.stripe.paymentIntents.create({
            amount: Math.round(amount * 100), // Convert to cents
            currency,
            automatic_payment_methods: {
                enabled: true
            },
            metadata
        });
        
        logger.info('Payment intent created', {
            paymentIntentId: paymentIntent.id,
            amount,
            currency
        });
        
        return paymentIntent;
    }
    
    async createSubscription(customerId, priceId, trialDays = 0) {
        const subscription = await this.stripe.subscriptions.create({
            customer: customerId,
            items: [{ price: priceId }],
            trial_period_days: trialDays,
            payment_behavior: 'default_incomplete',
            expand: ['latest_invoice.payment_intent']
        });
        
        logger.info('Subscription created', {
            subscriptionId: subscription.id,
            customerId,
            priceId
        });
        
        return subscription;
    }
    
    async cancelSubscription(subscriptionId, immediately = false) {
        const subscription = await this.stripe.subscriptions.update(subscriptionId, {
            cancel_at_period_end: !immediately
        });
        
        if (immediately) {
            await this.stripe.subscriptions.del(subscriptionId);
        }
        
        logger.info('Subscription cancelled', {
            subscriptionId,
            immediately
        });
        
        return subscription;
    }
    
    async updateSubscription(subscriptionId, newPriceId) {
        const subscription = await this.stripe.subscriptions.retrieve(subscriptionId);
        
        const updated = await this.stripe.subscriptions.update(subscriptionId, {
            items: [{
                id: subscription.items.data[0].id,
                price: newPriceId
            }],
            proration_behavior: 'create_prorations'
        });
        
        logger.info('Subscription updated', {
            subscriptionId,
            newPriceId
        });
        
        return updated;
    }
    
    async getSubscription(subscriptionId) {
        return await this.stripe.subscriptions.retrieve(subscriptionId);
    }
    
    async getCustomer(customerId) {
        return await this.stripe.customers.retrieve(customerId);
    }
    
    async listInvoices(customerId, limit = 10) {
        return await this.stripe.invoices.list({
            customer: customerId,
            limit
        });
    }
    
    async createPortalSession(customerId, returnUrl) {
        const session = await this.stripe.billingPortal.sessions.create({
            customer: customerId,
            return_url: returnUrl || `${process.env.BASE_URL}/account`
        });
        
        return session;
    }
    
    async handleWebhook(rawBody, signature) {
        const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET;
        
        let event;
        
        try {
            event = this.stripe.webhooks.constructEvent(
                rawBody,
                signature,
                endpointSecret
            );
        } catch (err) {
            logger.error('Webhook signature verification failed', { error: err.message });
            throw new Error('Webhook signature verification failed');
        }
        
        // Handle the event
        switch (event.type) {
            case 'checkout.session.completed':
                await this.handleCheckoutComplete(event.data.object);
                break;
                
            case 'customer.subscription.created':
            case 'customer.subscription.updated':
                await this.handleSubscriptionUpdate(event.data.object);
                break;
                
            case 'customer.subscription.deleted':
                await this.handleSubscriptionDeleted(event.data.object);
                break;
                
            case 'invoice.payment_succeeded':
                await this.handlePaymentSucceeded(event.data.object);
                break;
                
            case 'invoice.payment_failed':
                await this.handlePaymentFailed(event.data.object);
                break;
                
            default:
                logger.info('Unhandled webhook event', { type: event.type });
        }
        
        return { received: true };
    }
    
    async handleCheckoutComplete(session) {
        const userId = session.metadata.userId;
        const priceType = session.metadata.priceType;
        
        logger.info('Checkout completed', {
            sessionId: session.id,
            userId,
            priceType,
            amountTotal: session.amount_total
        });
        
        // Update user to premium
        const User = require('../models/User');
        const user = await User.findById(userId);
        
        if (user) {
            user.isPremium = true;
            user.subscriptionType = priceType;
            user.subscriptionId = session.subscription;
            user.subscriptionStatus = 'active';
            await user.save();
            
            // Send confirmation email
            const emailService = require('./emailService');
            await emailService.sendEmail(
                user.email,
                'Welcome to Safe Maternity Premium!',
                `<h1>Thank you for upgrading!</h1>
                <p>Your ${priceType} subscription is now active.</p>
                <p>You now have access to all premium features including:</p>
                <ul>
                    <li>Unlimited safety checks</li>
                    <li>Advanced baby monitoring</li>
                    <li>Detailed health insights</li>
                    <li>Priority support</li>
                </ul>`,
                'Thank you for upgrading to Safe Maternity Premium!'
            );
        }
    }
    
    async handleSubscriptionUpdate(subscription) {
        const userId = subscription.metadata.userId;
        
        logger.info('Subscription updated', {
            subscriptionId: subscription.id,
            userId,
            status: subscription.status
        });
        
        const User = require('../models/User');
        const user = await User.findById(userId);
        
        if (user) {
            user.subscriptionStatus = subscription.status;
            user.isPremium = ['active', 'trialing'].includes(subscription.status);
            await user.save();
        }
    }
    
    async handleSubscriptionDeleted(subscription) {
        const userId = subscription.metadata.userId;
        
        logger.info('Subscription deleted', {
            subscriptionId: subscription.id,
            userId
        });
        
        const User = require('../models/User');
        const user = await User.findById(userId);
        
        if (user) {
            user.isPremium = false;
            user.subscriptionStatus = 'cancelled';
            await user.save();
            
            // Send cancellation email
            const emailService = require('./emailService');
            await emailService.sendEmail(
                user.email,
                'Subscription Cancelled',
                `<h1>We're sorry to see you go</h1>
                <p>Your Safe Maternity Premium subscription has been cancelled.</p>
                <p>You'll continue to have access until the end of your billing period.</p>
                <p>We'd love to have you back anytime!</p>`,
                'Your Safe Maternity Premium subscription has been cancelled.'
            );
        }
    }
    
    async handlePaymentSucceeded(invoice) {
        logger.info('Payment succeeded', {
            invoiceId: invoice.id,
            amountPaid: invoice.amount_paid,
            customerId: invoice.customer
        });
    }
    
    async handlePaymentFailed(invoice) {
        logger.error('Payment failed', {
            invoiceId: invoice.id,
            customerId: invoice.customer,
            attemptCount: invoice.attempt_count
        });
        
        // Send payment failure email
        const customer = await this.stripe.customers.retrieve(invoice.customer);
        const emailService = require('./emailService');
        
        await emailService.sendEmail(
            customer.email,
            'Payment Failed - Action Required',
            `<h1>Payment Failed</h1>
            <p>We were unable to process your payment for Safe Maternity Premium.</p>
            <p>Please update your payment method to continue your subscription.</p>
            <a href="${process.env.BASE_URL}/account/billing">Update Payment Method</a>`,
            'Payment failed for your Safe Maternity Premium subscription. Please update your payment method.'
        );
    }
}

module.exports = new StripeService();