/**
 * map-controller.js - Leaflet Map Manager with Dynamic Layer Overlays & Point Inspector
 */

class MapController {
    constructor(containerId = 'map') {
        this.containerId = containerId;
        this.map = null;
        this.pointsLayerGroup = null;
        this.highlightLayerGroup = null;
        this.layerGroups = {};
        this.activePoint = null;
        this.selectedPoints = [];
        this.pointsVisible = true;
        this.geofisicaMarkersGroup = null;
        this.geofisicaFeatures = [];
        this.geofisicaFilter = { minVal: 15, depth: 'all' };
        this.otrasMedidasMarkersGroup = null;
        this.otrasMedidasFeatures = [];
        this.otrasMedidasFilter = { minVal: 0 };
        this.areaPolygons = {};
        this.areaFeatures = [];
        this.onSelectCallback = null;
        this.vertexHandlesLayer = null;
        this.editingPolygon = null;
    }

    init(center = [37.4964, -6.3615], zoom = 16) {
        this.map = L.map(this.containerId, {
            center: center,
            zoom: zoom,
            maxZoom: 23,
            zoomControl: false
        });

        L.control.zoom({ position: 'bottomright' }).addTo(this.map);
        L.control.scale({ imperial: false, metric: true, position: 'bottomleft' }).addTo(this.map);

        // Dedicated custom panes to guarantee ground measurement points sit on top of polygons
        if (!this.map.getPane('groundMeasurementsPane')) {
            const gp = this.map.createPane('groundMeasurementsPane');
            gp.style.zIndex = 550;
        }
        if (!this.map.getPane('selectionHighlightPane')) {
            const hp = this.map.createPane('selectionHighlightPane');
            hp.style.zIndex = 560;
        }

        // High-Definition Base Map Providers (PNOA IGN 15-25cm, Google Sat, Esri, etc.)
        this.baseMapLayers = {
            pnoa: {
                id: 'pnoa',
                name: 'IGN PNOA España (15-25cm Máxima Definición)',
                create: () => L.tileLayer('https://www.ign.es/wmts/pnoa-ma?request=GetTile&service=WMTS&version=1.0.0&layer=OI.OrthoimageCoverage&style=default&format=image/jpeg&TileMatrixSet=GoogleMapsCompatible&TileMatrix={z}&TileRow={y}&TileCol={x}', {
                    attribution: '&copy; Instituto Geográfico Nacional (IGN) - PNOA España',
                    maxNativeZoom: 20,
                    maxZoom: 23
                })
            },
            google_sat: {
                id: 'google_sat',
                name: 'Google Satellite (Alta Resolución)',
                create: () => L.tileLayer('https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
                    attribution: '&copy; Google Maps',
                    maxNativeZoom: 20,
                    maxZoom: 23
                })
            },
            esri: {
                id: 'esri',
                name: 'Esri World Imagery',
                create: () => L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
                    attribution: 'Tiles &copy; Esri, Earthstar Geographics',
                    maxNativeZoom: 19,
                    maxZoom: 23
                })
            },
            osm: {
                id: 'osm',
                name: 'OpenStreetMap Cartografía',
                create: () => L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                    attribution: '&copy; OpenStreetMap contributors',
                    maxNativeZoom: 19,
                    maxZoom: 22
                })
            },
            dark: {
                id: 'dark',
                name: 'CartoDB Dark Matter (Analítico)',
                create: () => L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
                    attribution: '&copy; CartoDB',
                    maxNativeZoom: 19,
                    maxZoom: 22
                })
            }
        };

        // Versión iPad: la ortofoto PNOA (IGN) va incluida en la propia página (carpeta tiles/),
        // porque la página publicada no puede cargar imágenes de servidores externos.
        // Las teselas están agrupadas en paquetes JSON (ortofoto/*.json) que se cargan bajo demanda.
        const packCache = {};
        const loadPack = (name) => {
            if (!packCache[name]) {
                packCache[name] = fetch('ortofoto/' + name + '.json')
                    .then(r => (r.ok ? r.json() : {}))
                    .catch(() => ({}));
            }
            return packCache[name];
        };
        const PackedOrtho = L.TileLayer.extend({
            createTile(coords, done) {
                const img = document.createElement('img');
                img.alt = '';
                img.setAttribute('role', 'presentation');
                const z = coords.z, x = coords.x, y = coords.y;
                const name = z <= 17 ? 'low' : (z + '_' + Math.floor(x / 8));
                loadPack(name).then(pack => {
                    const b64 = pack[z + '/' + x + '/' + y];
                    if (!b64) { done(null, img); return; }
                    img.onload = () => done(null, img);
                    img.onerror = () => done(null, img);
                    img.src = 'data:image/jpeg;base64,' + b64;
                });
                return img;
            }
        });
        const localOrtho = () => new PackedOrtho('', {
            attribution: '&copy; Instituto Geográfico Nacional (IGN) - PNOA España',
            minZoom: 10,
            maxNativeZoom: 19,
            maxZoom: 23,
            bounds: L.latLngBounds([[37.40, -6.44], [37.51, -6.345]])
        });
        ['pnoa', 'google_sat', 'esri', 'osm', 'dark'].forEach(k => {
            if (this.baseMapLayers[k]) this.baseMapLayers[k].create = localOrtho;
        });

        this.currentBaseMapKey = 'pnoa';
        this.currentBaseMapLayer = this.baseMapLayers.pnoa.create().addTo(this.map);
        this.initBaseMapWidget();

        this.pointsLayerGroup = L.layerGroup().addTo(this.map);
        this.highlightLayerGroup = L.layerGroup([], { pane: 'selectionHighlightPane' }).addTo(this.map);
        this.geofisicaMarkersGroup = L.layerGroup([], { pane: 'groundMeasurementsPane' }).addTo(this.map);
        this.otrasMedidasMarkersGroup = L.layerGroup([], { pane: 'groundMeasurementsPane' }).addTo(this.map);
        return this;
    }

    switchBaseMap(key, customUrl = null) {
        if (!this.map) return;
        if (this.currentBaseMapLayer) {
            this.map.removeLayer(this.currentBaseMapLayer);
        }

        if (key === 'lidar_hillshade') {
            if (window.campaignCtrl) {
                window.campaignCtrl.enableHillshadeRelief();
            }
            this.currentBaseMapKey = 'lidar_hillshade';
            const sel = document.getElementById('select-basemap-provider');
            if (sel) sel.value = 'lidar_hillshade';
            return;
        } else {
            if (window.campaignCtrl) {
                window.campaignCtrl.disableHillshadeRelief();
            }
        }

        if (key === 'custom' && customUrl) {
            this.currentBaseMapLayer = L.tileLayer(customUrl, {
                attribution: 'Capa Base Personalizada / Ortofoto Local',
                maxNativeZoom: 22,
                maxZoom: 23
            }).addTo(this.map);
            this.currentBaseMapKey = 'custom';
            localStorage.setItem('tejada_custom_basemap_url', customUrl);
        } else if (this.baseMapLayers[key]) {
            this.currentBaseMapLayer = this.baseMapLayers[key].create().addTo(this.map);
            this.currentBaseMapKey = key;
        }

        if (this.currentBaseMapLayer && typeof this.currentBaseMapLayer.bringToBack === 'function') {
            this.currentBaseMapLayer.bringToBack();
        }

        const sel = document.getElementById('select-basemap-provider');
        if (sel) sel.value = key;

        if (typeof this.onBaseMapChanged === 'function') {
            this.onBaseMapChanged(key);
        }
    }

    initBaseMapWidget() {
        const container = document.getElementById(this.containerId);
        if (!container) return;

        // Check if already injected
        if (container.querySelector('.basemap-control-container')) return;

        const widget = document.createElement('div');
        widget.className = 'basemap-control-container';
        widget.innerHTML = `
            <i class="fa-solid fa-earth-europe" style="color: var(--copper-400);"></i>
            <span style="font-weight: 600; color: #fff;">Mapa Base:</span>
            <select class="basemap-control-select" id="select-basemap-provider">
                <option value="pnoa" selected>IGN PNOA (15-25cm España)</option>
                <option value="google_sat">Google Satellite (Alta Res)</option>
                <option value="esri">Esri World Imagery</option>
                <option value="osm">OpenStreetMap</option>
                <option value="dark">CartoDB Dark (Analítico)</option>
                <option value="lidar_hillshade">Sombreado Analítico LiDAR 3D (Hillshade)</option>
                <option value="custom">+ Servidor / Ortofoto Local (XYZ)</option>
            </select>
        `;

        container.appendChild(widget);

        const select = widget.querySelector('#select-basemap-provider');
        select.addEventListener('change', (e) => {
            const val = e.target.value;
            if (val === 'custom') {
                const prev = localStorage.getItem('tejada_custom_basemap_url') || 'http://localhost:8081/tiles/{z}/{x}/{y}.png';
                const customUrl = prompt('Introduce la plantilla de URL de teselas XYZ o servidor local:\n(ejemplo: http://localhost:8081/tiles/{z}/{x}/{y}.png o servicio WMS/XYZ):', prev);
                if (customUrl && customUrl.trim()) {
                    this.switchBaseMap('custom', customUrl.trim());
                } else {
                    select.value = this.currentBaseMapKey;
                }
            } else {
                this.switchBaseMap(val);
            }
        });
    }


    zoomToCroquisArea() {
        if (!this.map) return;
        if (this.croquisBounds) {
            this.map.flyToBounds(this.croquisBounds, { padding: [30, 30], maxZoom: 21, duration: 1.2 });
        } else {
            this.map.flyTo([37.49655, -6.36290], 16, { duration: 1.2 });
        }
    }

    getColor(val, minVal, maxVal) {
        const norm = Math.max(0, Math.min(1, (val - minVal) / (maxVal - minVal || 1)));
        if (norm < 0.25) return '#fef08a';
        if (norm < 0.50) return '#fb923c';
        if (norm < 0.75) return '#e11d48';
        return '#881337';
    }

    renderPoints(points, currentElement, minThreshold = 0, maxThreshold = null, onSelect = null) {
        if (!this.map || !this.pointsLayerGroup) return;

        this.pointsLayerGroup.clearLayers();

        if (!this.pointsVisible) {
            if (this.map.hasLayer(this.pointsLayerGroup)) {
                this.map.removeLayer(this.pointsLayerGroup);
            }
            if (this.map.hasLayer(this.highlightLayerGroup)) {
                this.map.removeLayer(this.highlightLayerGroup);
            }
            return;
        } else {
            if (!this.map.hasLayer(this.pointsLayerGroup)) {
                this.pointsLayerGroup.addTo(this.map);
            }
            if (!this.map.hasLayer(this.highlightLayerGroup)) {
                this.highlightLayerGroup.addTo(this.map);
            }
        }

        const vals = points
            .map(p => p[currentElement])
            .filter(v => typeof v === 'number' && !isNaN(v));

        if (vals.length === 0) return;

        const minVal = Math.min(...vals);
        const maxVal = Math.max(...vals);

        const filtered = points.filter(p => {
            const v = p[currentElement];
            if (typeof v !== 'number' || isNaN(v)) return false;
            if (minThreshold !== null && v < minThreshold) return false;
            if (maxThreshold !== null && v > maxThreshold) return false;
            return true;
        });

        filtered.forEach(p => {
            const val = p[currentElement];
            const color = this.getColor(val, minVal, maxVal);
            const radius = 5 + ((val - minVal) / (maxVal - minVal || 1)) * 9;

            const circle = L.circleMarker([p.lat, p.lon], {
                pane: 'groundMeasurementsPane',
                radius: radius,
                fillColor: color,
                color: '#ffffff',
                weight: 1.2,
                opacity: 0.9,
                fillOpacity: 0.8
            });

            this.onSelectCallback = onSelect;

            circle.on('click', (e) => {
                L.DomEvent.stopPropagation(e);
                if (window.campaignCtrl && window.campaignCtrl.questionPinMode) {
                    window.campaignCtrl.openCreateQuestionModal(e.latlng.lat, e.latlng.lng, { tipo: 'Punto Geoquímico', id: p.id });
                    return;
                }
                const isMulti = !!(e && e.originalEvent && (e.originalEvent.ctrlKey || e.originalEvent.metaKey || e.originalEvent.shiftKey));
                this.handlePointClick(p, isMulti);
            });

            circle.bindTooltip(`
                <div style="font-family: 'JetBrains Mono', monospace; font-size: 11px; line-height: 1.4;">
                    <strong style="color: #b87333;">#${p.id}</strong><br>
                    ${currentElement}: <span style="color: #f97316; font-weight: bold;">${val}</span> ppm
                    <div style="font-size: 9px; color: #94a3b8; margin-top: 2px;">Ctrl+Clic para multiselección</div>
                </div>
            `, { direction: 'top', offset: [0, -5] });

            this.pointsLayerGroup.addLayer(circle);
        });

        // Re-render highlight rings for selected points
        this.highlightSelectedPoints();
    }

    handlePointClick(point, isMulti = false) {
        if (!point) return;

        if (isMulti) {
            const idx = this.selectedPoints.findIndex(pt => pt.id === point.id);
            if (idx >= 0) {
                this.selectedPoints.splice(idx, 1);
            } else {
                this.selectedPoints.push(point);
            }
            this.activePoint = this.selectedPoints.length > 0 ? this.selectedPoints[this.selectedPoints.length - 1] : null;
        } else {
            this.selectedPoints = [point];
            this.activePoint = point;
        }

        this.highlightSelectedPoints();

        if (typeof this.onSelectCallback === 'function') {
            this.onSelectCallback(point, this.selectedPoints, isMulti);
        } else if (window.app && typeof window.app.inspectPoint === 'function') {
            window.app.inspectPoint(point, this.selectedPoints, isMulti);
        }
    }

    clearSelection() {
        this.selectedPoints = [];
        this.activePoint = null;
        if (this.highlightLayerGroup) {
            this.highlightLayerGroup.clearLayers();
        }
    }

    setSelectedPoints(points) {
        this.selectedPoints = Array.isArray(points) ? points : (points ? [points] : []);
        this.activePoint = this.selectedPoints.length > 0 ? this.selectedPoints[this.selectedPoints.length - 1] : null;
        this.highlightSelectedPoints();
    }

    highlightSelectedPoints() {
        if (!this.map || !this.highlightLayerGroup) return;
        this.highlightLayerGroup.clearLayers();

        if (!this.selectedPoints || this.selectedPoints.length === 0) return;

        this.selectedPoints.forEach((p, idx) => {
            const isLast = (idx === this.selectedPoints.length - 1);
            const isGf = !!p.isGeofisica;
            const strokeColor = isGf ? (isLast ? '#f59e0b' : '#d97706') : (isLast ? '#38bdf8' : '#0284c7');
            const fillColor = isGf ? '#f59e0b' : '#38bdf8';

            const pulseCircle = L.circleMarker([p.lat, p.lon], {
                radius: isLast ? 16 : 14,
                color: strokeColor,
                weight: isLast ? 3 : 2,
                fillColor: fillColor,
                fillOpacity: isLast ? 0.35 : 0.2,
                dashArray: '3, 3'
            });

            if (this.selectedPoints.length > 1) {
                const labelText = isGf 
                    ? `GPR ${p.valor}${p.unidad || 'ns'} (${idx + 1}/${this.selectedPoints.length})`
                    : `#${p.id} (${idx + 1}/${this.selectedPoints.length})`;
                pulseCircle.bindTooltip(`
                    <div style="font-family: 'JetBrains Mono', monospace; font-size: 10px; font-weight: bold; color: ${strokeColor};">
                        ${labelText}
                    </div>
                `, { permanent: true, direction: 'top', offset: [0, -10] });
            }

            this.highlightLayerGroup.addLayer(pulseCircle);
        });
    }

    highlightPoint(p) {
        if (!p) {
            this.clearSelection();
            return;
        }
        this.setSelectedPoints([p]);
    }

    togglePointsVisibility(visible) {
        this.pointsVisible = !!visible;
        if (this.pointsVisible) {
            if (this.pointsLayerGroup && !this.map.hasLayer(this.pointsLayerGroup)) {
                this.pointsLayerGroup.addTo(this.map);
            }
            if (this.highlightLayerGroup && !this.map.hasLayer(this.highlightLayerGroup)) {
                this.highlightLayerGroup.addTo(this.map);
            }
        } else {
            if (this.pointsLayerGroup && this.map.hasLayer(this.pointsLayerGroup)) {
                this.map.removeLayer(this.pointsLayerGroup);
            }
            if (this.highlightLayerGroup && this.map.hasLayer(this.highlightLayerGroup)) {
                this.map.removeLayer(this.highlightLayerGroup);
            }
        }
        const chk = document.getElementById('layer-chk-muestras');
        if (chk) chk.checked = this.pointsVisible;

        // Gradient legend should only be active/visible if geochemical samples filter/layer is active
        const legends = document.querySelectorAll('.map-legend');
        legends.forEach(leg => {
            leg.style.display = this.pointsVisible ? '' : 'none';
        });

        if (typeof this.onVisibilityChanged === 'function') {
            this.onVisibilityChanged(this.pointsVisible);
        }
    }

    renderLayers(featuresList, containerEl = null) {
        Object.values(this.layerGroups).forEach(g => this.map.removeLayer(g));
        this.layerGroups = {};

        if (containerEl) {
            containerEl.innerHTML = '';

            // Master toggle for chemical samples
            const chemLabel = document.createElement('label');
            chemLabel.className = 'layer-toggle';
            chemLabel.innerHTML = `
                <div class="layer-label">
                    <i class="fa-solid fa-flask-vial" style="color: #f97316;"></i>
                    <span>Muestras Geoquímicas (ICP-OES)</span>
                </div>
                <div class="switch">
                    <input type="checkbox" id="layer-chk-muestras" ${this.pointsVisible ? 'checked' : ''}>
                    <span class="slider-switch"></span>
                </div>
            `;
            const chemChk = chemLabel.querySelector('input');
            chemChk.addEventListener('change', (e) => {
                this.togglePointsVisibility(e.target.checked);
            });
            containerEl.appendChild(chemLabel);
        }

        const groups = {};

        featuresList.forEach(f => {
            const grpName = f.group || 'default';
            if (!groups[grpName]) {
                groups[grpName] = [];
            }
            groups[grpName].push(f);
        });

        Object.keys(groups).forEach(grpKey => {
            if (grpKey === 'satellite' || grpKey === 'prisma') return;
            const layerGroup = L.layerGroup();
            let groupFeatures = groups[grpKey];

            if (grpKey === 'structures') {
                // Sort areas so largest (Muralla) is added first (bottom of stack)
                // and smaller areas (Sector Metalúrgico, Hornos) are on top (clickable!)
                function calcArea(coords) {
                    if (!coords || coords.length < 3) return 0;
                    let a = 0;
                    for (let i = 0; i < coords.length; i++) {
                        const j = (i + 1) % coords.length;
                        a += coords[i][0] * coords[j][1];
                        a -= coords[j][0] * coords[i][1];
                    }
                    return Math.abs(a);
                }

                if (!this.manualAreaOrder) {
                    groupFeatures.sort((a, b) => calcArea(b.coords) - calcArea(a.coords));
                }
                this.areaFeatures = groupFeatures;

                groupFeatures.forEach(f => {
                    const style = f.style || { color: '#38bdf8', weight: 2, fillColor: '#0284c7', fillOpacity: 0.2 };
                    const poly = L.polygon(f.coords, style);

                    poly.on('click', (e) => {
                        L.DomEvent.stopPropagation(e);
                        poly.bringToFront();
                        if (window.stratigraphyCtrl) {
                            window.stratigraphyCtrl.inspectAreaEntities(f.id);
                        }
                    });

                    const inspectBtn = `
                        <div style="margin-top: 8px; display: flex; flex-wrap: wrap; gap: 5px;">
                            <button type="button" class="btn-micro" style="background: rgba(184, 115, 51, 0.25); border: 1px solid #b87333; color: #fff; cursor: pointer; padding: 4px 8px; border-radius: 4px; font-size: 11px;" onclick="if(window.stratigraphyCtrl) window.stratigraphyCtrl.inspectAreaEntities('${f.id}')">
                                <i class="fa-solid fa-calculator"></i> Calcular Contenido
                            </button>
                            <button type="button" class="btn-micro" style="background: rgba(56, 189, 248, 0.2); border: 1px solid #38bdf8; color: #38bdf8; cursor: pointer; padding: 4px 8px; border-radius: 4px; font-size: 11px;" onclick="if(window.mapCtrl) window.mapCtrl.startAreaVertexEditing('${f.id}')">
                                <i class="fa-solid fa-arrows-up-down-left-right"></i> Mover Vértices
                            </button>
                            <button type="button" class="btn-micro" style="background: rgba(16, 185, 129, 0.25); border: 1px solid #10b981; color: #34d399; cursor: pointer; padding: 4px 8px; border-radius: 4px; font-size: 11px;" onclick="if(window.campaignCtrl) window.campaignCtrl.convertAreaToUE('${f.id}')">
                                <i class="fa-solid fa-magic-wand-sparkles"></i> Convertir a UE
                            </button>
                        </div>
                    `;

                    poly.bindPopup(`
                        <div style="font-size: 12px; line-height: 1.4; min-width: 230px;">
                            <strong style="color: #b87333; font-size: 13px;">${f.title}</strong><br>
                            <p style="margin-top: 4px; color: #cbd5e1;">${f.desc || ''}</p>
                            ${inspectBtn}
                        </div>
                    `);

                    this.areaPolygons[f.id] = poly;
                    layerGroup.addLayer(poly);
                });
            } else if (grpKey === 'geofisica') {
                this.geofisicaFeatures = groupFeatures;
                if (!this.geofisicaMarkersGroup) {
                    this.geofisicaMarkersGroup = L.layerGroup();
                } else {
                    this.geofisicaMarkersGroup.clearLayers();
                }
                layerGroup.addLayer(this.geofisicaMarkersGroup);

                // Add bounding polygons / extents if present
                groupFeatures.forEach(f => {
                    if (f.coords && f.coords.length >= 3) {
                        const poly = L.polygon(f.coords, {
                            color: '#f59e0b',
                            weight: 1.5,
                            dashArray: '4, 4',
                            fillColor: '#f59e0b',
                            fillOpacity: 0.08
                        });
                        poly.bindPopup(`
                            <div style="font-size: 12px; line-height: 1.4; min-width: 200px;">
                                <strong style="color: #f59e0b; font-size: 13px;">${f.title}</strong><br>
                                <p style="margin-top: 4px; color: #cbd5e1;">${f.desc}</p>
                                <div style="font-size: 11px; color: #94a3b8; margin-top: 4px;">
                                    Rango: ${f.min_val} - ${f.max_val} ${f.unidad_medida || 'ns'} · ${f.points ? f.points.length : 0} reflexiones
                                </div>
                            </div>
                        `);
                        layerGroup.addLayer(poly);
                    }
                });

                // Populate initial GPR points
                this.filterGeofisica(this.geofisicaFilter.minVal, this.geofisicaFilter.depth);
            } else if (grpKey === 'otras_medidas') {
                this.otrasMedidasFeatures = groupFeatures;
                if (!this.otrasMedidasMarkersGroup) {
                    this.otrasMedidasMarkersGroup = L.layerGroup([], { pane: 'groundMeasurementsPane' });
                } else {
                    this.otrasMedidasMarkersGroup.clearLayers();
                }
                layerGroup.addLayer(this.otrasMedidasMarkersGroup);
                this.filterOtrasMedidas(this.otrasMedidasFilter.minVal);
            } else {
                groupFeatures.forEach(f => {
                    const style = f.style || { color: '#38bdf8', weight: 2, fillColor: '#0284c7', fillOpacity: 0.2 };
                    const poly = L.polygon(f.coords, style);

                    poly.on('click', (e) => {
                        if (window.campaignCtrl && window.campaignCtrl.questionPinMode) {
                            L.DomEvent.stopPropagation(e);
                            window.campaignCtrl.openCreateQuestionModal(e.latlng.lat, e.latlng.lng, { tipo: 'Área', id: f.id || f.title });
                            return;
                        }
                    });

                    poly.bindPopup(`
                        <div style="font-size: 12px; line-height: 1.4; min-width: 200px;">
                            <strong style="color: #b87333; font-size: 13px;">${f.title}</strong><br>
                            <p style="margin-top: 4px; color: #cbd5e1;">${f.desc}</p>
                        </div>
                    `);

                    layerGroup.addLayer(poly);
                });
            }

            this.layerGroups[grpKey] = layerGroup;

            // Default on for structures, geofisica, and otras_medidas
            const isChecked = (grpKey === 'structures' || grpKey === 'geofisica' || grpKey === 'otras_medidas');
            if (isChecked) {
                layerGroup.addTo(this.map);
            }


            if (containerEl) {
                if (grpKey === 'structures') {
                    // Dedicated Area Management Section in sidebar
                    const areaSec = document.createElement('div');
                    areaSec.className = 'layer-group-box';
                    areaSec.style.cssText = 'margin-bottom: 8px; padding: 8px 10px; background: rgba(15,23,42,0.6); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;';
                    areaSec.innerHTML = `
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                            <div style="display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700; color: #cbd5e1;">
                                <i class="fa-solid fa-shield-halved" style="color: #cbd5e1;"></i>
                                <span>Áreas Arqueológicas (${groupFeatures.length})</span>
                            </div>
                            <button type="button" class="btn-micro" style="font-size: 10px; background: rgba(56,189,248,0.15); border-color: #38bdf8; color: #38bdf8;" onclick="window.stratigraphyCtrl?.openGestionAreasModal();">
                                <i class="fa-solid fa-layer-group"></i> Gestión
                            </button>
                        </div>
                        <div id="sidebar-areas-list" style="display: flex; flex-direction: column; gap: 4px;"></div>
                    `;

                    const listEl = areaSec.querySelector('#sidebar-areas-list');
                    groupFeatures.forEach(f => {
                        const row = document.createElement('div');
                        row.className = 'sidebar-area-row';
                        row.style.cssText = 'display: flex; align-items: center; justify-content: space-between; font-size: 10.5px; padding: 4px 6px; border-radius: 4px; color: var(--text-secondary); cursor: pointer; transition: background 0.15s;';
                        row.innerHTML = `
                            <div style="display: flex; align-items: center; gap: 6px; overflow: hidden; flex: 1;" title="Centrar y ver descripción">
                                <input type="checkbox" id="chk-area-${f.id}" checked style="accent-color: #38bdf8; cursor: pointer;">
                                <span style="display: inline-block; width: 8px; height: 8px; border-radius: 2px; flex-shrink: 0; background: ${f.style ? f.style.fillColor : '#38bdf8'};"></span>
                                <span class="area-title-link" style="text-overflow: ellipsis; white-space: nowrap; overflow: hidden; font-weight: 500;">${f.title}</span>
                            </div>
                            <div style="display: flex; gap: 3px; align-items: center;" onclick="event.stopPropagation();">
                                <button type="button" class="btn-micro btn-inspect-area" style="padding: 2px 5px; font-size: 9px;" title="Ver Contenido y Descripción">
                                    <i class="fa-solid fa-shapes" style="color: #38bdf8;"></i>
                                </button>
                                <button type="button" class="btn-micro btn-edit-area-vertex" style="padding: 2px 5px; font-size: 9px;" title="Mover Vértices en Mapa">
                                    <i class="fa-solid fa-arrows-up-down-left-right" style="color: #f59e0b;"></i>
                                </button>
                            </div>
                        `;

                        const chk = row.querySelector('input');
                        chk.addEventListener('click', (e) => e.stopPropagation());
                        chk.addEventListener('change', (e) => {
                            this.setAreaVisibility(f.id, e.target.checked);
                        });

                        row.addEventListener('click', () => {
                            document.querySelectorAll('.sidebar-area-row').forEach(r => r.style.background = 'transparent');
                            row.style.background = 'rgba(56, 189, 248, 0.15)';
                            this.flyToArea(f.id);
                            if (window.stratigraphyCtrl) {
                                window.stratigraphyCtrl.inspectAreaEntities(f.id);
                            }
                        });

                        const inspectBtn = row.querySelector('.btn-inspect-area');
                        if (inspectBtn) {
                            inspectBtn.addEventListener('click', (e) => {
                                e.stopPropagation();
                                this.flyToArea(f.id);
                                if (window.stratigraphyCtrl) {
                                    window.stratigraphyCtrl.inspectAreaEntities(f.id);
                                }
                            });
                        }

                        const editBtn = row.querySelector('.btn-edit-area-vertex');
                        if (editBtn) {
                            editBtn.addEventListener('click', (e) => {
                                e.stopPropagation();
                                this.startAreaVertexEditing(f.id);
                            });
                        }

                        listEl.appendChild(row);
                    });

                    containerEl.appendChild(areaSec);
                } else if (grpKey === 'geofisica') {
                    // Dedicated Geophysics Section with individual layer controls & delete
                    const gfSec = document.createElement('div');
                    gfSec.className = 'layer-group-box';
                    gfSec.style.cssText = 'margin-bottom: 8px; padding: 8px 10px; background: rgba(245, 158, 11, 0.08); border: 1px solid rgba(245, 158, 11, 0.25); border-radius: 8px;';
                    gfSec.innerHTML = `
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                            <div style="display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700; color: #f59e0b;">
                                <i class="fa-solid fa-wave-pulse"></i>
                                <span>Prospección Geofísica (${groupFeatures.length})</span>
                            </div>
                            <button type="button" class="btn-micro" style="font-size: 10px; background: rgba(245,158,11,0.15); border-color: #f59e0b; color: #f59e0b;" onclick="window.stratigraphyCtrl?.openImportGeofisicaModal();">
                                <i class="fa-solid fa-plus"></i> Importar
                            </button>
                        </div>
                        <div id="sidebar-geofisica-layers" style="display: flex; flex-direction: column; gap: 6px; margin-bottom: 8px;"></div>
                        
                        <!-- Global Filter Controls for Active Georadar Views -->
                        <div style="border-top: 1px solid rgba(245,158,11,0.2); padding-top: 6px;">
                            <div style="display: flex; justify-content: space-between; font-size: 10px; color: var(--text-muted); margin-bottom: 2px;">
                                <span>Amplitud Mínima:</span>
                                <span id="geofisica-slider-val" style="color: #f59e0b; font-weight: bold;">15 ns</span>
                            </div>
                            <input type="range" id="geofisica-amplitude-slider" min="15" max="185" step="5" value="15" style="width: 100%; height: 4px; accent-color: #f59e0b; cursor: pointer; margin-bottom: 6px;">
                            <div style="display: flex; justify-content: space-between; align-items: center; font-size: 10px;">
                                <label style="color: var(--text-muted);">Corte Profundidad:</label>
                                <select id="geofisica-depth-select" style="background: rgba(15,23,42,0.9); color: #fff; border: 1px solid rgba(255,255,255,0.2); border-radius: 4px; font-size: 10px; padding: 2px 4px; cursor: pointer;">
                                    <option value="all">Todas las rodajas</option>
                                    <option value="0.5">0.5 m (Superficie / Ripio)</option>
                                    <option value="1.0">1.0 m (Cimentación Muro)</option>
                                    <option value="1.5">1.5 m (Nivel Base)</option>
                                    <option value="2.0">2.0 m (Sustrato Profundo)</option>
                                </select>
                            </div>
                            <div style="text-align: right; font-size: 10px; color: #cbd5e1; margin-top: 4px;">
                                <strong id="geofisica-active-count" style="color: #f59e0b;">0</strong> reflexiones visibles
                            </div>
                        </div>
                    `;

                    const layersListEl = gfSec.querySelector('#sidebar-geofisica-layers');
                    groupFeatures.forEach(gf => {
                        const lRow = document.createElement('div');
                        lRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; font-size: 10.5px; padding: 4px 6px; background: rgba(0,0,0,0.3); border-radius: 4px; border: 1px solid rgba(255,255,255,0.05);';
                        lRow.innerHTML = `
                            <div style="display: flex; align-items: center; gap: 6px; overflow: hidden; flex: 1;">
                                <input type="checkbox" id="chk-gf-${gf.layer_id || gf.id}" checked style="accent-color: #f59e0b; cursor: pointer;">
                                <span style="color: #cbd5e1; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; overflow: hidden;" title="${gf.title}">${gf.title}</span>
                            </div>
                            <div style="display: flex; align-items: center; gap: 4px; margin-left: 6px;">
                                <span style="font-size: 9.5px; color: var(--text-muted);">${gf.points ? gf.points.length : 0} pts</span>
                                <button type="button" class="btn-micro" style="color: #ef4444; border-color: rgba(239,68,68,0.3); padding: 1px 4px;" title="Eliminar capa de SQLite">
                                    <i class="fa-solid fa-trash-can"></i>
                                </button>
                            </div>
                        `;

                        const chk = lRow.querySelector('input');
                        chk.addEventListener('change', (e) => {
                            gf._hidden = !e.target.checked;
                            this.filterGeofisica(this.geofisicaFilter.minVal, this.geofisicaFilter.depth);
                        });

                        const delBtn = lRow.querySelector('button');
                        delBtn.addEventListener('click', (e) => {
                            e.stopPropagation();
                            this.deleteCapaGeofisica(gf.layer_id || gf.id);
                        });

                        layersListEl.appendChild(lRow);
                    });

                    containerEl.appendChild(gfSec);

                    const slider = gfSec.querySelector('#geofisica-amplitude-slider');
                    const depthSel = gfSec.querySelector('#geofisica-depth-select');
                    const sliderLabel = gfSec.querySelector('#geofisica-slider-val');

                    const updateGpr = () => {
                        const minA = parseFloat(slider.value);
                        const dVal = depthSel.value;
                        if (sliderLabel) sliderLabel.textContent = `${minA} ns`;
                        this.geofisicaFilter = { minVal: minA, depth: dVal };
                        this.filterGeofisica(minA, dVal);
                    };

                    slider.addEventListener('input', updateGpr);
                    depthSel.addEventListener('change', updateGpr);
                } else if (grpKey === 'otras_medidas') {
                    const omContainer = document.getElementById('otras-medidas-layers-container');
                    if (omContainer) {
                        omContainer.innerHTML = '';
                        groupFeatures.forEach(om => {
                            const lRow = document.createElement('div');
                            lRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; font-size: 10.5px; padding: 4px 6px; background: rgba(0,0,0,0.3); border-radius: 4px; border: 1px solid rgba(52, 211, 153, 0.2); margin-bottom: 4px;';
                            lRow.innerHTML = `
                                <div style="display: flex; align-items: center; gap: 6px; overflow: hidden; flex: 1;">
                                    <input type="checkbox" id="chk-om-${om.layer_id || om.id}" checked style="accent-color: #34d399; cursor: pointer;">
                                    <span style="color: #cbd5e1; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; overflow: hidden;" title="${om.title}">${om.title}</span>
                                </div>
                                <div style="display: flex; align-items: center; gap: 4px; margin-left: 6px;">
                                    <span style="font-size: 9.5px; color: #34d399;">${om.points ? om.points.length : 0} pts</span>
                                    <button type="button" class="btn-micro" style="color: #ef4444; border-color: rgba(239,68,68,0.3); padding: 1px 4px;" title="Eliminar capa de SQLite">
                                        <i class="fa-solid fa-trash-can"></i>
                                    </button>
                                </div>
                            `;

                            const chk = lRow.querySelector('input');
                            chk.addEventListener('change', (e) => {
                                om._hidden = !e.target.checked;
                                this.filterOtrasMedidas(this.otrasMedidasFilter.minVal);
                            });

                            const delBtn = lRow.querySelector('button');
                            delBtn.addEventListener('click', (e) => {
                                e.stopPropagation();
                                this.deleteCapaGeofisica(om.layer_id || om.id);
                            });

                            omContainer.appendChild(lRow);
                        });
                    }

                    const omSlider = document.getElementById('otras-medidas-slider');
                    if (omSlider) {
                        omSlider.oninput = (e) => {
                            const val = parseFloat(e.target.value) || 0;
                            this.otrasMedidasFilter.minVal = val;
                            this.filterOtrasMedidas(val);
                        };
                    }
                } else {
                    const first = groupFeatures[0];
                    const title = grpKey === 'prisma' ? 'Anomalías Satélite PRISMA (Óxidos Fe)' : (first.title || grpKey);
                    const iconClass = grpKey === 'prisma' ? 'fa-satellite' : 'fa-layer-group';
                    const iconColor = grpKey === 'prisma' ? '#06b6d4' : '#b87333';

                    const label = document.createElement('label');
                    label.className = 'layer-toggle';
                    label.innerHTML = `
                        <div class="layer-label">
                            <i class="fa-solid ${iconClass}" style="color: ${iconColor};"></i>
                            <span>${title}</span>
                        </div>
                        <div class="switch">
                            <input type="checkbox" id="layer-chk-${grpKey}" ${isChecked ? 'checked' : ''}>
                            <span class="slider-switch"></span>
                        </div>
                    `;

                    const chk = label.querySelector('input');
                    chk.addEventListener('change', (e) => {
                        if (e.target.checked) {
                            this.map.addLayer(layerGroup);
                        } else {
                            this.map.removeLayer(layerGroup);
                        }
                    });

                    containerEl.appendChild(label);
                }
            }
        });
    }

    setAreaVisibility(areaId, visible) {
        const poly = this.areaPolygons[areaId];
        const group = this.layerGroups['structures'];
        if (!poly || !group) return;

        if (visible) {
            if (!group.hasLayer(poly)) group.addLayer(poly);
        } else {
            if (group.hasLayer(poly)) group.removeLayer(poly);
        }

        const chk = document.getElementById(`chk-area-${areaId}`);
        if (chk) chk.checked = !!visible;
    }

    flyToArea(areaId) {
        const poly = this.areaPolygons[areaId];
        if (poly && this.map) {
            poly.bringToFront();
            this.map.fitBounds(poly.getBounds(), { padding: [50, 50], maxZoom: 18 });
            poly.openPopup();
        }
    }

    filterGeofisica(minAmplitude = 15, selectedDepth = 'all') {
        if (!this.geofisicaMarkersGroup || !this.geofisicaFeatures) return;
        this.geofisicaMarkersGroup.clearLayers();

        let visibleCount = 0;
        this.geofisicaFeatures.forEach(f => {
            if (f._hidden) return;
            if (!f.points || !Array.isArray(f.points)) return;
            f.points.forEach((p, pIdx) => {
                if (p.valor < minAmplitude) return;
                if (selectedDepth !== 'all' && Math.abs(p.profundidad - parseFloat(selectedDepth)) > 0.1) return;

                visibleCount++;
                const norm = Math.max(0, Math.min(1, (p.valor - 15) / (185 - 15 || 1)));
                const color = norm < 0.35 ? '#fde047' : (norm < 0.65 ? '#fb923c' : '#ef4444');
                const radius = 4 + norm * 6;

                const circle = L.circleMarker([p.lat, p.lon], {
                    pane: 'groundMeasurementsPane',
                    radius: radius,
                    fillColor: color,
                    color: '#ffffff',
                    weight: 1,
                    opacity: 0.9,
                    fillOpacity: 0.85
                });

                const gfPoint = {
                    id: `GF_${f.layer_id || f.id}_${pIdx + 1}`,
                    point_idx: pIdx,
                    code: `GF-${p.profundidad}m`,
                    title: `${f.title} (R-${pIdx + 1})`,
                    layerId: f.layer_id || f.id,
                    layerTitle: f.title,
                    tipo: f.tipo || 'georadar',
                    lat: p.lat,
                    lon: p.lon,
                    valor: p.valor,
                    amplitud: p.valor,
                    profundidad: p.profundidad,
                    anomalia_tipo: p.anomalia_tipo || 'Reflexión GPR',
                    unidad: f.unidad_medida || 'ns',
                    isGeofisica: true
                };

                circle.on('click', (e) => {
                    L.DomEvent.stopPropagation(e);
                    if (window.campaignCtrl && window.campaignCtrl.questionPinMode) {
                        window.campaignCtrl.openCreateQuestionModal(e.latlng.lat, e.latlng.lng, { tipo: 'Geofísica GPR', id: gfPoint.id });
                        return;
                    }
                    const isMulti = !!(e && e.originalEvent && (e.originalEvent.ctrlKey || e.originalEvent.metaKey || e.originalEvent.shiftKey));
                    this.handlePointClick(gfPoint, isMulti);
                });

                circle.bindTooltip(`
                    <div style="font-family: 'JetBrains Mono', monospace; font-size: 11px; line-height: 1.4;">
                        <strong style="color: #f59e0b;">${f.title}</strong><br>
                        Amplitud: <span style="color: #ef4444; font-weight: bold;">${p.valor} ${f.unidad_medida || 'ns'}</span><br>
                        Profundidad: <span style="color: #38bdf8;">${p.profundidad} m</span>
                        ${p.anomalia_tipo ? `<div style="font-size: 10px; color: #cbd5e1; margin-top: 2px;">${p.anomalia_tipo}</div>` : ''}
                        <div style="font-size: 9px; color: #94a3b8; margin-top: 2px;">Clic para seleccionar · Ctrl+Clic multiselección</div>
                    </div>
                `, { direction: 'top', offset: [0, -5] });

                this.geofisicaMarkersGroup.addLayer(circle);
            });
        });

        const badge = document.getElementById('geofisica-active-count');
        if (badge) badge.textContent = visibleCount;

        this.highlightSelectedPoints();
    }

    async deleteCapaGeofisica(layerId) {
        if (!confirm(`¿Desea eliminar esta capa de prospección geofísica de la base de datos SQLite?\nPodrá volver a importarla en cualquier momento.`)) {
            return;
        }

        try {
            const resp = await fetch('/api/capas-geofisica/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: layerId })
            });

            if (!resp.ok) throw new Error('Error al eliminar capa en servidor');

            // Clear selected points from this layer
            this.selectedPoints = this.selectedPoints.filter(p => p.layerId != layerId);
            this.highlightSelectedPoints();

            if (window.dataLoader) {
                await window.dataLoader.loadLayers();
                this.renderLayers(window.dataLoader.layers, document.getElementById('layers-container'));
            }

            if (window.showToast) {
                window.showToast(`🗑️ Capa geofísica eliminada de SQLite.`);
            } else {
                alert(`Capa geofísica eliminada con éxito.`);
            }
        } catch (err) {
            alert('Error al eliminar capa: ' + err.message);
        }
    }

    filterOtrasMedidas(minVal = 0) {
        if (!this.otrasMedidasMarkersGroup || !this.otrasMedidasFeatures) return;
        this.otrasMedidasMarkersGroup.clearLayers();

        let visibleCount = 0;
        this.otrasMedidasFeatures.forEach(f => {
            if (f._hidden) return;
            if (!f.points || !Array.isArray(f.points)) return;
            f.points.forEach((p, pIdx) => {
                if (p.valor < minVal) return;

                visibleCount++;
                const minRange = f.min_val != null ? f.min_val : 0;
                const maxRange = f.max_val != null ? f.max_val : 200;
                const norm = Math.max(0, Math.min(1, (p.valor - minRange) / (maxRange - minRange || 1)));
                const color = norm < 0.35 ? '#34d399' : (norm < 0.7 ? '#06b6d4' : '#a855f7');
                const radius = 4 + norm * 6;

                const circle = L.circleMarker([p.lat, p.lon], {
                    pane: 'groundMeasurementsPane',
                    radius: radius,
                    fillColor: color,
                    color: '#ffffff',
                    weight: 1,
                    opacity: 0.9,
                    fillOpacity: 0.85
                });

                const omPoint = {
                    id: `OM_${f.layer_id || f.id}_${pIdx + 1}`,
                    point_idx: pIdx,
                    code: `OM-${pIdx + 1}`,
                    title: `${f.title} (P-${pIdx + 1})`,
                    layerId: f.layer_id || f.id,
                    layerTitle: f.title,
                    tipo: f.type || 'otras_medidas',
                    lat: p.lat,
                    lon: p.lon,
                    valor: p.valor,
                    amplitud: p.valor,
                    profundidad: p.profundidad,
                    unidad: f.unidad_medida || 'Ω·m',
                    isGeofisica: true,
                    isOtrasMedidas: true
                };

                circle.on('click', (e) => {
                    L.DomEvent.stopPropagation(e);
                    if (window.campaignCtrl && window.campaignCtrl.questionPinMode) {
                        window.campaignCtrl.openCreateQuestionModal(e.latlng.lat, e.latlng.lng, { tipo: 'Medida Terreno', id: omPoint.id });
                        return;
                    }
                    const isMulti = !!(e && e.originalEvent && (e.originalEvent.ctrlKey || e.originalEvent.metaKey || e.originalEvent.shiftKey));
                    this.handlePointClick(omPoint, isMulti);
                });

                circle.bindTooltip(`
                    <div style="font-family: 'JetBrains Mono', monospace; font-size: 11px; line-height: 1.4;">
                        <strong style="color: #34d399;">${f.title}</strong><br>
                        Valor: <span style="color: #38bdf8; font-weight: bold;">${p.valor} ${f.unidad_medida || 'Ω·m'}</span>
                        ${p.profundidad != null ? `<br>Profundidad: <span style="color: #cbd5e1;">${p.profundidad} m</span>` : ''}
                        <div style="font-size: 9px; color: #94a3b8; margin-top: 2px;">Clic para seleccionar · Ctrl+Clic multiselección</div>
                    </div>
                `, { direction: 'top', offset: [0, -5] });

                this.otrasMedidasMarkersGroup.addLayer(circle);
            });
        });

        const label = document.getElementById('otras-medidas-filter-label');
        if (label) label.textContent = `>= ${minVal} (${visibleCount} pts)`;

        this.highlightSelectedPoints();
    }

    async handleImportOtrasMedidasSubmit() {
        const elTitulo = document.getElementById('om-titulo');
        const titulo = elTitulo ? elTitulo.value.trim() : '';
        const elTipo = document.getElementById('om-tipo');
        const tipo = elTipo ? elTipo.value : 'otras_medidas';
        const elUnidad = document.getElementById('om-unidad');
        const unidad = (elUnidad && elUnidad.value.trim()) ? elUnidad.value.trim() : 'Ω·m';
        const elRaw = document.getElementById('om-datos-raw');
        const rawText = elRaw ? elRaw.value.trim() : '';
        const fileInput = document.getElementById('om-archivo');

        if (!titulo) {
            alert('Por favor, indica un título para la prospección.');
            return;
        }

        const parseLines = (text) => {
            const lines = text.split('\n');
            const pts = [];
            for (let line of lines) {
                line = line.trim();
                if (!line || line.startsWith('#') || line.toLowerCase().startsWith('lat')) continue;
                const parts = line.split(/[,\t;]+/).map(s => s.trim());
                if (parts.length >= 3) {
                    const lat = parseFloat(parts[0]);
                    const lon = parseFloat(parts[1]);
                    const val = parseFloat(parts[2]);
                    const prof = parts.length > 3 ? parseFloat(parts[3]) : null;
                    if (!isNaN(lat) && !isNaN(lon) && !isNaN(val)) {
                        pts.push({ lat, lon, valor: val, profundidad: isNaN(prof) ? null : prof });
                    }
                }
            }
            return pts;
        };

        let parsedPoints = [];
        if (fileInput && fileInput.files && fileInput.files[0]) {
            const file = fileInput.files[0];
            const text = await file.text();
            if (file.name.endsWith('.json') || file.name.endsWith('.geojson')) {
                try {
                    const gj = JSON.parse(text);
                    const feats = gj.features || (Array.isArray(gj) ? gj : []);
                    feats.forEach(f => {
                        const geom = f.geometry || f;
                        const props = f.properties || {};
                        if (geom.type === 'Point' && Array.isArray(geom.coordinates)) {
                            parsedPoints.push({
                                lat: geom.coordinates[1],
                                lon: geom.coordinates[0],
                                valor: props.valor != null ? props.valor : (props.value != null ? props.value : (props.amplitude || 100)),
                                profundidad: props.profundidad != null ? props.profundidad : (props.depth || null)
                            });
                        }
                    });
                } catch (e) {
                    parsedPoints = parseLines(text);
                }
            } else {
                parsedPoints = parseLines(text);
            }
        } else if (rawText) {
            parsedPoints = parseLines(rawText);
        }

        if (parsedPoints.length === 0) {
            alert('No se pudieron extraer puntos con formato (lat, lon, valor). Verifica los datos.');
            return;
        }

        const vals = parsedPoints.map(p => p.valor);
        const minVal = Math.min(...vals);
        const maxVal = Math.max(...vals);

        const payload = {
            nombre: titulo,
            tipo: tipo,
            descripcion: `Prospección terrestre de ${tipo} (${unidad}) con ${parsedPoints.length} puntos.`,
            archivo_origen: (fileInput && fileInput.files && fileInput.files[0]) ? fileInput.files[0].name : 'Entrada manual',
            unidad_medida: unidad,
            min_val: minVal,
            max_val: maxVal,
            puntos_json: parsedPoints,
            bounds: [
                [Math.min(...parsedPoints.map(p => p.lat)), Math.min(...parsedPoints.map(p => p.lon))],
                [Math.max(...parsedPoints.map(p => p.lat)), Math.max(...parsedPoints.map(p => p.lon))]
            ],
            opacidad: 0.85,
            visible: 1
        };

        try {
            const resp = await fetch('/api/capas-geofisica/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (resp.ok) {
                const modal = document.getElementById('modal-import-otras-medidas');
                if (modal) modal.style.display = 'none';
                if (window.showToast) {
                    window.showToast(`✅ Capa "${titulo}" importada con éxito (${parsedPoints.length} medidas).`);
                }
                if (window.dataLoader) {
                    await window.dataLoader.loadLayers();
                    this.renderLayers(window.dataLoader.layers, document.getElementById('layers-container'));
                }
            } else {
                alert('Error al guardar la capa en SQLite.');
            }
        } catch (e) {
            alert('Error de red al importar medidas: ' + e);
        }
    }

    startAreaVertexEditing(areaId, onSaveCallback) {
        this.stopAreaVertexEditing();

        const feat = (this.areaFeatures || []).find(a => a.id === areaId);
        if (!feat || !feat.coords || feat.coords.length < 3) {
            alert('No se encontraron coordenadas poligonales para esta área.');
            return;
        }

        const hud = document.getElementById('area-vertex-hud');
        if (hud) {
            hud.style.display = 'flex';
            const nameEl = document.getElementById('area-vertex-hud-name');
            if (nameEl) nameEl.textContent = feat.title || feat.id;
        }

        this.vertexHandlesLayer = L.layerGroup().addTo(this.map);
        let currentCoords = JSON.parse(JSON.stringify(feat.coords));

        // Create temporary outline polygon
        this.editingPolygon = L.polygon(currentCoords, {
            color: '#f59e0b',
            weight: 3,
            dashArray: '4, 4',
            fillColor: '#f59e0b',
            fillOpacity: 0.25
        }).addTo(this.vertexHandlesLayer);

        // Fit map bounds
        this.map.fitBounds(this.editingPolygon.getBounds(), { padding: [60, 60] });

        // Create draggable handles at each vertex
        currentCoords.forEach((coord, idx) => {
            const marker = L.marker([coord[0], coord[1]], {
                draggable: true,
                icon: L.divIcon({
                    className: 'area-vertex-marker',
                    html: `<div class="area-vertex-handle" title="Vértice ${idx + 1}: arrastra para mover"></div>`,
                    iconSize: [14, 14],
                    iconAnchor: [7, 7]
                })
            });

            marker.on('drag', (e) => {
                const latlng = e.target.getLatLng();
                currentCoords[idx] = [latlng.lat, latlng.lng];
                if (this.editingPolygon) {
                    this.editingPolygon.setLatLngs(currentCoords);
                }
            });

            this.vertexHandlesLayer.addLayer(marker);
        });

        // Wire HUD buttons
        const btnSave = document.getElementById('btn-area-vertex-save');
        const btnCancel = document.getElementById('btn-area-vertex-cancel');

        if (btnSave) {
            btnSave.onclick = async () => {
                btnSave.disabled = true;
                btnSave.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Guardando...';
                try {
                    if (typeof onSaveCallback === 'function') {
                        await onSaveCallback(areaId, currentCoords);
                    } else {
                        // Default save to SQLite
                        const resp = await fetch('/api/areas-estructurales/save', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                id: areaId,
                                nombre: feat.title,
                                categoria: feat.type || 'estructura',
                                descripcion: feat.desc || '',
                                polygon_coords: currentCoords,
                                color: feat.style ? feat.style.color : '#cbd5e1',
                                fill_color: feat.style ? feat.style.fillColor : '#64748b',
                                fill_opacity: feat.style ? feat.style.fillOpacity : 0.25,
                                dash_array: feat.style ? feat.style.dashArray : null,
                                visible: 1
                            })
                        });
                        if (!resp.ok) throw new Error('Error en el servidor al guardar vértices');
                        if (window.showToast) window.showToast(`✅ Vértices de "${feat.title}" actualizados en SQLite.`);
                        if (window.dataLoader) {
                            await window.dataLoader.loadLayers();
                            this.renderLayers(window.dataLoader.layers, document.getElementById('layers-container'));
                        }
                    }
                } catch (err) {
                    alert('Error guardando vértices: ' + err.message);
                } finally {
                    btnSave.disabled = false;
                    btnSave.innerHTML = '<i class="fa-solid fa-check"></i> Guardar Vértices';
                    this.stopAreaVertexEditing();
                }
            };
        }

        if (btnCancel) {
            btnCancel.onclick = () => {
                this.stopAreaVertexEditing();
            };
        }
    }

    stopAreaVertexEditing() {
        const hud = document.getElementById('area-vertex-hud');
        if (hud) hud.style.display = 'none';

        if (this.vertexHandlesLayer) {
            this.map.removeLayer(this.vertexHandlesLayer);
            this.vertexHandlesLayer = null;
        }
        this.editingPolygon = null;
    }

    setLayerVisibility(grpKey, visible) {
        const grp = this.layerGroups[grpKey];
        if (!grp) return;
        if (visible && !this.map.hasLayer(grp)) {
            this.map.addLayer(grp);
        } else if (!visible && this.map.hasLayer(grp)) {
            this.map.removeLayer(grp);
        }
        const chk = document.getElementById(`layer-chk-${grpKey}`);
        if (chk) chk.checked = visible;
    }

    flyTo(coords, zoom = 17) {
        if (!this.map) return;
        this.map.flyTo(coords, zoom, { duration: 1.2 });
    }

    fitPoints(points) {
        if (!this.map || !points || points.length === 0) return;
        const bounds = L.latLngBounds(points.map(p => [p.lat, p.lon]));
        this.map.fitBounds(bounds, { padding: [40, 40], maxZoom: 18 });
    }

    exportGeoJSON(points, currentElement, threshold) {
        const filtered = points.filter(p => {
            const v = p[currentElement];
            return typeof v === 'number' && !isNaN(v) && v >= threshold;
        });

        const geojson = {
            type: 'FeatureCollection',
            features: filtered.map(p => ({
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
                properties: p
            }))
        };

        const blob = new Blob([JSON.stringify(geojson, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Tejada_Geoquimica_${currentElement}.geojson`;
        a.click();
        URL.revokeObjectURL(url);
    }
}

window.MapController = MapController;
