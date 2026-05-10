const { Server } = require('socket.io');
const logger = require('../config/logger');

class BabyMonitorService {
    constructor(server) {
        this.io = new Server(server, {
            cors: {
                origin: process.env.CORS_ORIGIN || '*',
                methods: ['GET', 'POST']
            },
            pingTimeout: 60000,
            pingInterval: 25000
        });
        
        this.monitors = new Map(); // roomId -> monitor data
        this.rooms = new Map(); // userId -> roomId
        
        this.initializeSocketHandlers();
    }
    
    initializeSocketHandlers() {
        this.io.on('connection', (socket) => {
            logger.info('Baby monitor client connected', { socketId: socket.id });
            
            // Authentication
            socket.on('authenticate', (data) => {
                const { userId, token } = data;
                
                // Verify token (simplified for now)
                if (!token) {
                    socket.emit('error', { message: 'Authentication required' });
                    return socket.disconnect();
                }
                
                socket.userId = userId;
                socket.join(`user:${userId}`);
                
                // Send existing monitor data if any
                const roomId = this.rooms.get(userId);
                if (roomId && this.monitors.has(roomId)) {
                    socket.emit('monitor:state', this.monitors.get(roomId));
                }
                
                socket.emit('authenticated', { userId });
            });
            
            // Start monitoring
            socket.on('monitor:start', (data) => {
                const { babyId, settings } = data;
                
                if (!socket.userId) {
                    return socket.emit('error', { message: 'Not authenticated' });
                }
                
                const roomId = `monitor:${socket.userId}:${babyId}`;
                socket.join(roomId);
                
                const monitorData = {
                    roomId,
                    userId: socket.userId,
                    babyId,
                    startTime: new Date(),
                    settings: {
                        audioEnabled: settings?.audioEnabled ?? true,
                        videoEnabled: settings?.videoEnabled ?? false,
                        motionAlerts: settings?.motionAlerts ?? true,
                        soundAlerts: settings?.soundAlerts ?? true,
                        temperatureAlerts: settings?.temperatureAlerts ?? false,
                        thresholds: {
                            soundLevel: settings?.thresholds?.soundLevel || 60,
                            motionSensitivity: settings?.thresholds?.motionSensitivity || 5,
                            minTemp: settings?.thresholds?.minTemp || 65,
                            maxTemp: settings?.thresholds?.maxTemp || 75
                        }
                    },
                    status: 'active',
                    metrics: {
                        soundLevel: 0,
                        motionDetected: false,
                        temperature: null,
                        humidity: null,
                        lastUpdate: new Date()
                    },
                    alerts: []
                };
                
                this.monitors.set(roomId, monitorData);
                this.rooms.set(socket.userId, roomId);
                
                socket.emit('monitor:started', monitorData);
                logger.info('Baby monitoring started', { roomId, userId: socket.userId });
            });
            
            // Stop monitoring
            socket.on('monitor:stop', () => {
                if (!socket.userId) return;
                
                const roomId = this.rooms.get(socket.userId);
                if (roomId) {
                    const monitorData = this.monitors.get(roomId);
                    if (monitorData) {
                        monitorData.status = 'stopped';
                        monitorData.endTime = new Date();
                        
                        // Store session data (in production, save to database)
                        logger.info('Baby monitoring stopped', { 
                            roomId, 
                            duration: monitorData.endTime - monitorData.startTime 
                        });
                    }
                    
                    this.monitors.delete(roomId);
                    this.rooms.delete(socket.userId);
                    socket.leave(roomId);
                    
                    socket.emit('monitor:stopped', { roomId });
                }
            });
            
            // Receive sensor data
            socket.on('sensor:data', (data) => {
                if (!socket.userId) return;
                
                const roomId = this.rooms.get(socket.userId);
                if (!roomId || !this.monitors.has(roomId)) return;
                
                const monitorData = this.monitors.get(roomId);
                const { type, value, timestamp } = data;
                
                // Update metrics
                switch (type) {
                    case 'sound':
                        monitorData.metrics.soundLevel = value;
                        
                        // Check for alerts
                        if (value > monitorData.settings.thresholds.soundLevel) {
                            this.triggerAlert(roomId, 'sound', `High sound level detected: ${value}dB`);
                        }
                        break;
                        
                    case 'motion':
                        monitorData.metrics.motionDetected = value > monitorData.settings.thresholds.motionSensitivity;
                        
                        if (monitorData.metrics.motionDetected && monitorData.settings.motionAlerts) {
                            this.triggerAlert(roomId, 'motion', 'Motion detected in baby\'s room');
                        }
                        break;
                        
                    case 'temperature':
                        monitorData.metrics.temperature = value;
                        
                        if (monitorData.settings.temperatureAlerts) {
                            if (value < monitorData.settings.thresholds.minTemp) {
                                this.triggerAlert(roomId, 'temperature', `Room too cold: ${value}°F`);
                            } else if (value > monitorData.settings.thresholds.maxTemp) {
                                this.triggerAlert(roomId, 'temperature', `Room too warm: ${value}°F`);
                            }
                        }
                        break;
                        
                    case 'humidity':
                        monitorData.metrics.humidity = value;
                        break;
                }
                
                monitorData.metrics.lastUpdate = new Date(timestamp || Date.now());
                
                // Broadcast updates to all clients in room
                this.io.to(roomId).emit('monitor:update', {
                    type,
                    value,
                    metrics: monitorData.metrics,
                    timestamp: monitorData.metrics.lastUpdate
                });
            });
            
            // Audio/Video streaming
            socket.on('stream:audio', (audioData) => {
                if (!socket.userId) return;
                
                const roomId = this.rooms.get(socket.userId);
                if (!roomId) return;
                
                // Broadcast audio to other clients in room
                socket.to(roomId).emit('stream:audio', audioData);
            });
            
            socket.on('stream:video', (videoData) => {
                if (!socket.userId) return;
                
                const roomId = this.rooms.get(socket.userId);
                if (!roomId) return;
                
                // Broadcast video to other clients in room
                socket.to(roomId).emit('stream:video', videoData);
            });
            
            // Handle disconnection
            socket.on('disconnect', () => {
                logger.info('Baby monitor client disconnected', { 
                    socketId: socket.id,
                    userId: socket.userId 
                });
                
                // Clean up if monitoring was active
                if (socket.userId) {
                    const roomId = this.rooms.get(socket.userId);
                    if (roomId) {
                        // Keep monitor data for reconnection (5 minutes)
                        setTimeout(() => {
                            if (this.monitors.has(roomId)) {
                                const monitorData = this.monitors.get(roomId);
                                if (monitorData.status === 'active') {
                                    monitorData.status = 'disconnected';
                                    
                                    // Clean up after timeout
                                    setTimeout(() => {
                                        this.monitors.delete(roomId);
                                        this.rooms.delete(socket.userId);
                                    }, 5 * 60 * 1000);
                                }
                            }
                        }, 1000);
                    }
                }
            });
        });
    }
    
    triggerAlert(roomId, type, message) {
        const monitorData = this.monitors.get(roomId);
        if (!monitorData) return;
        
        const alert = {
            id: Date.now().toString(),
            type,
            message,
            timestamp: new Date(),
            acknowledged: false
        };
        
        // Add to alerts history
        monitorData.alerts.push(alert);
        
        // Keep only last 100 alerts
        if (monitorData.alerts.length > 100) {
            monitorData.alerts = monitorData.alerts.slice(-100);
        }
        
        // Send alert to all clients in room
        this.io.to(roomId).emit('monitor:alert', alert);
        
        // Also send to user's personal room for notifications
        this.io.to(`user:${monitorData.userId}`).emit('notification', {
            title: 'Baby Monitor Alert',
            message,
            type,
            timestamp: alert.timestamp
        });
        
        logger.warn('Baby monitor alert triggered', {
            roomId,
            type,
            message
        });
    }
    
    // Get monitor statistics
    getStatistics() {
        return {
            activeMonitors: this.monitors.size,
            connectedClients: this.io.engine.clientsCount,
            rooms: Array.from(this.rooms.entries()).map(([userId, roomId]) => ({
                userId,
                roomId,
                status: this.monitors.get(roomId)?.status || 'unknown'
            }))
        };
    }
}

module.exports = BabyMonitorService;