/**
 * overlay-controller.js - Georeferenced Image Overlays with Canvas Chroma Key & GCP Alignment
 * Tejada la Vieja - Arqueología 4.0
 */

class OverlayController {
    constructor(mapController) {
        this.mapController = mapController;
        this.layers = [];
        this.leafletOverlays = {};
        this.canvasCache = {};
        this.activeGCPs = [];
        this.isCalibrating = false;
        this.calibratingLayer = null;
    }

    init() {
        this.setupCustomPane();
        this.loadLayers();
        this.bindEvents();
        return this;
    }

    setupCustomPane() {
        if (!this.mapController || !this.mapController.map) return;
        const map = this.mapController.map;
        if (!map.getPane('croquisPane')) {
            const pane = map.createPane('croquisPane');
            // Z-index: above satellite tileLayer (200), below vector polygons (400) and markers (450)
            pane.style.zIndex = '320';
            pane.style.pointerEvents = 'none';
        }
    }

    async loadLayers() {
        let capasData = null;
        try {
            const resp = await fetch('/api/capas-imagen');
            if (resp.ok) {
                const json = await resp.json();
                capasData = json.capas_imagen;
            }
        } catch (e) {
            console.warn('API /api/capas-imagen no disponible, usando fallback local:', e);
        }

        if (!capasData && window.SQLITE_CAPAS_IMAGEN) {
            capasData = window.SQLITE_CAPAS_IMAGEN;
        }

        if (Array.isArray(capasData)) {
            this.layers = capasData.sort((a, b) => (a.orden || 1) - (b.orden || 1));
            this.renderAllOverlays();
            this.renderControlPanel();
        }
    }

    renderAllOverlays() {
        if (!this.mapController || !this.mapController.map) return;

        // Clear existing overlays
        Object.keys(this.leafletOverlays).forEach(id => {
            const ov = this.leafletOverlays[id];
            if (ov && this.mapController.map.hasLayer(ov)) {
                this.mapController.map.removeLayer(ov);
            }
        });
        this.leafletOverlays = {};

        this.layers.forEach(layer => {
            if (layer.visible) {
                this.applyLayerToMap(layer);
            }
        });
    }

    parseBounds(bounds) {
        if (!bounds) return null;
        if (typeof bounds === 'string') {
            try {
                bounds = JSON.parse(bounds);
            } catch (e) {
                return null;
            }
        }
        if (Array.isArray(bounds) && bounds.length === 2) {
            return bounds;
        }
        return null;
    }

    applyLayerToMap(layer) {
        const bounds = this.parseBounds(layer.bounds);
        if (!bounds) return;

        const map = this.mapController.map;
        const self = this;

        // Process image with Chroma Key (Invisibility Color)
        this.processChromaKeyImage(layer, function(processedDataUrl) {
            if (self.leafletOverlays[layer.id]) {
                map.removeLayer(self.leafletOverlays[layer.id]);
            }

            const overlay = L.imageOverlay(processedDataUrl, bounds, {
                opacity: typeof layer.opacidad === 'number' ? layer.opacidad : 0.85,
                pane: 'croquisPane',
                interactive: false
            });

            overlay.addTo(map);
            self.leafletOverlays[layer.id] = overlay;

            // If main croquis, update mapController croquis bounds for quick zoom
            if (layer.es_croquis_principal) {
                self.mapController.croquisBounds = bounds;
            }
        });
    }

    hexToRgb(hex) {
        if (!hex) return { r: 255, g: 255, b: 255 };
        hex = hex.replace('#', '');
        if (hex.length === 3) {
            hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
        }
        const num = parseInt(hex, 16);
        return {
            r: (num >> 16) & 255,
            g: (num >> 8) & 255,
            b: num & 255
        };
    }

    processChromaKeyImage(layer, callback) {
        const cacheKey = layer.id + '_' + (layer.color_invisibilidad || 'none') + '_' + (layer.tolerancia_invisibilidad || 32);
        if (this.canvasCache[cacheKey]) {
            callback(this.canvasCache[cacheKey]);
            return;
        }

        const img = new Image();
        img.crossOrigin = 'anonymous';
        const self = this;

        img.onload = function() {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth || img.width;
            canvas.height = img.naturalHeight || img.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);

            const colorHex = layer.color_invisibilidad;
            if (colorHex) {
                const target = self.hexToRgb(colorHex);
                const tol = typeof layer.tolerancia_invisibilidad === 'number' ? layer.tolerancia_invisibilidad : 32;
                const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const data = imgData.data;
                const len = data.length;

                for (let i = 0; i < len; i += 4) {
                    const r = data[i];
                    const g = data[i + 1];
                    const b = data[i + 2];

                    const diff = Math.max(
                        Math.abs(r - target.r),
                        Math.abs(g - target.g),
                        Math.abs(b - target.b)
                    );

                    if (diff <= tol) {
                        data[i + 3] = 0; // Turn pixel transparent
                    }
                }
                ctx.putImageData(imgData, 0, 0);
            }

            const dataUrl = canvas.toDataURL('image/png');
            self.canvasCache[cacheKey] = dataUrl;
            callback(dataUrl);
        };

        img.onerror = function() {
            console.error('Error cargando imagen para overlay:', layer.imagen_url);
            // Fallback to raw URL
            callback(layer.imagen_url);
        };

        img.src = layer.imagen_url;
    }

    renderControlPanel() {
        const container = document.getElementById('image-layers-list');
        if (!container) return;

        if (this.layers.length === 0) {
            container.innerHTML = '<p style="font-size: 11px; color: var(--text-faint); padding: 8px;">No hay capas de campo configuradas.</p>';
            return;
        }

        let html = '';
        this.layers.forEach((l, idx) => {
            const isFirst = idx === 0;
            const isLast = idx === this.layers.length - 1;
            const boundsTxt = this.parseBounds(l.bounds) ? 'Georreferenciada' : 'Sin calibrar';

            html += `
            <div class="layer-item-card" data-layer-id="${l.id}" style="background: rgba(255,255,255,0.03); border: 1px solid var(--border-subtle); border-radius: 8px; padding: 10px 12px; margin-bottom: 8px;">
                <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
                    <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 12px; font-weight: 600; color: #fff;">
                        <input type="checkbox" class="layer-vis-toggle" data-id="${l.id}" ${l.visible ? 'checked' : ''}>
                        <span>${l.nombre}</span>
                    </label>
                    <div style="display: flex; gap: 4px;">
                        <button class="btn-micro btn-layer-up" data-id="${l.id}" title="Subir orden" ${isFirst ? 'disabled style="opacity: 0.3;"' : ''}>
                            <i class="fa-solid fa-arrow-up"></i>
                        </button>
                        <button class="btn-micro btn-layer-down" data-id="${l.id}" title="Bajar orden" ${isLast ? 'disabled style="opacity: 0.3;"' : ''}>
                            <i class="fa-solid fa-arrow-down"></i>
                        </button>
                    </div>
                </div>

                <div style="display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: var(--text-secondary); margin-bottom: 6px;">
                    <span>Estado: <strong style="color: #38bdf8;">${boundsTxt}</strong></span>
                    <div style="display: flex; gap: 6px;">
                        <button class="btn-micro btn-calibrate-layer" data-id="${l.id}" style="background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3);" title="Calibrar por 3 o 4 Esquinas o puntos GCP">
                            <i class="fa-solid fa-vector-square"></i> Calibrar 4 Esquinas
                        </button>
                        <button class="btn-micro btn-delete-layer" data-id="${l.id}" style="background: rgba(239, 68, 68, 0.15); color: #ef4444; border: 1px solid rgba(239, 68, 68, 0.3);" title="Eliminar Capa de la Librería">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>
                    </div>
                </div>

                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 11px; margin-top: 6px; padding-top: 6px; border-top: 1px dashed rgba(255,255,255,0.07);">
                    <div>
                        <span style="color: var(--text-faint); display: block; margin-bottom: 2px;">Opacidad (${Math.round((l.opacidad || 0.85) * 100)}%)</span>
                        <input type="range" class="layer-opacity-slider" data-id="${l.id}" min="0.1" max="1" step="0.05" value="${l.opacidad || 0.85}" style="width: 100%;">
                    </div>
                    <div>
                        <span style="color: var(--text-faint); display: block; margin-bottom: 2px;">Color Transparente</span>
                        <div style="display: flex; align-items: center; gap: 6px;">
                            <input type="color" class="layer-color-picker" data-id="${l.id}" value="${l.color_invisibilidad || '#ffffff'}" style="width: 28px; height: 22px; padding: 0; border: none; cursor: pointer; border-radius: 4px;">
                            <span style="font-size: 10px; color: var(--text-secondary);">${l.color_invisibilidad || '#ffffff'}</span>
                        </div>
                    </div>
                </div>
            </div>
            `;
        });

        container.innerHTML = html;
        this.bindPanelEvents();
    }

    bindPanelEvents() {
        const self = this;

        // Visibility Toggles
        document.querySelectorAll('.layer-vis-toggle').forEach(chk => {
            chk.onchange = function() {
                const id = parseInt(this.getAttribute('data-id'), 10);
                const layer = self.layers.find(l => l.id === id);
                if (layer) {
                    layer.visible = this.checked ? 1 : 0;
                    self.saveLayer(layer, false);
                    self.renderAllOverlays();
                }
            };
        });

        // Opacity Sliders
        document.querySelectorAll('.layer-opacity-slider').forEach(sli => {
            sli.oninput = function() {
                const id = parseInt(this.getAttribute('data-id'), 10);
                const val = parseFloat(this.value);
                const layer = self.layers.find(l => l.id === id);
                if (layer) {
                    layer.opacidad = val;
                    if (self.leafletOverlays[id]) {
                        self.leafletOverlays[id].setOpacity(val);
                    }
                }
            };
            sli.onchange = function() {
                const id = parseInt(this.getAttribute('data-id'), 10);
                const layer = self.layers.find(l => l.id === id);
                if (layer) {
                    self.saveLayer(layer, false);
                }
            };
        });

        // Color Pickers
        document.querySelectorAll('.layer-color-picker').forEach(cp => {
            cp.onchange = function() {
                const id = parseInt(this.getAttribute('data-id'), 10);
                const val = this.value;
                const layer = self.layers.find(l => l.id === id);
                if (layer) {
                    layer.color_invisibilidad = val;
                    // Invalidate cache
                    self.canvasCache = {};
                    self.saveLayer(layer, false);
                    self.renderAllOverlays();
                }
            };
        });

        // Layer Order Up
        document.querySelectorAll('.btn-layer-up').forEach(btn => {
            btn.onclick = function() {
                const id = parseInt(this.getAttribute('data-id'), 10);
                const idx = self.layers.findIndex(l => l.id === id);
                if (idx > 0) {
                    const temp = self.layers[idx];
                    self.layers[idx] = self.layers[idx - 1];
                    self.layers[idx - 1] = temp;
                    self.updateLayersOrder();
                }
            };
        });

        // Layer Order Down
        document.querySelectorAll('.btn-layer-down').forEach(btn => {
            btn.onclick = function() {
                const id = parseInt(this.getAttribute('data-id'), 10);
                const idx = self.layers.findIndex(l => l.id === id);
                if (idx >= 0 && idx < self.layers.length - 1) {
                    const temp = self.layers[idx];
                    self.layers[idx] = self.layers[idx + 1];
                    self.layers[idx + 1] = temp;
                    self.updateLayersOrder();
                }
            };
        });

        // Calibrate GCP / 4 Corners Button
        document.querySelectorAll('.btn-calibrate-layer').forEach(btn => {
            btn.onclick = function() {
                const id = parseInt(this.getAttribute('data-id'), 10);
                const layer = self.layers.find(l => l.id === id);
                if (layer) {
                    self.startCalibration(layer);
                }
            };
        });

        // Delete Layer Button
        document.querySelectorAll('.btn-delete-layer').forEach(btn => {
            btn.onclick = async function() {
                const id = parseInt(this.getAttribute('data-id'), 10);
                const layer = self.layers.find(l => l.id === id);
                if (!layer) return;
                if (!confirm(`¿Deseas eliminar la capa "${layer.nombre}" de la librería de campo?`)) return;
                await self.deleteLayer(id);
            };
        });
    }

    async deleteLayer(id) {
        if (this.leafletOverlays[id]) {
            this.mapController.map.removeLayer(this.leafletOverlays[id]);
            delete this.leafletOverlays[id];
        }
        this.layers = this.layers.filter(l => l.id !== id);
        try {
            await fetch('/api/capas-imagen/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id })
            });
        } catch (e) {
            console.warn('Error eliminando capa en SQLite:', e);
        }
        this.renderAllOverlays();
        this.renderControlPanel();
    }

    async updateLayersOrder() {
        const orderList = this.layers.map((l, i) => {
            l.orden = i + 1;
            return { id: l.id, orden: i + 1 };
        });

        try {
            await fetch('/api/capas-imagen/orden', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ orden_list: orderList })
            });
        } catch (e) {
            console.warn('Error sincronizando orden de capas:', e);
        }

        this.renderAllOverlays();
        this.renderControlPanel();
    }

    async saveLayer(layer, reRender = true) {
        try {
            const resp = await fetch('/api/capas-imagen/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(layer)
            });
            if (resp.ok) {
                const data = await resp.json();
                if (!layer.id && data.id) {
                    layer.id = data.id;
                }
            }
        } catch (e) {
            console.warn('Error guardando capa en SQLite:', e);
        }

        if (reRender) {
            this.renderAllOverlays();
            this.renderControlPanel();
        }
    }

    bindEvents() {
        const self = this;

        // Button to open Image Layers Panel
        const btnOpenLayers = document.getElementById('btn-open-field-layers');
        if (btnOpenLayers) {
            btnOpenLayers.onclick = function() {
                const modal = document.getElementById('modal-field-layers');
                if (modal) modal.style.display = 'flex';
            };
        }

        // Quick Zoom to Croquis Button in map control or navbar
        const btnZoomCroquis = document.getElementById('btn-zoom-croquis');
        if (btnZoomCroquis) {
            btnZoomCroquis.onclick = function() {
                self.zoomToCroquis();
            };
        }

        // Action Bar in Field Layers: Open Alta Capa Modal
        const btnOpenAlta = document.getElementById('btn-open-alta-capa');
        if (btnOpenAlta) {
            btnOpenAlta.onclick = function() {
                self.openAltaCapaModal();
            };
        }

        // Action Bar in Field Layers: Quick Snapshot Button
        const btnQuickSnap = document.getElementById('btn-snapshot-map-quick');
        if (btnQuickSnap) {
            btnQuickSnap.onclick = function() {
                self.captureCurrentMapAsLayer();
            };
        }

        // Alta Capa: Mode Switchers
        const btnModeFile = document.getElementById('btn-capa-mode-file');
        const btnModeUrl = document.getElementById('btn-capa-mode-url');
        const btnModeSnap = document.getElementById('btn-capa-mode-snapshot');

        const boxFile = document.getElementById('box-capa-file');
        const boxUrl = document.getElementById('box-capa-url');
        const boxSnap = document.getElementById('box-capa-snapshot');
        const boxPreview = document.getElementById('box-capa-preview');
        const imgPreview = document.getElementById('img-capa-preview');

        self.altaCapaMode = 'file';

        if (btnModeFile) {
            btnModeFile.onclick = function() {
                self.altaCapaMode = 'file';
                btnModeFile.style.background = 'rgba(6,182,212,0.2)';
                btnModeFile.style.borderColor = '#06b6d4';
                btnModeFile.style.color = '#38bdf8';

                if (btnModeUrl) { btnModeUrl.style.background = ''; btnModeUrl.style.borderColor = ''; btnModeUrl.style.color = ''; }
                if (btnModeSnap) { btnModeSnap.style.background = ''; btnModeSnap.style.borderColor = ''; btnModeSnap.style.color = ''; }

                if (boxFile) boxFile.style.display = 'block';
                if (boxUrl) boxUrl.style.display = 'none';
                if (boxSnap) boxSnap.style.display = 'none';

                if (self.currentUploadedDataUrl && imgPreview) {
                    imgPreview.src = self.currentUploadedDataUrl;
                    if (boxPreview) boxPreview.style.display = 'block';
                }
            };
        }

        if (btnModeUrl) {
            btnModeUrl.onclick = function() {
                self.altaCapaMode = 'url';
                btnModeUrl.style.background = 'rgba(6,182,212,0.2)';
                btnModeUrl.style.borderColor = '#06b6d4';
                btnModeUrl.style.color = '#38bdf8';

                if (btnModeFile) { btnModeFile.style.background = ''; btnModeFile.style.borderColor = ''; btnModeFile.style.color = ''; }
                if (btnModeSnap) { btnModeSnap.style.background = ''; btnModeSnap.style.borderColor = ''; btnModeSnap.style.color = ''; }

                if (boxFile) boxFile.style.display = 'none';
                if (boxUrl) boxUrl.style.display = 'block';
                if (boxSnap) boxSnap.style.display = 'none';

                const urlVal = document.getElementById('input-capa-url')?.value.trim();
                if (urlVal && imgPreview) {
                    imgPreview.src = urlVal;
                    if (boxPreview) boxPreview.style.display = 'block';
                }
            };
        }

        if (btnModeSnap) {
            btnModeSnap.onclick = function() {
                self.altaCapaMode = 'snapshot';
                btnModeSnap.style.background = 'rgba(245,158,11,0.25)';
                btnModeSnap.style.borderColor = '#f59e0b';
                btnModeSnap.style.color = '#f59e0b';

                if (btnModeFile) { btnModeFile.style.background = ''; btnModeFile.style.borderColor = ''; btnModeFile.style.color = ''; }
                if (btnModeUrl) { btnModeUrl.style.background = ''; btnModeUrl.style.borderColor = ''; btnModeUrl.style.color = ''; }

                if (boxFile) boxFile.style.display = 'none';
                if (boxUrl) boxUrl.style.display = 'none';
                if (boxSnap) boxSnap.style.display = 'block';

                // Automatically generate snapshot preview
                const snap = self.generateMapSnapshotDataUrl();
                self.currentSnapshotDataUrl = snap.dataUrl;
                self.currentSnapshotBounds = snap.bounds;
                if (imgPreview && snap.dataUrl) {
                    imgPreview.src = snap.dataUrl;
                    if (boxPreview) boxPreview.style.display = 'block';
                }
                const nameInput = document.getElementById('input-capa-nombre');
                if (nameInput && !nameInput.value) {
                    nameInput.value = 'Captura Campo ' + new Date().toLocaleTimeString();
                }
            };
        }

        // File Input Change (FileReader)
        const inputFile = document.getElementById('input-capa-file');
        if (inputFile) {
            inputFile.onchange = function(e) {
                const file = e.target.files && e.target.files[0];
                if (file) {
                    const reader = new FileReader();
                    reader.onload = function(evt) {
                        self.currentUploadedDataUrl = evt.target.result;
                        if (imgPreview) imgPreview.src = evt.target.result;
                        if (boxPreview) boxPreview.style.display = 'block';
                        const lbl = document.getElementById('label-capa-file-chosen');
                        if (lbl) lbl.textContent = `${file.name} (${Math.round(file.size / 1024)} KB)`;
                        const nameInput = document.getElementById('input-capa-nombre');
                        if (nameInput && !nameInput.value) {
                            nameInput.value = file.name.replace(/\.[^/.]+$/, "");
                        }
                    };
                    reader.readAsDataURL(file);
                }
            };
        }

        // URL Input Change
        const inputUrl = document.getElementById('input-capa-url');
        if (inputUrl) {
            inputUrl.oninput = function() {
                const url = this.value.trim();
                if (url && imgPreview) {
                    imgPreview.src = url;
                    if (boxPreview) boxPreview.style.display = 'block';
                }
            };
        }

        // Save New Layer Button
        const btnSaveNuevaCapa = document.getElementById('btn-guardar-nueva-capa');
        if (btnSaveNuevaCapa) {
            btnSaveNuevaCapa.onclick = async function() {
                await self.saveNuevaCapaFromForm();
            };
        }
    }

    openAltaCapaModal() {
        const modal = document.getElementById('modal-alta-capa-campo');
        if (!modal) return;

        // Reset inputs
        const nameInput = document.getElementById('input-capa-nombre');
        if (nameInput) nameInput.value = '';
        const urlInput = document.getElementById('input-capa-url');
        if (urlInput) urlInput.value = '';
        const fileInput = document.getElementById('input-capa-file');
        if (fileInput) fileInput.value = '';
        const lblChosen = document.getElementById('label-capa-file-chosen');
        if (lblChosen) lblChosen.textContent = 'Ningún archivo seleccionado';
        const boxPreview = document.getElementById('box-capa-preview');
        if (boxPreview) boxPreview.style.display = 'none';

        this.currentUploadedDataUrl = null;
        this.currentSnapshotDataUrl = null;

        // Trigger file mode default
        const btnModeFile = document.getElementById('btn-capa-mode-file');
        if (btnModeFile) btnModeFile.click();

        modal.style.display = 'flex';
    }

    async saveNuevaCapaFromForm() {
        const nameInput = document.getElementById('input-capa-nombre');
        const nombre = (nameInput ? nameInput.value.trim() : '') || ('Capa de Campo ' + (this.layers.length + 1));

        let imageUrl = '';
        let initialBounds = null;

        if (this.altaCapaMode === 'file') {
            imageUrl = this.currentUploadedDataUrl;
            if (!imageUrl) {
                alert('Por favor selecciona una imagen local desde tu ordenador.');
                return;
            }
        } else if (this.altaCapaMode === 'url') {
            imageUrl = document.getElementById('input-capa-url')?.value.trim();
            if (!imageUrl) {
                alert('Por favor introduce una URL o ruta válida para la imagen.');
                return;
            }
        } else if (this.altaCapaMode === 'snapshot') {
            if (!this.currentSnapshotDataUrl) {
                const snap = this.generateMapSnapshotDataUrl();
                this.currentSnapshotDataUrl = snap.dataUrl;
                this.currentSnapshotBounds = snap.bounds;
            }
            imageUrl = this.currentSnapshotDataUrl;
            initialBounds = this.currentSnapshotBounds;
        }

        const methodEl = document.querySelector('input[name="capa-georef-method"]:checked');
        const georefMethod = methodEl ? methodEl.value : 'viewport';

        if (!initialBounds) {
            if (georefMethod === 'oppidum') {
                initialBounds = [[37.49631, -6.36332], [37.49683, -6.36244]];
            } else {
                // Viewport or calibrate_corners
                if (this.mapController && this.mapController.map) {
                    const b = this.mapController.map.getBounds();
                    initialBounds = [
                        [Math.round(b.getSouth() * 1000000) / 1000000, Math.round(b.getWest() * 1000000) / 1000000],
                        [Math.round(b.getNorth() * 1000000) / 1000000, Math.round(b.getEast() * 1000000) / 1000000]
                    ];
                } else {
                    initialBounds = [[37.49631, -6.36332], [37.49683, -6.36244]];
                }
            }
        }

        const opacidad = parseFloat(document.getElementById('input-capa-opacidad')?.value) || 0.85;
        const colorInv = document.getElementById('input-capa-color-inv')?.value || '#ffffff';

        const newLayer = {
            id: Date.now(),
            nombre: nombre,
            imagen_url: imageUrl,
            bounds: initialBounds,
            opacidad: opacidad,
            color_invisibilidad: colorInv,
            tolerancia_invisibilidad: 32,
            visible: 1,
            orden: this.layers.length + 1,
            es_croquis_principal: 0
        };

        this.layers.push(newLayer);
        await this.saveLayer(newLayer, true);

        // Close alta modal
        const modal = document.getElementById('modal-alta-capa-campo');
        if (modal) modal.style.display = 'none';

        // If calibrate_corners was selected, directly launch calibration
        if (georefMethod === 'calibrate_corners') {
            this.startCalibration(newLayer);
        } else {
            alert(`✅ Capa "${nombre}" integrada con éxito en la librería.`);
        }
    }

    generateMapSnapshotDataUrl() {
        if (!this.mapController || !this.mapController.map) return { dataUrl: '', bounds: null };
        const map = this.mapController.map;
        const b = map.getBounds();
        const bounds = [
            [b.getSouth(), b.getWest()],
            [b.getNorth(), b.getEast()]
        ];

        const container = map.getContainer();
        const width = container.clientWidth || 900;
        const height = container.clientHeight || 650;

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');

        // 1. Draw base tactical canvas background
        const grad = ctx.createLinearGradient(0, 0, 0, height);
        grad.addColorStop(0, '#0f172a');
        grad.addColorStop(1, '#020617');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);

        // 2. Try drawing visible tile images if CORS permits
        try {
            const tiles = container.querySelectorAll('.leaflet-tile-pane img');
            tiles.forEach(img => {
                if (img.complete && img.naturalWidth > 0) {
                    const rect = img.getBoundingClientRect();
                    const containerRect = container.getBoundingClientRect();
                    const dx = rect.left - containerRect.left;
                    const dy = rect.top - containerRect.top;
                    try {
                        ctx.drawImage(img, dx, dy, rect.width, rect.height);
                    } catch (e) {
                        // Tainted tile, ignore
                    }
                }
            });
        } catch (e) {
            console.warn('Tiles drawing skipped:', e);
        }

        // 3. Draw active image overlays (like croquis.jpg)
        try {
            const overlays = container.querySelectorAll('.leaflet-image-layer');
            overlays.forEach(img => {
                if (img.complete && img.naturalWidth > 0) {
                    const rect = img.getBoundingClientRect();
                    const containerRect = container.getBoundingClientRect();
                    const dx = rect.left - containerRect.left;
                    const dy = rect.top - containerRect.top;
                    ctx.save();
                    ctx.globalAlpha = parseFloat(img.style.opacity || '1');
                    ctx.drawImage(img, dx, dy, rect.width, rect.height);
                    ctx.restore();
                }
            });
        } catch (e) {
            console.warn('Overlays drawing skipped:', e);
        }

        // 4. Draw archaeological UEs (polygons)
        if (window.stratigraphyCtrl && Array.isArray(window.stratigraphyCtrl.unidades)) {
            window.stratigraphyCtrl.unidades.forEach(u => {
                let coords = u.polygon_coords;
                if (typeof coords === 'string') {
                    try { coords = JSON.parse(coords); } catch (e) { coords = null; }
                }
                if (Array.isArray(coords) && coords.length > 2) {
                    ctx.beginPath();
                    coords.forEach((pt, idx) => {
                        const px = map.latLngToContainerPoint([pt[0], pt[1]]);
                        if (idx === 0) ctx.moveTo(px.x, px.y);
                        else ctx.lineTo(px.x, px.y);
                    });
                    ctx.closePath();
                    ctx.fillStyle = u.color_mapa ? `${u.color_mapa}40` : 'rgba(56, 189, 248, 0.25)';
                    ctx.fill();
                    ctx.lineWidth = 2;
                    ctx.strokeStyle = u.color_mapa || '#38bdf8';
                    ctx.stroke();

                    // Center label
                    try {
                        const center = map.latLngToContainerPoint([coords[0][0], coords[0][1]]);
                        ctx.font = 'bold 11px Inter, sans-serif';
                        ctx.fillStyle = '#ffffff';
                        ctx.fillText(`UE ${u.id}`, center.x + 4, center.y - 4);
                    } catch (e) {}
                }
            });
        }

        // 5. Draw Bolsas and Inventario points
        if (window.stratigraphyCtrl && Array.isArray(window.stratigraphyCtrl.bolsas)) {
            window.stratigraphyCtrl.bolsas.forEach(b => {
                if (b.lat != null && b.lon != null) {
                    const px = map.latLngToContainerPoint([b.lat, b.lon]);
                    ctx.beginPath();
                    ctx.arc(px.x, px.y, 5, 0, Math.PI * 2);
                    ctx.fillStyle = '#38bdf8';
                    ctx.fill();
                    ctx.lineWidth = 1.5;
                    ctx.strokeStyle = '#ffffff';
                    ctx.stroke();
                }
            });
        }

        // 6. Draw North arrow and scale watermark
        ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
        ctx.fillRect(10, height - 34, 210, 24);
        ctx.fillStyle = '#38bdf8';
        ctx.font = 'bold 10px JetBrains Mono, monospace';
        ctx.fillText(`TEJADA LA VIEJA · ${new Date().toLocaleDateString()}`, 16, height - 18);

        let dataUrl = '';
        try {
            dataUrl = canvas.toDataURL('image/png');
        } catch (taintErr) {
            console.warn('Canvas was tainted by tile CORS. Generating clean vector fallback snapshot...', taintErr);
            const cleanCanvas = document.createElement('canvas');
            cleanCanvas.width = width;
            cleanCanvas.height = height;
            const cCtx = cleanCanvas.getContext('2d');
            const cGrad = cCtx.createLinearGradient(0, 0, 0, height);
            cGrad.addColorStop(0, '#111827');
            cGrad.addColorStop(1, '#030712');
            cCtx.fillStyle = cGrad;
            cCtx.fillRect(0, 0, width, height);

            if (window.stratigraphyCtrl && Array.isArray(window.stratigraphyCtrl.unidades)) {
                window.stratigraphyCtrl.unidades.forEach(u => {
                    let coords = u.polygon_coords;
                    if (typeof coords === 'string') {
                        try { coords = JSON.parse(coords); } catch (e) { coords = null; }
                    }
                    if (Array.isArray(coords) && coords.length > 2) {
                        cCtx.beginPath();
                        coords.forEach((pt, idx) => {
                            const px = map.latLngToContainerPoint([pt[0], pt[1]]);
                            if (idx === 0) cCtx.moveTo(px.x, px.y);
                            else cCtx.lineTo(px.x, px.y);
                        });
                        cCtx.closePath();
                        cCtx.fillStyle = u.color_mapa ? `${u.color_mapa}40` : 'rgba(56, 189, 248, 0.3)';
                        cCtx.fill();
                        cCtx.lineWidth = 2;
                        cCtx.strokeStyle = u.color_mapa || '#38bdf8';
                        cCtx.stroke();
                    }
                });
            }
            cCtx.fillStyle = '#38bdf8';
            cCtx.font = 'bold 10px JetBrains Mono, monospace';
            cCtx.fillText(`TEJADA LA VIEJA (VECTOR) · ${new Date().toLocaleDateString()}`, 16, height - 18);
            dataUrl = cleanCanvas.toDataURL('image/png');
        }

        return { dataUrl, bounds };
    }

    async captureCurrentMapAsLayer(customName) {
        const snap = this.generateMapSnapshotDataUrl();
        if (!snap.dataUrl) {
            alert('No se pudo generar la captura del mapa.');
            return;
        }

        const name = customName || ('Captura Mapa ' + new Date().toLocaleTimeString());
        const newLayer = {
            id: Date.now(),
            nombre: name,
            imagen_url: snap.dataUrl,
            bounds: snap.bounds,
            opacidad: 0.9,
            color_invisibilidad: '#000000',
            tolerancia_invisibilidad: 16,
            visible: 1,
            orden: this.layers.length + 1,
            es_croquis_principal: 0
        };

        this.layers.push(newLayer);
        await this.saveLayer(newLayer, true);
        alert(`📸 Se ha capturado el mapa y registrado como nueva capa de campo: "${name}".`);
    }

    zoomToCroquis() {
        if (!this.mapController || !this.mapController.map) return;
        const mainCroquis = this.layers.find(l => l.es_croquis_principal && l.bounds) || this.layers.find(l => l.bounds);
        if (mainCroquis && mainCroquis.bounds) {
            const bounds = this.parseBounds(mainCroquis.bounds);
            if (bounds) {
                this.mapController.map.flyToBounds(bounds, {
                    padding: [40, 40],
                    maxZoom: 21,
                    duration: 1.2
                });
                return;
            }
        }

        // Fallback to center of Tejada la Vieja excavation
        this.mapController.map.flyTo([37.49655, -6.36290], 17, { duration: 1.2 });
    }

    /**
     * Non-blocking Live Croquis Transformer & Ground Control Point (GCP) Calibrator
     * The Leaflet map stays 100% visible, zoomable, and interactive at all times.
     */
    startCalibration(layer) {
        this.isCalibrating = true;
        this.calibratingLayer = layer;
        this.activeGCPs = [];
        this.pendingCorner = null;

        // Save reference to original bounds for content transformation
        const parsed = this.parseBounds(layer.bounds);
        if (parsed) {
            this.originalBounds = JSON.parse(JSON.stringify(parsed));
        } else if (this.mapController && this.mapController.map) {
            const b = this.mapController.map.getBounds();
            this.originalBounds = [
                [Math.round(b.getSouth() * 1000000) / 1000000, Math.round(b.getWest() * 1000000) / 1000000],
                [Math.round(b.getNorth() * 1000000) / 1000000, Math.round(b.getEast() * 1000000) / 1000000]
            ];
        } else {
            this.originalBounds = [[37.49631, -6.36332], [37.49683, -6.36244]];
        }
        this.currentLiveBounds = JSON.parse(JSON.stringify(this.originalBounds));
        layer.bounds = this.currentLiveBounds;

        if (!this.leafletOverlays[layer.id]) {
            this.applyLayerToMap(layer);
        }

        this.liveOffsetLat = 0.0;
        this.liveOffsetLon = 0.0;
        this.liveScale = 1.0;
        this.liveRotation = 0;

        // Close layers modal if open
        const layersModal = document.getElementById('modal-field-layers');
        if (layersModal) layersModal.style.display = 'none';

        // Open Docked Panel
        const dockPanel = document.getElementById('croquis-dock-panel');
        if (dockPanel) {
            dockPanel.style.display = 'flex';
            const thumb = document.getElementById('croquis-dock-img-thumb');
            if (thumb) thumb.src = layer.imagen_url;

            const titleEl = document.getElementById('croquis-dock-title');
            if (titleEl) titleEl.textContent = `Ajustar: ${layer.nombre}`;

            const scaleSlider = document.getElementById('slider-croquis-scale');
            if (scaleSlider) scaleSlider.value = '100';
            const scaleVal = document.getElementById('croquis-scale-val');
            if (scaleVal) scaleVal.textContent = '100%';

            const rotSlider = document.getElementById('slider-croquis-rot');
            if (rotSlider) rotSlider.value = '0';
            const rotVal = document.getElementById('croquis-rot-val');
            if (rotVal) rotVal.textContent = '0°';

            const chkMove = document.getElementById('chk-croquis-move-content');
            if (chkMove) chkMove.checked = true; // Checked by default as requested

            document.querySelectorAll('.btn-dock-corner').forEach(b => {
                b.style.background = '';
                b.style.borderColor = '';
            });
            const hint = document.getElementById('dock-corner-hint');
            if (hint) hint.textContent = 'Pulsa una esquina o haz clic en la foto, luego en el mapa.';

            this.renderGCPStatus('Usa las 4 esquinas, los controles de flecha o haz clic en la foto y luego en el mapa.');
            this.renderGCPList();
        }

        // Fly to croquis so user sees it right away
        this.mapController.map.flyToBounds(this.currentLiveBounds, { padding: [40, 40], maxZoom: 21, duration: 1 });

        this.setupLiveTransformerListeners();
    }

    setupLiveTransformerListeners() {
        const self = this;
        const imgThumb = document.getElementById('croquis-dock-img-box');
        const map = this.mapController.map;

        let pendingImagePoint = null;

        // 4-Corner Wizard Buttons
        document.querySelectorAll('.btn-dock-corner').forEach(btn => {
            btn.onclick = function() {
                const cornerIdx = parseInt(this.getAttribute('data-corner'), 10);
                self.selectCornerForCalibration(cornerIdx);
            };
        });

        // Clear GCPs Button in Dock
        const btnClear = document.getElementById('btn-dock-clear-gcps');
        if (btnClear) {
            btnClear.onclick = () => {
                self.activeGCPs = [];
                self.pendingCorner = null;
                self.renderGCPList();
                document.querySelectorAll('.gcp-pin').forEach(p => p.remove());
                self.renderGCPStatus('Puntos de control reiniciados. Pulsa una esquina para comenzar.');
                document.querySelectorAll('.btn-dock-corner').forEach(b => {
                    b.style.background = '';
                    b.style.borderColor = '';
                });
                const hint = document.getElementById('dock-corner-hint');
                if (hint) hint.textContent = 'Pulsa una esquina o haz clic en la foto, luego en el mapa.';
            };
        }

        if (imgThumb) {
            imgThumb.onclick = function(e) {
                const rect = imgThumb.getBoundingClientRect();
                const xPercent = (e.clientX - rect.left) / rect.width;
                const yPercent = (e.clientY - rect.top) / rect.height;

                self.pendingCorner = null; // direct click overrides pre-selected corner
                document.querySelectorAll('.btn-dock-corner').forEach(b => {
                    b.style.background = '';
                    b.style.borderColor = '';
                });

                pendingImagePoint = {
                    x: Math.round(xPercent * 1000) / 1000,
                    y: Math.round(yPercent * 1000) / 1000,
                    pixelX: Math.round(xPercent * 1000),
                    pixelY: Math.round(yPercent * 800)
                };

                self.placePinOnImage(xPercent, yPercent);
                self.renderGCPStatus('Punto en croquis marcado. Ahora haz clic sobre las coordenadas correspondientes en el mapa de satélite.');
            };
        }

        // Map Click for GCP / 4 Corners
        const mapClickHandler = function(e) {
            if (!self.isCalibrating) return;

            let pointRecorded = null;

            if (self.pendingCorner) {
                pointRecorded = {
                    imgX: Math.round(self.pendingCorner.xPct * 1000),
                    imgY: Math.round(self.pendingCorner.yPct * 800),
                    xPct: self.pendingCorner.xPct,
                    yPct: self.pendingCorner.yPct,
                    lat: e.latlng.lat,
                    lon: e.latlng.lng,
                    label: self.pendingCorner.name
                };
                self.pendingCorner = null;
                const hint = document.getElementById('dock-corner-hint');
                if (hint) hint.textContent = 'Esquina registrada con éxito. Puedes marcar la siguiente o ajustar.';
                document.querySelectorAll('.btn-dock-corner').forEach(b => {
                    b.style.background = '';
                    b.style.borderColor = '';
                });
            } else if (pendingImagePoint) {
                pointRecorded = {
                    imgX: pendingImagePoint.pixelX,
                    imgY: pendingImagePoint.pixelY,
                    xPct: pendingImagePoint.x,
                    yPct: pendingImagePoint.y,
                    lat: e.latlng.lat,
                    lon: e.latlng.lng,
                    label: 'Punto ' + (self.activeGCPs.length + 1)
                };
                pendingImagePoint = null;
            }

            if (pointRecorded) {
                const existingIdx = self.activeGCPs.findIndex(p => p.label === pointRecorded.label);
                if (existingIdx >= 0) {
                    self.activeGCPs[existingIdx] = pointRecorded;
                } else {
                    self.activeGCPs.push(pointRecorded);
                }

                self.renderGCPStatus(`Punto #${self.activeGCPs.length} (${pointRecorded.label}) fijado. Total: ${self.activeGCPs.length} puntos.`);
                self.renderGCPList();

                // If 2 or more GCPs, update live bounds
                if (self.activeGCPs.length >= 2) {
                    self.updateBoundsFromGCPs();
                }
            }
        };

        map.on('click', mapClickHandler);
        this.currentMapClickHandler = mapClickHandler;

        // Directional Panning Arrows (approx 1.5 - 2 meters per step)
        const panStep = 0.00002;
        const btnUp = document.getElementById('btn-croquis-pan-up');
        const btnDown = document.getElementById('btn-croquis-pan-down');
        const btnLeft = document.getElementById('btn-croquis-pan-left');
        const btnRight = document.getElementById('btn-croquis-pan-right');

        if (btnUp) btnUp.onclick = () => { self.liveOffsetLat += panStep; self.applyLiveTransform(); };
        if (btnDown) btnDown.onclick = () => { self.liveOffsetLat -= panStep; self.applyLiveTransform(); };
        if (btnLeft) btnLeft.onclick = () => { self.liveOffsetLon -= panStep; self.applyLiveTransform(); };
        if (btnRight) btnRight.onclick = () => { self.liveOffsetLon += panStep; self.applyLiveTransform(); };

        // Scale Slider
        const sliderScale = document.getElementById('slider-croquis-scale');
        if (sliderScale) {
            sliderScale.oninput = function() {
                self.liveScale = parseFloat(this.value) / 100;
                const lbl = document.getElementById('croquis-scale-val');
                if (lbl) lbl.textContent = `${this.value}%`;
                self.applyLiveTransform();
            };
        }

        // Rotation Slider
        const sliderRot = document.getElementById('slider-croquis-rot');
        if (sliderRot) {
            sliderRot.oninput = function() {
                self.liveRotation = parseFloat(this.value);
                const lbl = document.getElementById('croquis-rot-val');
                if (lbl) lbl.textContent = `${this.value}°`;
                self.applyLiveTransform();
            };
        }

        // Reset Original Button
        const btnReset = document.getElementById('btn-croquis-reset-original');
        if (btnReset) {
            btnReset.onclick = () => {
                self.resetCroquisToOriginal();
            };
        }

        // Save Button
        const btnSave = document.getElementById('btn-croquis-save-dock');
        if (btnSave) {
            btnSave.onclick = () => {
                self.finalizeLiveTransformation();
            };
        }

        // Close / Cancel Dock Buttons
        const btnClose = document.getElementById('btn-close-croquis-dock');
        const btnCancel = document.getElementById('btn-croquis-cancel-dock');
        if (btnClose) btnClose.onclick = () => self.stopCalibration();
        if (btnCancel) btnCancel.onclick = () => self.stopCalibration();
    }

    selectCornerForCalibration(cornerIdx) {
        const cornerDef = [
            { idx: 0, name: '1. Sup. Izq (NO)', xPct: 0, yPct: 0 },
            { idx: 1, name: '2. Sup. Der (NE)', xPct: 1, yPct: 0 },
            { idx: 2, name: '3. Inf. Der (SE)', xPct: 1, yPct: 1 },
            { idx: 3, name: '4. Inf. Izq (SO)', xPct: 0, yPct: 1 }
        ][cornerIdx];

        if (!cornerDef) return;

        this.pendingCorner = cornerDef;
        this.placePinOnImage(cornerDef.xPct, cornerDef.yPct);
        this.renderGCPStatus(`🎯 Esquina seleccionada: ${cornerDef.name}. Haz clic en el punto correspondiente en el mapa.`);
        const hint = document.getElementById('dock-corner-hint');
        if (hint) hint.innerHTML = `<span style="color: #38bdf8; font-weight: bold;">Clic en el mapa para ${cornerDef.name}</span>`;

        // Highlight button
        document.querySelectorAll('.btn-dock-corner').forEach(b => {
            if (parseInt(b.getAttribute('data-corner'), 10) === cornerIdx) {
                b.style.background = 'rgba(56, 189, 248, 0.4)';
                b.style.borderColor = '#38bdf8';
            } else {
                b.style.background = '';
                b.style.borderColor = '';
            }
        });
    }

    applyLiveTransform() {
        if (!this.calibratingLayer || !this.originalBounds) return;

        const origMinLat = this.originalBounds[0][0];
        const origMinLon = this.originalBounds[0][1];
        const origMaxLat = this.originalBounds[1][0];
        const origMaxLon = this.originalBounds[1][1];

        const centerLat = (origMinLat + origMaxLat) / 2 + this.liveOffsetLat;
        const centerLon = (origMinLon + origMaxLon) / 2 + this.liveOffsetLon;

        const halfLatSpan = ((origMaxLat - origMinLat) / 2) * this.liveScale;
        const halfLonSpan = ((origMaxLon - origMinLon) / 2) * this.liveScale;

        this.currentLiveBounds = [
            [centerLat - halfLatSpan, centerLon - halfLonSpan],
            [centerLat + halfLatSpan, centerLon + halfLonSpan]
        ];

        // Update leaflet overlay live
        const layerId = this.calibratingLayer.id;
        if (this.leafletOverlays[layerId]) {
            this.leafletOverlays[layerId].setBounds(this.currentLiveBounds);
        }
    }

    updateBoundsFromGCPs() {
        if (!this.calibratingLayer || this.activeGCPs.length < 2) return;

        // If 3 or more GCPs with corner coordinates (xPct, yPct), compute affine projective transform
        if (this.activeGCPs.length >= 3) {
            const pts = this.activeGCPs;
            const N = pts.length;
            let s1 = N, su = 0, sv = 0, suu = 0, svv = 0, suv = 0;
            let slat = 0, sulat = 0, svlat = 0;
            let slon = 0, selon = 0, svlon = 0;

            pts.forEach(p => {
                const u = typeof p.xPct === 'number' ? p.xPct : 0.5;
                const v = typeof p.yPct === 'number' ? p.yPct : 0.5;
                su += u;
                sv += v;
                suu += u * u;
                svv += v * v;
                suv += u * v;

                slat += p.lat;
                sulat += u * p.lat;
                svlat += v * p.lat;

                slon += p.lon;
                selon += u * p.lon;
                svlon += v * p.lon;
            });

            // Solve 3x3 system via Cramer's rule: A * [c0, c1, c2]^T = Y
            const det = s1 * (suu * svv - suv * suv) - su * (su * svv - sv * suv) + sv * (su * suv - sv * suu);

            if (Math.abs(det) > 1e-9) {
                const solveSystem = (y0, y1, y2) => {
                    const det0 = y0 * (suu * svv - suv * suv) - su * (y1 * svv - y2 * suv) + sv * (y1 * suv - y2 * suu);
                    const det1 = s1 * (y1 * svv - y2 * suv) - y0 * (su * svv - sv * suv) + sv * (su * y2 - sv * y1);
                    const det2 = s1 * (suu * y2 - suv * y1) - su * (su * y2 - sv * y1) + y0 * (su * suv - sv * suu);
                    return [det0 / det, det1 / det, det2 / det];
                };

                const [a0, a1, a2] = solveSystem(slat, sulat, svlat);
                const [b0, b1, b2] = solveSystem(slon, selon, svlon);

                // Evaluate at the 4 image corners: (0,0), (1,0), (1,1), (0,1)
                const c00 = { lat: a0, lon: b0 };
                const c10 = { lat: a0 + a1, lon: b0 + b1 };
                const c11 = { lat: a0 + a1 + a2, lon: b0 + b1 + b2 };
                const c01 = { lat: a0 + a2, lon: b0 + b2 };

                const lats = [c00.lat, c10.lat, c11.lat, c01.lat];
                const lons = [c00.lon, c10.lon, c11.lon, c01.lon];

                const minLat = Math.min(...lats);
                const maxLat = Math.max(...lats);
                const minLon = Math.min(...lons);
                const maxLon = Math.max(...lons);

                this.currentLiveBounds = [
                    [Math.round(minLat * 1000000) / 1000000, Math.round(minLon * 1000000) / 1000000],
                    [Math.round(maxLat * 1000000) / 1000000, Math.round(maxLon * 1000000) / 1000000]
                ];

                // Compute rotation angle from top edge vector
                const dLat = c10.lat - c00.lat;
                const dLon = c10.lon - c00.lon;
                const angleDeg = Math.round(Math.atan2(-dLat, dLon) * (180 / Math.PI));
                this.liveRotation = angleDeg;

                const rotSlider = document.getElementById('slider-croquis-rot');
                if (rotSlider) rotSlider.value = String(angleDeg);
                const rotVal = document.getElementById('croquis-rot-val');
                if (rotVal) rotVal.textContent = `${angleDeg}°`;

                const layerId = this.calibratingLayer.id;
                if (this.leafletOverlays[layerId]) {
                    this.leafletOverlays[layerId].setBounds(this.currentLiveBounds);
                }
                this.renderGCPStatus(`Transformación afín completada (${pts.length} esquinas/puntos). Bounds ajustados.`);
                return;
            }
        }

        // Fallback for 2 points or singular matrix
        const lats = this.activeGCPs.map(p => p.lat);
        const lons = this.activeGCPs.map(p => p.lon);
        const minLat = Math.min(...lats);
        const maxLat = Math.max(...lats);
        const minLon = Math.min(...lons);
        const maxLon = Math.max(...lons);

        const latSpan = maxLat - minLat || 0.0002;
        const lonSpan = maxLon - minLon || 0.0002;

        this.currentLiveBounds = [
            [Math.round((minLat - latSpan * 0.05) * 1000000) / 1000000, Math.round((minLon - lonSpan * 0.05) * 1000000) / 1000000],
            [Math.round((maxLat + latSpan * 0.05) * 1000000) / 1000000, Math.round((maxLon + lonSpan * 0.05) * 1000000) / 1000000]
        ];

        const layerId = this.calibratingLayer.id;
        if (this.leafletOverlays[layerId]) {
            this.leafletOverlays[layerId].setBounds(this.currentLiveBounds);
        }
    }

    resetCroquisToOriginal() {
        if (!this.calibratingLayer) return;

        const defaultOriginal = [[37.49631, -6.36332], [37.49683, -6.36244]];
        this.originalBounds = defaultOriginal;
        this.currentLiveBounds = JSON.parse(JSON.stringify(defaultOriginal));
        this.liveOffsetLat = 0;
        this.liveOffsetLon = 0;
        this.liveScale = 1.0;
        this.liveRotation = 0;

        const scaleSlider = document.getElementById('slider-croquis-scale');
        if (scaleSlider) scaleSlider.value = '100';
        const scaleVal = document.getElementById('croquis-scale-val');
        if (scaleVal) scaleVal.textContent = '100%';

        const rotSlider = document.getElementById('slider-croquis-rot');
        if (rotSlider) rotSlider.value = '0';
        const rotVal = document.getElementById('croquis-rot-val');
        if (rotVal) rotVal.textContent = '0°';

        this.calibratingLayer.bounds = defaultOriginal;
        this.saveLayer(this.calibratingLayer, true);

        const layerId = this.calibratingLayer.id;
        if (this.leafletOverlays[layerId]) {
            this.leafletOverlays[layerId].setBounds(defaultOriginal);
        }

        this.mapController.map.flyToBounds(defaultOriginal, { padding: [40, 40], maxZoom: 21, duration: 1 });
        this.renderGCPStatus('Posición original restablecida con éxito.');
    }

    async finalizeLiveTransformation() {
        if (!this.calibratingLayer || !this.currentLiveBounds) return;

        const chkMoveContent = document.getElementById('chk-croquis-move-content');
        const shouldMoveContent = chkMoveContent ? chkMoveContent.checked : true;

        const oldBounds = this.originalBounds;
        const newBounds = this.currentLiveBounds;

        const oldCenterLat = (oldBounds[0][0] + oldBounds[1][0]) / 2;
        const oldCenterLon = (oldBounds[0][1] + oldBounds[1][1]) / 2;
        const newCenterLat = (newBounds[0][0] + newBounds[1][0]) / 2;
        const newCenterLon = (newBounds[0][1] + newBounds[1][1]) / 2;

        const sLat = (newBounds[1][0] - newBounds[0][0]) / (oldBounds[1][0] - oldBounds[0][0] || 1);
        const sLon = (newBounds[1][1] - newBounds[0][1]) / (oldBounds[1][1] - oldBounds[0][1] || 1);

        const dLat = newCenterLat - oldCenterLat;
        const dLon = newCenterLon - oldCenterLon;

        // Collect transformed UEs and Bolsas that were within old bounds
        const transformedUnidades = [];
        const transformedBolsas = [];

        if (shouldMoveContent && window.stratigraphyCtrl) {
            const margin = 0.0003; // ~30m buffer around bounds
            const latMin = oldBounds[0][0] - margin;
            const latMax = oldBounds[1][0] + margin;
            const lonMin = oldBounds[0][1] - margin;
            const lonMax = oldBounds[1][1] + margin;

            // Transform UEs
            (window.stratigraphyCtrl.unidades || []).forEach(u => {
                let coords = u.polygon_coords;
                if (typeof coords === 'string') {
                    try { coords = JSON.parse(coords); } catch (e) { coords = null; }
                }
                if (Array.isArray(coords) && coords.length > 0) {
                    // Check if at least one point falls within the croquis
                    const isInside = coords.some(pt => pt[0] >= latMin && pt[0] <= latMax && pt[1] >= lonMin && pt[1] <= lonMax);
                    if (isInside) {
                        const newCoords = coords.map(pt => {
                            const nLat = newCenterLat + (pt[0] - oldCenterLat) * sLat;
                            const nLon = newCenterLon + (pt[1] - oldCenterLon) * sLon;
                            return [Math.round(nLat * 1000000) / 1000000, Math.round(nLon * 1000000) / 1000000];
                        });
                        u.polygon_coords = newCoords;
                        transformedUnidades.push({ id: u.id, polygon_coords: newCoords });
                    }
                }
            });

            // Transform Bolsas
            (window.stratigraphyCtrl.bolsas || []).forEach(b => {
                if (b.lat != null && b.lon != null) {
                    if (b.lat >= latMin && b.lat <= latMax && b.lon >= lonMin && b.lon <= lonMax) {
                        const nLat = newCenterLat + (b.lat - oldCenterLat) * sLat;
                        const nLon = newCenterLon + (b.lon - oldCenterLon) * sLon;
                        b.lat = Math.round(nLat * 1000000) / 1000000;
                        b.lon = Math.round(nLon * 1000000) / 1000000;
                        transformedBolsas.push({ id: b.id, lat: b.lat, lon: b.lon });
                    }
                }
            });

            // Transform Inventario
            var transformedInventario = [];
            (window.stratigraphyCtrl.inventario || []).forEach(inv => {
                if (inv.lat != null && inv.lon != null) {
                    if (inv.lat >= latMin && inv.lat <= latMax && inv.lon >= lonMin && inv.lon <= lonMax) {
                        const nLat = newCenterLat + (inv.lat - oldCenterLat) * sLat;
                        const nLon = newCenterLon + (inv.lon - oldCenterLon) * sLon;
                        inv.lat = Math.round(nLat * 1000000) / 1000000;
                        inv.lon = Math.round(nLon * 1000000) / 1000000;
                        transformedInventario.push({ id: inv.id, lat: inv.lat, lon: inv.lon });
                    }
                }
            });
        }

        // Send atomic transformation payload to backend
        try {
            const payload = {
                capa_id: this.calibratingLayer.id,
                new_bounds: newBounds,
                control_points: this.activeGCPs,
                move_content: shouldMoveContent,
                unidades: transformedUnidades,
                bolsas: transformedBolsas,
                inventario: transformedInventario || []
            };

            const resp = await fetch('/api/capas-imagen/transform-content', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (resp.ok) {
                const resData = await resp.json();
                this.calibratingLayer.bounds = newBounds;
                this.calibratingLayer.control_points = this.activeGCPs;

                // Re-render UEs, Bolsas and Inventario on map with their new positions
                if (window.stratigraphyCtrl) {
                    window.stratigraphyCtrl.renderUnidadesOnMap();
                    window.stratigraphyCtrl.renderBolsasOnMap();
                    window.stratigraphyCtrl.renderInventarioOnMap();
                }

                alert(`✅ Croquis calibrado y guardado en SQLite.\nElementos actualizados: ${resData.updated_unidades || 0} UEs, ${resData.updated_bolsas || 0} bolsas, ${resData.updated_inventario || 0} piezas de inventario.`);
            }
        } catch (e) {
            console.warn('Error guardando transformación en SQLite:', e);
        }

        this.stopCalibration();
    }

    placePinOnImage(xPct, yPct) {
        const container = document.getElementById('croquis-dock-img-box');
        if (!container) return;
        const pin = document.createElement('div');
        pin.className = 'gcp-pin';
        pin.style.position = 'absolute';
        pin.style.left = (xPct * 100) + '%';
        pin.style.top = (yPct * 100) + '%';
        pin.style.transform = 'translate(-50%, -50%)';
        pin.style.width = '12px';
        pin.style.height = '12px';
        pin.style.borderRadius = '50%';
        pin.style.background = '#ef4444';
        pin.style.border = '2px solid #ffffff';
        pin.style.boxShadow = '0 0 6px rgba(239,68,68,0.9)';
        pin.style.pointerEvents = 'none';
        container.appendChild(pin);
    }

    renderGCPStatus(msg) {
        const statusEl = document.getElementById('croquis-dock-status');
        if (statusEl) {
            statusEl.textContent = msg;
        }
    }

    renderGCPList() {
        const listEl = document.getElementById('croquis-dock-gcp-list');
        if (!listEl) return;

        if (this.activeGCPs.length === 0) {
            listEl.innerHTML = '<span style="color: var(--text-faint);">0 puntos de control GCP registrados.</span>';
            return;
        }

        let html = '';
        this.activeGCPs.forEach((gcp, idx) => {
            html += `
            <div style="display: flex; justify-content: space-between; align-items: center; background: rgba(255,255,255,0.06); padding: 3px 6px; border-radius: 4px; margin-bottom: 2px;">
                <span><strong>#${idx + 1}</strong> (${gcp.lat.toFixed(5)}, ${gcp.lon.toFixed(5)})</span>
                <button class="btn-micro" onclick="window.overlayCtrl.removeGCP(${idx})" style="color: #ef4444; padding: 0 4px;">&times;</button>
            </div>
            `;
        });
        listEl.innerHTML = html;
    }

    removeGCP(idx) {
        if (idx >= 0 && idx < this.activeGCPs.length) {
            this.activeGCPs.splice(idx, 1);
            this.renderGCPList();
        }
    }

    stopCalibration() {
        this.isCalibrating = false;
        this.calibratingLayer = null;
        this.activeGCPs = [];

        if (this.currentMapClickHandler && this.mapController && this.mapController.map) {
            this.mapController.map.off('click', this.currentMapClickHandler);
            this.currentMapClickHandler = null;
        }

        const dockPanel = document.getElementById('croquis-dock-panel');
        if (dockPanel) dockPanel.style.display = 'none';

        // Clear pins
        const pins = document.querySelectorAll('.gcp-pin');
        pins.forEach(p => p.remove());
    }
}

// Global instance helper
window.OverlayController = OverlayController;
