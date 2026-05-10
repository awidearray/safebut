class PregnancySafetyChecker {
    constructor() {
        this.searchHistory = JSON.parse(localStorage.getItem('pregnancySafetyHistory') || '[]');
        this.capturedImage = null;
        this.mediaRecorder = null;
        this.audioChunks = [];
        this.currentMonth = new Date().getMonth();
        this.currentYear = new Date().getFullYear();
        this.logEntries = [];
        this.currentSearchItem = null;
        this.currentSearchType = null; // 'text' or 'image'
        this.fetchUserStatus();
        this.initializeTabs();
        this.initializeEventListeners();
        this.initializeProfile();
        this.initializeLog();
        this.initializeAffiliate();
        this.initializeSessionManagement();
        this.initializeCompareMode();
        this.initializeEmergencyContacts();
        this.displayHistory();
    }
    
    async fetchUserStatus() {
        const authToken = localStorage.getItem('authToken');
        if (!authToken) return;
        
        try {
            const response = await fetch('/auth/me', {
                headers: {
                    'Authorization': `Bearer ${authToken}`
                }
            });
            
            const data = await response.json();
            
            if (data.authenticated) {
                // Update user status in localStorage
                localStorage.setItem('isPremium', data.isPremium ? 'true' : 'false');
                localStorage.setItem('userEmail', data.email || '');
                
                // Store user profile if non-empty to avoid overwriting local data
                if (data.profile && Object.keys(data.profile || {}).length > 0) {
                    localStorage.setItem('pregnancyProfile', JSON.stringify(data.profile));
                    // Reload profile to ensure preferences are synced
                    this.loadProfile();
                }
                
            // Update UI for premium users
            if (data.isPremium) {
                // Premium users get PWA features
                console.log('Premium user detected - PWA features enabled');
                    document.querySelectorAll('.upgrade-prompt').forEach(el => {
                        el.style.display = 'none';
                    });
                    
                    // Show AI thoughts toggle for premium users
                    const aiThoughtsGroup = document.getElementById('aiThoughtsGroup');
                    if (aiThoughtsGroup) {
                        aiThoughtsGroup.style.display = 'block';
                    }
                    
                    // Show affiliate section for premium users
                    const affiliateSection = document.getElementById('affiliateSection');
                    if (affiliateSection) {
                        affiliateSection.style.display = 'block';
                    }
                    
                    // Initialize PWA features for premium users
                    this.initializePWA();
                }
                
                console.log('User status fetched:', {
                    isPremium: data.isPremium,
                    email: data.email,
                    hasProfile: !!data.profile
                });
                
                // Also try to load profile from backend
                try {
                    const profileResponse = await fetch('/api/profile', {
                        headers: {
                            'Authorization': `Bearer ${authToken}`
                        }
                    });
                    
                    if (profileResponse.ok) {
                        const profileData = await profileResponse.json();
                        if (profileData.success && profileData.profile) {
                            localStorage.setItem('pregnancyProfile', JSON.stringify(profileData.profile));
                            this.loadProfile();
                        }
                    }
                } catch (profileError) {
                    console.error('Failed to load profile from backend:', profileError);
                }
            } else {
                // Token is invalid, clear it
                localStorage.removeItem('authToken');
                localStorage.removeItem('isPremium');
                localStorage.removeItem('userEmail');
            }
        } catch (error) {
            console.error('Failed to fetch user status:', error);
        }
    }

    initializeTabs() {
        const tabButtons = document.querySelectorAll('.tab-btn');
        const tabContents = document.querySelectorAll('.tab-content');
        
        tabButtons.forEach(button => {
            if (button.id === 'logoutBtn') return; // Skip logout button
            
            button.addEventListener('click', () => {
                const targetTab = button.dataset.tab;
                
                // Remove active class from all tabs and contents
                tabButtons.forEach(btn => btn.classList.remove('active'));
                tabContents.forEach(content => {
                    content.style.display = 'none';
                    content.classList.remove('active');
                });
                
                // Add active class to clicked tab
                button.classList.add('active');
                
                // Show corresponding content
                const targetContent = document.getElementById(targetTab + 'Tab');
                if (targetContent) {
                    targetContent.style.display = 'block';
                    targetContent.classList.add('active');
                    
                    // Load sessions when settings tab is opened
                    if (targetTab === 'settings') {
                        this.loadSessions();
                    }
                }
            });
        });
    }
    
    initializeProfile() {
        const saveProfileBtn = document.getElementById('saveProfile');
        if (saveProfileBtn) {
            saveProfileBtn.addEventListener('click', () => {
                this.saveProfile();
            });
        }
        
        // Load saved profile data
        this.loadProfile();
    }
    
    saveProfile() {
        const profile = {
            name: document.getElementById('profile-name').value,
            age: document.getElementById('profile-age').value,
            dueDate: document.getElementById('due-date').value,
            weeksPregnant: document.getElementById('weeks-pregnant').value,
            pregnancyNumber: document.getElementById('pregnancy-number').value,
            healthcareProvider: document.getElementById('healthcare-provider').value,
            conditions: [],
            riskFactors: [],
            diet: [],
            allergies: [],
            trimester: document.querySelector('input[name="trimester"]:checked')?.value,
            // Response preferences
            preferences: {
                measurementSystem: document.querySelector('input[name="measurement-system"]:checked')?.value || 'imperial',
                caffeineMeasurement: document.querySelector('input[name="caffeine-measurement"]:checked')?.value || 'cups',
                temperatureUnit: document.querySelector('input[name="temperature-unit"]:checked')?.value || 'fahrenheit',
                weightUnit: document.querySelector('input[name="weight-unit"]:checked')?.value || 'imperial',
                detailLevel: document.querySelector('input[name="detail-level"]:checked')?.value || 'brief',
                languageStyle: document.querySelector('input[name="language-style"]:checked')?.value || 'simple',
                riskStyle: document.querySelector('input[name="risk-style"]:checked')?.value || 'balanced',
                showAIThoughts: document.getElementById('show-ai-thoughts')?.checked || false
            }
        };
        
        // Save conditions
        document.querySelectorAll('input[name="conditions"]:checked').forEach(input => {
            profile.conditions.push(input.id);
        });
        
        // Save risk factors
        document.querySelectorAll('input[name="risk-factors"]:checked').forEach(input => {
            profile.riskFactors.push(input.id);
        });
        
        // Save diet
        document.querySelectorAll('input[name="diet"]:checked').forEach(input => {
            profile.diet.push(input.id);
        });
        
        // Save allergies
        document.querySelectorAll('input[name="allergies"]:checked').forEach(input => {
            profile.allergies.push(input.id);
        });
        
        localStorage.setItem('pregnancyProfile', JSON.stringify(profile));
        
        // Also attempt to persist to backend if authenticated (best-effort)
        try {
            const authToken = localStorage.getItem('authToken');
            if (authToken) {
                fetch('/api/profile', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${authToken}`
                    },
                    body: JSON.stringify(profile)
                }).catch((error) => {
                    console.warn('Failed to sync profile to server:', error.message);
                    // Profile already saved locally, so this is non-critical
                });
            }
        } catch (error) {
            console.warn('Error saving profile to backend:', error.message);
            // Local save already succeeded, so this is non-critical
        }
        
        // Show success message
        const saveBtn = document.getElementById('saveProfile');
        const originalText = saveBtn.textContent;
        saveBtn.textContent = '✅ Saved!';
        saveBtn.style.background = '#48bb78';
        
        setTimeout(() => {
            saveBtn.textContent = originalText;
            saveBtn.style.background = '';
        }, 2000);
    }
    
    loadProfile() {
        const savedProfile = localStorage.getItem('pregnancyProfile');
        if (!savedProfile) return;
        
        const profile = JSON.parse(savedProfile);
        
        // Load basic info
        if (profile.name) document.getElementById('profile-name').value = profile.name;
        if (profile.age) document.getElementById('profile-age').value = profile.age;
        if (profile.dueDate) document.getElementById('due-date').value = profile.dueDate;
        if (profile.weeksPregnant) document.getElementById('weeks-pregnant').value = profile.weeksPregnant;
        if (profile.pregnancyNumber) document.getElementById('pregnancy-number').value = profile.pregnancyNumber;
        if (profile.healthcareProvider) document.getElementById('healthcare-provider').value = profile.healthcareProvider;
        
        // Load conditions
        if (profile.conditions) {
            profile.conditions.forEach(id => {
                const checkbox = document.getElementById(id);
                if (checkbox) checkbox.checked = true;
            });
        }
        
        // Load risk factors
        if (profile.riskFactors) {
            profile.riskFactors.forEach(id => {
                const checkbox = document.getElementById(id);
                if (checkbox) checkbox.checked = true;
            });
        }
        
        // Load diet
        if (profile.diet) {
            profile.diet.forEach(id => {
                const checkbox = document.getElementById(id);
                if (checkbox) checkbox.checked = true;
            });
        }
        
        // Load allergies
        if (profile.allergies) {
            profile.allergies.forEach(id => {
                const checkbox = document.getElementById(id);
                if (checkbox) checkbox.checked = true;
            });
        }
        
        // Load trimester
        if (profile.trimester) {
            const radio = document.querySelector(`input[name="trimester"][value="${profile.trimester}"]`);
            if (radio) radio.checked = true;
        }
        
        // Load preferences including AI thoughts toggle
        if (profile.preferences) {
            // Measurement system
            if (profile.preferences.measurementSystem) {
                const radio = document.querySelector(`input[name="measurement-system"][value="${profile.preferences.measurementSystem}"]`);
                if (radio) radio.checked = true;
            }
            
            // Caffeine measurement
            if (profile.preferences.caffeineMeasurement) {
                const radio = document.querySelector(`input[name="caffeine-measurement"][value="${profile.preferences.caffeineMeasurement}"]`);
                if (radio) radio.checked = true;
            }
            
            // Temperature unit
            if (profile.preferences.temperatureUnit) {
                const radio = document.querySelector(`input[name="temperature-unit"][value="${profile.preferences.temperatureUnit}"]`);
                if (radio) radio.checked = true;
            }
            
            // Weight unit
            if (profile.preferences.weightUnit) {
                const radio = document.querySelector(`input[name="weight-unit"][value="${profile.preferences.weightUnit}"]`);
                if (radio) radio.checked = true;
            }
            
            // Detail level
            if (profile.preferences.detailLevel) {
                const radio = document.querySelector(`input[name="detail-level"][value="${profile.preferences.detailLevel}"]`);
                if (radio) radio.checked = true;
            }
            
            // Language style
            if (profile.preferences.languageStyle) {
                const radio = document.querySelector(`input[name="language-style"][value="${profile.preferences.languageStyle}"]`);
                if (radio) radio.checked = true;
            }
            
            // Risk style
            if (profile.preferences.riskStyle) {
                const radio = document.querySelector(`input[name="risk-style"][value="${profile.preferences.riskStyle}"]`);
                if (radio) radio.checked = true;
            }
            
            // AI thoughts toggle
            if (profile.preferences.showAIThoughts !== undefined) {
                const aiThoughtsCheckbox = document.getElementById('show-ai-thoughts');
                if (aiThoughtsCheckbox) aiThoughtsCheckbox.checked = profile.preferences.showAIThoughts;
            }
        }
    }

    initializeEventListeners() {
        const searchBtn = document.getElementById('searchBtn');
        const searchInput = document.getElementById('searchInput');
        const exampleChips = document.querySelectorAll('.chip');
        const clearHistoryBtn = document.getElementById('clearHistory');
        const cameraBtn = document.getElementById('cameraBtn');
        const cameraInput = document.getElementById('cameraInput');
        const removeImageBtn = document.getElementById('removeImage');

        searchBtn.addEventListener('click', () => this.performSearch());
        searchInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.performSearch();
        });

        exampleChips.forEach(chip => {
            chip.addEventListener('click', () => {
                searchInput.value = chip.dataset.example;
                this.performSearch();
            });
        });

        clearHistoryBtn.addEventListener('click', () => {
            this.clearHistory();
        });

        // Camera functionality
        cameraBtn.addEventListener('click', () => {
            // Check if user is premium (camera is premium-only feature)
            const isPremium = localStorage.getItem('isPremium') === 'true';
            if (!isPremium) {
                this.showUpgradePrompt();
                return;
            }
            cameraInput.click();
        });

        cameraInput.addEventListener('change', (e) => {
            this.handleImageCapture(e.target.files[0]);
        });

        removeImageBtn.addEventListener('click', () => {
            this.removeImage();
        });

        // Detailed answer functionality
        const getDetailsBtn = document.getElementById('getDetailsBtn');
        if (getDetailsBtn) {
            getDetailsBtn.addEventListener('click', () => {
                this.requestDetailedAnswer();
            });
        }
    }

    async handleImageCapture(file) {
        if (!file) return;

        // Check if user is premium (camera is premium-only feature)
        const isPremium = localStorage.getItem('isPremium') === 'true';
        if (!isPremium) {
            this.showUpgradePrompt();
            return;
        }

        // Compress image before processing
        const compressedImage = await this.compressImage(file);
        
        const imagePreview = document.getElementById('imagePreview');
        const capturedImage = document.getElementById('capturedImage');
        const searchInput = document.getElementById('searchInput');
        
        capturedImage.src = compressedImage;
        imagePreview.style.display = 'block';
        this.capturedImage = compressedImage;
        
        // Clear text input when image is selected
        searchInput.value = '';
        searchInput.placeholder = 'Analyzing image...';
        
        // Automatically analyze the image
        this.performSearch();
    }

    async compressImage(file) {
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                const img = new Image();
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    const ctx = canvas.getContext('2d');
                    
                    // Calculate new dimensions (max 800px width/height)
                    let width = img.width;
                    let height = img.height;
                    const maxSize = 800;
                    
                    if (width > height && width > maxSize) {
                        height = (height * maxSize) / width;
                        width = maxSize;
                    } else if (height > maxSize) {
                        width = (width * maxSize) / height;
                        height = maxSize;
                    }
                    
                    canvas.width = width;
                    canvas.height = height;
                    
                    // Draw and compress
                    ctx.drawImage(img, 0, 0, width, height);
                    
                    // Convert to base64 with compression (0.7 quality)
                    const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.7);
                    resolve(compressedDataUrl);
                };
                img.src = e.target.result;
            };
            reader.readAsDataURL(file);
        });
    }

    removeImage() {
        const imagePreview = document.getElementById('imagePreview');
        const searchInput = document.getElementById('searchInput');
        const cameraInput = document.getElementById('cameraInput');
        
        imagePreview.style.display = 'none';
        this.capturedImage = null;
        cameraInput.value = '';
        searchInput.placeholder = 'Enter anything to check if it\'s safe (e.g., \'coffee\', \'flying\', \'yoga\', \'hot tubs\')';
    }

    async performSearch(item = null) {
        const searchInput = document.getElementById('searchInput');
        const query = item || searchInput.value.trim();

        // If we have an image, analyze it instead of text
        if (this.capturedImage && !query) {
            this.showLoading(true);
            this.hideError();
            this.hideResults();

            try {
                // Always use detailed image analysis
                const result = await this.getDetailedImageSafetyInfo(this.capturedImage);
                this.displayResults('Analyzed Image', result);
                this.addToHistory('Photo Analysis', result.riskScore);
                // Track current search for detailed answers
                this.currentSearchItem = this.capturedImage;
                this.currentSearchType = 'image';
            } catch (error) {
                this.showError('Failed to analyze image. Please try again.');
                console.error('Error:', error);
            } finally {
                this.showLoading(false);
            }
            return;
        }

        if (!query) {
            this.showError('Please enter something to check or take a photo');
            return;
        }

        this.showLoading(true);
        this.hideError();
        this.hideResults();

        try {
            // Always use detailed analysis for text queries
            const result = await this.getDetailedSafetyInfo(query);
            this.displayResults(query, result);
            this.addToHistory(query, result.riskScore);
            // Track current search for detailed answers
            this.currentSearchItem = query;
            this.currentSearchType = 'text';
        } catch (error) {
            console.error('Error:', error);
            
            // Check if it's a daily limit error
            if (error.message.includes('Daily limit reached') || error.message.includes('Trial limit reached')) {
                this.showUpgradePrompt();
            } else {
                this.showError('Failed to check safety. Please try again.');
            }
        } finally {
            this.showLoading(false);
        }
    }

    async checkSafety(item) {
        const authToken = localStorage.getItem('authToken');
        const headers = {
            'Content-Type': 'application/json'
        };
        
        // Add auth token if available
        if (authToken) {
            headers['Authorization'] = `Bearer ${authToken}`;
        }
        
        const response = await fetch('/api/check-safety', {
            method: 'POST',
            headers: headers,
            body: JSON.stringify({
                item: item
            })
        });

        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            throw new Error(errorData.error || `Server Error: ${response.status}`);
        }

        const data = await response.json();
        return data;
    }

    async checkImageSafety(imageData) {
        const authToken = localStorage.getItem('authToken');
        const headers = {
            'Content-Type': 'application/json'
        };
        
        // Add auth token if available
        if (authToken) {
            headers['Authorization'] = `Bearer ${authToken}`;
        }
        
        const response = await fetch('/api/check-image-safety', {
            method: 'POST',
            headers: headers,
            body: JSON.stringify({
                image: imageData
            })
        });

        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            throw new Error(errorData.error || `Server Error: ${response.status}`);
        }

        const data = await response.json();
        return data;
    }

    async getDetailedSafetyInfo(item, retryCount = 0) {
        const maxRetries = 2;
        const authToken = localStorage.getItem('authToken');
        const headers = {
            'Content-Type': 'application/json'
        };
        
        // Add auth token if available
        if (authToken) {
            headers['Authorization'] = `Bearer ${authToken}`;
        }
        
        try {
            const response = await fetch('/api/detailed-safety', {
                method: 'POST',
                headers: headers,
                body: JSON.stringify({
                    item: item
                }),
                // Add timeout for fetch
                signal: AbortSignal.timeout(50000) // 50 second timeout
            });

            // Check if response is JSON before trying to parse
            const contentType = response.headers.get("content-type");
            if (!contentType || !contentType.includes("application/json")) {
                console.error('Non-JSON response received:', response.status, contentType);
                throw new Error(`Server returned non-JSON response (${response.status})`);
            }

            if (!response.ok) {
                let errorData = {};
                try {
                    errorData = await response.json();
                } catch (jsonError) {
                    console.error('Failed to parse error response:', jsonError);
                    errorData = { error: `Server Error: ${response.status}` };
                }
                
                // Check for specific error types
                if (response.status === 429 && retryCount < maxRetries) {
                    const retryAfter = errorData.retryAfter || 2;
                    console.log(`Rate limited, retrying after ${retryAfter} seconds...`);
                    await new Promise(resolve => setTimeout(resolve, retryAfter * 1000));
                    return this.getDetailedSafetyInfo(item, retryCount + 1);
                }
                
                if ((response.status === 502 || response.status === 504) && retryCount < maxRetries) {
                    const backoffDelay = Math.min(1000 * Math.pow(2, retryCount), 5000);
                    console.log(`Server timeout/error, retrying after ${backoffDelay}ms...`);
                    await new Promise(resolve => setTimeout(resolve, backoffDelay));
                    return this.getDetailedSafetyInfo(item, retryCount + 1);
                }
                
                throw new Error(errorData.message || errorData.error || `Server Error: ${response.status}`);
            }

            let data;
            try {
                data = await response.json();
            } catch (jsonError) {
                console.error('Failed to parse successful response:', jsonError);
                throw new Error('Invalid response format from server');
            }
            
            return data;
        } catch (error) {
            // Handle fetch timeout
            if (error.name === 'AbortError') {
                if (retryCount < maxRetries) {
                    console.log('Request timed out, retrying...');
                    await new Promise(resolve => setTimeout(resolve, 1000));
                    return this.getDetailedSafetyInfo(item, retryCount + 1);
                }
                throw new Error('Request timed out. Please try again with a simpler query.');
            }
            throw error;
        }
    }

    async getDetailedImageSafetyInfo(imageData, retryCount = 0) {
        const maxRetries = 2;
        const authToken = localStorage.getItem('authToken');
        const headers = {
            'Content-Type': 'application/json'
        };
        
        // Add auth token if available
        if (authToken) {
            headers['Authorization'] = `Bearer ${authToken}`;
        }
        
        try {
            const response = await fetch('/api/detailed-image-safety', {
                method: 'POST',
                headers: headers,
                body: JSON.stringify({
                    image: imageData
                }),
                // Add timeout for fetch
                signal: AbortSignal.timeout(50000) // 50 second timeout
            });

            // Check if response is JSON before trying to parse
            const contentType = response.headers.get("content-type");
            if (!contentType || !contentType.includes("application/json")) {
                console.error('Non-JSON response received:', response.status, contentType);
                throw new Error(`Server returned non-JSON response (${response.status})`);
            }

            if (!response.ok) {
                let errorData = {};
                try {
                    errorData = await response.json();
                } catch (jsonError) {
                    console.error('Failed to parse error response:', jsonError);
                    errorData = { error: `Server Error: ${response.status}` };
                }
                
                // Check for specific error types
                if (response.status === 429 && retryCount < maxRetries) {
                    const retryAfter = errorData.retryAfter || 2;
                    console.log(`Rate limited, retrying after ${retryAfter} seconds...`);
                    await new Promise(resolve => setTimeout(resolve, retryAfter * 1000));
                    return this.getDetailedImageSafetyInfo(imageData, retryCount + 1);
                }
                
                if ((response.status === 502 || response.status === 504) && retryCount < maxRetries) {
                    const backoffDelay = Math.min(1000 * Math.pow(2, retryCount), 5000);
                    console.log(`Server timeout/error, retrying after ${backoffDelay}ms...`);
                    await new Promise(resolve => setTimeout(resolve, backoffDelay));
                    return this.getDetailedImageSafetyInfo(imageData, retryCount + 1);
                }
                
                throw new Error(errorData.message || errorData.error || `Server Error: ${response.status}`);
            }

            let data;
            try {
                data = await response.json();
            } catch (jsonError) {
                console.error('Failed to parse successful response:', jsonError);
                throw new Error('Invalid response format from server');
            }
            
            return data;
        } catch (error) {
            // Handle fetch timeout
            if (error.name === 'AbortError') {
                if (retryCount < maxRetries) {
                    console.log('Request timed out, retrying...');
                    await new Promise(resolve => setTimeout(resolve, 1000));
                    return this.getDetailedImageSafetyInfo(imageData, retryCount + 1);
                }
                throw new Error('Request timed out. Please try again with a simpler query.');
            }
            throw error;
        }
    }

    displayResults(item, data) {
        const resultsSection = document.getElementById('results');
        const itemName = document.getElementById('itemName');
        const safetyBadge = document.getElementById('safetyBadge');
        const resultContent = document.getElementById('resultContent');
        const riskIndicator = document.getElementById('riskIndicator');
        const safetyVerdict = document.getElementById('safetyVerdict');
        const referenceLinks = document.getElementById('referenceLinks');
        
        // Add class to body for mobile scrolling fix
        document.body.classList.add('results-shown');

        itemName.textContent = item;

        const safetyLevel = this.extractSafetyLevel(data.result);
        safetyBadge.textContent = safetyLevel.text;
        safetyBadge.className = `safety-badge ${safetyLevel.class}`;

        // Set risk score and position indicator (use pregnancy as primary)
        const riskScore = data.pregnancyRiskScore || data.riskScore || 5;
        riskIndicator.textContent = riskScore;
        const position = ((riskScore - 1) / 9) * 100;
        riskIndicator.style.left = `calc(${position}% - 25px)`;

        // Set color based on risk score
        const color = this.getRiskColor(riskScore);
        riskIndicator.style.borderColor = color;
        riskIndicator.style.color = color;

        // Set safety verdict based on new scale
        if (riskScore <= 2) {
            safetyVerdict.textContent = '✅ VERY SAFE - This is considered very safe during pregnancy';
            safetyVerdict.className = 'safety-verdict safe';
        } else if (riskScore <= 4) {
            safetyVerdict.textContent = '✅ SAFE - This is generally considered safe during pregnancy';
            safetyVerdict.className = 'safety-verdict safe';
        } else if (riskScore === 5) {
            safetyVerdict.textContent = '⚖️ JUDGMENT CALL - Consider your specific situation and consult your provider';
            safetyVerdict.className = 'safety-verdict caution';
        } else if (riskScore <= 8) {
            safetyVerdict.textContent = '⚠️ USE CAUTION - This requires careful consideration and may pose risks';
            safetyVerdict.className = 'safety-verdict caution';
        } else {
            safetyVerdict.textContent = '❌ UNSAFE - This should be avoided during pregnancy';
            safetyVerdict.className = 'safety-verdict unsafe';
        }

        // Format and display content - handle both single and dual format
        let contentHTML = '';
        
        // Add thinking accordion if present (check user preference or server flag)
        const showAIThoughts = data.showAIThoughts || this.shouldShowAIThoughts();
        if (data.hasThinking && data.thinking && showAIThoughts) {
            contentHTML += `
                <details class="thinking-accordion" style="margin-bottom: 1rem; padding: 0.5rem; background: #f5f5f5; border-radius: 8px; border: 1px solid #ddd;">
                    <summary style="cursor: pointer; padding: 0.5rem; font-weight: 500; color: #666;">
                        🤔 View AI Reasoning Process
                    </summary>
                    <div style="padding: 1rem; color: #666; font-size: 0.9rem; white-space: pre-wrap; max-height: 300px; overflow-y: auto;">
                        ${this.escapeHtml(data.thinking)}
                    </div>
                </details>
            `;
        }
        
        let formattedContent = this.formatContent(data.result);
        
        // If we have both pregnancy and breastfeeding sections, format them separately
        if (data.hasBothSections && data.breastfeedingRiskScore !== null) {
            formattedContent = this.formatDualContent(data.result, data.pregnancyRiskScore, data.breastfeedingRiskScore);
        }
        
        contentHTML += formattedContent;
        resultContent.innerHTML = contentHTML;

        // Store current context for follow-up questions
        this.currentContext = {
            item: item,
            initialResponse: data.result,
            riskScore: data.riskScore,
            type: this.currentSearchType
        };

        // Initialize follow-up question functionality
        // Commented out for now - not working properly
        // this.initializeFollowUp();

        resultsSection.style.display = 'block';
        
        // Show the details section and reset its state
        const detailsSection = document.getElementById('detailsSection');
        const detailedContent = document.getElementById('detailedContent');
        const getDetailsBtn = document.getElementById('getDetailsBtn');
        
        if (detailsSection && detailedContent && getDetailsBtn) {
            // Hide the details section since we now always show detailed content
            detailsSection.style.display = 'none';
            detailedContent.style.display = 'none';
            getDetailsBtn.disabled = true;
        }
    }

    initializeFollowUp() {
        const followUpBtn = document.getElementById('followUpBtn');
        const followUpInput = document.getElementById('followUpInput');
        
        // Remove existing listeners to avoid duplicates
        const newFollowUpBtn = followUpBtn.cloneNode(true);
        followUpBtn.parentNode.replaceChild(newFollowUpBtn, followUpBtn);
        
        // Add event listener for follow-up button
        newFollowUpBtn.addEventListener('click', () => this.handleFollowUp());
        
        // Add enter key support for follow-up input
        followUpInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                this.handleFollowUp();
            }
        });
        
        // Clear previous conversation
        const followUpConversation = document.getElementById('followUpConversation');
        followUpConversation.innerHTML = '';
        followUpConversation.style.display = 'none';
    }
    
    async handleFollowUp() {
        const followUpInput = document.getElementById('followUpInput');
        const followUpConversation = document.getElementById('followUpConversation');
        const followUpBtn = document.getElementById('followUpBtn');
        
        const question = followUpInput.value.trim();
        if (!question) return;
        
        // Disable button and show loading state
        followUpBtn.disabled = true;
        followUpBtn.innerHTML = `
            <span>Asking...</span>
            <div class="loading-spinner-small"></div>
        `;
        
        // Show the conversation area
        followUpConversation.style.display = 'block';
        
        // Add the question to conversation
        const qaId = `qa-${Date.now()}`;
        const qaHTML = `
            <div class="follow-up-qa" id="${qaId}">
                <div class="follow-up-question">
                    <strong>Q:</strong> ${this.escapeHtml(question)}
                </div>
                <div class="follow-up-answer" style="opacity: 0.6;">
                    <div class="loading-spinner-small"></div>
                    Getting answer...
                </div>
            </div>
        `;
        followUpConversation.insertAdjacentHTML('beforeend', qaHTML);
        
        // Scroll to the new question
        document.getElementById(qaId).scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        
        try {
            // Format the follow-up question more naturally for the AI
            // Combine the original item with the follow-up question for context
            let contextualQuery = '';
            
            // Check if it's asking about a variation or related item
            if (question.toLowerCase().includes('what about') || 
                question.toLowerCase().includes('how about') ||
                question.toLowerCase().includes('and what about') ||
                question.toLowerCase().includes('but')) {
                // Extract the specific thing they're asking about
                let extracted = question.replace(/^(but |and )?(what about|how about|and)\s*/i, '').trim();
                extracted = extracted.replace(/\?$/, ''); // Remove trailing question mark
                
                // Simply ask about the new item during pregnancy
                contextualQuery = `${extracted} during pregnancy`;
            } else if (question.toLowerCase().includes('instead') || 
                       question.toLowerCase().includes('alternative')) {
                // Asking for alternatives
                contextualQuery = `Safe alternatives to ${this.currentContext.item} during pregnancy: ${question}`;
            } else if (question.split(' ').length <= 3 && !question.includes('?')) {
                // Short queries (1-3 words) without question marks are likely new items
                contextualQuery = `${question} during pregnancy`;
            } else if (question.toLowerCase().includes('is it safe') || 
                       question.toLowerCase().includes('can i') ||
                       question.toLowerCase().includes('should i') ||
                       question.toLowerCase().includes('how') ||
                       question.toLowerCase().includes('why') ||
                       question.toLowerCase().includes('when')) {
                // Questions about the original item
                contextualQuery = `${this.currentContext.item}: ${question}`;
            } else {
                // Default: assume it's a new item to check
                contextualQuery = `${question} during pregnancy`;
            }
            
            console.log('Follow-up query:', contextualQuery);
            
            const response = await fetch('/api/check-safety', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${localStorage.getItem('authToken')}`
                },
                body: JSON.stringify({
                    item: contextualQuery
                })
            });
            
            const result = await response.json();
            
            if (!response.ok) {
                throw new Error(result.error || 'Failed to get response');
            }
            
            // Update the answer in the conversation
            const answerDiv = document.querySelector(`#${qaId} .follow-up-answer`);
            answerDiv.style.opacity = '1';
            answerDiv.innerHTML = `<strong>A:</strong> ${this.formatContent(result.result)}`;
            
            // Clear the input
            followUpInput.value = '';
            
        } catch (error) {
            console.error('Follow-up error:', error);
            const answerDiv = document.querySelector(`#${qaId} .follow-up-answer`);
            answerDiv.style.opacity = '1';
            
            // Check if it's a daily limit error
            if (error.message && (error.message.includes('Daily limit reached') || error.message.includes('Trial limit reached'))) {
                this.showUpgradePrompt();
                // Remove the failed question from conversation
                document.getElementById(qaId).remove();
            } else {
                answerDiv.innerHTML = `<span style="color: red;">Sorry, I couldn't get an answer. Please try again.</span>`;
            }
        } finally {
            // Re-enable button
            followUpBtn.disabled = false;
            followUpBtn.innerHTML = `
                <span>Ask Follow-up</span>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M15.707 7.293l-6-6a1 1 0 0 0-1.414 1.414L12.586 7H1a1 1 0 1 0 0 2h11.586l-4.293 4.293a1 1 0 1 0 1.414 1.414l6-6a1 1 0 0 0 0-1.414z"/>
                </svg>
            `;
        }
    }

    async requestDetailedAnswer() {
        if (!this.currentSearchItem || !this.currentSearchType) {
            this.showError('No search to get details for. Please search first.');
            return;
        }

        const getDetailsBtn = document.getElementById('getDetailsBtn');
        const btnText = getDetailsBtn.querySelector('.details-btn-text');
        const loader = getDetailsBtn.querySelector('.details-loader');
        const detailedContent = document.getElementById('detailedContent');
        const detailedAnswer = document.getElementById('detailedAnswer');

        // Show loading state
        if (btnText && loader) {
            btnText.style.display = 'none';
            loader.style.display = 'block';
        }
        getDetailsBtn.disabled = true;

        try {
            let result;
            if (this.currentSearchType === 'text') {
                result = await this.getDetailedSafetyInfo(this.currentSearchItem);
            } else if (this.currentSearchType === 'image') {
                result = await this.getDetailedImageSafetyInfo(this.currentSearchItem);
            }

            // Display detailed results
            if (detailedAnswer && result) {
                let contentHTML = '';
                
                // Add thinking accordion if present (check user preference or server flag)
                const showAIThoughts = result.showAIThoughts || this.shouldShowAIThoughts();
                if (result.hasThinking && result.thinking && showAIThoughts) {
                    contentHTML += `
                        <details class="thinking-accordion" style="margin-bottom: 1rem; padding: 0.5rem; background: #f5f5f5; border-radius: 8px; border: 1px solid #ddd;">
                            <summary style="cursor: pointer; padding: 0.5rem; font-weight: 500; color: #666;">
                                🤔 View AI Reasoning Process
                            </summary>
                            <div style="padding: 1rem; color: #666; font-size: 0.9rem; white-space: pre-wrap; max-height: 300px; overflow-y: auto;">
                                ${this.escapeHtml(result.thinking)}
                            </div>
                        </details>
                    `;
                }
                
                // Add the actual content
                const formattedContent = this.formatContent(result.result);
                contentHTML += formattedContent;
                
                detailedAnswer.innerHTML = contentHTML;
                detailedContent.style.display = 'block';
                
                // Change button text to indicate more details were loaded
                if (btnText) {
                    btnText.textContent = '✅ Detailed Analysis Loaded';
                }
            }
        } catch (error) {
            console.error('Error getting detailed answer:', error);
            this.showError('Failed to get detailed answer. Please try again.');
        } finally {
            // Reset loading state
            if (btnText && loader) {
                loader.style.display = 'none';
                btnText.style.display = 'inline';
            }
            getDetailsBtn.disabled = true; // Keep disabled since details are now loaded
        }
    }

    getRiskColor(score) {
        const colors = [
            '#00c851', // 1 - Deep Green (Very Safe)
            '#00c851', // 2 - Deep Green (Very Safe)
            '#4CAF50', // 3 - Green (Safe)
            '#4CAF50', // 4 - Green (Safe)
            '#FFC107', // 5 - Amber (Judgment Call - Neutral)
            '#FF9800', // 6 - Orange (Use Caution)
            '#FF6F00', // 7 - Dark Orange (Use Caution)
            '#FF5722', // 8 - Deep Orange (Use Caution)
            '#F44336', // 9 - Red (Unsafe)
            '#D32F2F'  // 10 - Dark Red (Unsafe)
        ];
        return colors[Math.min(Math.max(score - 1, 0), 9)];
    }

    extractSafetyLevel(content) {
        const lowerContent = content.toLowerCase();
        
        if (lowerContent.includes('safety: safe') || lowerContent.includes('generally safe')) {
            return { text: 'Generally Safe', class: 'safe' };
        } else if (lowerContent.includes('caution')) {
            return { text: 'Use Caution', class: 'caution' };
        } else if (lowerContent.includes('avoid')) {
            return { text: 'Avoid', class: 'avoid' };
        } else if (lowerContent.includes('consult')) {
            return { text: 'Consult Provider', class: 'consult' };
        } else {
            return { text: 'Check Details', class: 'caution' };
        }
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
    
    shouldShowAIThoughts() {
        // Check if user is premium and has enabled AI thoughts
        const isPremium = localStorage.getItem('isPremium') === 'true';
        if (!isPremium) return false;
        
        // Check user preference
        const savedProfile = localStorage.getItem('pregnancyProfile');
        if (savedProfile) {
            const profile = JSON.parse(savedProfile);
            return profile.preferences?.showAIThoughts || false;
        }
        
        // Also check the checkbox directly in case it was just changed
        const checkbox = document.getElementById('show-ai-thoughts');
        return checkbox?.checked || false;
    }

    formatContent(content) {
        // If the content already includes HTML structure, return it as-is (strip header lines)
        if (/<\s*(h1|h2|h3|h4|p|ul|ol|li|strong|em)\b/i.test(content)) {
            return content
                .replace(/RISK_SCORE:.*\n/i, '')
                .replace(/SAFETY:.*\n/i, '');
        }

        // Otherwise, clean up simplified response format into HTML
        let formatted = content
            .replace(/RISK_SCORE:.*\n/g, '')
            .replace(/SAFETY:.*\n/g, '')
            .replace(/WHY:/g, '<h3>Why:</h3>')
            .replace(/TIPS:/g, '<h3>Tips:</h3>')
            .replace(/^- /gm, '• ')
            .replace(/^\* /gm, '• ');

        const lines = formatted.split('\n');
        let inList = false;
        let finalFormatted = '';

        lines.forEach(line => {
            const trimmed = line.trim();
            if (!trimmed) return;

            if (trimmed.startsWith('• ')) {
                if (!inList) {
                    finalFormatted += '<ul>';
                    inList = true;
                }
                finalFormatted += `<li>${trimmed.substring(2)}</li>`;
            } else {
                if (inList) {
                    finalFormatted += '</ul>';
                    inList = false;
                }
                if (trimmed.includes('<h3>')) {
                    finalFormatted += trimmed;
                } else {
                    finalFormatted += `<p>${trimmed}</p>`;
                }
            }
        });

        if (inList) {
            finalFormatted += '</ul>';
        }

        return finalFormatted;
    }

    formatDualContent(content, pregnancyRisk, breastfeedingRisk) {
        // Split content into pregnancy and breastfeeding sections
        const sections = content.split(/(?=BREASTFEEDING:)/);
        const pregnancySection = sections[0];
        const breastfeedingSection = sections[1] || '';

        let html = '<div class="dual-safety-sections">';
        
        // Pregnancy section
        html += '<div class="safety-section pregnancy-section">';
        html += '<h2 class="section-title">🤰 During Pregnancy</h2>';
        html += `<div class="risk-badge pregnancy-risk" style="background: ${this.getRiskColor(pregnancyRisk)}22; color: ${this.getRiskColor(pregnancyRisk)}; border: 1px solid ${this.getRiskColor(pregnancyRisk)}">Risk Score: ${pregnancyRisk}/10</div>`;
        html += this.formatSectionContent(pregnancySection.replace('PREGNANCY:', ''));
        html += '</div>';
        
        // Breastfeeding section (premium only)
        if (breastfeedingSection) {
            html += '<div class="safety-section breastfeeding-section">';
            html += '<h2 class="section-title">🤱 While Breastfeeding</h2>';
            html += `<div class="risk-badge breastfeeding-risk" style="background: ${this.getRiskColor(breastfeedingRisk)}22; color: ${this.getRiskColor(breastfeedingRisk)}; border: 1px solid ${this.getRiskColor(breastfeedingRisk)}">Risk Score: ${breastfeedingRisk}/10</div>`;
            html += this.formatSectionContent(breastfeedingSection.replace('BREASTFEEDING:', ''));
            html += '</div>';
        }
        
        html += '</div>';
        
        return html;
    }

    formatSectionContent(content) {
        return this.formatContent(content);
    }

    addToHistory(item, riskScore) {
        // Remove duplicate if exists
        this.searchHistory = this.searchHistory.filter(h => h.item.toLowerCase() !== item.toLowerCase());
        
        // Add new item at beginning
        this.searchHistory.unshift({
            item: item,
            riskScore: riskScore,
            timestamp: new Date().toISOString()
        });

        // Keep only last 20 items
        this.searchHistory = this.searchHistory.slice(0, 20);

        // Save to localStorage
        localStorage.setItem('pregnancySafetyHistory', JSON.stringify(this.searchHistory));

        // Update display
        this.displayHistory();
    }

    displayHistory() {
        const historyItems = document.getElementById('historyItems');
        
        if (!historyItems) return;

        if (this.searchHistory.length === 0) {
            historyItems.innerHTML = '<p style="text-align: center; color: #999; padding: 40px;">No search history yet. Start searching to see your history here!</p>';
            return;
        }
        
        historyItems.innerHTML = this.searchHistory.map(item => {
            const color = this.getRiskColor(item.riskScore);
            return `
                <div class="history-item" onclick="checker.performSearch('${item.item}')">
                    <span class="history-item-name">${item.item}</span>
                    <span class="history-item-risk" style="background: ${color}22; color: ${color}; border: 1px solid ${color}">
                        Risk: ${item.riskScore}/10
                    </span>
                </div>
            `;
        }).join('');
    }

    clearHistory() {
        this.searchHistory = [];
        localStorage.removeItem('pregnancySafetyHistory');
        this.displayHistory();
    }

    showUpgradePrompt() {
        const modal = document.createElement('div');
        modal.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            background: rgba(0, 0, 0, 0.8);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 10000;
        `;
        
        modal.innerHTML = `
            <div style="
                background: white;
                border-radius: 20px;
                padding: 40px;
                max-width: 500px;
                text-align: center;
                box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
            ">
                <h2 style="color: #667eea; margin-bottom: 20px;">📸 Camera Access is Premium Only</h2>
                <p style="color: #666; margin-bottom: 25px;">
                    Upgrade to Premium for just €24.99 lifetime to unlock:
                </p>
                <ul style="text-align: left; margin: 0 auto 25px; max-width: 300px; color: #333;">
                    <li style="margin-bottom: 10px;">✅ Camera & Image Analysis</li>
                    <li style="margin-bottom: 10px;">✅ Unlimited searches (vs 1/day)</li>
                    <li style="margin-bottom: 10px;">✅ Detailed medical reports</li>
                    <li style="margin-bottom: 10px;">✅ Export history as PDF</li>
                </ul>
                <div style="display: flex; gap: 15px; justify-content: center;">
                    <a href="/login" style="
                        display: inline-block;
                        padding: 12px 30px;
                        background: #667eea;
                        color: white;
                        text-decoration: none;
                        border-radius: 25px;
                        font-weight: 600;
                    ">Upgrade Now</a>
                    <button onclick="this.parentElement.parentElement.parentElement.remove()" style="
                        padding: 12px 30px;
                        background: #e2e8f0;
                        color: #333;
                        border: none;
                        border-radius: 25px;
                        font-weight: 600;
                        cursor: pointer;
                    ">Maybe Later</button>
                </div>
            </div>
        `;
        
        document.body.appendChild(modal);
    }

    showLoading(show) {
        const btnText = document.querySelector('.btn-text');
        const loader = document.querySelector('.loader');
        const searchBtn = document.getElementById('searchBtn');

        if (!btnText || !loader || !searchBtn) {
            console.error('Button elements not found');
            return;
        }

        if (show) {
            btnText.style.display = 'none';
            loader.style.display = 'inline-block';
            searchBtn.disabled = true;
        } else {
            btnText.style.display = 'inline';
            loader.style.display = 'none';
            searchBtn.disabled = false;
        }
    }

    showUpgradePrompt() {
        const errorDiv = document.getElementById('error');
        const errorText = document.getElementById('errorText');
        
        // Create upgrade prompt HTML
        errorText.innerHTML = `
            <div style="text-align: center;">
                <div style="font-size: 1.2em; margin-bottom: 10px;">🎯 Daily Limit Reached</div>
                <div style="margin-bottom: 15px;">You've used your free search for today! Upgrade to get unlimited searches, image analysis, and more.</div>
                <button onclick="showUpgradeTab()" style="background: #667eea; color: white; border: none; padding: 12px 24px; border-radius: 8px; font-size: 16px; font-weight: 600; cursor: pointer; margin-right: 10px;">
                    🚀 Upgrade Now - €24.99
                </button>
                <button onclick="checker.hideError()" style="background: #6c757d; color: white; border: none; padding: 12px 24px; border-radius: 8px; font-size: 16px; cursor: pointer;">
                    Maybe Later
                </button>
            </div>
        `;
        errorDiv.style.display = 'flex';
    }

    showError(message) {
        const errorDiv = document.getElementById('error');
        const errorText = document.getElementById('errorText');
        errorText.textContent = message;
        errorDiv.style.display = 'flex';
    }

    hideError() {
        document.getElementById('error').style.display = 'none';
    }

    hideResults() {
        document.getElementById('results').style.display = 'none';
        
        // Remove class when results are hidden
        document.body.classList.remove('results-shown');
        
        // Also hide details section
        const detailsSection = document.getElementById('detailsSection');
        if (detailsSection) {
            detailsSection.style.display = 'none';
        }
    }

    // Log Tab Methods
    initializeLog() {
        // Check if user is premium
        const logTabBtn = document.getElementById('logTabBtn');
        const isPremium = localStorage.getItem('isPremium') === 'true';
        
        if (!isPremium) {
            // Hide log tab for non-premium users
            if (logTabBtn) {
                logTabBtn.style.display = 'none';
            }
            return;
        }
        
        // Initialize calendar
        this.initializeCalendar();
        
        // Initialize calendar sync
        this.initializeCalendarSync();
        
        // Initialize voice recording
        this.initializeVoiceRecording();
        
        // Load existing entries
        this.loadLogEntries();
        
        // Save button handler
        const saveBtn = document.getElementById('saveLogEntry');
        if (saveBtn) {
            saveBtn.addEventListener('click', () => this.saveLogEntry());
        }
        
        // Calendar navigation
        const prevBtn = document.getElementById('prevMonth');
        const nextBtn = document.getElementById('nextMonth');
        
        if (prevBtn) {
            prevBtn.addEventListener('click', () => this.changeMonth(-1));
        }
        if (nextBtn) {
            nextBtn.addEventListener('click', () => this.changeMonth(1));
        }
    }
    
    initializeCalendar() {
        this.updateCalendarDisplay();
    }
    
    updateCalendarDisplay() {
        const monthNames = ["January", "February", "March", "April", "May", "June",
            "July", "August", "September", "October", "November", "December"];
        
        document.getElementById('currentMonth').textContent = 
            `${monthNames[this.currentMonth]} ${this.currentYear}`;
        
        this.generateCalendarDays();
    }
    
    generateCalendarDays() {
        const firstDay = new Date(this.currentYear, this.currentMonth, 1).getDay();
        const daysInMonth = new Date(this.currentYear, this.currentMonth + 1, 0).getDate();
        const daysContainer = document.getElementById('calendarDays');
        
        if (!daysContainer) return;
        
        daysContainer.innerHTML = '';
        
        // Add empty cells for days before month starts
        for (let i = 0; i < firstDay; i++) {
            const emptyDay = document.createElement('div');
            emptyDay.className = 'calendar-day other-month';
            daysContainer.appendChild(emptyDay);
        }
        
        // Add days of the month
        const today = new Date();
        for (let day = 1; day <= daysInMonth; day++) {
            const dayElement = document.createElement('div');
            dayElement.className = 'calendar-day';
            dayElement.dataset.date = `${this.currentYear}-${String(this.currentMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            
            // Check if it's today
            if (today.getDate() === day && 
                today.getMonth() === this.currentMonth && 
                today.getFullYear() === this.currentYear) {
                dayElement.classList.add('today');
            }
            
            // Check if there are entries for this day
            const dateStr = dayElement.dataset.date;
            const dayEntries = this.logEntries.filter(entry => 
                entry.date && entry.date.startsWith(dateStr)
            );
            
            if (dayEntries.length > 0) {
                dayElement.classList.add('has-entry');
            }
            
            dayElement.innerHTML = `
                <div class="calendar-day-number">${day}</div>
                ${dayEntries.length > 0 ? 
                    `<div class="calendar-day-entries">${dayEntries.length} entry${dayEntries.length > 1 ? 'ies' : ''}</div>` 
                    : ''}
            `;
            
            dayElement.addEventListener('click', () => this.showDayEntries(dateStr));
            
            daysContainer.appendChild(dayElement);
        }
    }
    
    changeMonth(direction) {
        this.currentMonth += direction;
        if (this.currentMonth > 11) {
            this.currentMonth = 0;
            this.currentYear++;
        } else if (this.currentMonth < 0) {
            this.currentMonth = 11;
            this.currentYear--;
        }
        this.updateCalendarDisplay();
    }
    
    initializeVoiceRecording() {
        const recordBtn = document.getElementById('voiceRecordBtn');
        const recordingIndicator = document.getElementById('recordingIndicator');
        const voicePreview = document.getElementById('voicePreview');
        
        if (!recordBtn) return;
        
        let isRecording = false;
        
        // Mouse/touch events for hold-to-record
        recordBtn.addEventListener('mousedown', () => this.startRecording());
        recordBtn.addEventListener('mouseup', () => this.stopRecording());
        recordBtn.addEventListener('mouseleave', () => {
            if (isRecording) this.stopRecording();
        });
        
        // Touch events for mobile
        recordBtn.addEventListener('touchstart', (e) => {
            e.preventDefault();
            this.startRecording();
        });
        recordBtn.addEventListener('touchend', (e) => {
            e.preventDefault();
            this.stopRecording();
        });
    }
    
    async startRecording() {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            this.mediaRecorder = new MediaRecorder(stream);
            this.audioChunks = [];
            
            this.mediaRecorder.ondataavailable = (event) => {
                this.audioChunks.push(event.data);
            };
            
            this.mediaRecorder.onstop = () => {
                const audioBlob = new Blob(this.audioChunks, { type: 'audio/wav' });
                const audioUrl = URL.createObjectURL(audioBlob);
                const voicePreview = document.getElementById('voicePreview');
                if (voicePreview) {
                    voicePreview.src = audioUrl;
                    voicePreview.style.display = 'block';
                }
                this.currentAudioBlob = audioBlob;
            };
            
            this.mediaRecorder.start();
            document.getElementById('recordingIndicator').style.display = 'flex';
            
        } catch (error) {
            console.error('Error accessing microphone:', error);
            alert('Please allow microphone access to record voice notes.');
        }
    }
    
    stopRecording() {
        if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
            this.mediaRecorder.stop();
            this.mediaRecorder.stream.getTracks().forEach(track => track.stop());
            document.getElementById('recordingIndicator').style.display = 'none';
        }
    }
    
    async saveLogEntry() {
        const textInput = document.getElementById('logTextInput');
        const text = textInput ? textInput.value.trim() : '';
        
        if (!text && !this.currentAudioBlob) {
            alert('Please enter text or record a voice note');
            return;
        }
        
        const entry = {
            id: Date.now().toString(),
            date: new Date().toISOString(),
            text: text,
            type: this.currentAudioBlob ? 'voice' : 'text',
            audioUrl: this.currentAudioBlob ? URL.createObjectURL(this.currentAudioBlob) : null
        };
        
        // Save to backend
        try {
            const response = await fetch('/api/log-entry', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${localStorage.getItem('authToken')}`
                },
                body: JSON.stringify(entry)
            });
            
            if (response.ok) {
                const savedEntry = await response.json();
                this.logEntries.push(savedEntry);
                
                // Add to calendar if connected
                await this.addEventToCalendar(savedEntry);
                
                // Clear inputs
                if (textInput) textInput.value = '';
                this.currentAudioBlob = null;
                const voicePreview = document.getElementById('voicePreview');
                if (voicePreview) {
                    voicePreview.style.display = 'none';
                    voicePreview.src = '';
                }
                
                // Refresh calendar and recent entries
                this.generateCalendarDays();
                this.displayRecentEntries();
                
                alert('Entry saved successfully!' + (this.isCalendarConnected ? ' Calendar event added.' : ''));
            }
        } catch (error) {
            console.error('Error saving log entry:', error);
            alert('Failed to save entry. Please try again.');
        }
    }
    
    async loadLogEntries() {
        // Only load if premium user
        if (localStorage.getItem('isPremium') !== 'true') {
            return;
        }
        
        try {
            const response = await fetch('/api/log-entries', {
                headers: {
                    'Authorization': `Bearer ${localStorage.getItem('authToken')}`
                }
            });
            
            if (response.ok) {
                this.logEntries = await response.json();
                this.generateCalendarDays();
                this.displayRecentEntries();
            } else if (response.status === 403) {
                console.log('Premium subscription required for log entries');
            }
        } catch (error) {
            console.error('Error loading log entries:', error);
        }
    }
    
    displayRecentEntries() {
        const container = document.getElementById('recentLogEntries');
        if (!container) return;
        
        const recentEntries = this.logEntries
            .sort((a, b) => new Date(b.date) - new Date(a.date))
            .slice(0, 5);
        
        container.innerHTML = recentEntries.map(entry => `
            <div class="log-entry-item" onclick="pregnancySafetyChecker.showLogEntry('${entry.id}')">
                <div class="log-entry-date">
                    ${new Date(entry.date).toLocaleDateString()} at ${new Date(entry.date).toLocaleTimeString()}
                </div>
                <div class="log-entry-preview">
                    ${entry.text || 'Voice note'}
                </div>
                <span class="log-entry-type ${entry.type}">${entry.type === 'voice' ? '🎤 Voice' : '📝 Text'}</span>
            </div>
        `).join('');
    }
    
    // Calendar Sync Methods
    initializeCalendarSync() {
        this.isCalendarConnected = localStorage.getItem('calendarConnected') === 'true';
        this.calendarType = localStorage.getItem('calendarType') || null;
        
        // Update sync status UI
        this.updateCalendarSyncStatus();
        
        // Google Calendar button
        const googleBtn = document.getElementById('connectGoogleCalendar');
        if (googleBtn) {
            googleBtn.addEventListener('click', () => this.connectGoogleCalendar());
        }
        
        // Device Calendar button
        const deviceBtn = document.getElementById('connectDeviceCalendar');
        if (deviceBtn) {
            deviceBtn.addEventListener('click', () => this.connectDeviceCalendar());
        }
        
        // Disconnect button
        const disconnectBtn = document.getElementById('disconnectCalendar');
        if (disconnectBtn) {
            disconnectBtn.addEventListener('click', () => this.disconnectCalendar());
        }
    }
    
    async connectGoogleCalendar() {
        try {
            // First fetch the Google Calendar config from server
            const configResponse = await fetch('/auth/google-calendar-config', {
                headers: {
                    'Authorization': `Bearer ${localStorage.getItem('authToken')}`
                }
            });
            
            if (!configResponse.ok) {
                throw new Error('Failed to fetch Google Calendar configuration');
            }
            
            const config = await configResponse.json();
            
            if (!config.configured) {
                alert('Google Calendar integration is not configured. Please contact support.');
                return;
            }
            
            // Store config for later use
            this.googleCalendarConfig = config;
            
            // Load Google Calendar API
            const script = document.createElement('script');
            script.src = 'https://apis.google.com/js/api.js';
            script.onload = () => this.initGoogleCalendarAPI();
            document.head.appendChild(script);
        } catch (error) {
            console.error('Failed to connect Google Calendar:', error);
            alert('Failed to connect to Google Calendar. Please try again.');
        }
    }
    
    initGoogleCalendarAPI() {
        gapi.load('client:auth2', async () => {
            try {
                await gapi.client.init({
                    apiKey: this.googleCalendarConfig.apiKey,
                    clientId: this.googleCalendarConfig.clientId,
                    discoveryDocs: ['https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest'],
                    scope: 'https://www.googleapis.com/auth/calendar.events'
                });
                
                // Sign in
                const authInstance = gapi.auth2.getAuthInstance();
                if (!authInstance.isSignedIn.get()) {
                    await authInstance.signIn();
                }
                
                // Connected successfully
                localStorage.setItem('calendarConnected', 'true');
                localStorage.setItem('calendarType', 'google');
                this.isCalendarConnected = true;
                this.calendarType = 'google';
                this.updateCalendarSyncStatus();
                
                alert('Successfully connected to Google Calendar!');
            } catch (error) {
                console.error('Google Calendar auth error:', error);
                alert('Failed to authenticate with Google Calendar.');
            }
        });
    }
    
    async connectDeviceCalendar() {
        try {
            // Check if the browser supports the experimental Calendar API or use ICS file generation
            if ('calendar' in navigator && 'requestPermission' in navigator.calendar) {
                // Future Web Calendar API (not yet widely supported)
                const permission = await navigator.calendar.requestPermission();
                if (permission === 'granted') {
                    localStorage.setItem('calendarConnected', 'true');
                    localStorage.setItem('calendarType', 'device');
                    this.isCalendarConnected = true;
                    this.calendarType = 'device';
                    this.updateCalendarSyncStatus();
                    alert('Successfully connected to device calendar!');
                }
            } else {
                // Fallback: Generate ICS file for manual import
                const confirmDownload = confirm(
                    'Direct calendar sync is not supported in your browser.\n\n' +
                    'Would you like to download calendar entries as .ics files that you can import to your calendar app?'
                );
                
                if (confirmDownload) {
                    localStorage.setItem('calendarConnected', 'true');
                    localStorage.setItem('calendarType', 'ics');
                    this.isCalendarConnected = true;
                    this.calendarType = 'ics';
                    this.updateCalendarSyncStatus();
                }
            }
        } catch (error) {
            console.error('Device calendar connection error:', error);
            alert('Failed to connect to device calendar. Your browser may not support this feature.');
        }
    }
    
    disconnectCalendar() {
        localStorage.removeItem('calendarConnected');
        localStorage.removeItem('calendarType');
        this.isCalendarConnected = false;
        this.calendarType = null;
        this.updateCalendarSyncStatus();
        
        // Sign out from Google if connected
        if (typeof gapi !== 'undefined' && gapi.auth2) {
            const authInstance = gapi.auth2.getAuthInstance();
            if (authInstance && authInstance.isSignedIn.get()) {
                authInstance.signOut();
            }
        }
    }
    
    updateCalendarSyncStatus() {
        const statusDiv = document.getElementById('calendarSyncStatus');
        const syncButtons = document.querySelectorAll('.calendar-sync-btn');
        const statusText = document.getElementById('syncStatusText');
        
        if (this.isCalendarConnected && statusDiv) {
            statusDiv.style.display = 'flex';
            syncButtons.forEach(btn => btn.style.display = 'none');
            
            if (statusText) {
                if (this.calendarType === 'google') {
                    statusText.textContent = 'Connected to Google Calendar';
                } else if (this.calendarType === 'device') {
                    statusText.textContent = 'Connected to Device Calendar';
                } else if (this.calendarType === 'ics') {
                    statusText.textContent = 'Calendar export enabled (.ics files)';
                }
            }
        } else if (statusDiv) {
            statusDiv.style.display = 'none';
            syncButtons.forEach(btn => btn.style.display = 'flex');
        }
    }
    
    async addEventToCalendar(entry) {
        if (!this.isCalendarConnected) return;
        
        const eventTitle = `Pregnancy Log: ${entry.text ? entry.text.substring(0, 50) + '...' : 'Voice Note'}`;
        const eventDate = new Date(entry.date);
        
        if (this.calendarType === 'google' && typeof gapi !== 'undefined') {
            try {
                const event = {
                    summary: eventTitle,
                    description: entry.text || 'Voice note recorded',
                    start: {
                        dateTime: eventDate.toISOString(),
                        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
                    },
                    end: {
                        dateTime: new Date(eventDate.getTime() + 30 * 60000).toISOString(), // 30 minutes later
                        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
                    },
                    reminders: {
                        useDefault: false
                    }
                };
                
                await gapi.client.calendar.events.insert({
                    calendarId: 'primary',
                    resource: event
                });
                
                console.log('Event added to Google Calendar');
            } catch (error) {
                console.error('Failed to add event to Google Calendar:', error);
            }
        } else if (this.calendarType === 'ics') {
            // Generate and download ICS file
            this.downloadICSFile(entry);
        }
    }
    
    downloadICSFile(entry) {
        const eventDate = new Date(entry.date);
        const endDate = new Date(eventDate.getTime() + 30 * 60000);
        
        const icsContent = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Safe Maternity//Pregnancy Log//EN
BEGIN:VEVENT
UID:${entry.id}@safe-maternity.com
DTSTAMP:${this.formatICSDate(new Date())}
DTSTART:${this.formatICSDate(eventDate)}
DTEND:${this.formatICSDate(endDate)}
SUMMARY:Pregnancy Log: ${entry.text ? entry.text.substring(0, 50) : 'Voice Note'}
DESCRIPTION:${entry.text || 'Voice note recorded'}
END:VEVENT
END:VCALENDAR`;
        
        const blob = new Blob([icsContent], { type: 'text/calendar' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `pregnancy-log-${entry.id}.ics`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }
    
    formatICSDate(date) {
        return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    }
    
    showDayEntries(dateStr) {
        const dayEntries = this.logEntries.filter(entry => 
            entry.date && entry.date.startsWith(dateStr)
        );
        
        if (dayEntries.length === 0) {
            return;
        }
        
        if (dayEntries.length === 1) {
            this.showLogEntry(dayEntries[0].id);
        } else {
            // Show list of entries for that day
            this.showEntriesList(dayEntries, dateStr);
        }
    }
    
    showEntriesList(entries, dateStr) {
        const modal = document.getElementById('logModal');
        const modalBody = document.getElementById('logModalBody');
        
        modalBody.innerHTML = `
            <h3>Entries for ${new Date(dateStr).toLocaleDateString()}</h3>
            <div class="entries-list">
                ${entries.map(entry => `
                    <div class="log-entry-item" onclick="pregnancySafetyChecker.showLogEntry('${entry.id}')">
                        <div class="log-entry-date">
                            ${new Date(entry.date).toLocaleTimeString()}
                        </div>
                        <div class="log-entry-preview">
                            ${entry.text || 'Voice note'}
                        </div>
                        <span class="log-entry-type ${entry.type}">${entry.type === 'voice' ? '🎤' : '📝'}</span>
                    </div>
                `).join('')}
            </div>
        `;
        
        modal.style.display = 'block';
    }
    
    async showLogEntry(entryId) {
        const entry = this.logEntries.find(e => e.id === entryId);
        if (!entry) return;
        
        const modal = document.getElementById('logModal');
        const modalBody = document.getElementById('logModalBody');
        
        modalBody.innerHTML = `
            <div class="original-entry">
                <h4>Your Entry</h4>
                <div class="original-entry-text">
                    ${entry.text || 'Voice note recorded'}
                    ${entry.audioUrl ? `<audio controls src="${entry.audioUrl}" style="margin-top: 10px; width: 100%;"></audio>` : ''}
                </div>
                <small>${new Date(entry.date).toLocaleString()}</small>
            </div>
            
            <div class="loading-analysis">
                <div class="loading-spinner"></div>
                <p>Analyzing your entry with Shroud AI...</p>
            </div>
        `;
        
        modal.style.display = 'block';
        
        // Get Shroud AI analysis
        try {
            const response = await fetch('/api/analyze-log-entry', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${localStorage.getItem('authToken')}`
                },
                body: JSON.stringify({ entryId, text: entry.text })
            });
            
            if (response.ok) {
                const analysis = await response.json();
                
                // Replace loading with analysis
                const analysisDiv = modalBody.querySelector('.loading-analysis');
                if (analysisDiv) {
                    analysisDiv.outerHTML = `
                        <div class="ai-analysis">
                            <h4>🤖 AI Health Analysis</h4>
                            <div class="ai-analysis-content">
                                ${analysis.result}
                            </div>
                        </div>
                    `;
                }
            }
        } catch (error) {
            console.error('Error getting AI analysis:', error);
            const analysisDiv = modalBody.querySelector('.loading-analysis');
            if (analysisDiv) {
                analysisDiv.innerHTML = '<p style="color: red;">Failed to get AI analysis</p>';
            }
        }
    }
    
    // Affiliate features
    initializeAffiliate() {
        // Check if user is premium to show affiliate features
        this.checkPremiumStatus();
        
        // Initialize event listeners for affiliate features
        const copyLinkBtn = document.getElementById('copyLinkBtn');
        const refreshLeaderboard = document.getElementById('refreshLeaderboard');
        
        if (copyLinkBtn) {
            copyLinkBtn.addEventListener('click', () => this.copyAffiliateLink());
        }
        
        if (refreshLeaderboard) {
            refreshLeaderboard.addEventListener('click', () => this.loadLeaderboard());
        }
        
        // Load affiliate data if premium
        if (this.isPremium) {
            this.loadAffiliateStats();
            this.loadLeaderboard();
        }
    }
    
    async checkPremiumStatus() {
        try {
            const authToken = localStorage.getItem('authToken');
            if (!authToken) return;

            const response = await fetch('/auth/me', {
                headers: { 'Authorization': `Bearer ${authToken}` }
            });
            
            if (response.ok) {
                const data = await response.json();
                this.isPremium = data.user?.isPremium || false;
                
                // Show/hide affiliate features based on premium status
                const affiliateSection = document.getElementById('affiliateSection');
                const leaderboardTab = document.getElementById('leaderboardTabBtn');
                const aiThoughtsGroup = document.getElementById('aiThoughtsGroup');
                
                if (this.isPremium) {
                    if (affiliateSection) affiliateSection.style.display = 'block';
                    if (leaderboardTab) leaderboardTab.style.display = 'inline-block';
                    if (aiThoughtsGroup) aiThoughtsGroup.style.display = 'block';
                } else {
                    if (affiliateSection) affiliateSection.style.display = 'none';
                    if (leaderboardTab) leaderboardTab.style.display = 'none';
                    if (aiThoughtsGroup) aiThoughtsGroup.style.display = 'none';
                }
            }
        } catch (error) {
            console.error('Error checking premium status:', error);
        }
    }
    
    async loadAffiliateStats() {
        try {
            const authToken = localStorage.getItem('authToken');
            if (!authToken) return;

            const response = await fetch('/api/affiliate/stats', {
                headers: { 'Authorization': `Bearer ${authToken}` }
            });
            
            if (response.ok) {
                const stats = await response.json();
                this.displayAffiliateStats(stats);
                
                // Generate affiliate link if user doesn't have one
                if (!stats.affiliateCode) {
                    await this.generateAffiliateLink();
                }
            }
        } catch (error) {
            console.error('Error loading affiliate stats:', error);
        }
    }
    
    displayAffiliateStats(stats) {
        // Update stats display
        const totalPointsEl = document.getElementById('totalPoints');
        const totalReferralsEl = document.getElementById('totalReferrals');
        const premiumReferralsEl = document.getElementById('premiumReferrals');
        const affiliateLinkEl = document.getElementById('affiliateLink');
        const referralsListEl = document.getElementById('referralsList');
        
        if (totalPointsEl) totalPointsEl.textContent = stats.totalPoints;
        if (totalReferralsEl) totalReferralsEl.textContent = stats.totalReferrals;
        if (premiumReferralsEl) premiumReferralsEl.textContent = stats.premiumReferrals;
        
        // Set affiliate link
        if (affiliateLinkEl && stats.affiliateCode) {
            const baseUrl = window.location.origin;
            affiliateLinkEl.value = `${baseUrl}/login?ref=${stats.affiliateCode}`;
        }
        
        // Display referrals
        if (referralsListEl && stats.referrals && stats.referrals.length > 0) {
            referralsListEl.innerHTML = stats.referrals.map(referral => `
                <div class="referral-item">
                    <div>
                        <div class="referral-email">${referral.email.replace(/(.{3}).*@/, '$1***@')}</div>
                        <div class="referral-date">${new Date(referral.signupDate).toLocaleDateString()}</div>
                    </div>
                    <div class="referral-points">+${referral.pointsAwarded} pts</div>
                </div>
            `).join('');
        }
    }
    
    async generateAffiliateLink() {
        try {
            const authToken = localStorage.getItem('authToken');
            if (!authToken) return;

            const response = await fetch('/api/affiliate/generate-link', {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${authToken}` }
            });
            
            if (response.ok) {
                const data = await response.json();
                const affiliateLinkEl = document.getElementById('affiliateLink');
                if (affiliateLinkEl) {
                    affiliateLinkEl.value = data.affiliateLink;
                }
            }
        } catch (error) {
            console.error('Error generating affiliate link:', error);
        }
    }
    
    async copyAffiliateLink() {
        const affiliateLinkEl = document.getElementById('affiliateLink');
        const copyBtn = document.getElementById('copyLinkBtn');
        
        if (affiliateLinkEl && affiliateLinkEl.value) {
            try {
                await navigator.clipboard.writeText(affiliateLinkEl.value);
                
                // Visual feedback
                const originalText = copyBtn.textContent;
                copyBtn.textContent = '✅ Copied!';
                copyBtn.style.background = '#4CAF50';
                
                setTimeout(() => {
                    copyBtn.textContent = originalText;
                    copyBtn.style.background = '#667eea';
                }, 2000);
            } catch (error) {
                // Fallback for older browsers
                affiliateLinkEl.select();
                document.execCommand('copy');
                
                copyBtn.textContent = '✅ Copied!';
                setTimeout(() => {
                    copyBtn.textContent = '📋 Copy';
                }, 2000);
            }
        }
    }
    
    async loadLeaderboard() {
        try {
            const response = await fetch('/api/affiliate/leaderboard');
            
            if (response.ok) {
                const data = await response.json();
                this.displayLeaderboard(data.leaderboard);
            }
        } catch (error) {
            console.error('Error loading leaderboard:', error);
        }
    }
    
    displayLeaderboard(leaderboard) {
        const leaderboardListEl = document.getElementById('leaderboardList');
        
        if (leaderboardListEl) {
            if (!leaderboard || leaderboard.length === 0) {
                leaderboardListEl.innerHTML = '<div class="loading-message">No leaderboard data available yet.</div>';
                return;
            }
            
            leaderboardListEl.innerHTML = leaderboard.map(user => {
                const medal = user.rank <= 3 ? ['🥇', '🥈', '🥉'][user.rank - 1] : user.rank;
                return `
                    <div class="leaderboard-row">
                        <div class="rank-col">
                            ${user.rank <= 3 ? `<span class="rank-medal">${medal}</span>` : user.rank}
                        </div>
                        <div class="name-col">${user.name}</div>
                        <div class="points-col">${user.points}</div>
                        <div class="referrals-col">${user.referralCount}</div>
                    </div>
                `;
            }).join('');
        }
    }
    
    // Session Management Methods
    initializeSessionManagement() {
        const revokeAllBtn = document.getElementById('revokeAllSessions');
        if (revokeAllBtn) {
            revokeAllBtn.addEventListener('click', () => this.revokeAllSessions());
        }
    }
    
    // PWA Installation Methods
    initializePWA() {
        console.log('Initializing PWA for premium user...');
        
        // First ensure premium status is set in localStorage
        localStorage.setItem('isPremium', 'true');
        
        // Register service worker if not already registered
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/sw.js')
                .then(registration => {
                    console.log('ServiceWorker registration successful for premium user');
                    
                    // After service worker is registered, check for install prompt
                    setTimeout(() => {
                        this.checkPWAInstallation();
                    }, 1000);
                })
                .catch(err => {
                    console.log('ServiceWorker registration failed: ', err);
                });
        } else {
            // If no service worker support, still check for installation
            setTimeout(() => {
                this.checkPWAInstallation();
            }, 1000);
        }
    }
    
    checkPWAInstallation() {
        // Check if PWA installer functions are available
        if (typeof window.createInstallBanner === 'function' && 
            typeof window.isPremiumUser === 'function' && 
            typeof window.isAppInstalled === 'function') {
            
            // Check if app is not already installed
            if (!window.isAppInstalled()) {
                // Check if we have a deferred prompt
                if (window.deferredPrompt) {
                    console.log('Showing PWA install banner for premium user');
                    window.createInstallBanner();
                } else {
                    console.log('No deferred prompt available yet, will wait for beforeinstallprompt event');
                    // The pwa-installer.js will handle it when the event fires
                }
            } else {
                console.log('App is already installed');
            }
        } else {
            console.log('PWA installer not loaded yet, retrying...');
            // Retry after a short delay
            setTimeout(() => {
                this.checkPWAInstallation();
            }, 2000);
        }
    }
    
    async loadSessions() {
        const authToken = localStorage.getItem('authToken');
        if (!authToken) {
            this.showSessionsLoginRequired();
            return;
        }
        
        try {
            const response = await fetch('/auth/sessions', {
                headers: {
                    'Authorization': `Bearer ${authToken}`
                }
            });
            
            if (response.ok) {
                const data = await response.json();
                this.displaySessions(data);
                this.updateAccountInfo();
            } else {
                this.showSessionsError('Failed to load sessions');
            }
        } catch (error) {
            console.error('Error loading sessions:', error);
            this.showSessionsError('Failed to load sessions');
        }
    }
    
    displaySessions(data) {
        const { sessions, maxSessions, accountType } = data;
        
        // Update session info
        document.getElementById('accountType').textContent = accountType;
        document.getElementById('sessionLimit').textContent = `${maxSessions} device${maxSessions > 1 ? 's' : ''}`;
        document.getElementById('activeSessionCount').textContent = sessions.length;
        
        // Display sessions list
        const sessionsList = document.getElementById('sessionsList');
        
        if (sessions.length === 0) {
            sessionsList.innerHTML = '<p style="text-align: center; color: var(--text-secondary);">No active sessions</p>';
            document.getElementById('revokeAllSessions').style.display = 'none';
            return;
        }
        
        // Show revoke all button if there's more than one session
        const hasMultipleSessions = sessions.filter(s => !s.isCurrent).length > 0;
        document.getElementById('revokeAllSessions').style.display = hasMultipleSessions ? 'block' : 'none';
        
        const sessionsHTML = sessions.map(session => {
            const createdDate = new Date(session.createdAt).toLocaleDateString();
            const createdTime = new Date(session.createdAt).toLocaleTimeString();
            const lastActiveDate = new Date(session.lastActivity).toLocaleDateString();
            const lastActiveTime = new Date(session.lastActivity).toLocaleTimeString();
            
            return `
                <div class="session-item ${session.isCurrent ? 'current' : ''}">
                    <div class="session-header">
                        <span class="session-device">
                            ${this.getDeviceIcon(session.device)} ${session.browser} on ${session.os}
                        </span>
                        ${session.isCurrent ? '<span class="session-current-badge">Current Session</span>' : ''}
                    </div>
                    <div class="session-details">
                        <p>Device: ${session.device}</p>
                        <p>IP Address: ${session.ipAddress}</p>
                        <p>Location: ${session.location || 'Unknown'}</p>
                        <p>Logged in: ${createdDate} at ${createdTime}</p>
                        <p>Last active: ${lastActiveDate} at ${lastActiveTime}</p>
                    </div>
                    ${!session.isCurrent ? `
                        <button class="revoke-session-btn" onclick="window.checker.revokeSession('${session.sessionId}')">
                            🚫 Log Out This Device
                        </button>
                    ` : ''}
                </div>
            `;
        }).join('');
        
        sessionsList.innerHTML = sessionsHTML;
    }
    
    getDeviceIcon(device) {
        switch(device) {
            case 'Mobile': return '📱';
            case 'Tablet': return '📱';
            case 'Desktop': return '💻';
            default: return '🖥️';
        }
    }
    
    async revokeSession(sessionId) {
        const authToken = localStorage.getItem('authToken');
        if (!authToken) return;
        
        if (!confirm('Are you sure you want to log out this device?')) {
            return;
        }
        
        try {
            const response = await fetch(`/auth/sessions/${sessionId}`, {
                method: 'DELETE',
                headers: {
                    'Authorization': `Bearer ${authToken}`
                }
            });
            
            if (response.ok) {
                this.showSessionSuccess('Device logged out successfully');
                // Reload sessions
                this.loadSessions();
            } else {
                const error = await response.json();
                this.showSessionsError(error.error || 'Failed to log out device');
            }
        } catch (error) {
            console.error('Error revoking session:', error);
            this.showSessionsError('Failed to log out device');
        }
    }
    
    async revokeAllSessions() {
        const authToken = localStorage.getItem('authToken');
        if (!authToken) return;
        
        if (!confirm('Are you sure you want to log out all other devices? This will keep only your current session active.')) {
            return;
        }
        
        try {
            const response = await fetch('/auth/sessions/revoke-all', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${authToken}`,
                    'Content-Type': 'application/json'
                }
            });
            
            if (response.ok) {
                this.showSessionSuccess('All other devices logged out successfully');
                // Reload sessions
                this.loadSessions();
            } else {
                const error = await response.json();
                this.showSessionsError(error.error || 'Failed to log out devices');
            }
        } catch (error) {
            console.error('Error revoking all sessions:', error);
            this.showSessionsError('Failed to log out devices');
        }
    }
    
    async updateAccountInfo() {
        const authToken = localStorage.getItem('authToken');
        if (!authToken) return;
        
        try {
            const response = await fetch('/auth/me', {
                headers: {
                    'Authorization': `Bearer ${authToken}`
                }
            });
            
            if (response.ok) {
                const data = await response.json();
                
                document.getElementById('userEmail').textContent = data.email || '-';
                
                // Format member since date
                if (data.createdAt) {
                    const memberDate = new Date(data.createdAt).toLocaleDateString('en-US', {
                        year: 'numeric',
                        month: 'long',
                        day: 'numeric'
                    });
                    document.getElementById('memberSince').textContent = memberDate;
                }
                
                document.getElementById('accountStatus').textContent = data.isPremium ? '⭐ Premium' : 'Free';
                
                // Show/hide PWA install card for premium users
                const pwaInstallCard = document.getElementById('pwaInstallCard');
                const pwaInstallBtn = document.getElementById('pwaInstallBtn');
                const pwaInstallStatus = document.getElementById('pwaInstallStatus');
                
                if (pwaInstallCard && data.isPremium) {
                    pwaInstallCard.style.display = 'block';
                    
                    // Check if app is already installed
                    if (window.isAppInstalled && window.isAppInstalled()) {
                        pwaInstallStatus.innerHTML = '<p style="color: var(--success-color); margin: 15px 0;">✅ App is already installed!</p>';
                        pwaInstallBtn.style.display = 'none';
                    } else if (!window.deferredPrompt && !(/iPad|iPhone|iPod/.test(navigator.userAgent))) {
                        // No install prompt available on desktop/Android
                        pwaInstallStatus.innerHTML = '<p style="color: var(--text-secondary); margin: 15px 0;">To install: Look for the install icon in your browser\'s address bar or menu.</p>';
                        pwaInstallBtn.textContent = '❓ Installation Help';
                    }
                }
            }
        } catch (error) {
            console.error('Error updating account info:', error);
        }
    }
    
    showSessionsLoginRequired() {
        const sessionsList = document.getElementById('sessionsList');
        sessionsList.innerHTML = `
            <div style="text-align: center; padding: 20px;">
                <p style="color: var(--text-secondary); margin-bottom: 15px;">Please log in to view your active sessions</p>
                <button onclick="window.location.href='/login'" style="
                    background: var(--primary-color);
                    color: white;
                    border: none;
                    padding: 10px 20px;
                    border-radius: 6px;
                    cursor: pointer;
                ">Log In</button>
            </div>
        `;
    }
    
    showSessionsError(message) {
        // Show error message temporarily
        const sessionsList = document.getElementById('sessionsList');
        const errorDiv = document.createElement('div');
        errorDiv.style.cssText = 'background: #f8d7da; color: #721c24; padding: 10px; border-radius: 6px; margin-bottom: 15px;';
        errorDiv.textContent = message;
        sessionsList.insertBefore(errorDiv, sessionsList.firstChild);
        
        setTimeout(() => {
            errorDiv.remove();
        }, 5000);
    }
    
    showSessionSuccess(message) {
        const sessionsList = document.getElementById('sessionsList');
        const successDiv = document.createElement('div');
        successDiv.style.cssText = 'background: #d4edda; color: #155724; padding: 10px; border-radius: 6px; margin-bottom: 15px;';
        successDiv.textContent = message;
        sessionsList.insertBefore(successDiv, sessionsList.firstChild);
        
        setTimeout(() => {
            successDiv.remove();
        }, 5000);
    }

    // ==========================================
    // Compare Mode (Feature 9)
    // ==========================================
    initializeCompareMode() {
        const toggleBtn = document.getElementById('compareToggleBtn');
        const compareMode = document.getElementById('compareMode');
        const addThirdBtn = document.getElementById('addThirdItemBtn');
        const compareBtn = document.getElementById('compareBtn');

        if (!toggleBtn) return;

        toggleBtn.addEventListener('click', () => {
            const isVisible = compareMode.style.display !== 'none';
            compareMode.style.display = isVisible ? 'none' : 'block';
            toggleBtn.classList.toggle('active', !isVisible);
            if (isVisible) {
                document.getElementById('compareResults').style.display = 'none';
            }
        });

        addThirdBtn.addEventListener('click', () => {
            const item3 = document.getElementById('compareItem3');
            const vs3 = document.getElementById('compareVs3');
            const show = item3.style.display === 'none';
            item3.style.display = show ? 'block' : 'none';
            vs3.style.display = show ? 'inline' : 'none';
            addThirdBtn.textContent = show ? '- Remove 3rd' : '+ Add 3rd item';
        });

        compareBtn.addEventListener('click', () => this.performComparison());
    }

    async performComparison() {
        const item1 = document.getElementById('compareItem1').value.trim();
        const item2 = document.getElementById('compareItem2').value.trim();
        const item3El = document.getElementById('compareItem3');
        const item3 = item3El.style.display !== 'none' ? item3El.value.trim() : '';

        if (!item1 || !item2) {
            this.showError('Please enter at least 2 items to compare.');
            return;
        }

        const items = [item1, item2];
        if (item3) items.push(item3);

        const compareBtn = document.getElementById('compareBtn');
        const btnText = compareBtn.querySelector('.btn-text');
        const loader = compareBtn.querySelector('.loader');
        btnText.style.display = 'none';
        loader.style.display = 'inline-block';
        compareBtn.disabled = true;

        try {
            const authToken = localStorage.getItem('authToken');
            const headers = { 'Content-Type': 'application/json' };
            if (authToken) headers['Authorization'] = `Bearer ${authToken}`;

            const response = await fetch('/api/compare-safety', {
                method: 'POST',
                headers,
                body: JSON.stringify({ items })
            });

            if (!response.ok) {
                const err = await response.json();
                throw new Error(err.error || 'Comparison failed');
            }

            const data = await response.json();
            this.renderComparisonResults(data);
        } catch (error) {
            this.showError(error.message);
        } finally {
            btnText.style.display = 'inline';
            loader.style.display = 'none';
            compareBtn.disabled = false;
        }
    }

    renderComparisonResults(data) {
        const container = document.getElementById('compareResults');
        if (!data.comparisons || data.comparisons.length === 0) {
            container.innerHTML = '<p>Could not parse comparison results. Please try again.</p>';
            container.style.display = 'block';
            return;
        }

        const safetyClass = (safety) => (safety || 'caution').toLowerCase();
        const scoreClass = (score) => score <= 4 ? 'safe' : score <= 6 ? 'caution' : 'avoid';

        let cardsHtml = data.comparisons.map(c => `
            <div class="compare-card">
                <h3>${c.item}</h3>
                <div class="compare-score ${scoreClass(c.riskScore)}">${c.riskScore}/10</div>
                <span class="compare-safety-label ${safetyClass(c.safety)}">${c.safety}</span>
                <p class="compare-summary">${c.summary}</p>
                ${c.keyConcern && c.keyConcern !== 'None' ? `<p class="compare-detail"><strong>Key concern:</strong> ${c.keyConcern}</p>` : ''}
                ${c.saferAlternative && c.saferAlternative !== 'N/A' ? `<p class="compare-detail"><strong>Safer alt:</strong> ${c.saferAlternative}</p>` : ''}
            </div>
        `).join('');

        container.innerHTML = `
            <div class="compare-grid">${cardsHtml}</div>
            ${data.recommendation ? `<div class="compare-recommendation">💡 ${data.recommendation}</div>` : ''}
            <div class="confidential-badge" style="margin-top: 12px;">
                <span class="badge-icon">🔒</span>
                <span class="badge-text">Compared via <strong>Shroud TEE</strong> — confidential inference</span>
            </div>
        `;
        container.style.display = 'block';
    }

    // ==========================================
    // Emergency Contacts Widget (Feature 13)
    // ==========================================
    initializeEmergencyContacts() {
        const toggle = document.getElementById('emergencyToggle');
        const panel = document.getElementById('emergencyPanel');
        if (!toggle || !panel) return;

        toggle.addEventListener('click', () => {
            const isOpen = panel.style.display !== 'none';
            panel.style.display = isOpen ? 'none' : 'block';
        });

        document.addEventListener('click', (e) => {
            const widget = document.getElementById('emergencyWidget');
            if (widget && !widget.contains(e.target)) {
                panel.style.display = 'none';
            }
        });

        this.loadOBGYNContact();
    }

    loadOBGYNContact() {
        try {
            const profile = JSON.parse(localStorage.getItem('pregnancyProfile') || '{}');
            const provider = profile.healthcareProvider || profile.provider || '';
            if (provider) {
                const obgynEl = document.getElementById('emergencyOBGYN');
                const phoneEl = document.getElementById('obgynPhone');
                if (obgynEl && phoneEl) {
                    obgynEl.style.display = 'flex';
                    const label = obgynEl.querySelector('.emergency-label');
                    if (label) label.textContent = provider;
                    phoneEl.textContent = 'Saved in profile';
                }
            }
        } catch (e) {
            // Profile not available yet
        }
    }
}

// Global function to close log modal
function closeLogModal() {
    const modal = document.getElementById('logModal');
    if (modal) {
        modal.style.display = 'none';
    }
}

// Global function to show upgrade tab
function showUpgradeTab() {
    // Hide error message
    if (checker) {
        checker.hideError();
    }
    
    // Check if user is authenticated
    const authToken = localStorage.getItem('authToken');
    const urlParams = new URLSearchParams(window.location.search);
    const isTrial = urlParams.get('trial') === 'true';
    
    // If no token or in trial mode, redirect to login first
    if (!authToken || isTrial) {
        window.location.href = '/login';
        return;
    }
    
    // Switch to upgrade tab
    const upgradeTab = document.querySelector('[data-tab="upgrade"]');
    if (upgradeTab) {
        upgradeTab.click();
    }
}

        let checker;

        // Since script might be loaded dynamically, check if DOM is already ready                                                                              
        if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', () => {
                        checker = new PregnancySafetyChecker();
                        window.checker = checker; // Make it globally accessible
                });
        } else {
                // DOM is already ready
                checker = new PregnancySafetyChecker();
                window.checker = checker; // Make it globally accessible
        }
