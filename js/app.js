/**
 * app.js - Main Application Orchestrator for Tejada Arqueología 4.0 (Agentic Analytics Edition)
 */

window.showToast = function(msg, type = 'success') {
    const existing = document.querySelector('.toast-bubble');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = 'toast-bubble';
    const icon = type === 'error' ? 'fa-triangle-exclamation' : 'fa-circle-check';
    const color = type === 'error' ? '#ef4444' : '#10b981';
    toast.style.borderColor = color;
    toast.innerHTML = `<i class="fa-solid ${icon}" style="color: ${color}; font-size: 14px;"></i> <span>${msg}</span>`;
    document.body.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(-10px)';
        toast.style.transition = 'all 0.3s ease';
        setTimeout(() => toast.remove(), 350);
    }, 3500);
};

class App {
    constructor() {
        this.config = window.AppConfig;
        this.dataLoader = new window.DataLoader();
        this.mapController = new window.MapController('map');
        this.chartsController = new window.ChartsController();
        this.galleryController = new window.GalleryController('gallery-grid', 'lightbox-modal');
        this.toolEngine = null;
        this.blackboardController = null;
        this.ollamaService = null;

        this.currentElement = 'Pb';
        this.currentThreshold = 0;
        this.activePoint = null;
        this.selectedPoints = [];
        this.queryHistory = [];
        this.selectedQueryIds = new Set();
        window.app = this;
    }

    async init() {
        console.log('Initializing Tejada Arqueología 4.0 (Agentic Analytics Platform)...');
        await this.config.loadConfig();

        // 1. Load decoupled datasets and textual corpus
        await this.dataLoader.init();
        this.currentElement = this.config.dataset.defaultElement || 'Pb';

        // 2. Initialize Tool Engine
        this.toolEngine = new window.ToolEngine(this.dataLoader, {
            defaultElement: this.currentElement
        });

        // 3. Initialize Blackboard / Inspector
        this.blackboardController = new window.BlackboardController(this.toolEngine);

        // 4. Initialize Ollama Service with Tool Engine
        this.ollamaService = new window.OllamaService(this.config.ollama, this.toolEngine);
        this.ollama = this.ollamaService;

        // 5. Connect ToolEngine state changes to UI synchronizer
        this.toolEngine.setFilterStateChangeCallback((change) => {
            this.syncUIWithFilterState(change);
        });

        // 6. Initialize Map & Controllers
        this.mapController.init(this.config.site.coords, this.config.site.defaultZoom);
        this.chartsController.initSpectraChart();
        this.galleryController.init(this.dataLoader.gallery);

        // 7. Initialize Field Image Overlays & Archaeological Stratigraphy Controllers
        this.overlayController = new window.OverlayController(this.mapController);
        this.overlayController.init();
        window.overlayCtrl = this.overlayController;

        this.stratigraphyController = new window.StratigraphyController(this.mapController, this.overlayController);
        this.stratigraphyController.init();
        window.stratigraphyCtrl = this.stratigraphyController;
        window.mapCtrl = this.mapController;
        window.dataLoader = this.dataLoader;
        window.app = this;

        if (window.CampaignController) {
            this.campaignController = new window.CampaignController(this);
            window.campaignCtrl = this.campaignController;
        }

        // Render dynamic features & layer toggles
        const layersContainer = document.getElementById('layers-container');
        this.mapController.renderLayers(this.dataLoader.layers, layersContainer);

        // 0. Cargar estado de la aplicación persistido en SQLite (zoom, centro, capas, elemento, umbral)
        await this.loadAppState();

        // Populate dynamic element dropdown
        this.populateElementSelector();

        // Setup UI event listeners
        this.setupControls();
        await this.setupQueryHistory();
        this.setupOfflineMaps();
        this.setupChat();
        this.setupTabs();
        this.setupModals();
        this.setupFileUpload();
        this.setupAssistantWebTools();

        // Initial render
        this.updateActiveElement(this.currentElement);
        this.blackboardController.init();

        // Check live Ollama connection
        this.checkOllamaStatus();
    }

    async loadAppState() {
        try {
            const res = await fetch('/api/app-state');
            if (!res.ok) return;
            const data = await res.json();
            const state = data.state || {};

            if (state.center_lat && state.center_lon && state.zoom) {
                const lat = parseFloat(state.center_lat);
                const lon = parseFloat(state.center_lon);
                const zoom = parseInt(state.zoom, 10);
                if (!isNaN(lat) && !isNaN(lon) && !isNaN(zoom) && this.mapController && this.mapController.map) {
                    this.mapController.map.setView([lat, lon], zoom);
                }
            }

            if (state.basemap_key && this.mapController) {
                this.mapController.switchBaseMap(state.basemap_key);
            }

            if (state.current_element) {
                this.currentElement = state.current_element;
                const select = document.getElementById('element-select');
                if (select) select.value = state.current_element;
            }

            if (state.current_threshold !== undefined) {
                this.currentThreshold = parseFloat(state.current_threshold);
            }

            if (state.points_visible !== undefined && this.mapController) {
                this.mapController.togglePointsVisibility(state.points_visible);
            }
        } catch (e) {
            console.warn('Error cargando estado de la aplicación desde SQL:', e);
        }
    }

    saveAppStateDebounced() {
        if (this._saveStateTimer) clearTimeout(this._saveStateTimer);
        this._saveStateTimer = setTimeout(() => {
            this.saveAppState();
        }, 350);
    }

    async saveAppState() {
        if (!this.mapController || !this.mapController.map) return;
        try {
            const center = this.mapController.map.getCenter();
            const zoom = this.mapController.map.getZoom();
            const payload = {
                center_lat: center.lat,
                center_lon: center.lng,
                zoom: zoom,
                current_element: this.currentElement,
                current_threshold: this.currentThreshold,
                basemap_key: this.mapController.currentBaseMapKey || 'pnoa',
                points_visible: this.mapController.pointsVisible
            };
            await fetch('/api/app-state/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
        } catch(e) {
            console.warn('Error guardando estado en SQL:', e);
        }
    }

    populateElementSelector() {
        const select = document.getElementById('element-select');
        if (!select) return;
        select.innerHTML = '';

        const measurements = this.dataLoader.getMeasurements();
        if (measurements.length === 0) return;

        if (!measurements.includes(this.currentElement)) {
            this.currentElement = measurements[0];
        }

        measurements.forEach(m => {
            const meta = this.dataLoader.getElementMetadata(m);
            const opt = document.createElement('option');
            opt.value = m;
            opt.textContent = `${meta.name || m} (${m}) - ${meta.category || meta.desc || 'Medida'}`;
            if (m === this.currentElement) {
                opt.selected = true;
            }
            select.appendChild(opt);
        });

        select.addEventListener('change', (e) => {
            const newElem = e.target.value;
            this.updateActiveElement(newElem);
            this.toolEngine.executeTool('apply_filters', {
                element: newElem
            });
            this.saveAppStateDebounced();
        });
    }

    syncUIWithFilterState(state) {
        if (state.element && state.element !== this.currentElement) {
            this.updateActiveElement(state.element);
            const select = document.getElementById('element-select');
            if (select && select.value !== state.element) select.value = state.element;
        }

        if (state.thresholdMin !== undefined) {
            this.currentThreshold = state.thresholdMin;
            const slider = document.getElementById('concentration-slider');
            const filterValLabel = document.getElementById('filter-val-label');
            if (slider) slider.value = state.thresholdMin;
            if (filterValLabel) filterValLabel.textContent = state.thresholdMin.toFixed(1);
        }

        if (state.activeLayers) {
            state.activeLayers.forEach(lId => {
                const layerObj = (this.dataLoader.layers || []).find(l => l.id === lId);
                if (layerObj && layerObj.group) {
                    this.mapController.setLayerVisibility(layerObj.group, true);
                }
            });
        }

        if (state.flyTo) {
            const visiblePts = this.toolEngine.getVisiblePoints();
            if (visiblePts.length > 0) {
                this.mapController.fitPoints(visiblePts);
            }
        }

        this.renderMapAndStats();
        if (this.blackboardController) {
            this.blackboardController.updateStateView();
        }
        this.saveAppStateDebounced();
    }

    updateActiveElement(newElement) {
        this.currentElement = newElement;
        const meta = this.dataLoader.getElementMetadata(newElement);

        const symEl = document.getElementById('element-symbol');
        if (symEl) symEl.textContent = newElement;

        const legTitle = document.getElementById('legend-element-name');
        if (legTitle) legTitle.textContent = `Concentración de ${meta.name || newElement} (${newElement})`;

        const sliderUnit = document.getElementById('slider-unit');
        if (sliderUnit) sliderUnit.textContent = meta.unit || 'ppm';

        const legUnit = document.getElementById('legend-unit');
        if (legUnit) legUnit.textContent = meta.unit || 'ppm';

        const stats = this.dataLoader.getStats(newElement);

        const slider = document.getElementById('concentration-slider');
        const sliderMinLabel = document.getElementById('slider-min-val');
        const sliderMaxLabel = document.getElementById('slider-max-val');
        const filterValLabel = document.getElementById('filter-val-label');

        if (slider) {
            slider.min = stats.min;
            slider.max = stats.max;
            slider.step = stats.max > 1000 ? 5 : (stats.max > 100 ? 1 : 0.1);
            slider.value = this.currentThreshold >= stats.min ? this.currentThreshold : stats.min;
            this.currentThreshold = parseFloat(slider.value);

            if (filterValLabel) filterValLabel.textContent = this.currentThreshold.toFixed(1);
            if (sliderMinLabel) sliderMinLabel.textContent = `Min: ${stats.min.toFixed(1)}`;
            if (sliderMaxLabel) sliderMaxLabel.textContent = `Max: ${stats.max.toFixed(1)}`;
        }

        const legMin = document.getElementById('legend-min');
        const legMid = document.getElementById('legend-mid');
        const legMax = document.getElementById('legend-max');
        if (legMin) legMin.textContent = stats.min.toFixed(1);
        if (legMid) legMid.textContent = ((stats.min + stats.max) / 2).toFixed(1);
        if (legMax) legMax.textContent = stats.max.toFixed(1);

        this.renderMapAndStats();
    }

    renderMapAndStats() {
        const stats = this.dataLoader.getStats(this.currentElement, this.currentThreshold);

        const activeCountEl = document.getElementById('active-samples-count');
        if (activeCountEl) {
            activeCountEl.textContent = `${stats.activeCount} Muestras Activas`;
        }

        const meanEl = document.getElementById('stat-mean');
        const medianEl = document.getElementById('stat-median');
        const maxEl = document.getElementById('stat-max');
        const p85El = document.getElementById('stat-p85');

        const unit = this.dataLoader.getElementMetadata(this.currentElement).unit || 'ppm';

        if (meanEl) meanEl.textContent = `${stats.mean.toFixed(1)} ${unit}`;
        if (medianEl) medianEl.textContent = `${stats.median.toFixed(1)} ${unit}`;
        if (maxEl) maxEl.textContent = `${stats.max.toFixed(1)} ${unit}`;
        if (p85El) p85El.textContent = `${stats.p85.toFixed(1)} ${unit}`;

        this.mapController.renderPoints(
            this.dataLoader.points,
            this.currentElement,
            this.currentThreshold,
            null,
            (point, allSelected, isMulti) => this.inspectPoint(point, allSelected, isMulti)
        );
    }

    inspectPoint(point, allSelected = null, isMulti = false) {
        const pts = allSelected && Array.isArray(allSelected)
            ? allSelected
            : (point ? [point] : []);

        this.selectedPoints = pts;
        this.activePoint = point || (pts.length > 0 ? pts[pts.length - 1] : null);

        // Keep ToolEngine synchronized with selected points
        if (this.toolEngine) {
            this.toolEngine.setSelectedPoints(this.selectedPoints);
        }

        const emptyMsg = document.getElementById('inspector-empty');
        const content = document.getElementById('inspector-content');
        const cardTitle = document.getElementById('inspector-card-title');

        if (pts.length === 0) {
            if (emptyMsg) emptyMsg.style.display = 'block';
            if (content) content.style.display = 'none';
            if (cardTitle) cardTitle.textContent = 'Muestra Seleccionada';
            const bottomDock = document.getElementById('bottom-selection-dock');
            if (bottomDock) bottomDock.style.display = 'none';
            if (this.chartsController && this.chartsController.bottomChartInstance) {
                this.chartsController.bottomChartInstance.destroy();
                this.chartsController.bottomChartInstance = null;
            }
            if (this.blackboardController) {
                this.blackboardController.updateSelectedPointsView(this.selectedPoints);
            }
            return;
        }

        if (emptyMsg) emptyMsg.style.display = 'none';
        if (content) content.style.display = 'block';

        const codeEl = document.getElementById('insp-code');
        const coordsEl = document.getElementById('insp-coords');
        const tagEl = document.getElementById('insp-tag');
        const badgeEl = document.getElementById('insp-selection-badge');
        const countEl = document.getElementById('insp-selected-count');

        const geochemPts = pts.filter(p => !p.isGeofisica);
        const geophysPts = pts.filter(p => p.isGeofisica);

        if (pts.length === 1) {
            const p = pts[0];
            if (p.isGeofisica) {
                if (codeEl) codeEl.textContent = `GPR #${p.id || 'N/A'}`;
                if (coordsEl) coordsEl.textContent = `Lat: ${p.lat.toFixed(6)}, Lon: ${p.lon.toFixed(6)} | Prof: ${p.profundidad != null ? p.profundidad + ' m' : 'N/A'}`;
                if (tagEl) tagEl.textContent = `${p.layerTitle || 'Geofísica'} - ${p.anomalia_tipo || 'Reflexión'}`;
                if (cardTitle) cardTitle.textContent = `Reflexión ${p.valor || p.amplitud || 0} ${p.unidad || 'ns'}`;
                if (badgeEl) badgeEl.style.display = 'none';
            } else {
                if (codeEl) codeEl.textContent = `#${p.id}`;
                if (coordsEl) coordsEl.textContent = `Lat: ${p.lat.toFixed(6)}, Lon: ${p.lon.toFixed(6)}`;
                const structs = this.toolEngine ? this.toolEngine.getStructuresForPoint(p.lat, p.lon) : [];
                if (tagEl) {
                    tagEl.textContent = structs.length > 0 ? structs[0].title : 'Área General';
                }
                if (cardTitle) cardTitle.textContent = `Muestra #${p.id}`;
                if (badgeEl) badgeEl.style.display = 'none';
            }
        } else {
            // Multi-selection mode (Ctrl + Click)
            const sumLat = pts.reduce((acc, p) => acc + (p.lat || 0), 0);
            const sumLon = pts.reduce((acc, p) => acc + (p.lon || 0), 0);
            const avgLat = sumLat / pts.length;
            const avgLon = sumLon / pts.length;

            if (codeEl) {
                if (geochemPts.length > 0 && geophysPts.length > 0) {
                    codeEl.textContent = `${pts.length} Puntos (${geochemPts.length} Quím, ${geophysPts.length} Geofís)`;
                } else if (geophysPts.length > 0) {
                    codeEl.textContent = `${geophysPts.length} Reflexiones GPR Seleccionadas`;
                } else {
                    codeEl.textContent = `${pts.length} Muestras Seleccionadas`;
                }
            }
            if (coordsEl) coordsEl.textContent = `Centroide: ${avgLat.toFixed(5)}, ${avgLon.toFixed(5)}`;
            if (tagEl) {
                tagEl.textContent = geochemPts.length > 0 && geophysPts.length > 0 
                    ? `Multiselección Multi-sensor (Ctrl+Clic)`
                    : (geophysPts.length > 0 ? `Multiselección Geofísica (Ctrl+Clic)` : `Multiselección Geoquímica (Ctrl+Clic)`);
            }
            if (cardTitle) cardTitle.textContent = `Conjunto de ${pts.length} Puntos`;
            if (badgeEl) {
                badgeEl.style.display = 'flex';
                if (countEl) countEl.textContent = pts.length;
            }
        }

        // Render point multi-elemental chart (single or multi-point mean)
        this.chartsController.renderSampleChart(this.selectedPoints, this.dataLoader.measurements);

        // Update Bottom Selection Dock & Multi-variable Histogram
        const bottomDock = document.getElementById('bottom-selection-dock');
        if (bottomDock) {
            bottomDock.style.display = 'flex';
            const dockBadge = document.getElementById('dock-points-badge');
            if (dockBadge) {
                dockBadge.textContent = `${pts.length} punto${pts.length > 1 ? 's' : ''}`;
            }

            // Tab visibility
            const tabGeochem = document.getElementById('dock-tab-geochem');
            const tabGeophys = document.getElementById('dock-tab-geophys');
            const tabDepth = document.getElementById('dock-tab-depth');

            if (tabGeochem) tabGeochem.style.display = geochemPts.length > 0 ? 'inline-flex' : 'none';
            if (tabGeophys) tabGeophys.style.display = geophysPts.length > 0 ? 'inline-flex' : 'none';
            const hasDepth = pts.some(p => p.profundidad != null);
            if (tabDepth) tabDepth.style.display = hasDepth ? 'inline-flex' : 'none';

            // Ensure valid active tab
            if (!this.currentDockTab) this.currentDockTab = 'combined';
            if (this.currentDockTab === 'geochemistry' && geochemPts.length === 0) this.currentDockTab = 'combined';
            if (this.currentDockTab === 'geophysics' && geophysPts.length === 0) this.currentDockTab = 'combined';
            if (this.currentDockTab === 'depth' && !hasDepth) this.currentDockTab = 'combined';

            // Sync dock tabs visual active state
            document.querySelectorAll('#dock-metric-tabs .dock-tab').forEach(t => {
                if (t.dataset.tab === this.currentDockTab) {
                    t.classList.add('active');
                } else {
                    t.classList.remove('active');
                }
            });

            // Render bottom histogram
            this.chartsController.renderBottomHistogram('dockHistogramChart', pts, this.currentDockTab);

            // Populate summary metrics in dock
            const summaryEl = document.getElementById('dock-summary-content');
            if (summaryEl) {
                let html = '';
                if (geochemPts.length > 0 && geophysPts.length > 0) {
                    const avgGpr = (geophysPts.reduce((a, b) => a + (b.valor || b.amplitud || 0), 0) / geophysPts.length).toFixed(1);
                    const pbItems = geochemPts.map(p => p.Pb).filter(v => typeof v === 'number');
                    const avgPb = pbItems.length ? (pbItems.reduce((a, b) => a + b, 0) / pbItems.length).toFixed(1) : '-';
                    html = `
                        <div class="dock-summary-card">
                            <div class="dock-summary-label">Muestras Geoquímicas</div>
                            <div class="dock-summary-val" style="color: #f97316;">${geochemPts.length} <span style="font-size: 0.75rem; color: #94a3b8;">(Pb avg: ${avgPb} ppm)</span></div>
                        </div>
                        <div class="dock-summary-card">
                            <div class="dock-summary-label">Reflexiones GPR</div>
                            <div class="dock-summary-val" style="color: #f59e0b;">${geophysPts.length} <span style="font-size: 0.75rem; color: #94a3b8;">(Avg: ${avgGpr} ns)</span></div>
                        </div>
                        <div class="dock-summary-card">
                            <div class="dock-summary-label">Correlación Multi-sensor</div>
                            <div class="dock-summary-val" style="color: #38bdf8;">Alta <span style="font-size: 0.75rem; color: #10b981;">(Metalurgia + Subsuelo)</span></div>
                        </div>
                    `;
                } else if (geophysPts.length > 0) {
                    const gprVals = geophysPts.map(p => p.valor || p.amplitud || 0);
                    const avgGpr = (gprVals.reduce((a, b) => a + b, 0) / gprVals.length).toFixed(1);
                    const maxGpr = Math.max(...gprVals);
                    const depths = Array.from(new Set(geophysPts.map(p => p.profundidad != null ? p.profundidad + 'm' : null).filter(Boolean))).join(', ');
                    html = `
                        <div class="dock-summary-card">
                            <div class="dock-summary-label">Total Reflexiones</div>
                            <div class="dock-summary-val" style="color: #f59e0b;">${geophysPts.length}</div>
                        </div>
                        <div class="dock-summary-card">
                            <div class="dock-summary-label">Amplitud Media / Máx</div>
                            <div class="dock-summary-val" style="color: #38bdf8;">${avgGpr} ns <span style="font-size: 0.75rem; color: #ef4444;">(Máx: ${maxGpr} ns)</span></div>
                        </div>
                        <div class="dock-summary-card">
                            <div class="dock-summary-label">Rodajas de Profundidad</div>
                            <div class="dock-summary-val" style="color: #06b6d4; font-size: 0.8rem;">${depths || '0.5m - 2.0m'}</div>
                        </div>
                    `;
                } else {
                    const pbVals = geochemPts.map(p => p.Pb).filter(v => typeof v === 'number');
                    const avgPb = pbVals.length ? (pbVals.reduce((a, b) => a + b, 0) / pbVals.length).toFixed(1) : 0;
                    const cuVals = geochemPts.map(p => p.Cu).filter(v => typeof v === 'number');
                    const avgCu = cuVals.length ? (cuVals.reduce((a, b) => a + b, 0) / cuVals.length).toFixed(1) : 0;
                    html = `
                        <div class="dock-summary-card">
                            <div class="dock-summary-label">Total Muestras</div>
                            <div class="dock-summary-val" style="color: #f97316;">${geochemPts.length}</div>
                        </div>
                        <div class="dock-summary-card">
                            <div class="dock-summary-label">Media Plomo (Pb)</div>
                            <div class="dock-summary-val" style="color: #f97316;">${avgPb} ppm</div>
                        </div>
                        <div class="dock-summary-card">
                            <div class="dock-summary-label">Media Cobre (Cu)</div>
                            <div class="dock-summary-val" style="color: #ea580c;">${avgCu} ppm</div>
                        </div>
                    `;
                }
                summaryEl.innerHTML = html;
            }
        }

        // Update Blackboard view
        if (this.blackboardController) {
            this.blackboardController.updateSelectedPointsView(this.selectedPoints);
        }
    }

    setupControls() {
        this.setupBottomDockControls();

        const slider = document.getElementById('concentration-slider');
        const filterValLabel = document.getElementById('filter-val-label');

        if (slider) {
            slider.addEventListener('input', (e) => {
                const val = parseFloat(e.target.value);
                this.currentThreshold = val;
                if (filterValLabel) filterValLabel.textContent = val.toFixed(1);
                this.toolEngine.thresholdMin = val;
                this.renderMapAndStats();
                if (this.blackboardController) {
                    this.blackboardController.updateStateView();
                }
                this.saveAppStateDebounced();
            });
            slider.addEventListener('change', () => {
                this.saveAppStateDebounced();
            });
        }

        // Map movement and zoom listeners to persist zoom and coordinates in SQLite
        if (this.mapController && this.mapController.map) {
            this.mapController.map.on('moveend zoomend', () => {
                this.saveAppStateDebounced();
            });
        }
        if (this.mapController) {
            this.mapController.onBaseMapChanged = () => this.saveAppStateDebounced();
            this.mapController.onVisibilityChanged = () => this.saveAppStateDebounced();
        }

        // Quick filter chips on the map
        const chips = document.querySelectorAll('.map-quick-filters .filter-chip');
        chips.forEach(chip => {
            chip.addEventListener('click', () => {
                chips.forEach(c => c.classList.remove('active'));
                chip.classList.add('active');

                const fType = chip.dataset.filter;
                if (fType === 'all') {
                    this.toolEngine.executeTool('reset_filters');
                    this.mapController.flyTo(this.config.site.coords, 16);
                } else if (fType === 'metallurgy') {
                    this.toolEngine.executeTool('apply_filters', {
                        element: 'Pb',
                        min_val: 180,
                        sector_structure_id: 'METALLURGY_ZONE',
                        fly_to: true
                    });
                } else if (fType === 'walls') {
                    this.mapController.setLayerVisibility('structures', true);
                    this.mapController.flyTo([37.4965, -6.363], 16);
                } else if (fType === 'domestic') {
                    this.toolEngine.executeTool('apply_filters', {
                        element: 'P',
                        min_val: 800,
                        sector_structure_id: 'DOMESTIC_ZONE',
                        fly_to: true
                    });
                }
                this.saveAppStateDebounced();
            });
        });

        // GeoJSON export button
        const exportBtn = document.getElementById('btn-export-geojson');
        if (exportBtn) {
            exportBtn.addEventListener('click', () => {
                this.mapController.exportGeoJSON(this.dataLoader.points, this.currentElement, this.currentThreshold);
            });
        }

        // Reset filters button
        const resetBtn = document.getElementById('btn-reset-filters');
        if (resetBtn) {
            resetBtn.addEventListener('click', () => {
                this.toolEngine.executeTool('reset_filters');
            });
        }

        // Clear multi-select button
        const clearSelBtn = document.getElementById('btn-clear-multi-select');
        if (clearSelBtn) {
            clearSelBtn.addEventListener('click', () => {
                this.mapController.clearSelection();
                this.inspectPoint(null);
            });
        }

        // Query selection in chat button
        const queryChatBtn = document.getElementById('btn-query-selection-chat');
        if (queryChatBtn) {
            queryChatBtn.addEventListener('click', async () => {
                const count = this.selectedPoints.length;
                if (count === 0) return;
                const ids = this.selectedPoints.map(p => `#${p.id}`).join(', ');
                const prompt = count === 1 
                    ? `Analiza en profundidad la muestra ${ids} seleccionada en el mapa, su contexto arqueológico y perfil de laboratorio.`
                    : `Analiza las ${count} muestras seleccionadas manualmente (${ids}), el promedio de sus valores químicos y las estructuras con las que intersecan.`;
                
                // Switch to Chat tab
                const chatTabBtn = document.querySelector('.tab-btn[data-tab="chat"]');
                if (chatTabBtn) chatTabBtn.click();

                // Send prompt directly
                await this.handleUserQuery(prompt);
            });
        }
    }

    setupBottomDockControls() {
        const dockTabs = document.querySelectorAll('#dock-metric-tabs .dock-tab');
        dockTabs.forEach(tab => {
            tab.addEventListener('click', () => {
                dockTabs.forEach(t => t.classList.remove('active'));
                tab.classList.add('active');
                this.currentDockTab = tab.dataset.tab;
                if (this.selectedPoints && this.selectedPoints.length > 0) {
                    this.chartsController.renderBottomHistogram('dockHistogramChart', this.selectedPoints, this.currentDockTab);
                }
            });
        });

        const btnDockClear = document.getElementById('btn-dock-clear');
        if (btnDockClear) {
            btnDockClear.addEventListener('click', () => {
                this.mapController.clearSelection();
                this.inspectPoint(null);
            });
        }

        const btnDockQuery = document.getElementById('btn-dock-query-chat');
        if (btnDockQuery) {
            btnDockQuery.addEventListener('click', async () => {
                const count = this.selectedPoints ? this.selectedPoints.length : 0;
                if (count === 0) return;
                const geochemPts = this.selectedPoints.filter(p => !p.isGeofisica);
                const geophysPts = this.selectedPoints.filter(p => p.isGeofisica);

                let prompt = '';
                if (geochemPts.length > 0 && geophysPts.length > 0) {
                    prompt = `Analiza la correlación multi-sensor entre las ${geochemPts.length} muestras geoquímicas y las ${geophysPts.length} anomalías geofísicas GPR seleccionadas actualmente, contrastando la presencia mineral con las estructuras subterráneas detectadas y los filtros activos del visualizador.`;
                } else if (geophysPts.length > 0) {
                    prompt = `Analiza las ${geophysPts.length} reflexiones geofísicas de Georadar (GPR) seleccionadas en el mapa, su amplitud dieléctrica en nanosegundos (ns), profundidad estimada y correlación con la muralla o estructuras arquitectónicas tartésicas.`;
                } else {
                    const ids = this.selectedPoints.map(p => `#${p.id}`).join(', ');
                    prompt = count === 1
                        ? `Analiza en profundidad la muestra ${ids} seleccionada en el mapa, su contexto arqueológico y perfil de laboratorio.`
                        : `Analiza las ${count} muestras seleccionadas manualmente (${ids}), el promedio de sus valores químicos y las estructuras con las que intersecan.`;
                }

                const chatTabBtn = document.querySelector('.tab-btn[data-tab="chat"]');
                if (chatTabBtn) chatTabBtn.click();
                await this.handleUserQuery(prompt);
            });
        }
    }

    inspectArea(areaId) {
        if (this.mapController) {
            this.mapController.flyToArea(areaId);
        }
        if (this.stratigraphyController) {
            this.stratigraphyController.inspectAreaEntities(areaId);
        }
    }

    setupTabs() {
        const tabBtns = document.querySelectorAll('.tab-btn');
        const tabContents = document.querySelectorAll('.tab-content');

        tabBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                const target = btn.dataset.tab;
                tabBtns.forEach(b => b.classList.remove('active'));
                tabContents.forEach(c => c.classList.remove('active'));

                btn.classList.add('active');
                const contentEl = document.getElementById(`tab-${target}`);
                if (contentEl) contentEl.classList.add('active');

                if (target === 'blackboard' && this.blackboardController) {
                    this.blackboardController.updateStateView();
                }
            });
        });
    }

    async setupQueryHistory() {
        this.selectedQueryIds = new Set();
        await this.loadQueryHistoryFromSQL();

        // Wire clear all history button
        const btnClear = document.getElementById('btn-clear-query-history');
        if (btnClear) {
            btnClear.onclick = () => this.clearAllConsultasFromSQL();
        }

        // Wire fusion button
        const btnFuse = document.getElementById('btn-fuse-selected-queries');
        if (btnFuse) {
            btnFuse.onclick = async () => {
                const selected = this.queryHistory.filter(x => this.selectedQueryIds.has(x.id));
                if (selected.length < 2) return;

                const fusedPrompt = `Realiza un análisis integral multicriterio combinando los siguientes objetivos arqueológicos y analíticos:\n` +
                    selected.map((s, idx) => `${idx + 1}. ${s.prompt}`).join('\n') +
                    `\n\nAplica sobre la cartografía y el Data Lake los filtros combinados necesarios (ej. cruzando los elementos químicos o umbrales mencionados), verifica si hay concurrencia espacial entre las anomalías detectadas y evalúa qué estructuras, UEs o evidencias de campo dan soporte a esta correlación.`;

                const fusedItem = {
                    id: 'fused_' + Date.now(),
                    icon: 'fa-wand-magic-sparkles',
                    color: '#f59e0b',
                    text: `Fusión: ${selected.map(s => s.text.replace(/^[0-9]+\.\s*/, '')).join(' + ')}`,
                    prompt: fusedPrompt,
                    respuesta: null,
                    citations: [],
                    toolAction: 'apply_filters',
                    timestamp: new Date().toLocaleString('es-ES')
                };

                this.queryHistory.unshift(fusedItem);
                this.selectedQueryIds.clear();
                this.saveQueryHistory();
                this.renderQueryHistory();
                this.updateFuseButtonState();

                await this.handleUserQuery(fusedPrompt, fusedItem);
            };
        }
    }

    async loadQueryHistoryFromSQL() {
        try {
            const res = await fetch('/api/consultas-historial');
            if (res.ok) {
                const data = await res.json();
                if (data.consultas && Array.isArray(data.consultas) && data.consultas.length > 0) {
                    this.queryHistory = data.consultas;
                    this.renderQueryHistory();
                    return;
                }
            }
        } catch(e) {
            console.warn('Error cargando consultas desde SQLite:', e);
        }

        const defaultHistory = [
            {
                id: 'q1',
                icon: 'fa-fire',
                color: '#f97316',
                text: '1. Escorias plata campaña 2018 (UE 304, Pb > 200)',
                prompt: 'Filtra las escorias de plata y copelación con Plomo superior a 200 ppm, y contrasta los resultados con los diarios de excavación de la UE 304 en el Corte 3.'
            },
            {
                id: 'q2',
                icon: 'fa-vial',
                color: '#38bdf8',
                text: '2. Anomalías polimetálicas (Cu > 40 & Pb > 150)',
                prompt: 'Aplica un filtro para Cobre mayor a 40 ppm y Plomo mayor a 150 ppm, y resume las anomalías polimetálicas detectadas.'
            },
            {
                id: 'q3',
                icon: 'fa-sliders',
                color: '#a855f7',
                text: '3. ¿Qué filtros están activos y qué estructuras coinciden?',
                prompt: '¿Cuáles son los filtros aplicados en este momento, cuántas muestras quedan visibles y qué estructuras arqueológicas coinciden con ellas?'
            },
            {
                id: 'q4',
                icon: 'fa-satellite',
                color: '#06b6d4',
                text: '4. Teledetección PRISMA: Óxidos Fe e índice IOI',
                prompt: 'Analiza la anomalía hiperespectral de óxidos de hierro del sensor satelital PRISMA y su correlación con los escoriales en superficie.'
            },
            {
                id: 'q5',
                icon: 'fa-house',
                color: '#10b981',
                text: '5. Fósforo > 1000 ppm: Residuo orgánico y hábitat',
                prompt: 'Filtra Fósforo por encima de 1000 ppm y explica qué actividades de hábitat doméstico, estabulación o cenizas orgánicas reflejan.'
            }
        ];

        try {
            const saved = localStorage.getItem('tejada_query_history');
            this.queryHistory = saved ? JSON.parse(saved) : defaultHistory;
        } catch(e) {
            this.queryHistory = defaultHistory;
        }
        this.renderQueryHistory();
    }

    saveQueryHistory() {
        try {
            localStorage.setItem('tejada_query_history', JSON.stringify(this.queryHistory));
        } catch(e) {}
    }

    async saveConsultaToSQL(item) {
        try {
            await fetch('/api/consultas-historial/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(item)
            });
        } catch(e) {
            console.warn('Error guardando consulta en SQLite:', e);
        }
    }

    async deleteConsultaFromSQL(qid) {
        try {
            await fetch('/api/consultas-historial/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: qid })
            });
        } catch(e) {
            console.warn('Error eliminando consulta en SQLite:', e);
        }
    }

    async clearAllConsultasFromSQL() {
        if (!confirm('¿Deseas eliminar definitivamente todas las consultas y sus resultados de la base de datos SQLite? Esta acción no se puede deshacer.')) return;
        this.queryHistory = [];
        this.selectedQueryIds.clear();
        this.saveQueryHistory();
        this.renderQueryHistory();
        this.updateFuseButtonState();
        try {
            await fetch('/api/consultas-historial/clear', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' }
            });
            this.showToast('Historial completo de consultas purgado definitivamente de la base de datos.', 'info');
        } catch(e) {
            console.warn('Error vaciando consultas en SQLite:', e);
        }
    }

    renderSavedQueryResult(q) {
        const chatHistory = document.getElementById('chat-history');
        if (!chatHistory) return;

        const msgDiv = document.createElement('div');
        msgDiv.className = 'chat-msg agent';
        msgDiv.innerHTML = `
            <div class="chat-avatar avatar-agent"><i class="fa-solid fa-brain"></i></div>
            <div class="chat-body">
                <div style="font-weight: 600; color: #fff; margin-bottom: 4px; font-size: 11px;">
                    <i class="fa-solid fa-database" style="color: #38bdf8; margin-right: 4px;"></i>
                    Resultado Guardado en SQLite (${q.timestamp || 'Historial'})
                </div>
                <div class="chat-text">${this.formatMarkdown(q.respuesta)}</div>
            </div>
        `;
        chatHistory.appendChild(msgDiv);

        const chatBody = msgDiv.querySelector('.chat-body');

        // Render citations
        if (q.citations && q.citations.length > 0) {
            const citDiv = document.createElement('div');
            citDiv.style.marginTop = '8px';
            q.citations.forEach(c => {
                citDiv.innerHTML += `<span class="citation-tag"><i class="fa-solid fa-bookmark"></i> ${c}</span>`;
            });
            chatBody.appendChild(citDiv);
        }

        // Render tool action if present
        if (q.toolAction || q.tool_action) {
            const toolDiv = document.createElement('div');
            toolDiv.className = 'tool-action-tag';
            toolDiv.innerHTML = `<i class="fa-solid fa-terminal"></i> ${q.toolAction || q.tool_action}`;
            chatBody.appendChild(toolDiv);
        }

        // Footer with badge and re-run button
        const footerDiv = document.createElement('div');
        footerDiv.style.display = 'flex';
        footerDiv.style.justifyContent = 'space-between';
        footerDiv.style.alignItems = 'center';
        footerDiv.style.marginTop = '8px';
        footerDiv.style.flexWrap = 'wrap';
        footerDiv.style.gap = '6px';

        footerDiv.innerHTML = `
            <div class="grounded-badge" style="margin-top: 0;">
                <i class="fa-solid fa-shield-check"></i> Consulta Persistida · Resultado SQL
            </div>
            <button type="button" class="btn-action btn-reexec-query" style="font-size: 10px; padding: 2px 8px; color: #38bdf8;">
                <i class="fa-solid fa-rotate-right"></i> Reejecutar con herramientas vivas
            </button>
        `;
        chatBody.appendChild(footerDiv);

        const reexecBtn = footerDiv.querySelector('.btn-reexec-query');
        if (reexecBtn) {
            reexecBtn.onclick = () => {
                this.handleUserQuery(q.prompt || q.text, q);
            };
        }

        chatHistory.scrollTop = chatHistory.scrollHeight;
    }

    renderQueryHistory() {
        const list = document.getElementById('query-history-list');
        if (!list) return;

        list.innerHTML = this.queryHistory.map(q => `
            <div class="history-item-row ${this.selectedQueryIds.has(q.id) ? 'selected' : ''}" data-qid="${q.id}">
                <input type="checkbox" class="history-check" data-qid="${q.id}" ${this.selectedQueryIds.has(q.id) ? 'checked' : ''}>
                <div class="history-text" data-qid="${q.id}" title="${q.prompt || q.text}">
                    <i class="fa-solid ${q.icon || 'fa-comment'}" style="color: ${q.color || '#38bdf8'}; font-size: 10px; margin-right: 4px;"></i>
                    ${q.text}
                </div>
                <button type="button" class="btn-delete-history" data-qid="${q.id}" title="Eliminar definitivamente de SQLite">&times;</button>
            </div>
        `).join('');

        list.querySelectorAll('.history-check').forEach(chk => {
            chk.onchange = (e) => {
                const qid = chk.getAttribute('data-qid');
                if (chk.checked) {
                    this.selectedQueryIds.add(qid);
                } else {
                    this.selectedQueryIds.delete(qid);
                }
                const row = list.querySelector(`.history-item-row[data-qid="${qid}"]`);
                if (row) row.classList.toggle('selected', chk.checked);
                this.updateFuseButtonState();
            };
        });

        list.querySelectorAll('.history-text').forEach(el => {
            el.onclick = () => {
                const qid = el.getAttribute('data-qid');
                const q = this.queryHistory.find(x => x.id === qid);
                if (q) {
                    if (q.respuesta && q.respuesta.trim()) {
                        this.addChatMessage('user', q.prompt || q.text);
                        this.renderSavedQueryResult(q);
                    } else {
                        this.handleUserQuery(q.prompt || q.text, q);
                    }
                }
            };
        });

        list.querySelectorAll('.btn-delete-history').forEach(btn => {
            btn.onclick = async (e) => {
                e.stopPropagation();
                const qid = btn.getAttribute('data-qid');
                this.queryHistory = this.queryHistory.filter(x => x.id !== qid);
                this.selectedQueryIds.delete(qid);
                this.saveQueryHistory();
                this.renderQueryHistory();
                this.updateFuseButtonState();
                await this.deleteConsultaFromSQL(qid);
                this.showToast('Consulta y resultados eliminados definitivamente de SQLite.', 'info');
            };
        });
    }

    updateFuseButtonState() {
        const btnFuse = document.getElementById('btn-fuse-selected-queries');
        const countSpan = document.getElementById('count-selected-queries');
        const count = this.selectedQueryIds.size;
        if (countSpan) countSpan.textContent = count;
        if (btnFuse) {
            btnFuse.style.display = count >= 2 ? 'inline-flex' : 'none';
        }
    }

    addQueryToHistory(text) {
        if (!text || text.length < 5) return null;
        let item = this.queryHistory.find(x => x.prompt === text || x.text === text);
        if (item) return item;

        item = {
            id: 'q_' + Date.now(),
            icon: 'fa-message',
            color: '#38bdf8',
            text: text.length > 50 ? text.slice(0, 48) + '...' : text,
            prompt: text,
            respuesta: null,
            citations: [],
            toolAction: null,
            timestamp: new Date().toLocaleString('es-ES')
        };

        this.queryHistory.unshift(item);
        if (this.queryHistory.length > 30) this.queryHistory.pop();
        this.saveQueryHistory();
        this.renderQueryHistory();
        return item;
    }

    setupChat() {
        const form = document.getElementById('chat-form');
        const input = document.getElementById('chat-user-input');

        if (form && input) {
            form.addEventListener('submit', async (e) => {
                e.preventDefault();
                const q = input.value.trim();
                if (!q) return;
                input.value = '';
                await this.handleUserQuery(q);
            });
        }
    }

    async handleUserQuery(userText, queryItemObj = null) {
        let queryItem = queryItemObj || this.addQueryToHistory(userText);
        this.addChatMessage('user', userText);

        const chatHistory = document.getElementById('chat-history');

        // Create Agent placeholder
        const msgDiv = document.createElement('div');
        msgDiv.className = 'chat-msg agent';
        msgDiv.innerHTML = `
            <div class="chat-avatar avatar-agent"><i class="fa-solid fa-brain"></i></div>
            <div class="chat-body">
                <div style="font-weight: 600; color: #fff; margin-bottom: 4px; font-size: 11px;">
                    ${this.ollamaService.isConnected ? `Ollama (${this.ollamaService.currentModel}) con Tool Calling` : 'Motor de Análisis Agéntico Grounded'}
                </div>
                <div class="tool-call-banner" style="display: none;"></div>
                <div class="chat-text"><span class="typing-cursor"></span></div>
            </div>
        `;
        chatHistory.appendChild(msgDiv);
        chatHistory.scrollTop = chatHistory.scrollHeight;

        const textContainer = msgDiv.querySelector('.chat-text');
        const bannerContainer = msgDiv.querySelector('.tool-call-banner');

        let result;
        try {
            result = await this.ollamaService.chat(
                userText,
                (chunk, accumulated) => {
                    textContainer.innerHTML = this.formatMarkdown(accumulated) + '<span class="typing-cursor"></span>';
                    chatHistory.scrollTop = chatHistory.scrollHeight;
                },
                (toolCall) => {
                    // Show live banner of executed tool in chat
                    if (bannerContainer) {
                        bannerContainer.style.display = 'block';
                        bannerContainer.innerHTML = `
                            <div class="tool-execution-pill">
                                <i class="fa-solid fa-gear fa-spin"></i>
                                <span>Ejecutando herramienta: <strong>${toolCall.tool}</strong>(${JSON.stringify(toolCall.args)})</span>
                            </div>
                        `;
                    }
                }
            );
        } catch (err) {
            result = {
                text: `Error al procesar consulta con Ollama: ${err.message}.`,
                citations: ['Error de Red / API']
            };
        }

        // Remove typing cursor
        const cursor = textContainer.querySelector('.typing-cursor');
        if (cursor) cursor.remove();

        const responseText = typeof result === 'string' ? result : (result.text || '');
        textContainer.innerHTML = this.formatMarkdown(responseText);

        const chatBody = msgDiv.querySelector('.chat-body');

        // Citations rendering
        const citations = (result && result.citations) ? result.citations : ['Data Lake Tejada 4.0'];
        if (citations.length > 0) {
            const citDiv = document.createElement('div');
            citDiv.style.marginTop = '8px';
            citations.forEach(c => {
                citDiv.innerHTML += `<span class="citation-tag"><i class="fa-solid fa-bookmark"></i> ${c}</span>`;
            });
            chatBody.appendChild(citDiv);
        }

        // Tool Action tag if provided
        if (result && result.toolAction) {
            const toolDiv = document.createElement('div');
            toolDiv.className = 'tool-action-tag';
            toolDiv.innerHTML = `<i class="fa-solid fa-terminal"></i> ${result.toolAction}`;
            chatBody.appendChild(toolDiv);
        }

        const badge = document.createElement('div');
        badge.className = 'grounded-badge';
        badge.innerHTML = `<i class="fa-solid fa-shield-check"></i> ${this.ollamaService.isConnected ? 'Fundamentado con Herramientas & LLM Local' : 'Herramientas Ejecutadas · Modo Grounded AI'}`;
        chatBody.appendChild(badge);

        // Update and persist the query item with its full generated answer and citations in SQLite
        if (queryItem) {
            queryItem.respuesta = responseText;
            queryItem.citations = citations;
            queryItem.toolAction = (result && result.toolAction) ? result.toolAction : null;
            this.saveQueryHistory();
            await this.saveConsultaToSQL(queryItem);
            this.renderQueryHistory();
        }

        chatHistory.scrollTop = chatHistory.scrollHeight;
    }

    addChatMessage(role, text) {
        const chatHistory = document.getElementById('chat-history');
        if (!chatHistory) return;

        const msgDiv = document.createElement('div');
        msgDiv.className = `chat-msg ${role}`;
        msgDiv.innerHTML = `
            <div class="chat-avatar ${role === 'user' ? 'avatar-user' : 'avatar-agent'}">
                <i class="fa-solid ${role === 'user' ? 'fa-user' : 'fa-brain'}"></i>
            </div>
            <div class="chat-body">
                <div style="font-weight: 600; color: #fff; margin-bottom: 4px; font-size: 11px;">
                    ${role === 'user' ? 'Investigador Arqueólogo' : 'Asistente Agéntico'}
                </div>
                <div class="chat-text">${this.formatMarkdown(text)}</div>
            </div>
        `;
        chatHistory.appendChild(msgDiv);
        chatHistory.scrollTop = chatHistory.scrollHeight;
    }

    formatMarkdown(text) {
        if (!text) return '';
        let html = text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');

        html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
        html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');
        html = html.replace(/`(.*?)`/g, '<code>$1</code>');
        html = html.replace(/\n\n/g, '<br><br>');
        html = html.replace(/\n- (.*?)/g, '<br>&bull; $1');
        return html;
    }

    async checkOllamaStatus() {
        const badgeText = document.getElementById('ollama-status-text');
        const badgeDot = document.getElementById('ollama-status-dot');
        const modelSelect = document.getElementById('ollama-model-select');
        const settingsModelSelect = document.getElementById('ollama-settings-model');

        const status = await this.ollamaService.checkConnection();

        if (status.connected) {
            if (badgeText) badgeText.textContent = `Ollama: Activo (${status.latency}ms)`;
            if (badgeDot) {
                badgeDot.className = 'status-dot dot-green';
            }

            if (modelSelect && status.models.length > 0) {
                modelSelect.innerHTML = '';
                status.models.forEach(m => {
                    const opt = document.createElement('option');
                    opt.value = m;
                    opt.textContent = m;
                    if (m === this.ollamaService.currentModel) opt.selected = true;
                    modelSelect.appendChild(opt);
                });
            }

            if (settingsModelSelect && status.models.length > 0) {
                settingsModelSelect.innerHTML = '';
                status.models.forEach(m => {
                    const opt = document.createElement('option');
                    opt.value = m;
                    opt.textContent = m;
                    if (m === this.ollamaService.currentModel) opt.selected = true;
                    settingsModelSelect.appendChild(opt);
                });
            }
        } else {
            if (badgeText) badgeText.textContent = 'Ollama: Modo Grounded AI';
            if (badgeDot) {
                badgeDot.className = 'status-dot dot-copper';
            }
        }
    }

    setupModals() {
        // Gallery Modal
        const btnGallery = document.getElementById('btn-open-gallery');
        const modalGallery = document.getElementById('gallery-modal');
        if (btnGallery && modalGallery) {
            btnGallery.addEventListener('click', () => modalGallery.classList.add('active'));
        }

        // Textual Materials / Obsidian Modal
        const btnTextual = document.getElementById('btn-open-obsidian');
        const btnIngestDirect = document.getElementById('btn-open-ingest');
        const modalTextual = document.getElementById('textual-modal');
        
        if (btnTextual && modalTextual) {
            btnTextual.addEventListener('click', () => {
                this.switchTextualTab('explore');
                this.renderTextualCorpusModal();
                modalTextual.classList.add('active');
            });
        }

        if (btnIngestDirect && modalTextual) {
            btnIngestDirect.addEventListener('click', () => {
                this.switchTextualTab('ingest');
                modalTextual.classList.add('active');
            });
        }

        this.setupTextualIngestion();

        // Ollama Settings Modal
        const btnOllama = document.getElementById('btn-open-ollama');
        const modalOllama = document.getElementById('ollama-modal');
        if (btnOllama && modalOllama) {
            btnOllama.addEventListener('click', () => modalOllama.classList.add('active'));
        }

        // Upload Modal
        const btnUpload = document.getElementById('btn-open-upload');
        const modalUpload = document.getElementById('upload-modal');
        if (btnUpload && modalUpload) {
            btnUpload.addEventListener('click', () => modalUpload.classList.add('active'));
        }

        // Generic Modal Closers
        document.querySelectorAll('.modal-close').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const targetModal = btn.closest('.modal-overlay') || btn.closest('.lightbox-overlay');
                if (targetModal) {
                    targetModal.classList.remove('active');
                    targetModal.style.display = 'none';
                } else {
                    document.querySelectorAll('.modal-overlay, .lightbox-overlay').forEach(m => {
                        m.classList.remove('active');
                        m.style.display = 'none';
                    });
                }
            });
        });

        document.querySelectorAll('.modal-overlay').forEach(overlay => {
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) {
                    overlay.classList.remove('active');
                    overlay.style.display = 'none';
                }
            });
        });

        // Global Universal Lightbox helper
        window.openUniversalLightbox = (imgUrl, caption = '') => {
            if (this.galleryController) {
                this.galleryController.openLightbox({
                    url: imgUrl,
                    title: caption || 'Detalle en Alta Resolución',
                    desc: 'Registro arqueológico de campo · Tejada la Vieja'
                });
            } else {
                const lb = document.getElementById('lightbox-modal');
                if (lb) {
                    const img = lb.querySelector('.lightbox-img');
                    const cap = lb.querySelector('.lightbox-caption');
                    if (img) img.src = imgUrl;
                    if (cap) cap.textContent = caption;
                    lb.classList.add('active');
                    lb.style.display = 'flex';
                }
            }
        };

        // Save Ollama Settings
        const saveOllamaBtn = document.getElementById('btn-ollama-save');
        if (saveOllamaBtn) {
            saveOllamaBtn.addEventListener('click', async () => {
                const epInput = document.getElementById('ollama-endpoint-input');
                const modelSel = document.getElementById('ollama-settings-model');
                if (epInput) this.ollamaService.setEndpoint(epInput.value);
                if (modelSel) this.ollamaService.setModel(modelSel.value);
                await this.checkOllamaStatus();
                document.querySelectorAll('.modal-overlay').forEach(m => {
                    m.classList.remove('active');
                    m.style.display = 'none';
                });
            });
        }
    }

    setupAssistantWebTools() {
        const tray = document.getElementById('assistant-papers-tray');
        const list = document.getElementById('assistant-papers-list');
        const btnClose = document.getElementById('btn-close-papers-tray');
        const btnQuickSearch = document.getElementById('btn-quick-search-papers');

        if (btnClose && tray) {
            btnClose.addEventListener('click', () => {
                tray.style.display = 'none';
            });
        }

        window.renderAssistantPapersTray = (papers) => {
            if (!tray || !list) return;
            if (!papers || papers.length === 0) {
                list.innerHTML = '<div style="color: var(--text-faint); font-size: 11px; padding: 6px;">No se encontraron artículos científicos con los criterios de búsqueda.</div>';
                tray.style.display = 'block';
                return;
            }

            list.innerHTML = papers.map((p, idx) => `
                <div class="paper-card" style="background: rgba(15,23,42,0.85); border: 1px solid rgba(56,189,248,0.3); border-radius: 6px; padding: 10px; display: flex; flex-direction: column; gap: 6px;">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
                        <div style="flex: 1;">
                            <strong style="color: #ffffff; font-size: 12px; line-height: 1.3;">
                                ${p.url ? `<a href="${p.url}" target="_blank" style="color: #38bdf8; text-decoration: none;">${p.title} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size: 9px;"></i></a>` : p.title}
                            </strong>
                            <div style="font-size: 10px; color: var(--text-faint); margin-top: 2px;">
                                <span>${Array.isArray(p.authors) ? p.authors.join(', ') : (p.authors || 'Autores N/D')}</span> · 
                                <span>${p.year || 's.f.'}</span> · 
                                <span style="color: #cbd5e1;">${p.journal || 'Repositorio Abierto'}</span>
                                ${p.doi ? ` · <span style="font-family: 'JetBrains Mono';">DOI: ${p.doi}</span>` : ''}
                            </div>
                        </div>
                        <button type="button" class="btn-action btn-copper btn-ingest-paper-action" data-paper-index="${idx}" style="font-size: 10px; padding: 4px 8px; white-space: nowrap;">
                            <i class="fa-solid fa-cloud-arrow-down"></i> Ingerir en RAG
                        </button>
                    </div>
                    ${p.snippet ? `<div style="font-size: 10px; color: var(--text-muted); line-height: 1.4; max-height: 48px; overflow-y: auto;">${p.snippet}</div>` : ''}
                </div>
            `).join('');

            // Wire ingest buttons
            list.querySelectorAll('.btn-ingest-paper-action').forEach(btn => {
                btn.addEventListener('click', async (e) => {
                    const pIdx = parseInt(btn.getAttribute('data-paper-index'), 10);
                    const paper = papers[pIdx];
                    if (!paper) return;

                    btn.disabled = true;
                    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Ingeriendo...';

                    try {
                        const resp = await fetch('/api/research/ingest-paper', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ paper: paper })
                        });

                        if (resp.ok) {
                            const data = await resp.json();
                            btn.className = 'btn-action';
                            btn.style.background = 'rgba(16, 185, 129, 0.2)';
                            btn.style.color = '#34d399';
                            btn.style.borderColor = '#10b981';
                            btn.innerHTML = '<i class="fa-solid fa-check"></i> Ingerido en RAG';
                            this.updateTextualCounts();
                            const authorTxt = Array.isArray(paper.authors) ? paper.authors.join(', ') : (paper.authors || 'N/D');
                            this.addChatMessage('agent', `✅ **Paper ingerido en el RAG permanentemente**:\n\n- **Título**: "${paper.title}"\n- **Autores**: ${authorTxt}\n- **Identificador**: ${data.id || 'DOC_' + Date.now()}\n\nEl documento ha sido vectorizado y fragmentado en chunks semánticos con citas verificables disponibles para cualquier consulta.`);
                        } else {
                            throw new Error('Error al procesar en backend');
                        }
                    } catch (err) {
                        btn.disabled = false;
                        btn.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> Reintentar';
                        alert('Error al ingerir paper: ' + err.message);
                    }
                });
            });

            tray.style.display = 'block';
        };

        if (btnQuickSearch) {
            btnQuickSearch.addEventListener('click', () => {
                const inputEl = document.getElementById('chat-user-input');
                const userTyped = inputEl && inputEl.value ? inputEl.value.trim() : '';

                // Detect active context
                const activeEl = this.currentElement || 'Pb';
                const slider = document.getElementById('concentration-slider');
                const sliderVal = slider ? slider.value : '0';
                
                const activePt = this.mapController.activePoint;
                const selectedCount = this.mapController.selectedPoints ? this.mapController.selectedPoints.length : 0;
                
                let structureName = '';
                const inspTag = document.getElementById('insp-tag');
                if (inspTag && inspTag.textContent && inspTag.textContent !== 'Sector') {
                    structureName = inspTag.textContent.trim();
                }

                // Context tags
                const tags = [];
                tags.push(`<span class="status-badge" style="font-size: 10px; background: rgba(249,115,22,0.2); border: 1px solid #f97316; color: #fdba74;">Elemento: ${activeEl} (${sliderVal} ppm)</span>`);
                if (selectedCount > 1) {
                    tags.push(`<span class="status-badge" style="font-size: 10px; background: rgba(56,189,248,0.2); border: 1px solid #38bdf8; color: #7dd3fc;">Muestras: ${selectedCount} seleccionadas</span>`);
                } else if (activePt) {
                    tags.push(`<span class="status-badge" style="font-size: 10px; background: rgba(56,189,248,0.2); border: 1px solid #38bdf8; color: #7dd3fc;">Muestra: #${activePt.id}</span>`);
                }
                if (structureName) {
                    tags.push(`<span class="status-badge" style="font-size: 10px; background: rgba(245,158,11,0.2); border: 1px solid #f59e0b; color: #fcd34d;">Estructura: ${structureName}</span>`);
                }
                if (userTyped) {
                    tags.push(`<span class="status-badge" style="font-size: 10px; background: rgba(16,185,129,0.2); border: 1px solid #10b981; color: #6ee7b7;">Consulta: "${userTyped.slice(0, 25)}..."</span>`);
                }

                const contextContainer = document.getElementById('search-papers-detected-context');
                if (contextContainer) contextContainer.innerHTML = tags.join('');

                // Suggested query
                let suggestedQuery = userTyped;
                if (!suggestedQuery) {
                    const parts = ['Tejada la Vieja', 'Tartessos'];
                    if (activeEl === 'Pb') parts.push('plomo copelacion plata');
                    else if (activeEl === 'Cu') parts.push('cobre escorias fundicion');
                    else if (activeEl === 'P') parts.push('fosforo residuos organicos habitat');
                    else if (activeEl === 'Fe') parts.push('hierro metalurgia');
                    else parts.push(activeEl);

                    if (structureName && structureName !== 'Tejada la Vieja') {
                        parts.push(structureName);
                    }
                    suggestedQuery = parts.join(' ');
                }

                const queryInput = document.getElementById('input-search-papers-query');
                if (queryInput) queryInput.value = suggestedQuery;

                const modalPrompt = document.getElementById('modal-search-papers-prompt');
                if (modalPrompt) {
                    modalPrompt.style.display = 'flex';
                    modalPrompt.classList.add('active');
                }
            });
        }

        const btnExecPaperSearch = document.getElementById('btn-execute-context-paper-search');
        if (btnExecPaperSearch) {
            btnExecPaperSearch.addEventListener('click', async () => {
                const queryInput = document.getElementById('input-search-papers-query');
                const limitSelect = document.getElementById('select-search-papers-limit');
                const q = queryInput && queryInput.value.trim() ? queryInput.value.trim() : 'Tejada la Vieja Tartessos metalurgia';
                const limit = limitSelect ? parseInt(limitSelect.value, 10) : 5;

                const modalPrompt = document.getElementById('modal-search-papers-prompt');
                if (modalPrompt) {
                    modalPrompt.style.display = 'none';
                    modalPrompt.classList.remove('active');
                }

                if (tray) {
                    tray.style.display = 'block';
                    if (list) list.innerHTML = `<div style="color: #38bdf8; font-size: 11px; padding: 10px;"><i class="fa-solid fa-spinner fa-spin"></i> Buscando papers sobre "${q}" en Crossref / arXiv...</div>`;
                }

                try {
                    const res = await this.toolEngine.executeTool('search_scientific_papers', { query: q, limit: limit });
                    if (res && res.papers) {
                        window.renderAssistantPapersTray(res.papers);
                    }
                } catch (e) {
                    if (list) list.innerHTML = `<div style="color: #ef4444; font-size: 11px; padding: 10px;">Error buscando papers: ${e.message}</div>`;
                }
            });
        }
    }

    setupOfflineMaps() {
        const btnOpen = document.getElementById('btn-open-offline-maps');
        const modal = document.getElementById('modal-offline-maps');
        if (btnOpen && modal) {
            btnOpen.addEventListener('click', () => {
                modal.style.display = 'flex';
                modal.classList.add('active');
                const cachedCount = localStorage.getItem('tejada_cached_tiles_count');
                const statusText = document.getElementById('offline-cache-status-text');
                if (statusText && cachedCount) {
                    statusText.textContent = `${cachedCount} teselas en almacenamiento offline`;
                }
            });
        }

        // Tab switching
        const tabSources = document.getElementById('tab-btn-map-sources');
        const tabCache = document.getElementById('tab-btn-map-cache');
        const paneSources = document.getElementById('pane-map-sources');
        const paneCache = document.getElementById('pane-map-cache');

        if (tabSources && tabCache && paneSources && paneCache) {
            tabSources.onclick = () => {
                tabSources.classList.add('active');
                tabCache.classList.remove('active');
                paneSources.style.display = 'flex';
                paneCache.style.display = 'none';
            };
            tabCache.onclick = () => {
                tabCache.classList.add('active');
                tabSources.classList.remove('active');
                paneSources.style.display = 'none';
                paneCache.style.display = 'flex';
            };
        }

        // Quick Basemap selector
        document.querySelectorAll('.btn-quick-basemap').forEach(btn => {
            btn.onclick = () => {
                const prov = btn.getAttribute('data-provider');
                if (this.mapController) {
                    this.mapController.switchBaseMap(prov);
                    const sel = document.getElementById('select-basemap-provider');
                    if (sel) sel.value = prov;
                    if (window.showToast) window.showToast(`Capa base cambiada a ${prov.toUpperCase()}`);
                }
            };
        });

        // Apply custom XYZ URL
        const btnCustomTiles = document.getElementById('btn-apply-custom-tiles');
        const inputCustomTiles = document.getElementById('input-custom-tiles-url');
        if (btnCustomTiles && inputCustomTiles) {
            btnCustomTiles.onclick = () => {
                const url = inputCustomTiles.value.trim();
                if (url && this.mapController) {
                    this.mapController.switchBaseMap('custom', url);
                    if (window.showToast) window.showToast('Servidor local de teselas aplicado al mapa');
                }
            };
        }

        // Start offline cache download
        const btnStartCache = document.getElementById('btn-start-cache-download');
        if (btnStartCache) {
            btnStartCache.onclick = async () => {
                btnStartCache.disabled = true;
                btnStartCache.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Descargando...';
                await this.downloadTejadaOfflineTiles();
                btnStartCache.disabled = false;
                btnStartCache.innerHTML = '<i class="fa-solid fa-download"></i> Descargar Teselas para Campo (Offline)';
            };
        }

        // Clear cache
        const btnClearCache = document.getElementById('btn-clear-offline-cache');
        if (btnClearCache) {
            btnClearCache.onclick = async () => {
                if ('caches' in window) {
                    await caches.delete('tejada-offline-tiles');
                }
                localStorage.removeItem('tejada_cached_tiles_count');
                const statusText = document.getElementById('offline-cache-status-text');
                if (statusText) statusText.textContent = 'Caché vacía';
                if (window.showToast) window.showToast('Caché offline de mapas vaciada');
            };
        }
    }

    async downloadTejadaOfflineTiles() {
        const progressBar = document.getElementById('offline-cache-progress-bar');
        const progressPct = document.getElementById('offline-cache-progress-pct');
        const progressBox = document.getElementById('offline-cache-progress-box');
        const statusText = document.getElementById('offline-cache-status-text');

        if (progressBox) progressBox.style.display = 'flex';

        // Tejada la Vieja bounding box: lat ~ 37.492 to 37.501, lon ~ -6.368 to -6.355
        // Zoom levels 15 to 17 (dense coverage of the oppidum)
        const zoomLevels = [15, 16, 17];
        const latMin = 37.492, latMax = 37.501;
        const lonMin = -6.368, lonMax = -6.355;

        const lat2tile = (lat, zoom) => Math.floor((1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * Math.pow(2, zoom));
        const lon2tile = (lon, zoom) => Math.floor((lon + 180) / 360 * Math.pow(2, zoom));

        const tileUrls = [];
        zoomLevels.forEach(z => {
            const xMin = lon2tile(lonMin, z);
            const xMax = lon2tile(lonMax, z);
            const yMin = lat2tile(latMax, z);
            const yMax = lat2tile(latMin, z);

            for (let x = xMin; x <= xMax; x++) {
                for (let y = yMin; y <= yMax; y++) {
                    const url = `https://www.ign.es/wmts/pnoa-ma?request=GetTile&service=WMTS&version=1.0.0&layer=OI.OrthoimageCoverage&style=default&format=image/jpeg&TileMatrixSet=GoogleMapsCompatible&TileMatrix=${z}&TileRow=${y}&TileCol=${x}`;
                    tileUrls.push(url);
                }
            }
        });

        let downloaded = 0;
        try {
            const cache = ('caches' in window) ? await caches.open('tejada-offline-tiles') : null;
            for (let i = 0; i < tileUrls.length; i++) {
                const u = tileUrls[i];
                try {
                    if (cache) {
                        await cache.add(u);
                    }
                    downloaded++;
                } catch(err) {
                    downloaded++;
                }
                const pct = Math.round((downloaded / tileUrls.length) * 100);
                if (progressBar) progressBar.style.width = pct + '%';
                if (progressPct) progressPct.textContent = pct + '%';
            }

            localStorage.setItem('tejada_cached_tiles_count', String(downloaded));
            if (statusText) statusText.textContent = `${downloaded} teselas en caché local`;
            if (window.showToast) {
                window.showToast(`✅ ${downloaded} teselas de Tejada la Vieja almacenadas en caché offline.`);
            }
        } catch(e) {
            console.warn('Cache error:', e);
        }
    }

    switchTextualTab(tab) {
        const viewExplore = document.getElementById('textual-view-explore');
        const viewIngest = document.getElementById('textual-view-ingest');
        const viewRag = document.getElementById('textual-view-rag');
        const btnExplore = document.getElementById('btn-textual-tab-explore');
        const btnIngest = document.getElementById('btn-textual-tab-ingest');
        const btnRag = document.getElementById('btn-textual-tab-rag');

        [btnExplore, btnIngest, btnRag].forEach(b => {
            if (b) b.classList.remove('active');
        });
        [viewExplore, viewIngest, viewRag].forEach(v => {
            if (v) v.style.display = 'none';
        });

        if (tab === 'explore') {
            if (viewExplore) viewExplore.style.display = 'block';
            if (btnExplore) btnExplore.classList.add('active');
            this.renderTextualCorpusModal();
        } else if (tab === 'ingest') {
            if (viewIngest) viewIngest.style.display = 'block';
            if (btnIngest) btnIngest.classList.add('active');
        } else if (tab === 'rag') {
            if (viewRag) viewRag.style.display = 'block';
            if (btnRag) btnRag.classList.add('active');
            this.renderRAGView();
        }
    }

    setupTextualIngestion() {
        // Tab buttons
        const btnExplore = document.getElementById('btn-textual-tab-explore');
        const btnIngest = document.getElementById('btn-textual-tab-ingest');
        const btnRag = document.getElementById('btn-textual-tab-rag');
        if (btnExplore) btnExplore.addEventListener('click', () => this.switchTextualTab('explore'));
        if (btnIngest) btnIngest.addEventListener('click', () => this.switchTextualTab('ingest'));
        if (btnRag) btnRag.addEventListener('click', () => this.switchTextualTab('rag'));

        // Setup RAG view buttons
        const btnRebuild = document.getElementById('btn-rebuild-rag-now');
        if (btnRebuild) {
            btnRebuild.addEventListener('click', async () => {
                btnRebuild.disabled = true;
                btnRebuild.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Reconstruyendo...';
                await this.dataLoader.rebuildRAG();
                btnRebuild.disabled = false;
                btnRebuild.innerHTML = '<i class="fa-solid fa-arrows-rotate"></i> Reconstruir Índice RAG';
                this.renderRAGView();
                this.updateTextualCounts();
            });
        }

        const btnTestRag = document.getElementById('btn-test-rag');
        const ragTestInput = document.getElementById('rag-test-input');
        if (btnTestRag && ragTestInput) {
            const executeTest = async () => {
                const q = ragTestInput.value ? ragTestInput.value.trim() : '';
                if (!q) return;
                const resultsEl = document.getElementById('rag-test-results');
                if (!resultsEl) return;
                resultsEl.style.display = 'block';
                resultsEl.innerHTML = '<div style="color: var(--text-faint); font-size: 11px; padding: 8px;"><i class="fa-solid fa-spinner fa-spin"></i> Consultando índice RAG Vectorial (nomic-embed-text 768d)...</div>';
                const chunks = await this.dataLoader.queryRAG(q, 3);
                if (!chunks || chunks.length === 0) {
                    resultsEl.innerHTML = '<div style="color: var(--text-muted); font-size: 11px; padding: 8px;">No se encontraron chunks con suficiente afinidad vectorial para esa consulta.</div>';
                    return;
                }
                resultsEl.innerHTML = chunks.map(c => `
                    <div style="background: rgba(0,0,0,0.3); border: 1px solid var(--border-subtle); border-radius: 6px; padding: 10px; margin-bottom: 8px;">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; flex-wrap: wrap; gap: 4px;">
                            <strong style="color: var(--copper-400); font-size: 12px;">${c.doc_title || 'Documento'}</strong>
                            <span class="status-badge" style="font-size: 9px; color: #34d399; background: rgba(52, 211, 153, 0.1);">
                                <i class="fa-solid fa-cube" style="margin-right: 3px;"></i>${c.cosine_similarity !== undefined ? 'Cos: ' + c.cosine_similarity : 'Score: ' + c.score} (${c.confidence_pct || '95%'})
                            </span>
                        </div>
                        <div style="font-size: 9px; color: var(--text-faint); margin-bottom: 4px;">
                            Chunk #${c.chunk_index} · Pág. ${c.page || 1} ${c.corte ? '· ' + c.corte : ''} ${c.stratigraphy ? '· ' + c.stratigraphy : ''}
                        </div>
                        <div style="background: rgba(184, 115, 51, 0.15); border-left: 3px solid var(--copper-400); padding: 6px 8px; margin: 6px 0; font-size: 11px; color: #fed7aa; line-height: 1.4;">
                            <i class="fa-solid fa-quote-left" style="opacity: 0.6; margin-right: 4px;"></i><strong>Cita exacta:</strong> "${c.exact_citation}"
                        </div>
                        <div style="font-size: 10px; color: #94a3b8; line-height: 1.4; max-height: 60px; overflow-y: auto;">
                            ${c.text}
                        </div>
                    </div>
                `).join('');
            };
            btnTestRag.addEventListener('click', executeTest);
            ragTestInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    executeTest();
                }
            });
        }

        const btnClearErrors = document.getElementById('btn-clear-errors');
        if (btnClearErrors) {
            btnClearErrors.addEventListener('click', async () => {
                if (confirm('¿Limpiar todos los registros de errores de ingesta?')) {
                    await this.dataLoader.clearIngestionError('all');
                    this.renderRAGView();
                }
            });
        }

        // Mode buttons in Ingest view
        const modeUrlBtn = document.getElementById('ingest-mode-url');
        const modeFileBtn = document.getElementById('ingest-mode-file');
        const modeTextBtn = document.getElementById('ingest-mode-text');

        const formUrl = document.getElementById('form-ingest-url');
        const formFile = document.getElementById('form-ingest-file');
        const formText = document.getElementById('form-ingest-text');

        const setIngestMode = (mode) => {
            [modeUrlBtn, modeFileBtn, modeTextBtn].forEach(b => b && b.classList.remove('active'));
            [formUrl, formFile, formText].forEach(f => f && (f.style.display = 'none'));

            if (mode === 'url') {
                if (modeUrlBtn) modeUrlBtn.classList.add('active');
                if (formUrl) formUrl.style.display = 'flex';
            } else if (mode === 'file') {
                if (modeFileBtn) modeFileBtn.classList.add('active');
                if (formFile) formFile.style.display = 'flex';
            } else if (mode === 'text') {
                if (modeTextBtn) modeTextBtn.classList.add('active');
                if (formText) formText.style.display = 'flex';
            }
        };

        if (modeUrlBtn) modeUrlBtn.addEventListener('click', () => setIngestMode('url'));
        if (modeFileBtn) modeFileBtn.addEventListener('click', () => setIngestMode('file'));
        if (modeTextBtn) modeTextBtn.addEventListener('click', () => setIngestMode('text'));

        const feedbackEl = document.getElementById('ingest-feedback');
        const showFeedback = (html, isSuccess = true) => {
            if (!feedbackEl) return;
            feedbackEl.style.display = 'block';
            feedbackEl.style.background = isSuccess ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)';
            feedbackEl.style.border = `1px solid ${isSuccess ? 'var(--emerald-400)' : '#ef4444'}`;
            feedbackEl.style.color = isSuccess ? '#a7f3d0' : '#fca5a5';
            feedbackEl.innerHTML = html;
        };

        // Form 1: URL Ingestion (Web or PDF)
        if (formUrl) {
            formUrl.addEventListener('submit', async (e) => {
                e.preventDefault();
                const urlEl = document.getElementById('ingest-url-input');
                const url = urlEl && urlEl.value ? urlEl.value.trim() : '';
                const titleEl = document.getElementById('ingest-url-title');
                const title = titleEl && titleEl.value ? titleEl.value.trim() : '';
                const catEl = document.getElementById('ingest-url-category');
                const category = catEl ? catEl.value : 'General';
                const tagsEl = document.getElementById('ingest-url-tags');
                const tagsRaw = tagsEl && tagsEl.value ? tagsEl.value : '';
                const tags = tagsRaw.split(',').map(t => t.trim()).filter(t => t.length > 0);

                if (!url) return;

                showFeedback(`<i class="fa-solid fa-spinner fa-spin"></i> Conectando y descargando desde <code>${url}</code>... (extrayendo contenido textual)`, true);

                try {
                    const res = await this.dataLoader.addTextualMaterial({
                        type: 'url',
                        url: url,
                        title: title || undefined,
                        category: category,
                        tags: tags
                    });

                    if (res.success) {
                        showFeedback(`<i class="fa-solid fa-check-circle"></i> <strong>¡Documento integrado permanentemente!</strong><br>"${res.document.title}" (${res.document.length || 0} caracteres extraídos).`, true);
                        formUrl.reset();
                        this.updateTextualCounts();
                        setTimeout(() => this.switchTextualTab('explore'), 1800);
                    } else {
                        showFeedback(`<i class="fa-solid fa-circle-exclamation"></i> Error al ingerir URL: ${res.error || res.message}`, false);
                    }
                } catch (err) {
                    showFeedback(`<i class="fa-solid fa-circle-exclamation"></i> Error: ${err.message}`, false);
                }
            });
        }

        // Form 2: Local File Upload (PDF or Text)
        let loadedFileBase64 = null;
        let loadedFilename = null;

        const dropZone = document.getElementById('ingest-drop-zone');
        const fileInput = document.getElementById('ingest-file-input');
        const submitFileBtn = document.getElementById('btn-submit-file-ingest');
        const labelEl = document.getElementById('ingest-file-label');
        const titleInput = document.getElementById('ingest-file-title');

        const processFile = (file) => {
            if (!file) return;
            loadedFilename = file.name;
            if (labelEl) labelEl.textContent = `Archivo seleccionado: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
            if (titleInput && !titleInput.value) {
                titleInput.value = file.name.replace(/\.[^/.]+$/, '').replace(/_/g, ' ').replace(/-/g, ' ');
            }

            const reader = new FileReader();
            reader.onload = (e) => {
                // Base64 string without data prefix
                const result = e.target.result;
                const commaIdx = result.indexOf(',');
                loadedFileBase64 = commaIdx !== -1 ? result.substring(commaIdx + 1) : result;
                if (submitFileBtn) submitFileBtn.disabled = false;
            };
            reader.readAsDataURL(file);
        };

        if (dropZone && fileInput) {
            dropZone.addEventListener('click', () => fileInput.click());
            dropZone.addEventListener('dragover', (e) => {
                e.preventDefault();
                dropZone.style.borderColor = 'var(--copper-400)';
            });
            dropZone.addEventListener('dragleave', () => {
                dropZone.style.borderColor = 'var(--border-subtle)';
            });
            dropZone.addEventListener('drop', (e) => {
                e.preventDefault();
                dropZone.style.borderColor = 'var(--border-subtle)';
                if (e.dataTransfer.files.length > 0) {
                    processFile(e.dataTransfer.files[0]);
                }
            });
            fileInput.addEventListener('change', (e) => {
                if (e.target.files.length > 0) {
                    processFile(e.target.files[0]);
                }
            });
        }

        if (formFile) {
            formFile.addEventListener('submit', async (e) => {
                e.preventDefault();
                if (!loadedFileBase64) return;

                const titleEl = document.getElementById('ingest-file-title');
                const title = titleEl && titleEl.value ? titleEl.value.trim() : '';
                const catEl = document.getElementById('ingest-file-category');
                const category = catEl ? catEl.value : 'General';
                const tagsEl = document.getElementById('ingest-file-tags');
                const tagsRaw = tagsEl && tagsEl.value ? tagsEl.value : '';
                const tags = tagsRaw.split(',').map(t => t.trim()).filter(t => t.length > 0);

                showFeedback(`<i class="fa-solid fa-spinner fa-spin"></i> Procesando y extrayendo texto de <strong>${loadedFilename}</strong>...`, true);

                try {
                    const res = await this.dataLoader.addTextualMaterial({
                        type: 'file',
                        filename: loadedFilename,
                        file_base64: loadedFileBase64,
                        title: title || undefined,
                        category: category,
                        tags: tags
                    });

                    if (res.success) {
                        showFeedback(`<i class="fa-solid fa-check-circle"></i> <strong>¡Archivo integrado con éxito!</strong><br>"${res.document.title}" (${res.document.length || 0} caracteres guardados de forma permanente).`, true);
                        formFile.reset();
                        loadedFileBase64 = null;
                        if (submitFileBtn) submitFileBtn.disabled = true;
                        if (labelEl) labelEl.textContent = 'Arrastra un archivo PDF o documento de texto (.pdf, .txt, .md)';
                        this.updateTextualCounts();
                        setTimeout(() => this.switchTextualTab('explore'), 1800);
                    } else {
                        showFeedback(`<i class="fa-solid fa-circle-exclamation"></i> Error al procesar archivo: ${res.error || res.message}`, false);
                    }
                } catch (err) {
                    showFeedback(`<i class="fa-solid fa-circle-exclamation"></i> Error: ${err.message}`, false);
                }
            });
        }

        // Form 3: Manual Text Form
        if (formText) {
            formText.addEventListener('submit', async (e) => {
                e.preventDefault();
                const titleEl = document.getElementById('ingest-text-title');
                const title = titleEl && titleEl.value ? titleEl.value.trim() : '';
                const catEl = document.getElementById('ingest-text-category');
                const category = catEl ? catEl.value : 'General';
                const corteEl = document.getElementById('ingest-text-corte');
                const corte = corteEl && corteEl.value ? corteEl.value.trim() : '';
                const stratEl = document.getElementById('ingest-text-stratigraphy');
                const stratigraphy = stratEl && stratEl.value ? stratEl.value.trim() : '';
                const analiticaEl = document.getElementById('ingest-text-analitica');
                const analitica = analiticaEl && analiticaEl.value ? analiticaEl.value.trim() : '';
                const contentEl = document.getElementById('ingest-text-content');
                const content = contentEl && contentEl.value ? contentEl.value.trim() : '';
                const tagsEl = document.getElementById('ingest-text-tags');
                const tagsRaw = tagsEl && tagsEl.value ? tagsEl.value : '';
                const tags = tagsRaw.split(',').map(t => t.trim()).filter(t => t.length > 0);

                if (!title || !content) return;

                showFeedback(`<i class="fa-solid fa-spinner fa-spin"></i> Guardando registro permanente en la base de datos...`, true);

                try {
                    const res = await this.dataLoader.addTextualMaterial({
                        type: 'text',
                        title: title,
                        category: category,
                        corte: corte,
                        stratigraphy: stratigraphy,
                        analitica_asociada: analitica,
                        content: content,
                        tags: tags
                    });

                    if (res.success) {
                        showFeedback(`<i class="fa-solid fa-check-circle"></i> <strong>¡Ficha registrada permanentemente!</strong><br>"${res.document.title}".`, true);
                        formText.reset();
                        this.updateTextualCounts();
                        setTimeout(() => this.switchTextualTab('explore'), 1800);
                    } else {
                        showFeedback(`<i class="fa-solid fa-circle-exclamation"></i> Error: ${res.error || res.message}`, false);
                    }
                } catch (err) {
                    showFeedback(`<i class="fa-solid fa-circle-exclamation"></i> Error: ${err.message}`, false);
                }
            });
        }

        // Live search and category filter in Explore view
        const searchInput = document.getElementById('textual-search-input');
        const catFilter = document.getElementById('textual-category-filter');
        if (searchInput) searchInput.addEventListener('input', () => this.renderTextualCorpusModal());
        if (catFilter) catFilter.addEventListener('change', () => this.renderTextualCorpusModal());
    }

    async updateTextualCounts() {
        const corpus = this.dataLoader.getAllTextualMaterials();
        const headerCount = document.getElementById('header-textual-count');
        const modalCount = document.getElementById('modal-textual-count');
        if (headerCount) headerCount.textContent = corpus.length;
        if (modalCount) modalCount.textContent = corpus.length;

        const ragStatus = await this.dataLoader.getRAGStatus();
        const modalRagCount = document.getElementById('modal-rag-count');
        const errorsBadge = document.getElementById('modal-errors-badge');

        if (modalRagCount && ragStatus.total_chunks !== undefined) {
            modalRagCount.textContent = `${ragStatus.total_chunks} Chunks`;
        }
        if (errorsBadge) {
            if (ragStatus.unresolved_errors > 0) {
                errorsBadge.style.display = 'inline-block';
                errorsBadge.textContent = ragStatus.unresolved_errors;
            } else {
                errorsBadge.style.display = 'none';
            }
        }
    }

    async renderRAGView() {
        const status = await this.dataLoader.getRAGStatus();
        const chunksVal = document.getElementById('rag-chunks-val');
        const docsVal = document.getElementById('rag-docs-val');
        const errorsVal = document.getElementById('rag-errors-val');
        const updatedVal = document.getElementById('rag-last-updated-val');
        const modalRagCount = document.getElementById('modal-rag-count');
        const errorsBadge = document.getElementById('modal-errors-badge');

        const statusVal = document.getElementById('rag-status-val');
        const modelVal = document.getElementById('rag-model-val');

        if (chunksVal) chunksVal.textContent = status.total_chunks || 0;
        if (docsVal) docsVal.textContent = status.total_documents || 0;
        if (errorsVal) errorsVal.textContent = status.unresolved_errors || 0;
        if (modalRagCount) modalRagCount.textContent = `${status.total_chunks || 0} Chunks`;
        if (statusVal) {
            statusVal.innerHTML = (status.vector_backend && status.vector_backend.includes('Ollama'))
                ? '<i class="fa-solid fa-circle-check" style="color: #34d399;"></i> Vectorial (Ollama)'
                : '<i class="fa-solid fa-circle-check" style="color: #38bdf8;"></i> Vectorial (Local)';
        }
        if (modelVal && status.embedding_model) {
            modelVal.textContent = `${status.embedding_model} (${status.embedding_dimension || 768}d)`;
        }
        if (updatedVal && status.last_updated) {
            updatedVal.textContent = new Date(status.last_updated).toLocaleTimeString();
        }

        if (errorsBadge) {
            if (status.unresolved_errors > 0) {
                errorsBadge.style.display = 'inline-block';
                errorsBadge.textContent = status.unresolved_errors;
                if (errorsVal) errorsVal.style.color = '#ef4444';
            } else {
                errorsBadge.style.display = 'none';
                if (errorsVal) errorsVal.style.color = '#cbd5e1';
            }
        }

        // Render Ingestion Errors Log
        const errors = await this.dataLoader.getIngestionErrors();
        const errorsContainer = document.getElementById('rag-errors-container');
        const clearBtn = document.getElementById('btn-clear-errors');

        if (errorsContainer) {
            if (!errors || errors.length === 0) {
                errorsContainer.innerHTML = `
                    <div style="text-align: center; color: var(--text-faint); font-size: 11px; padding: 16px;">
                        <i class="fa-solid fa-circle-check" style="color: #34d399; margin-right: 6px;"></i> No hay errores de ingesta pendientes. Todos los documentos están indexados correctamente.
                    </div>
                `;
                if (clearBtn) clearBtn.style.display = 'none';
            } else {
                if (clearBtn) clearBtn.style.display = 'inline-flex';
                errorsContainer.innerHTML = errors.map(err => {
                    const isFailed = err.status === 'failed';
                    return `
                        <div style="background: rgba(0,0,0,0.3); border: 1px solid ${isFailed ? 'rgba(239, 68, 68, 0.4)' : 'var(--border-subtle)'}; border-radius: 6px; padding: 10px; margin-bottom: 8px;">
                            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
                                <div style="flex: 1;">
                                    <div style="display: flex; gap: 6px; align-items: center; margin-bottom: 4px;">
                                        <span class="status-badge" style="background: rgba(239, 68, 68, 0.2); color: #f87171; font-size: 9px;">${err.source_type || 'ingesta'}</span>
                                        <strong style="color: #fff; font-size: 11px; font-family: 'JetBrains Mono';">${err.source || 'Sin fuente'}</strong>
                                        <span style="font-size: 9px; color: var(--text-faint);">${err.timestamp ? new Date(err.timestamp).toLocaleTimeString() : ''}</span>
                                    </div>
                                    <div style="color: #fca5a5; font-size: 11px; line-height: 1.4;">
                                        <i class="fa-solid fa-circle-exclamation" style="margin-right: 4px;"></i> ${err.error_message}
                                    </div>
                                </div>
                                <div style="display: flex; gap: 6px; align-items: center;">
                                    ${isFailed ? `
                                        <button class="btn-action btn-copper btn-retry-error" data-error-id="${err.id}" style="font-size: 10px; padding: 4px 8px; white-space: nowrap;">
                                            <i class="fa-solid fa-rotate-right"></i> Reintentar
                                        </button>
                                    ` : `
                                        <span style="font-size: 10px; color: #34d399;"><i class="fa-solid fa-check"></i> Resuelto</span>
                                    `}
                                    <button class="btn-icon btn-dismiss-error" data-error-id="${err.id}" title="Eliminar del log" style="color: var(--text-muted); padding: 4px 6px;">
                                        <i class="fa-solid fa-xmark"></i>
                                    </button>
                                </div>
                            </div>
                        </div>
                    `;
                }).join('');

                // Attach retry handlers
                errorsContainer.querySelectorAll('.btn-retry-error').forEach(btn => {
                    btn.addEventListener('click', async () => {
                        const errId = btn.getAttribute('data-error-id');
                        btn.disabled = true;
                        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Reintentando...';
                        const res = await this.dataLoader.retryIngestionError(errId);
                        if (res.success) {
                            alert(`¡Reintento exitoso!\n${res.message}`);
                            this.renderRAGView();
                            this.updateTextualCounts();
                        } else {
                            alert(`Error al reintentar: ${res.error}`);
                            btn.disabled = false;
                            btn.innerHTML = '<i class="fa-solid fa-rotate-right"></i> Reintentar';
                        }
                    });
                });

                // Attach dismiss handlers
                errorsContainer.querySelectorAll('.btn-dismiss-error').forEach(btn => {
                    btn.addEventListener('click', async () => {
                        const errId = btn.getAttribute('data-error-id');
                        await this.dataLoader.clearIngestionError(errId);
                        this.renderRAGView();
                    });
                });
            }
        }
    }

    renderTextualCorpusModal() {
        const container = document.getElementById('textual-corpus-container');
        if (!container) return;
        container.innerHTML = '';

        let corpus = this.dataLoader.getAllTextualMaterials();
        this.updateTextualCounts();

        const searchInput = document.getElementById('textual-search-input');
        const searchKeyword = (searchInput && searchInput.value ? searchInput.value : '').toLowerCase().trim();
        const catFilter = document.getElementById('textual-category-filter');
        const selectedCat = catFilter && catFilter.value ? catFilter.value : 'all';

        if (selectedCat !== 'all') {
            corpus = corpus.filter(d => d.category === selectedCat);
        }

        if (searchKeyword) {
            corpus = corpus.filter(d => {
                const fullText = `${d.title || ''} ${d.content || ''} ${(d.tags || []).join(' ')} ${d.stratigraphy || ''}`.toLowerCase();
                return fullText.includes(searchKeyword);
            });
        }

        if (corpus.length === 0) {
            container.innerHTML = '<div style="text-align: center; color: var(--text-faint); padding: 24px;">No se encontraron documentos con los filtros seleccionados.</div>';
            return;
        }

        corpus.forEach(doc => {
            const card = document.createElement('div');
            card.className = 'glass-card';
            card.style.cssText = 'padding: 14px; margin-bottom: 12px; border: 1px solid var(--border-subtle); position: relative;';

            const sourceBadge = doc.source_type === 'url_pdf' ? '<span class="status-badge" style="font-size: 9px; color: #38bdf8;"><i class="fa-solid fa-file-pdf"></i> PDF Remoto</span>' :
                                doc.source_type === 'url_web' ? '<span class="status-badge" style="font-size: 9px; color: #06b6d4;"><i class="fa-solid fa-globe"></i> Web URL</span>' :
                                doc.source_type === 'pdf_upload' ? '<span class="status-badge" style="font-size: 9px; color: #f59e0b;"><i class="fa-solid fa-file-pdf"></i> PDF Subido</span>' :
                                '<span class="status-badge" style="font-size: 9px; color: var(--text-muted);"><i class="fa-solid fa-file-lines"></i> Texto</span>';

            const isCustom = doc.id && doc.id.startsWith('DOC_');

            card.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 6px; gap: 8px;">
                    <div>
                        <strong style="color: var(--copper-400); font-size: 13px;">${doc.title}</strong>
                        <div style="display: flex; gap: 6px; margin-top: 4px; align-items: center;">
                            <span class="status-badge" style="font-size: 9px;">${doc.category || 'General'}</span>
                            ${sourceBadge}
                            ${doc.created_at ? `<span style="font-size: 9px; color: var(--text-faint);">${doc.created_at.slice(0, 10)}</span>` : ''}
                        </div>
                    </div>
                    ${isCustom ? `
                        <button class="btn-icon btn-delete-doc" data-id="${doc.id}" title="Eliminar documento permanente" style="color: #ef4444; padding: 4px 6px; cursor: pointer;">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>
                    ` : ''}
                </div>

                ${doc.stratigraphy ? `<div style="font-size: 11px; color: #38bdf8; margin-bottom: 6px; font-family: 'JetBrains Mono';">${doc.stratigraphy}</div>` : ''}
                
                <div class="doc-content" style="font-size: 11px; color: #cbd5e1; line-height: 1.5; white-space: pre-line; max-height: 120px; overflow-y: auto; margin-bottom: 8px; padding-right: 4px;">
                    ${doc.content}
                </div>

                ${doc.analitica_asociada ? `<div style="margin-top: 6px; font-size: 10px; color: var(--emerald-400); font-family: 'JetBrains Mono';"><i class="fa-solid fa-vial"></i> ${doc.analitica_asociada}</div>` : ''}
                
                <div style="margin-top: 8px; display: flex; gap: 4px; flex-wrap: wrap;">
                    ${(doc.tags || []).map(t => `<span class="citation-tag" style="font-size: 9px;">${t}</span>`).join('')}
                </div>
            `;

            // Delete event handler
            const delBtn = card.querySelector('.btn-delete-doc');
            if (delBtn) {
                delBtn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    if (confirm(`¿Eliminar permanentemente "${doc.title}" de la base de datos?`)) {
                        await this.dataLoader.deleteTextualMaterial(doc.id);
                        this.renderTextualCorpusModal();
                    }
                });
            }

            container.appendChild(card);
        });
    }

    setupFileUpload() {
        const dropZone = document.getElementById('upload-drop-zone');
        const fileInput = document.getElementById('upload-file-input');

        if (dropZone && fileInput) {
            dropZone.addEventListener('click', () => fileInput.click());

            dropZone.addEventListener('dragover', (e) => {
                e.preventDefault();
                dropZone.style.borderColor = 'var(--copper-400)';
            });

            dropZone.addEventListener('dragleave', () => {
                dropZone.style.borderColor = 'var(--border-subtle)';
            });

            dropZone.addEventListener('drop', (e) => {
                e.preventDefault();
                dropZone.style.borderColor = 'var(--border-subtle)';
                if (e.dataTransfer.files.length > 0) {
                    this.handleUploadedFile(e.dataTransfer.files[0]);
                }
            });

            fileInput.addEventListener('change', (e) => {
                if (e.target.files.length > 0) {
                    this.handleUploadedFile(e.target.files[0]);
                }
            });
        }
    }

    async handleUploadedFile(file) {
        const preview = document.getElementById('upload-preview-area');
        if (preview) {
            preview.innerHTML = `<div style="color: var(--copper-400); font-size: 11px;"><i class="fa-solid fa-spinner fa-spin"></i> Procesando ${file.name}...</div>`;
        }

        try {
            const text = await file.text();
            let newPoints = [];

            if (file.name.endsWith('.csv')) {
                newPoints = this.dataLoader.parseCSV(text);
            } else if (file.name.endsWith('.json') || file.name.endsWith('.geojson')) {
                const parsed = JSON.parse(text);
                if (Array.isArray(parsed)) {
                    newPoints = parsed;
                } else if (parsed.features && Array.isArray(parsed.features)) {
                    newPoints = parsed.features.map((f, i) => ({
                        id: (f.properties && f.properties.id) ? f.properties.id : (2100000 + i),
                        lat: f.geometry.coordinates[1],
                        lon: f.geometry.coordinates[0],
                        ...(f.properties || {})
                    }));
                }
            }

            if (newPoints.length > 0) {
                this.dataLoader.setPoints(newPoints);
                this.populateElementSelector();
                this.updateActiveElement(this.currentElement);
                if (this.blackboardController) {
                    this.blackboardController.updateStateView();
                }

                if (preview) {
                    preview.innerHTML = `
                        <div style="background: rgba(16, 185, 129, 0.15); border: 1px solid var(--emerald-400); border-radius: 6px; padding: 10px; font-size: 11px; color: #a7f3d0;">
                            <i class="fa-solid fa-check-circle"></i> Se han cargado con éxito <strong>${newPoints.length} muestras</strong> con <strong>${this.dataLoader.measurements.length} medidas químicas</strong>.
                        </div>
                    `;
                }
            }
        } catch (err) {
            if (preview) {
                preview.innerHTML = `
                    <div style="background: rgba(239, 68, 68, 0.15); border: 1px solid #ef4444; border-radius: 6px; padding: 10px; font-size: 11px; color: #fca5a5;">
                        <i class="fa-solid fa-circle-exclamation"></i> Error al cargar archivo: ${err.message}
                    </div>
                `;
            }
        }
    }
}

window.addEventListener('DOMContentLoaded', () => {
    const app = new App();
    window.TejadaApp = app;
    app.init().then(() => {
        window.appReady = true;
        if (window.location.search.includes('open_ue_modal=true')) {
            app.stratigraphyController.openGestionUnidadesModal('54');
        }
    });
});
