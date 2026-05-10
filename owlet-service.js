class OwletService {
    constructor() {
        this.apiBaseUrl = 'https://api.owletcare.com/v1';
        this.credentials = null;
        this.accessToken = null;
        this.tokenExpiry = null;
        this.deviceId = null;
        this.pollingInterval = null;
    }

    async authenticate(email, password) {
        try {
            const response = await fetch(`${this.apiBaseUrl}/auth/login`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json'
                },
                body: JSON.stringify({
                    email: email,
                    password: password,
                    app_id: 'owlet-babycare'
                })
            });

            if (!response.ok) {
                throw new Error('Failed to authenticate with Owlet');
            }

            const data = await response.json();
            this.accessToken = data.access_token;
            this.tokenExpiry = Date.now() + (data.expires_in * 1000);
            
            await this.getDevices();
            
            return {
                success: true,
                token: this.accessToken
            };
        } catch (error) {
            console.error('Owlet authentication error:', error);
            return {
                success: false,
                error: error.message
            };
        }
    }

    async refreshToken() {
        if (!this.accessToken || Date.now() >= this.tokenExpiry - 60000) {
            const credentials = this.getStoredCredentials();
            if (credentials) {
                await this.authenticate(credentials.email, credentials.password);
            }
        }
    }

    async getDevices() {
        try {
            await this.refreshToken();
            
            const response = await fetch(`${this.apiBaseUrl}/devices`, {
                headers: {
                    'Authorization': `Bearer ${this.accessToken}`,
                    'Accept': 'application/json'
                }
            });

            if (!response.ok) {
                throw new Error('Failed to get devices');
            }

            const devices = await response.json();
            
            const owletDevice = devices.find(d => 
                d.product_name === 'owlet_sock' || 
                d.product_name === 'dream_sock'
            );
            
            if (owletDevice) {
                this.deviceId = owletDevice.device_id;
                return owletDevice;
            }
            
            return null;
        } catch (error) {
            console.error('Error getting devices:', error);
            return null;
        }
    }

    async getCurrentReadings() {
        try {
            await this.refreshToken();
            
            if (!this.deviceId) {
                await this.getDevices();
            }

            const response = await fetch(`${this.apiBaseUrl}/devices/${this.deviceId}/readings`, {
                headers: {
                    'Authorization': `Bearer ${this.accessToken}`,
                    'Accept': 'application/json'
                }
            });

            if (!response.ok) {
                throw new Error('Failed to get readings');
            }

            const data = await response.json();
            
            return {
                heartRate: {
                    value: data.heart_rate?.value || 0,
                    unit: 'bpm',
                    status: this.getHeartRateStatus(data.heart_rate?.value),
                    timestamp: data.heart_rate?.timestamp
                },
                oxygenSaturation: {
                    value: data.oxygen_saturation?.value || 0,
                    unit: '%',
                    status: this.getOxygenStatus(data.oxygen_saturation?.value),
                    timestamp: data.oxygen_saturation?.timestamp
                },
                oxygenAvg10Min: {
                    value: data.oxygen_10min_avg?.value || 0,
                    unit: '%'
                },
                skinTemperature: {
                    value: data.skin_temperature?.value || 0,
                    unit: '°F',
                    status: this.getTemperatureStatus(data.skin_temperature?.value)
                },
                batteryLevel: {
                    value: data.battery_level?.value || 0,
                    unit: '%',
                    charging: data.charging_status || false
                },
                signalStrength: {
                    value: data.signal_strength?.value || 0,
                    status: this.getSignalStatus(data.signal_strength?.value)
                },
                sockStatus: {
                    connected: data.sock_connected || false,
                    onFoot: data.sock_on_foot || false,
                    position: data.sock_position || 'unknown'
                },
                alerts: {
                    highHeartRate: data.high_heart_rate_alert || false,
                    lowHeartRate: data.low_heart_rate_alert || false,
                    highOxygen: data.high_oxygen_alert || false,
                    lowOxygen: data.low_oxygen_alert || false,
                    lowBattery: data.low_battery_alert || false,
                    sockDisconnected: data.sock_disconnected_alert || false
                },
                lastUpdated: new Date().toISOString()
            };
        } catch (error) {
            console.error('Error getting current readings:', error);
            return null;
        }
    }

    async getHistoricalData(startTime, endTime) {
        try {
            await this.refreshToken();
            
            const params = new URLSearchParams({
                start: startTime.toISOString(),
                end: endTime.toISOString(),
                resolution: '1m'
            });

            const response = await fetch(
                `${this.apiBaseUrl}/devices/${this.deviceId}/history?${params}`,
                {
                    headers: {
                        'Authorization': `Bearer ${this.accessToken}`,
                        'Accept': 'application/json'
                    }
                }
            );

            if (!response.ok) {
                throw new Error('Failed to get historical data');
            }

            return await response.json();
        } catch (error) {
            console.error('Error getting historical data:', error);
            return null;
        }
    }

    getHeartRateStatus(bpm) {
        if (!bpm) return 'unknown';
        
        if (bpm < 60) return 'low';
        if (bpm > 220) return 'high';
        return 'normal';
    }

    getOxygenStatus(spo2) {
        if (!spo2) return 'unknown';
        
        if (spo2 < 80) return 'critical';
        if (spo2 < 90) return 'low';
        if (spo2 > 100) return 'error';
        return 'normal';
    }

    getTemperatureStatus(tempF) {
        if (!tempF) return 'unknown';
        
        const tempC = (tempF - 32) * 5/9;
        
        if (tempC < 36.0) return 'low';
        if (tempC > 37.5) return 'high';
        return 'normal';
    }

    getSignalStatus(strength) {
        if (!strength) return 'lost';
        
        if (strength < 30) return 'poor';
        if (strength < 60) return 'fair';
        if (strength < 80) return 'good';
        return 'excellent';
    }

    startPolling(callback, intervalSeconds = 5) {
        if (this.pollingInterval) {
            clearInterval(this.pollingInterval);
        }

        this.pollingInterval = setInterval(async () => {
            const readings = await this.getCurrentReadings();
            if (readings && callback) {
                callback(readings);
            }
        }, intervalSeconds * 1000);

        this.getCurrentReadings().then(readings => {
            if (readings && callback) {
                callback(readings);
            }
        });
    }

    stopPolling() {
        if (this.pollingInterval) {
            clearInterval(this.pollingInterval);
            this.pollingInterval = null;
        }
    }

    saveCredentials(babyId, email, password) {
        const encrypted = btoa(JSON.stringify({ email, password }));
        localStorage.setItem(`owlet_${babyId}`, encrypted);
    }

    getStoredCredentials(babyId) {
        const encrypted = localStorage.getItem(`owlet_${babyId || this.currentBabyId}`);
        if (encrypted) {
            try {
                return JSON.parse(atob(encrypted));
            } catch (e) {
                return null;
            }
        }
        return null;
    }

    clearCredentials(babyId) {
        localStorage.removeItem(`owlet_${babyId}`);
    }

    formatAlert(alerts) {
        const activeAlerts = [];
        
        if (alerts.highHeartRate) activeAlerts.push('High heart rate detected');
        if (alerts.lowHeartRate) activeAlerts.push('Low heart rate detected');
        if (alerts.highOxygen) activeAlerts.push('High oxygen levels');
        if (alerts.lowOxygen) activeAlerts.push('Low oxygen levels - CHECK BABY');
        if (alerts.sockDisconnected) activeAlerts.push('Sock disconnected');
        if (alerts.lowBattery) activeAlerts.push('Low battery');
        
        return activeAlerts;
    }

    getAlertSeverity(alerts) {
        if (alerts.lowOxygen || alerts.lowHeartRate) return 'critical';
        if (alerts.highHeartRate || alerts.highOxygen) return 'warning';
        if (alerts.sockDisconnected || alerts.lowBattery) return 'info';
        return 'none';
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = OwletService;
}