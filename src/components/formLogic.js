export const formLogicFn = (t) => {
    window.formData = function () {
        // Inline parseSurgeConfigInput to make it available in toString()
        const makeProxyRouteRow = () => ({ region: '', mode: 'proxyip', endpoint: '', username: '', password: '', scope: 'fallback', expanded: true });

        const normalizeProxyRouteId = (value) => {
            const text = String(value || '').trim().toLowerCase().replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '');
            return text || 'route';
        };

        const normalizeRegionKeyword = (value) => {
            const text = String(value || '').trim();
            if (!text) return '';
            const flagMatch = text.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u);
            if (flagMatch) {
                const code = String.fromCodePoint(...Array.from(flagMatch[0]).map(ch => ch.codePointAt(0) - 0x1F1E6 + 65)).toLowerCase();
                return code;
            }
            return text;
        };

        const makeEmojiRow = (row = {}) => ({ keyword: row.keyword || '', emoji: row.emoji || '', mode: row.mode || 'add', expanded: false });

        const emojiRowsToText = (rows) => (rows || []).map(row => {
            const keyword = String(row.keyword || '').trim();
            const emoji = String(row.emoji || '').trim();
            if (!keyword || !emoji) return '';
            return `${keyword} ${emoji} ${row.mode || 'add'}`;
        }).filter(Boolean).join('\n');

        const textToEmojiRows = (raw) => {
            const text = String(raw || '').trim();
            if (!text) return [makeEmojiRow()];
            const rows = text.split(/\r?\n/).map(line => {
                const tokens = line.trim().split(/\s+/).filter(Boolean);
                if (!tokens.length || tokens[0].startsWith('#')) return null;
                let mode = 'add';
                if (tokens.length >= 3 && ['add', 'replace'].includes(tokens[tokens.length - 1].toLowerCase())) {
                    mode = tokens.pop().toLowerCase();
                }
                const emoji = tokens.pop() || '';
                return makeEmojiRow({ keyword: tokens.join(' '), emoji, mode });
            }).filter(Boolean);
            return rows.length ? rows : [makeEmojiRow()];
        };

        const makeDomainRow = (row = {}) => ({ keyword: row.keyword || '', domains: row.domains || '', expanded: false });

        const domainRowsToText = (rows) => (rows || []).map(row => {
            const keyword = String(row.keyword || '').trim();
            if (!keyword) return '';
            return String(row.domains || '').split(';').map(s => s.trim()).filter(Boolean).map(domain => `${keyword}=${domain}`).join('\n');
        }).filter(Boolean).join('\n');

        const textToDomainRows = (raw) => {
            const text = String(raw || '').trim();
            if (!text) return [makeDomainRow()];
            const grouped = new Map();
            for (const line of text.split(/\r?\n/)) {
                const trimmed = line.trim();
                if (!trimmed || trimmed.startsWith('#')) continue;
                const eq = trimmed.indexOf('=');
                if (eq < 1) continue;
                const keyword = trimmed.slice(0, eq).trim();
                const domain = trimmed.slice(eq + 1).trim();
                if (!keyword || !domain) continue;
                if (!grouped.has(keyword)) grouped.set(keyword, []);
                grouped.get(keyword).push(domain);
            }
            const rows = [...grouped.entries()].map(([keyword, domains]) => makeDomainRow({ keyword, domains: domains.join('; ') }));
            return rows.length ? rows : [makeDomainRow()];
        };

        const parseSurgeValue = (rawValue = '') => {
            const trimmed = rawValue.trim();
            if (trimmed === '') return '';
            const unquoted = trimmed.replace(/^"(.*)"$/, '$1');
            const lower = unquoted.toLowerCase();
            if (lower === 'true') return true;
            if (lower === 'false') return false;
            if (/^-?\d+(\.\d+)?$/.test(unquoted)) return Number(unquoted);
            return unquoted;
        };

        const convertSurgeIniToJson = (content) => {
            const lines = content.split(/\r?\n/);
            const config = {};
            let currentSection = null;
            const ensureObject = (key) => {
                if (!config[key]) config[key] = {};
                return config[key];
            };
            const ensureArray = (key) => {
                if (!config[key]) config[key] = [];
                return config[key];
            };
            for (const rawLine of lines) {
                const line = rawLine.trim();
                if (!line || line.startsWith(';') || line.startsWith('#')) continue;
                const sectionMatch = line.match(/^\[(.+)]$/);
                if (sectionMatch) {
                    currentSection = sectionMatch[1].trim();
                    continue;
                }
                if (!currentSection) continue;
                const sectionName = currentSection.toLowerCase();
                if (sectionName === 'general' || sectionName === 'replica') {
                    const equalsIndex = line.indexOf('=');
                    if (equalsIndex === -1) continue;
                    const key = line.slice(0, equalsIndex).trim();
                    const value = line.slice(equalsIndex + 1).trim();
                    if (!key) continue;
                    const target = ensureObject(sectionName);
                    target[key] = parseSurgeValue(value);
                } else if (sectionName === 'proxy') {
                    ensureArray('proxies').push(line);
                } else if (sectionName === 'proxy group') {
                    ensureArray('proxy-groups').push(line);
                } else if (sectionName === 'rule') {
                    ensureArray('rules').push(line);
                } else {
                    ensureArray(sectionName).push(line);
                }
            }
            if (!config.general && !config.replica && !config.proxies && !config['proxy-groups']) {
                throw new Error('Unable to parse Surge INI content');
            }
            return config;
        };

        const parseSurgeConfigInput = (content) => {
            const trimmed = content.trim();
            if (!trimmed) throw new Error('Config content is empty');
            try {
                return { configObject: JSON.parse(trimmed), convertedFromIni: false };
            } catch {
                const converted = convertSurgeIniToJson(content);
                return { configObject: converted, convertedFromIni: true };
            }
        };

        return {
            input: '',
            showAdvanced: false,
            // Accordion states for each section (二级手风琴状态)
            accordionSections: {
                rules: true,        // 规则选择 - 默认展开
                customRules: false, // 自定义规则
                general: false,     // 通用设置
                baseConfig: false,  // 基础配置
                ua: false          // User Agent
            },
            selectedRules: [],
            selectedPredefinedRule: 'balanced',
            subconverterCopied: false,
            groupByCountry: false,
            keywordDomains: '',
            keywordDomainRows: [makeDomainRow()],
            keywordEmoji: '',
            keywordEmojiRows: [makeEmojiRow()],
            ipMask: false,
            proxyRoutes: '',
            proxyRouteRows: [makeProxyRouteRow()],
            includeAutoSelect: true,
            enableClashUI: false,
            externalController: '',
            externalUiDownloadUrl: '',
            configType: 'singbox',
            configEditor: '',
            savingConfig: false,
            currentConfigId: '',
            saveConfigText: '',
            savingConfigText: '',
            configContentRequiredText: '',
            configSaveFailedText: '',
            configValidationState: '',
            configValidationMessage: '',
            customUA: '',
            loading: false,
            generatedLinks: null,
            shortenedLinks: null,
            shortening: false,
            customShortCode: '',
            parsingUrl: false,
            parseDebounceTimer: null,
            // Config presets (multi-profile auto-save)
            configPresets: {},
            activePreset: '默认',
            _restoringPreset: false,
            // These will be populated from window.APP_TRANSLATIONS
            processingText: '',
            convertText: '',
            shortenLinksText: '',
            shorteningText: '',
            showFullLinksText: '',

            init() {
                // Load translations
                if (window.APP_TRANSLATIONS) {
                    this.processingText = window.APP_TRANSLATIONS.processing;
                    this.convertText = window.APP_TRANSLATIONS.convert;
                    this.shortenLinksText = window.APP_TRANSLATIONS.shortenLinks;
                    this.shorteningText = window.APP_TRANSLATIONS.shortening;
                    this.showFullLinksText = window.APP_TRANSLATIONS.showFullLinks;
                    this.saveConfigText = window.APP_TRANSLATIONS.saveConfig;
                    this.savingConfigText = window.APP_TRANSLATIONS.savingConfig;
                    this.configContentRequiredText = window.APP_TRANSLATIONS.configContentRequired;
                    this.configSaveFailedText = window.APP_TRANSLATIONS.configSaveFailed;
                }

                // Load saved data
                this.input = localStorage.getItem('inputTextarea') || '';
                this.showAdvanced = localStorage.getItem('advancedToggle') === 'true';
                this.groupByCountry = localStorage.getItem('groupByCountry') === 'true';
                this.keywordDomains = localStorage.getItem('keywordDomains') || '';
                this.keywordDomainRows = textToDomainRows(this.keywordDomains);
                this.keywordEmoji = localStorage.getItem('keywordEmoji') || '';
                this.keywordEmojiRows = textToEmojiRows(this.keywordEmoji);
                this.ipMask = localStorage.getItem('ipMask') === 'true';
                this.proxyRoutes = localStorage.getItem('proxyRoutes') || '';
                this.proxyRouteRows = this.parseProxyRouteRows(this.proxyRoutes);
                this.includeAutoSelect = localStorage.getItem('includeAutoSelect') !== 'false';
                this.enableClashUI = localStorage.getItem('enableClashUI') === 'true';
                this.externalController = localStorage.getItem('externalController') || '';
                this.externalUiDownloadUrl = localStorage.getItem('externalUiDownloadUrl') || '';
                this.customUA = localStorage.getItem('userAgent') || '';
                this.configEditor = localStorage.getItem('configEditor') || '';
                this.configType = localStorage.getItem('configType') || 'singbox';
                this.customShortCode = localStorage.getItem('customShortCode') || '';
                const savedPreset = localStorage.getItem('selectedPredefinedRule');
                if (savedPreset) this.selectedPredefinedRule = savedPreset;
                const savedRules = localStorage.getItem('selectedRules');
                if (savedRules) {
                    try {
                        const parsed = JSON.parse(savedRules);
                        if (Array.isArray(parsed)) this.selectedRules = parsed;
                    } catch (e) {
                        console.warn('Failed to parse saved selectedRules:', e);
                    }
                }
                const initialUrlParams = new URLSearchParams(window.location.search);
                this.currentConfigId = initialUrlParams.get('configId') || '';

                // Load config presets
                const savedPresets = localStorage.getItem('configPresets');
                if (savedPresets) {
                    try {
                        const parsed = JSON.parse(savedPresets);
                        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                            this.configPresets = parsed;
                        }
                    } catch (e) {
                        console.warn('Failed to parse configPresets:', e);
                    }
                }
                const savedActive = localStorage.getItem('activeConfigPreset');
                if (savedActive && this.configPresets[savedActive]) {
                    this.activePreset = savedActive;
                    // Restore the active preset's snapshot over the legacy fields.
                    this._restoringPreset = true;
                    this._applySnapshot(this.configPresets[savedActive]);
                    this._restoringPreset = false;
                } else if (!this.configPresets[this.activePreset]) {
                    // Seed the default preset from current (legacy) values.
                    this.configPresets[this.activePreset] = this._snapshot();
                    localStorage.setItem('configPresets', JSON.stringify(this.configPresets));
                }

                // Load accordion states
                const savedAccordion = localStorage.getItem('accordionSections');
                if (savedAccordion) {
                    try {
                        this.accordionSections = JSON.parse(savedAccordion);
                    } catch (e) {
                        // If parsing fails, keep defaults
                    }
                }

                // Initialize rules
                this.applyPredefinedRule();

                // Watchers to save state
                this.$watch('input', val => {
                    localStorage.setItem('inputTextarea', val);
                    this.handleInputChange(val);
                });
                this.$watch('showAdvanced', val => localStorage.setItem('advancedToggle', val));
                this.$watch('groupByCountry', val => localStorage.setItem('groupByCountry', val));
                this.$watch('keywordDomains', val => localStorage.setItem('keywordDomains', val));
                this.$watch('keywordDomainRows', val => { if (!this._restoringPreset) this.keywordDomains = domainRowsToText(val); }, { deep: true });
                this.$watch('keywordEmoji', val => localStorage.setItem('keywordEmoji', val));
                this.$watch('keywordEmojiRows', val => { if (!this._restoringPreset) this.keywordEmoji = emojiRowsToText(val); }, { deep: true });
                this.$watch('ipMask', val => localStorage.setItem('ipMask', val));
                this.$watch('proxyRoutes', val => {
                    localStorage.setItem('proxyRoutes', val);
                    if (this._restoringPreset) return;
                    this.proxyRouteRows = this.parseProxyRouteRows(val);
                });
                this.$watch('proxyRouteRows', val => {
                    if (this._restoringPreset) return;
                    this.proxyRoutes = this.buildProxyRoutesText(val);
                }, { deep: true });
                this.$watch('selectedPredefinedRule', val => localStorage.setItem('selectedPredefinedRule', val));
                this.$watch('selectedRules', val => localStorage.setItem('selectedRules', JSON.stringify(val)), { deep: true });
                this.$watch('includeAutoSelect', val => localStorage.setItem('includeAutoSelect', val));
                this.$watch('enableClashUI', val => localStorage.setItem('enableClashUI', val));
                this.$watch('externalController', val => localStorage.setItem('externalController', val));
                this.$watch('externalUiDownloadUrl', val => localStorage.setItem('externalUiDownloadUrl', val));
                this.$watch('customUA', val => localStorage.setItem('userAgent', val));
                this.$watch('configEditor', val => {
                    localStorage.setItem('configEditor', val);
                    this.resetConfigValidation();
                });
                this.$watch('configType', val => {
                    localStorage.setItem('configType', val);
                    this.resetConfigValidation();
                });
                this.$watch('customShortCode', val => localStorage.setItem('customShortCode', val));
                this.$watch('accordionSections', val => localStorage.setItem('accordionSections', JSON.stringify(val)), { deep: true });

                // Auto-save current preset whenever a config field changes.
                const presetFields = [
                    'input', 'groupByCountry', 'keywordDomains', 'keywordEmoji', 'ipMask', 'proxyRoutes', 'keywordDomainRows', 'keywordEmojiRows',
                    'includeAutoSelect', 'enableClashUI', 'externalController', 'externalUiDownloadUrl',
                    'configType', 'configEditor', 'customUA', 'customShortCode',
                    'selectedPredefinedRule', 'selectedRules'
                ];
                presetFields.forEach(field => {
                    this.$watch(field, () => this._autoSavePreset(), { deep: true });
                });

                // Child components publish their JSON into hidden inputs; watch those too.
                this.$nextTick(() => {
                    ['customRules', 'customGroups', 'groupOverrides'].forEach(name => {
                        const el = document.querySelector('input[name="' + name + '"]');
                        if (el) {
                            new MutationObserver(() => this._autoSavePreset()).observe(el, { attributes: true, attributeFilter: ['value'] });
                        }
                    });
                });
            },

            // ---- Config preset helpers ----
            _snapshot() {
                return {
                    input: this.input,
                    groupByCountry: this.groupByCountry,
                    keywordDomains: this.keywordDomains,
                    keywordEmoji: this.keywordEmoji,
                    keywordDomainRows: JSON.parse(JSON.stringify(this.keywordDomainRows || [])),
                    keywordEmojiRows: JSON.parse(JSON.stringify(this.keywordEmojiRows || [])),
                    ipMask: this.ipMask,
                    proxyRoutes: this.proxyRoutes,
                    includeAutoSelect: this.includeAutoSelect,
                    enableClashUI: this.enableClashUI,
                    externalController: this.externalController,
                    externalUiDownloadUrl: this.externalUiDownloadUrl,
                    configType: this.configType,
                    configEditor: this.configEditor,
                    customUA: this.customUA,
                    customShortCode: this.customShortCode,
                    selectedPredefinedRule: this.selectedPredefinedRule,
                    selectedRules: JSON.parse(JSON.stringify(this.selectedRules || [])),
                    customRulesJson: this._readHidden('customRules'),
                    customGroupsJson: this._readHidden('customGroups'),
                    groupOverridesJson: this._readHidden('groupOverrides')
                };
            },

            _readHidden(name) {
                const el = document.querySelector('input[name="' + name + '"]');
                return el && el.value ? el.value : '';
            },

            _applySnapshot(snap) {
                if (!snap) return;
                const fields = [
                    'input', 'groupByCountry', 'keywordDomains', 'keywordEmoji', 'ipMask', 'proxyRoutes', 'keywordDomainRows', 'keywordEmojiRows',
                    'includeAutoSelect', 'enableClashUI', 'externalController', 'externalUiDownloadUrl',
                    'configType', 'configEditor', 'customUA', 'customShortCode',
                    'selectedPredefinedRule', 'selectedRules'
                ];
                fields.forEach(f => {
                    if (snap[f] !== undefined) this[f] = snap[f];
                });
                if (Array.isArray(snap.keywordDomainRows) && snap.keywordDomainRows.length) this.keywordDomainRows = JSON.parse(JSON.stringify(snap.keywordDomainRows));
                else this.keywordDomainRows = textToDomainRows(this.keywordDomains);
                if (Array.isArray(snap.keywordEmojiRows) && snap.keywordEmojiRows.length) this.keywordEmojiRows = JSON.parse(JSON.stringify(snap.keywordEmojiRows));
                else this.keywordEmojiRows = textToEmojiRows(this.keywordEmoji);
                // Restore child components via events
                if (snap.customRulesJson) {
                    try {
                        const parsed = JSON.parse(snap.customRulesJson);
                        if (Array.isArray(parsed) && parsed.length) {
                            window.dispatchEvent(new CustomEvent('restore-custom-rules', { detail: { rules: parsed } }));
                        }
                    } catch (e) { }
                }
                if (snap.customGroupsJson) {
                    try {
                        const parsed = JSON.parse(snap.customGroupsJson);
                        if (Array.isArray(parsed) && parsed.length) {
                            window.dispatchEvent(new CustomEvent('restore-custom-groups', { detail: { groups: parsed } }));
                        }
                    } catch (e) { }
                }
                if (snap.groupOverridesJson) {
                    try {
                        const parsed = JSON.parse(snap.groupOverridesJson);
                        if (Array.isArray(parsed) && parsed.length) {
                            window.dispatchEvent(new CustomEvent('restore-group-overrides', { detail: { overrides: parsed } }));
                        }
                    } catch (e) { }
                }
            },

            _autoSavePreset() {
                if (this._restoringPreset) return;
                if (!this.activePreset) return;
                this.configPresets[this.activePreset] = this._snapshot();
                localStorage.setItem('configPresets', JSON.stringify(this.configPresets));
                localStorage.setItem('activeConfigPreset', this.activePreset);
            },

            switchPreset(name) {
                if (!name || name === this.activePreset) return;
                // Save current before switching
                this._autoSavePreset();
                if (!this.configPresets[name]) {
                    this.configPresets[name] = this._snapshot();
                }
                this.activePreset = name;
                localStorage.setItem('activeConfigPreset', name);
                this._restoringPreset = true;
                this._applySnapshot(this.configPresets[name]);
                this._restoringPreset = false;
            },

            addPreset() {
                let name = window.prompt('新预设名称：', '方案 ' + (Object.keys(this.configPresets).length + 1));
                if (!name || !name.trim()) return;
                name = name.trim();
                if (this.configPresets[name]) {
                    window.alert('预设名称已存在');
                    return;
                }
                this.configPresets[name] = this._snapshot();
                this.switchPreset(name);
            },

            renamePreset() {
                if (this.activePreset === '默认') {
                    window.alert('默认预设不可重命名');
                    return;
                }
                const name = window.prompt('重命名为：', this.activePreset);
                if (!name || !name.trim() || name.trim() === this.activePreset) return;
                const newName = name.trim();
                if (this.configPresets[newName]) {
                    window.alert('预设名称已存在');
                    return;
                }
                this.configPresets[newName] = this.configPresets[this.activePreset];
                delete this.configPresets[this.activePreset];
                this.activePreset = newName;
                localStorage.setItem('activeConfigPreset', newName);
                localStorage.setItem('configPresets', JSON.stringify(this.configPresets));
            },

            deletePreset() {
                if (this.activePreset === '默认') {
                    window.alert('默认预设不可删除');
                    return;
                }
                if (!window.confirm('确定删除预设「' + this.activePreset + '」？')) return;
                delete this.configPresets[this.activePreset];
                this.switchPreset('默认');
                localStorage.setItem('configPresets', JSON.stringify(this.configPresets));
            },

            moveEmojiRow(index, offset) {
                const target = index + offset;
                if (target < 0 || target >= this.keywordEmojiRows.length) return;
                const rows = this.keywordEmojiRows.slice();
                [rows[index], rows[target]] = [rows[target], rows[index]];
                this.keywordEmojiRows = rows;
            },

            moveDomainRow(index, offset) {
                const target = index + offset;
                if (target < 0 || target >= this.keywordDomainRows.length) return;
                const rows = this.keywordDomainRows.slice();
                [rows[index], rows[target]] = [rows[target], rows[index]];
                this.keywordDomainRows = rows;
            },

            addEmojiRow() { this.keywordEmojiRows.push(makeEmojiRow()); },
            removeEmojiRow(index) { this.keywordEmojiRows.splice(index, 1); if (!this.keywordEmojiRows.length) this.keywordEmojiRows.push(makeEmojiRow()); },
            addDomainRow() { this.keywordDomainRows.push(makeDomainRow()); },
            removeDomainRow(index) { this.keywordDomainRows.splice(index, 1); if (!this.keywordDomainRows.length) this.keywordDomainRows.push(makeDomainRow()); },

            addProxyRouteRow() {
                this.proxyRouteRows.push(makeProxyRouteRow());
            },

            removeProxyRouteRow(index) {
                this.proxyRouteRows.splice(index, 1);
                if (this.proxyRouteRows.length === 0) this.proxyRouteRows.push(makeProxyRouteRow());
            },

            parseProxyRouteRows(raw) {
                const text = String(raw || '').trim();
                if (!text) return [makeProxyRouteRow()];
                const rows = text.split(/\r?\n/).map(line => {
                    const trimmed = line.trim();
                    if (!trimmed || trimmed.startsWith('#')) return null;
                    const eq = trimmed.indexOf('=');
                    if (eq < 1) return null;
                    const region = normalizeRegionKeyword(trimmed.slice(0, eq).trim());
                    let tail = trimmed.slice(eq + 1).trim();
                    let scope = 'fallback';
                    const parts = tail.split(/,(?![^@]*@)/).map(part => part.trim()).filter(Boolean);
                    if (parts.length > 1 && /^(fallback|global)$/i.test(parts[parts.length - 1])) {
                        scope = parts.pop().toLowerCase();
                    }
                    const id = parts.join(',').trim();
                    const [mode, hostPart] = id.includes('://') ? id.split('://', 2) : ['proxyip', id];
                    const decoded = decodeURIComponent(hostPart || '');
                    const at = decoded.lastIndexOf('@');
                    const auth = at > -1 ? decoded.slice(0, at) : '';
                    const endpoint = at > -1 ? decoded.slice(at + 1) : decoded;
                    const colon = auth.indexOf(':');
                    const username = colon > -1 ? auth.slice(0, colon) : auth;
                    const password = colon > -1 ? auth.slice(colon + 1) : '';
                    return { region, mode: ['proxyip','socks5','http','https','turn','sstp'].includes(mode) ? mode : 'proxyip', endpoint, username, password, scope, expanded: false };
                }).filter(Boolean);
                return rows.length ? rows : [makeProxyRouteRow()];
            },

            buildProxyRoutesText(rows) {
                return (rows || []).map(row => {
                    const region = normalizeRegionKeyword(row.region);
                    const endpoint = String(row.endpoint || '').trim();
                    if (!region || !endpoint) return '';
                    const mode = ['proxyip','socks5','http','https','turn','sstp'].includes(row.mode) ? row.mode : 'proxyip';
                    let target = endpoint;
                    if (mode !== 'proxyip') {
                        const username = String(row.username || '').trim();
                        const password = String(row.password || '').trim();
                        if (username || password) target = `${username}:${password}@${target}`;
                    }
                    const suffix = row.scope === 'global' ? ',global' : '';
                    return `${region}=${mode}://${target}${suffix}`;
                }).filter(Boolean).join('\n');
            },

            toggleAccordion(section) {
                this.accordionSections[section] = !this.accordionSections[section];
            },

            applyPredefinedRule() {
                if (this.selectedPredefinedRule === 'custom') return;

                // PREDEFINED_RULE_SETS will be injected globally
                const rules = window.PREDEFINED_RULE_SETS;
                if (rules && rules[this.selectedPredefinedRule]) {
                    this.selectedRules = rules[this.selectedPredefinedRule];
                }
            },

            getSubconverterUrl() {
                const origin = window.location.origin;
                const params = new URLSearchParams();

                // Use preset name directly if a predefined rule set is selected
                if (this.selectedPredefinedRule && this.selectedPredefinedRule !== 'custom') {
                    params.append('selectedRules', this.selectedPredefinedRule);
                } else if (this.selectedPredefinedRule === 'custom') {
                    params.append('selectedRules', JSON.stringify(this.selectedRules));
                }

                // Include customRules when available (best-effort; may make URL long)
                try {
                    const customRulesInput = document.querySelector('input[name="customRules"]');
                    const customRules = customRulesInput && customRulesInput.value ? JSON.parse(customRulesInput.value) : [];
                    if (Array.isArray(customRules) && customRules.length > 0) {
                        params.append('customRules', JSON.stringify(customRules));
                    }
                    const customGroupsInput = document.querySelector('input[name="customGroups"]');
                    const customGroups = customGroupsInput && customGroupsInput.value ? JSON.parse(customGroupsInput.value) : [];
                    if (Array.isArray(customGroups) && customGroups.length > 0) {
                        params.append('customGroups', JSON.stringify(customGroups));
                    }
                    const groupOverridesInput = document.querySelector('input[name="groupOverrides"]');
                    const groupOverrides = groupOverridesInput && groupOverridesInput.value ? JSON.parse(groupOverridesInput.value) : [];
                    if (Array.isArray(groupOverrides) && groupOverrides.length > 0) {
                        params.append('groupOverrides', JSON.stringify(groupOverrides));
                    }
                } catch { }

                if (!this.includeAutoSelect) {
                    params.append('include_auto_select', 'false');
                }

                if (this.groupByCountry) {
                    params.append('group_by_country', 'true');
                }
                const keywordDomainsText = domainRowsToText(this.keywordDomainRows);
                if (keywordDomainsText) {
                    params.append('keywordDomains', keywordDomainsText);
                }
                const keywordEmojiText = emojiRowsToText(this.keywordEmojiRows);
                if (keywordEmojiText) {
                    params.append('keywordEmoji', keywordEmojiText);
                }
                if (this.ipMask) params.append('ipMask', 'true');
                const proxyRoutesText = this.buildProxyRoutesText(this.proxyRouteRows);
                if (proxyRoutesText) params.append('proxyRoutes', proxyRoutesText);

                // Include lang parameter so subconverter gets correct group names
                const appLang = window.APP_LANG || 'zh-CN';
                if (appLang !== 'zh-CN') {
                    params.append('lang', appLang);
                }

                const queryString = params.toString();
                return origin + '/subconverter' + (queryString ? '?' + queryString : '');
            },

            copySubconverterUrl() {
                const url = this.getSubconverterUrl();
                navigator.clipboard.writeText(url).then(() => {
                    this.subconverterCopied = true;
                    setTimeout(() => this.subconverterCopied = false, 2000);
                }).catch(() => {});
            },

            resetConfigValidation() {
                this.configValidationState = '';
                this.configValidationMessage = '';
            },

            async saveBaseConfig() {
                const content = (this.configEditor || '').trim();
                if (!content) {
                    alert(this.configContentRequiredText || window.APP_TRANSLATIONS.configContentRequired);
                    return;
                }

                let payloadContent = this.configEditor;
                if (this.configType === 'surge') {
                    try {
                        const { configObject } = parseSurgeConfigInput(this.configEditor);
                        payloadContent = JSON.stringify(configObject);
                    } catch (parseError) {
                        const prefix = window.APP_TRANSLATIONS.configValidationError || 'Config validation error:';
                        alert(`${prefix} ${parseError?.message || ''}`.trim());
                        return;
                    }
                }

                this.savingConfig = true;
                try {
                    const response = await fetch('/config', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({
                            type: this.configType,
                            content: payloadContent
                        })
                    });
                    const responseText = await response.text();
                    if (!response.ok) {
                        throw new Error(responseText || response.statusText || 'Request failed');
                    }
                    const configId = responseText.trim();
                    if (!configId) {
                        throw new Error('Missing config ID');
                    }
                    this.currentConfigId = configId;
                    this.updateConfigIdInUrl(configId);

                    const successMessage = window.APP_TRANSLATIONS.saveConfigSuccess || 'Configuration saved successfully!';
                    alert(`${successMessage}\nID: ${configId}`);
                } catch (error) {
                    console.error('Failed to save base config:', error);
                    const errorPrefix = this.configSaveFailedText || window.APP_TRANSLATIONS.configSaveFailed || 'Failed to save configuration';
                    alert(`${errorPrefix}: ${error?.message || 'Unknown error'}`);
                } finally {
                    this.savingConfig = false;
                }
            },

            validateBaseConfig() {
                const content = (this.configEditor || '').trim();
                if (!content) {
                    this.configValidationState = 'error';
                    this.configValidationMessage = this.configContentRequiredText || window.APP_TRANSLATIONS.configContentRequired;
                    return;
                }

                try {
                    if (this.configType === 'clash') {
                        if (!window.jsyaml || !window.jsyaml.load) {
                            throw new Error(window.APP_TRANSLATIONS.parserUnavailable || 'Parser unavailable. Please refresh and try again.');
                        }
                        window.jsyaml.load(content);
                        this.configValidationState = 'success';
                        this.configValidationMessage =
                            window.APP_TRANSLATIONS.validYamlConfig || 'YAML config is valid';
                    } else if (this.configType === 'surge') {
                        parseSurgeConfigInput(this.configEditor);
                        this.configValidationState = 'success';
                        this.configValidationMessage =
                            window.APP_TRANSLATIONS.validJsonConfig || 'JSON config is valid';
                    } else {
                        JSON.parse(content);
                        this.configValidationState = 'success';
                        this.configValidationMessage =
                            window.APP_TRANSLATIONS.validJsonConfig || 'JSON config is valid';
                    }
                } catch (error) {
                    this.configValidationState = 'error';
                    const prefix = window.APP_TRANSLATIONS.configValidationError || 'Config validation error: ';
                    this.configValidationMessage = `${prefix}${error?.message || ''}`;
                }
            },

            clearBaseConfig() {
                if (confirm(window.APP_TRANSLATIONS.confirmClearConfig)) {
                    this.configEditor = '';
                    localStorage.removeItem('configEditor');
                    this.currentConfigId = '';
                    this.updateConfigIdInUrl(null);
                }
            },

            clearAll() {
                if (confirm(window.APP_TRANSLATIONS.confirmClearAll)) {
                    this.input = '';
                    this.generatedLinks = null;
                    this.shortenedLinks = null;
                    this.customShortCode = '';
                    // Also clear from localStorage
                    localStorage.removeItem('customShortCode');
                }
            },

            updateConfigIdInUrl(configId) {
                const url = new URL(window.location.href);
                if (configId) {
                    url.searchParams.set('configId', configId);
                } else {
                    url.searchParams.delete('configId');
                }
                window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
            },

            async submitForm() {
                this.loading = true;
                this.shortenedLinks = null; // Reset shortened links when generating new links
                try {
                    // Get custom rules from the child component via the hidden input
                    const customRulesInput = document.querySelector('input[name="customRules"]');
                    const customRules = customRulesInput && customRulesInput.value ? JSON.parse(customRulesInput.value) : [];
                    const customGroupsInput = document.querySelector('input[name="customGroups"]');
                    const customGroups = customGroupsInput && customGroupsInput.value ? JSON.parse(customGroupsInput.value) : [];
                    const groupOverridesInput = document.querySelector('input[name="groupOverrides"]');
                    const groupOverrides = groupOverridesInput && groupOverridesInput.value ? JSON.parse(groupOverridesInput.value) : [];

                    // Construct URLs
                    const origin = window.location.origin;
                    const params = new URLSearchParams();
                    params.append('config', this.input);
                    params.append('ua', this.customUA);
                    params.append('selectedRules', JSON.stringify(this.selectedRules));
                    params.append('customRules', JSON.stringify(customRules));
                    params.append('customGroups', JSON.stringify(customGroups));
                    params.append('groupOverrides', JSON.stringify(groupOverrides));

                    if (this.groupByCountry) params.append('group_by_country', 'true');
                    const keywordDomainsText = domainRowsToText(this.keywordDomainRows);
                    const keywordEmojiText = emojiRowsToText(this.keywordEmojiRows);
                    if (keywordDomainsText) params.append('keywordDomains', keywordDomainsText);
                    if (keywordEmojiText) params.append('keywordEmoji', keywordEmojiText);
                    if (this.ipMask) params.append('ipMask', 'true');
                    const proxyRoutesText = this.buildProxyRoutesText(this.proxyRouteRows);
                    if (proxyRoutesText) params.append('proxyRoutes', proxyRoutesText);
                    if (!this.includeAutoSelect) params.append('include_auto_select', 'false');
                    if (this.enableClashUI) params.append('enable_clash_ui', 'true');
                    if (this.externalController) params.append('external_controller', this.externalController);
                    if (this.externalUiDownloadUrl) params.append('external_ui_download_url', this.externalUiDownloadUrl);

                    // Add configId if present in URL
                    const urlParams = new URLSearchParams(window.location.search);
                    const configId = this.currentConfigId || urlParams.get('configId');
                    if (configId) {
                        params.append('configId', configId);
                    }

                    const queryString = params.toString();

                    this.generatedLinks = {
                        xray: origin + '/xray?' + queryString,
                        singbox: origin + '/singbox?' + queryString,
                        clash: origin + '/clash?' + queryString,
                        surge: origin + '/surge?' + queryString
                    };

                    // Scroll to results
                    setTimeout(() => {
                        const resultsDiv = document.querySelector('.mt-12');
                        if (resultsDiv) {
                            resultsDiv.scrollIntoView({ behavior: 'smooth' });
                        }
                    }, 100);

                } catch (error) {
                    console.error('Error generating links:', error);
                    alert(window.APP_TRANSLATIONS.errorGeneratingLinks);
                } finally {
                    this.loading = false;
                }
            },

            async shortenLinks() {
                // Check if links are already shortened
                if (this.shortenedLinks) {
                    alert(window.APP_TRANSLATIONS.alreadyShortened);
                    return;
                }

                if (!this.generatedLinks) {
                    return;
                }

                this.shortening = true;
                try {
                    const origin = window.location.origin;
                    const shortened = {};

                    // Use custom short code if provided, otherwise let backend generate it once
                    let shortCode = this.customShortCode.trim();
                    let isFirstRequest = true;

                    // Shorten each link type
                    for (const [type, url] of Object.entries(this.generatedLinks)) {
                        try {
                            // First request: custom code or backend-generated; later ones reuse it
                            const response = await fetch(`${origin}/shorten-v2`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify(shortCode ? { url, shortCode } : { url })
                            });
                            if (!response.ok) {
                                throw new Error(`Failed to shorten ${type} link`);
                            }
                            const returnedCode = await response.text();

                            // If this is the first request and no custom code was provided,
                            // use the backend-generated code for all subsequent requests
                            if (isFirstRequest && !shortCode) {
                                shortCode = returnedCode;
                            }
                            isFirstRequest = false;

                            // Map types to their corresponding path prefixes
                            const prefixMap = {
                                xray: 'x',
                                singbox: 'b',
                                clash: 'c',
                                surge: 's'
                            };

                            shortened[type] = `${origin}/${prefixMap[type]}/${returnedCode}`;
                        } catch (error) {
                            console.error(`Error shortening ${type} link:`, error);
                            throw error;
                        }
                    }

                    this.shortenedLinks = shortened;
                } catch (error) {
                    console.error('Error shortening links:', error);
                    alert(window.APP_TRANSLATIONS.shortenFailed);
                } finally {
                    this.shortening = false;
                }
            },

            // Handle input change with debounce
            handleInputChange(val) {
                // Clear previous timer
                if (this.parseDebounceTimer) {
                    clearTimeout(this.parseDebounceTimer);
                }

                // If input is empty, don't try to parse
                if (!val || !val.trim()) {
                    return;
                }

                // Debounce for 500ms
                this.parseDebounceTimer = setTimeout(() => {
                    this.tryParseSubscriptionUrl(val.trim());
                }, 500);
            },

            // Check if input looks like a subscription URL
            isSubscriptionUrl(text) {
                // Check if it's a single line URL (not multiple lines)
                if (text.includes('\n')) {
                    return false;
                }

                try {
                    const url = new URL(text);
                    // Check if it matches our short link pattern: /[bcxs]/[code]
                    const pathMatch = url.pathname.match(/^\/([bcxs])\/([a-zA-Z0-9_-]+)$/);
                    if (pathMatch) {
                        return true;
                    }

                    // Check if it's a full subscription URL with query params
                    const fullMatch = url.pathname.match(/^\/(singbox|clash|xray|surge)$/);
                    if (fullMatch && url.search) {
                        return true;
                    }

                    return false;
                } catch {
                    return false;
                }
            },

            // Try to parse subscription URL
            async tryParseSubscriptionUrl(text) {
                if (!this.isSubscriptionUrl(text)) {
                    return;
                }

                this.parsingUrl = true;
                try {
                    let urlToParse;

                    try {
                        urlToParse = new URL(text);
                    } catch {
                        return;
                    }

                    // Check if it's a short link
                    const shortMatch = urlToParse.pathname.match(/^\/([bcxs])\/([a-zA-Z0-9_-]+)$/);

                    if (shortMatch) {
                        // It's a short link, resolve it first
                        const response = await fetch(`/resolve?url=${encodeURIComponent(text)}`);
                        if (!response.ok) {
                            console.warn('Failed to resolve short URL');
                            return;
                        }

                        const data = await response.json();
                        if (!data.originalUrl) {
                            console.warn('No original URL returned');
                            return;
                        }

                        urlToParse = new URL(data.originalUrl);
                    }

                    // Now parse the full URL and populate form
                    this.populateFormFromUrl(urlToParse);

                    // Show a success message
                    const message = window.APP_TRANSLATIONS?.urlParsedSuccess || '已成功解析订阅链接配置';
                    console.log(message);

                } catch (error) {
                    console.error('Error parsing subscription URL:', error);
                } finally {
                    this.parsingUrl = false;
                }
            },

            // Populate form fields from parsed URL
            populateFormFromUrl(url) {
                const params = new URLSearchParams(url.search);

                // Extract config (the original subscription URLs)
                const config = params.get('config');
                if (config) {
                    this.input = config;
                }

                // Extract selectedRules
                const selectedRules = params.get('selectedRules');
                if (selectedRules) {
                    try {
                        const parsed = JSON.parse(selectedRules);
                        if (Array.isArray(parsed)) {
                            this.selectedRules = parsed;
                            this.selectedPredefinedRule = 'custom';
                        }
                    } catch (e) {
                        console.warn('Failed to parse selectedRules:', e);
                    }
                }

                // Extract groupOverrides
                const groupOverrides = params.get('groupOverrides');
                if (groupOverrides) {
                    try {
                        const parsed = JSON.parse(groupOverrides);
                        if (Array.isArray(parsed) && parsed.length > 0) {
                            window.dispatchEvent(new CustomEvent('restore-group-overrides', {
                                detail: { overrides: parsed }
                            }));
                        }
                    } catch (e) {
                        console.warn('Failed to parse groupOverrides:', e);
                    }
                }

                // Extract customGroups
                const customGroups = params.get('customGroups');
                if (customGroups) {
                    try {
                        const parsed = JSON.parse(customGroups);
                        if (Array.isArray(parsed) && parsed.length > 0) {
                            window.dispatchEvent(new CustomEvent('restore-custom-groups', {
                                detail: { groups: parsed }
                            }));
                        }
                    } catch (e) {
                        console.warn('Failed to parse customGroups:', e);
                    }
                }

                // Extract customRules
                const customRules = params.get('customRules');
                if (customRules) {
                    try {
                        const parsed = JSON.parse(customRules);
                        if (Array.isArray(parsed) && parsed.length > 0) {
                            // Dispatch custom event for CustomRules component to listen
                            window.dispatchEvent(new CustomEvent('restore-custom-rules', {
                                detail: { rules: parsed }
                            }));
                        }
                    } catch (e) {
                        console.warn('Failed to parse customRules:', e);
                    }
                }

                // Extract other parameters
                this.groupByCountry = params.get('group_by_country') === 'true';
                if (params.has('keywordDomains')) { this.keywordDomains = params.get('keywordDomains') || ''; this.keywordDomainRows = textToDomainRows(this.keywordDomains); }
                if (params.has('keywordEmoji')) { this.keywordEmoji = params.get('keywordEmoji') || ''; this.keywordEmojiRows = textToEmojiRows(this.keywordEmoji); }
                if (params.has('ipMask')) this.ipMask = params.get('ipMask') === 'true';
                if (params.has('proxyRoutes')) {
                    this.proxyRoutes = params.get('proxyRoutes') || '';
                    this.proxyRouteRows = this.parseProxyRouteRows(this.proxyRoutes);
                }
                this.includeAutoSelect = params.get('include_auto_select') !== 'false';
                this.enableClashUI = params.get('enable_clash_ui') === 'true';

                const externalController = params.get('external_controller');
                if (externalController) {
                    this.externalController = externalController;
                }

                const externalUiDownloadUrl = params.get('external_ui_download_url');
                if (externalUiDownloadUrl) {
                    this.externalUiDownloadUrl = externalUiDownloadUrl;
                }

                const ua = params.get('ua');
                if (ua) {
                    this.customUA = ua;
                }

                const configId = params.get('configId');
                if (configId) {
                    this.currentConfigId = configId;
                    this.updateConfigIdInUrl(configId);
                }

                // Expand advanced options if any advanced settings are present
                if (selectedRules || customRules || this.groupByCountry || this.enableClashUI ||
                    externalController || externalUiDownloadUrl || ua || configId) {
                    this.showAdvanced = true;
                }
            }
        }
    }
};
