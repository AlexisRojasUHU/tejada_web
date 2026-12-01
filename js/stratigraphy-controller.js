/**
 * stratigraphy-controller.js - Archaeological Stratigraphy & Harris Matrix Controller
 * Tejada la Vieja - Arqueología 4.0
 * Entities: Yacimiento -> Sondeo -> Unidad (UE Polygons) -> Bolsas (Draggable) -> Inventario (Dibujos)
 * + Matriz de Harris (Interactive Stratigraphic Diagram & Excel Import)
 */

class StratigraphyController {
    constructor(mapController, overlayController) {
        this.mapController = mapController;
        this.overlayController = overlayController;

        this.yacimiento = null;
        this.sondeos = [];
        this.unidades = [];
        this.matrizHarris = [];
        this.bolsas = [];
        this.inventario = [];

        this.unidadesLayerGroup = null;
        this.bolsasLayerGroup = null;
        this.inventarioLayerGroup = null;

        // Interactive Drawing Mode
        this.isDrawingUnit = false;
        this.drawnPoints = [];
        this.tempDrawLayerGroup = null;

        // Pending bag drag
        this.pendingBagMove = null;
    }

    get map() {
        return this.mapController ? this.mapController.map : (window.mapCtrl ? window.mapCtrl.map : null);
    }

    isPointInPolygon(lat, lon, polygon) {
        if (typeof polygon === 'string') {
            try { polygon = JSON.parse(polygon); } catch(e) { return false; }
        }
        if (!Array.isArray(polygon) || polygon.length < 3) return false;
        let inside = false;
        const n = polygon.length;
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            const xi = polygon[i][0], yi = polygon[i][1];
            const xj = polygon[j][0], yj = polygon[j][1];
            const intersect = ((yi > lon) !== (yj > lon)) && (lat < (xj - xi) * (lon - yi) / (yj - yi) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    }

    init() {
        this.setupLayers();
        this.loadAllData();
        this.bindEvents();
        return this;
    }

    setupLayers() {
        if (!this.mapController || !this.mapController.map) return;
        const map = this.mapController.map;

        // Layer group for unit polygons (z-index ~400)
        this.unidadesLayerGroup = L.layerGroup().addTo(map);
        // Layer group for bags and inventory markers (z-index ~450)
        this.bolsasLayerGroup = L.layerGroup().addTo(map);
        this.inventarioLayerGroup = L.layerGroup().addTo(map);
        this.tempDrawLayerGroup = L.layerGroup().addTo(map);
    }

    async loadAllData() {
        let data = null;
        try {
            const resp = await fetch('/api/arqueologia/all');
            if (resp.ok) {
                data = await resp.json();
            }
        } catch (e) {
            console.warn('API /api/arqueologia/all no disponible, usando fallback local:', e);
        }

        if (!data) {
            data = {
                yacimiento: window.SQLITE_YACIMIENTO || [],
                sondeos: window.SQLITE_SONDEOS || [],
                unidades: window.SQLITE_UNIDADES || [],
                matriz_harris: window.SQLITE_MATRIZ_HARRIS || [],
                bolsas: window.SQLITE_BOLSAS || [],
                inventario: window.SQLITE_INVENTARIO || []
            };
        }

        this.yacimiento = (data.yacimiento && data.yacimiento.length > 0) ? data.yacimiento[0] : null;
        this.sondeos = data.sondeos || [];
        this.unidades = data.unidades || [];
        this.matrizHarris = data.matriz_harris || [];
        this.bolsas = data.bolsas || [];
        this.inventario = data.inventario || [];

        // Update site header badge
        this.updateSiteBadge();

        // Render entities on map
        this.renderUnidadesOnMap();
        this.renderBolsasOnMap();
        this.renderInventarioOnMap();

        // Populate lists and select dropdowns in modals
        this.populateUnitSelects();

        // If modal-gestion-unidades is open or pending, refresh its table and KPIs
        const modalUE = document.getElementById('modal-gestion-unidades');
        if (modalUE && (modalUE.style.display === 'flex' || modalUE.classList.contains('active'))) {
            this.openGestionUnidadesModal('54');
        }
    }

    updateSiteBadge() {
        const siteBadge = document.getElementById('yacimiento-badge-text');
        if (siteBadge && this.yacimiento) {
            siteBadge.textContent = this.yacimiento.nombre + ' (' + (this.yacimiento.municipio || 'Huelva') + ')';
        }
    }

    /* -------------------------------------------------------------
     * 1. UNIDADES ESTRATIGRÁFICAS (UE) RENDERING & POPUPS
     * ------------------------------------------------------------- */
    filterByCampaigns(selectedCampaigns) {
        this.selectedCampaigns = selectedCampaigns;
        this.renderUnidadesOnMap();
    }

    renderUnidadesOnMap() {
        if (!this.unidadesLayerGroup) return;
        this.unidadesLayerGroup.clearLayers();

        const self = this;
        this.unidades.forEach(function(u) {
            // Check campaign filter if active
            if (self.selectedCampaigns && self.selectedCampaigns.size > 0 && !self.selectedCampaigns.has('all')) {
                const uCamp = u.campana_id || 'CAMP_2024';
                if (!self.selectedCampaigns.has(uCamp)) return;
            }

            let coords = u.polygon_coords;
            if (typeof coords === 'string') {
                try {
                    coords = JSON.parse(coords);
                } catch (e) {
                    coords = null;
                }
            }

            if (!Array.isArray(coords) || coords.length < 3) return;

            // Unit Color by Type
            let strokeColor = '#f59e0b';
            let fillColor = '#f59e0b';
            let fillOpacity = 0.35;
            let dashArray = null;

            if (u.tipo === 'Constructiva') {
                strokeColor = '#ef4444';
                fillColor = '#ef4444';
                fillOpacity = 0.45;
            } else if (u.tipo === 'Negativa') {
                strokeColor = '#06b6d4';
                fillColor = '#06b6d4';
                fillOpacity = 0.28;
                dashArray = '5, 5';
            }

            if (u.color) {
                strokeColor = u.color;
                fillColor = u.color;
            }

            const polygon = L.polygon(coords, {
                color: strokeColor,
                weight: 2,
                opacity: 0.9,
                fillColor: fillColor,
                fillOpacity: fillOpacity,
                dashArray: dashArray
            });

            // Center centroid label for UE
            const centroid = self.computePolygonCentroid(coords);
            if (centroid) {
                const labelIcon = L.divIcon({
                    className: 'ue-center-label',
                    html: '<div style="background: rgba(15,23,42,0.85); border: 1px solid ' + strokeColor + '; color: #fff; font-size: 11px; font-weight: bold; padding: 2px 6px; border-radius: 4px; white-space: nowrap; box-shadow: 0 2px 6px rgba(0,0,0,0.5);">' +
                          'UE ' + u.id + '</div>',
                    iconSize: [50, 20],
                    iconAnchor: [25, 10]
                });
                const labelMarker = L.marker([centroid.lat, centroid.lon], {
                    icon: labelIcon,
                    interactive: false
                });
                labelMarker.addTo(self.unidadesLayerGroup);
            }

            // Hover tooltip
            polygon.bindTooltip('<strong>UE ' + u.id + '</strong> (' + u.tipo + ')<br><span style="font-size:10px; color:#94a3b8;">' + (u.sector || u.zona || 'Excavación') + ' - ' + (u.fase || '') + '</span>', {
                sticky: true,
                className: 'ue-map-tooltip'
            });

            // Click -> Open UE Stratigraphic Sheet Modal (or place question if questionPinMode active)
            polygon.on('click', function(e) {
                L.DomEvent.stopPropagation(e);
                if (window.campaignCtrl && window.campaignCtrl.questionPinMode) {
                    window.campaignCtrl.openCreateQuestionModal(e.latlng.lat, e.latlng.lng, { tipo: 'UE', id: u.codigo || u.id });
                    return;
                }
                self.openFichaUnidad(u);
            });

            polygon.addTo(self.unidadesLayerGroup);
        });
    }

    computePolygonCentroid(coords) {
        if (!Array.isArray(coords) || coords.length === 0) return null;
        let latSum = 0;
        let lonSum = 0;
        for (let i = 0; i < coords.length; i++) {
            latSum += coords[i][0];
            lonSum += coords[i][1];
        }
        return {
            lat: latSum / coords.length,
            lon: lonSum / coords.length
        };
    }

    openFichaUnidad(u) {
        if (!u) return;
        const modal = document.getElementById('modal-ficha-unidad');
        if (!modal) return;

        const isFrozen = (u.es_congelada === 1 || u.campana_id === 'CAMP_2024');
        let titleSuffix = '';
        if (isFrozen) {
            titleSuffix += ` <span class="frozen-base-badge" title="Principio de Inmutabilidad: Registro original de campaña congelado"><i class="fa-solid fa-lock"></i> Congelada (${u.campana_id || '2024'})</span>`;
        }
        if (u.equivalente_a_ue) {
            titleSuffix += ` <span class="reint-badge-lumping" title="Fusión estratigráfica (Lumping)"><i class="fa-solid fa-code-merge"></i> Fusión ⟷ UE ${u.equivalente_a_ue}</span>`;
        }

        // Fill fields matching Unidad 1.jpg
        document.getElementById('ficha-ue-title').innerHTML = 'FICHA DE UNIDAD ESTRATIGRÁFICA · UE ' + u.id + titleSuffix;
        document.getElementById('ficha-ue-yacimiento').textContent = (this.yacimiento ? this.yacimiento.nombre : 'Tejada la Vieja');
        document.getElementById('ficha-ue-sondeo').textContent = u.sondeo_id || 'H1';
        document.getElementById('ficha-ue-sector').textContent = u.sector || 'H1';
        document.getElementById('ficha-ue-zona').textContent = u.zona || 'Santuario';
        document.getElementById('ficha-ue-numero').textContent = u.id;
        document.getElementById('ficha-ue-tipo').textContent = u.tipo || 'Deposicional';
        document.getElementById('ficha-ue-responsable').textContent = u.responsable || 'Alberto Cruzado';
        document.getElementById('ficha-ue-fecha-doc').textContent = u.fecha_documentacion || '17/06/2026';
        document.getElementById('ficha-ue-fecha-rev').textContent = u.fecha_revision || '-';
        document.getElementById('ficha-ue-campana').textContent = u.campana || (u.campana_id ? u.campana_id.replace('CAMP_', 'TV') : 'TV25');
        document.getElementById('ficha-ue-siglas').textContent = u.siglas || '-';
        document.getElementById('ficha-ue-fase').textContent = u.fase || 'Fase II (s. VII a.C.)';


        // Cotas
        document.getElementById('ficha-ue-cota-sup-max').textContent = u.cota_superior_max != null ? u.cota_superior_max + ' m' : '-';
        document.getElementById('ficha-ue-cota-sup-min').textContent = u.cota_superior_min != null ? u.cota_superior_min + ' m' : '-';
        document.getElementById('ficha-ue-cota-inf-max').textContent = u.cota_inferior_max != null ? u.cota_inferior_max + ' m' : '-';
        document.getElementById('ficha-ue-cota-inf-min').textContent = u.cota_inferior_min != null ? u.cota_inferior_min + ' m' : '-';

        // Dimensiones
        document.getElementById('ficha-ue-dim-largo').textContent = (u.dimension_largo_max != null ? u.dimension_largo_max : '-') + ' / ' + (u.dimension_largo_min != null ? u.dimension_largo_min : '-') + ' m';
        document.getElementById('ficha-ue-dim-ancho').textContent = (u.dimension_ancho_max != null ? u.dimension_ancho_max : '-') + ' / ' + (u.dimension_ancho_min != null ? u.dimension_ancho_min : '-') + ' m';
        document.getElementById('ficha-ue-dim-alto').textContent = (u.dimension_alto_max != null ? u.dimension_alto_max : '-') + ' / ' + (u.dimension_alto_min != null ? u.dimension_alto_min : '-') + ' m';

        // Posición
        document.getElementById('ficha-ue-pos-orientacion').textContent = u.posicion_orientacion || 'Horizontal / Aterrazada';
        document.getElementById('ficha-ue-pos-buzamiento').textContent = u.posicion_buzamiento || '0°';

        // Caracterización Constructiva o Sedimentaria
        document.getElementById('ficha-ue-sed-elementos').textContent = u.sedimentaria_elementos || '-';
        document.getElementById('ficha-ue-sed-textura').textContent = u.sedimentaria_textura || '-';
        document.getElementById('ficha-ue-sed-color').textContent = u.sedimentaria_color || '-';
        document.getElementById('ficha-ue-sed-composicion').textContent = u.sedimentaria_composicion || '-';

        // Relations in Harris Matrix for this unit
        const relsSup = this.matrizHarris.filter(m => m.unidad_inferior_id === String(u.id));
        const relsInf = this.matrizHarris.filter(m => m.unidad_superior_id === String(u.id));

        let relsHtml = '';
        if (relsSup.length > 0) {
            relsHtml += '<div style="margin-bottom: 6px;"><strong style="color: #38bdf8;">Cubierta por / Se apoyan en ella (Superiores):</strong> ';
            relsHtml += relsSup.map(r => '<span class="badge-rel">UE ' + r.unidad_superior_id + ' (' + r.tipo_relacion + ')</span>').join(' ');
            relsHtml += '</div>';
        }
        if (relsInf.length > 0) {
            relsHtml += '<div><strong style="color: #fb923c;">Cubre a / Se apoya en (Inferiores):</strong> ';
            relsHtml += relsInf.map(r => '<span class="badge-rel">UE ' + r.unidad_inferior_id + ' (' + r.tipo_relacion + ')</span>').join(' ');
            relsHtml += '</div>';
        }
        if (!relsHtml) {
            relsHtml = '<span style="color: var(--text-faint);">Sin relaciones estratigráficas registradas.</span>';
        }
        document.getElementById('ficha-ue-relaciones').innerHTML = relsHtml;

        // Bolsas de la unidad
        const unitBolsas = this.bolsas.filter(b => String(b.unidad_id) === String(u.id));
        let bolsasHtml = '';
        if (unitBolsas.length > 0) {
            unitBolsas.forEach(b => {
                bolsasHtml += `
                <div class="ficha-subitem" onclick="window.stratigraphyCtrl.openBolsaPreview(${b.id})" style="cursor: pointer;">
                    <i class="fa-solid fa-box-archive" style="color: var(--copper-400);"></i>
                    <span><strong>Bolsa ${b.numero_bolsa}</strong>: ${b.descripcion || 'Muestra de campo'}</span>
                    <i class="fa-solid fa-arrow-up-right-from-square" style="font-size: 10px; margin-left: auto; color: var(--text-faint);"></i>
                </div>`;
            });
        } else {
            bolsasHtml = '<span style="color: var(--text-faint); font-size: 11px;">No hay bolsas asociadas a esta UE.</span>';
        }
        document.getElementById('ficha-ue-bolsas-list').innerHTML = bolsasHtml;

        // Inventario de la unidad
        const unitInv = this.inventario.filter(inv => String(inv.unidad_id) === String(u.id));
        let invHtml = '';
        if (unitInv.length > 0) {
            unitInv.forEach(inv => {
                const imgThumb = inv.dibujo_url ? '<img src="' + inv.dibujo_url + '" style="width: 28px; height: 28px; object-fit: contain; background: #fff; border-radius: 4px; padding: 2px;">' : '<i class="fa-solid fa-shapes"></i>';
                invHtml += `
                <div class="ficha-subitem" onclick="window.stratigraphyCtrl.openFichaInventario(${inv.id})" style="cursor: pointer;">
                    ${imgThumb}
                    <span><strong>${inv.numero_inventario}</strong> (${inv.tipologia_forma || 'Cerámica'}) - ${inv.cronologia || ''}</span>
                    <i class="fa-solid fa-arrow-up-right-from-square" style="font-size: 10px; margin-left: auto; color: var(--text-faint);"></i>
                </div>`;
            });
        } else {
            invHtml = '<span style="color: var(--text-faint); font-size: 11px;">No hay piezas de inventario catalogadas en esta UE.</span>';
        }
        document.getElementById('ficha-ue-inventario-list').innerHTML = invHtml;

        // Button actions
        const btnEdit = document.getElementById('btn-ficha-edit-ue');
        if (btnEdit) {
            btnEdit.onclick = () => {
                modal.style.display = 'none';
                this.openAltaUnidadModal(u);
            };
        }

        modal.style.display = 'flex';
    }

    /* -------------------------------------------------------------
     * 2. DRAWING TOOL: POINT-BY-POINT POLYGON DRAWING ON MAP
     * ------------------------------------------------------------- */
    toggleDrawingMode() {
        if (this.isDrawingUnit) {
            this.stopDrawingUnit();
        } else {
            this.startDrawingUnit();
        }
    }

    startDrawingUnit() {
        this.isDrawingUnit = true;
        this.drawnPoints = [];
        this.tempDrawLayerGroup.clearLayers();

        // 1. Force cursor and isolate pointer events on map
        document.body.classList.add('drawing-mode-active');

        // 2. Disable map dragging and doubleClickZoom so clicks never pan the map
        const map = this.mapController.map;
        if (map) {
            map.dragging.disable();
            map.doubleClickZoom.disable();
        }

        const btnDraw = document.getElementById('btn-draw-unit');
        if (btnDraw) {
            btnDraw.classList.add('active-drawing');
            btnDraw.innerHTML = '<i class="fa-solid fa-check"></i> Finalizar Polígono';
        }

        // 3. Show floating HUD
        this.showDrawingHUD();

        const self = this;

        const onMapClick = function(e) {
            if (!self.isDrawingUnit) return;
            const pt = [e.latlng.lat, e.latlng.lng];
            self.drawnPoints.push(pt);
            self.redrawTempDrawingLayers();
            self.updateDrawingHUD();
        };

        const onDblClick = function(e) {
            if (!self.isDrawingUnit) return;
            L.DomEvent.stopPropagation(e);
            self.finishDrawingUnit();
        };

        const onKeyDown = function(e) {
            if (!self.isDrawingUnit) return;
            if (e.key === 'Enter') {
                self.finishDrawingUnit();
            } else if (e.key === 'Escape') {
                self.stopDrawingUnit();
            } else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) {
                self.undoLastDrawingPoint();
            }
        };

        map.on('click', onMapClick);
        map.on('dblclick', onDblClick);
        window.addEventListener('keydown', onKeyDown);

        this.currentDrawMapClick = onMapClick;
        this.currentDrawDblClick = onDblClick;
        this.currentDrawKeyDown = onKeyDown;
    }

    redrawTempDrawingLayers() {
        this.tempDrawLayerGroup.clearLayers();

        // Add markers for all vertices
        this.drawnPoints.forEach((pt, i) => {
            L.circleMarker(pt, {
                radius: i === this.drawnPoints.length - 1 ? 6 : 4,
                className: 'draw-temp-point',
                color: '#ffffff',
                fillColor: '#f59e0b',
                fillOpacity: 1,
                weight: 2
            }).addTo(this.tempDrawLayerGroup);
        });

        // Add connecting polyline
        if (this.drawnPoints.length > 1) {
            this.tempDrawPolyline = L.polyline(this.drawnPoints, {
                color: '#f59e0b',
                weight: 2.5,
                dashArray: '5, 5'
            }).addTo(this.tempDrawLayerGroup);
        }
    }

    undoLastDrawingPoint() {
        if (!this.isDrawingUnit || this.drawnPoints.length === 0) return;
        this.drawnPoints.pop();
        this.redrawTempDrawingLayers();
        this.updateDrawingHUD();
    }

    showDrawingHUD() {
        const hud = document.getElementById('drawing-ue-hud');
        if (hud) {
            hud.style.display = 'flex';
            this.updateDrawingHUD();

            const btnUndo = document.getElementById('btn-hud-undo');
            const btnFinish = document.getElementById('btn-hud-finish');
            const btnCancel = document.getElementById('btn-hud-cancel');

            if (btnUndo) btnUndo.onclick = () => this.undoLastDrawingPoint();
            if (btnFinish) btnFinish.onclick = () => this.finishDrawingUnit();
            if (btnCancel) btnCancel.onclick = () => this.stopDrawingUnit();
        }
    }

    hideDrawingHUD() {
        const hud = document.getElementById('drawing-ue-hud');
        if (hud) hud.style.display = 'none';
    }

    updateDrawingHUD() {
        const counter = document.getElementById('drawing-hud-counter');
        if (counter) {
            const count = this.drawnPoints.length;
            counter.textContent = `${count} ${count === 1 ? 'Vértice' : 'Vértices'}`;
            if (count >= 3) {
                counter.style.borderColor = '#10b981';
                counter.style.color = '#34d399';
            } else {
                counter.style.borderColor = 'rgba(255,255,255,0.15)';
                counter.style.color = '#ffffff';
            }
        }
    }

    finishDrawingUnit() {
        if (this.drawnPoints.length < 3) {
            alert('Un polígono arqueológico requiere al menos 3 vértices en el mapa.');
            return;
        }

        const coords = this.drawnPoints.slice();
        const mode = this.drawingMode || 'unit';
        this.stopDrawingUnit();

        if (mode === 'area') {
            this.openAltaAreaModal(coords);
        } else {
            // Open Alta de Unidad Modal with coordinates pre-filled
            this.openAltaUnidadModal({
                id: 'UE_' + (this.unidades.length + 1),
                tipo: 'Deposicional',
                sector: 'H1',
                responsable: 'Alberto Cruzado',
                polygon_coords: coords
            });
        }
    }

    startDrawingArea() {
        this.drawingMode = 'area';
        this.startDrawingPolygon('area');
        const hudBadge = document.querySelector('.hud-badge');
        if (hudBadge) {
            hudBadge.innerHTML = '<i class="fa-solid fa-shield-halved" style="color: #f59e0b;"></i> Modo Dibujo de Área Estructural';
        }
    }

    openAltaAreaModal(coords) {
        const modal = document.getElementById('modal-area-estructural');
        if (!modal) return;

        const defaultId = 'AREA_' + Date.now().toString().slice(-6);
        document.getElementById('input-area-id').value = defaultId;
        document.getElementById('input-area-nombre').value = 'Nueva Área Arqueológica';
        document.getElementById('input-area-categoria').value = 'metalurgia';
        document.getElementById('input-area-desc').value = 'Sector delimitado mediante dibujo vectorial en el mapa.';
        document.getElementById('input-area-color').value = '#f59e0b';
        document.getElementById('input-area-fillcolor').value = '#b45309';
        document.getElementById('input-area-coords').value = JSON.stringify(coords || []);

        modal.style.display = 'flex';
        modal.classList.add('active');
    }

    stopDrawingUnit() {
        this.isDrawingUnit = false;
        this.drawnPoints = [];
        this.tempDrawLayerGroup.clearLayers();
        this.tempDrawPolyline = null;

        // Restore map cursor and dragging
        document.body.classList.remove('drawing-mode-active');
        const map = this.mapController.map;
        if (map) {
            map.dragging.enable();
            map.doubleClickZoom.enable();
        }

        this.hideDrawingHUD();

        const btnDraw = document.getElementById('btn-draw-unit');
        if (btnDraw) {
            btnDraw.classList.remove('active-drawing');
            btnDraw.innerHTML = '<i class="fa-solid fa-draw-polygon"></i> Dibujar UE';
        }

        if (this.currentDrawMapClick && map) map.off('click', this.currentDrawMapClick);
        if (this.currentDrawDblClick && map) map.off('dblclick', this.currentDrawDblClick);
        if (this.currentDrawKeyDown) window.removeEventListener('keydown', this.currentDrawKeyDown);
    }

    openAltaUnidadModal(u) {
        const modal = document.getElementById('modal-alta-unidad');
        if (!modal) return;

        u = u || {};
        document.getElementById('input-ue-id').value = u.id || '';
        document.getElementById('input-ue-sondeo').value = u.sondeo_id || 'H1';
        document.getElementById('input-ue-sector').value = u.sector || 'H1';
        document.getElementById('input-ue-zona').value = u.zona || 'Santuario';
        document.getElementById('input-ue-tipo').value = u.tipo || 'Deposicional';
        document.getElementById('input-ue-responsable').value = u.responsable || 'Alberto Cruzado';
        document.getElementById('input-ue-fecha-doc').value = u.fecha_documentacion || new Date().toLocaleDateString('es-ES');
        document.getElementById('input-ue-fase').value = u.fase || 'Fase II (s. VII a.C.)';

        // Cotas
        document.getElementById('input-ue-cota-sup-max').value = u.cota_superior_max != null ? u.cota_superior_max : '';
        document.getElementById('input-ue-cota-sup-min').value = u.cota_superior_min != null ? u.cota_superior_min : '';
        document.getElementById('input-ue-cota-inf-max').value = u.cota_inferior_max != null ? u.cota_inferior_max : '';
        document.getElementById('input-ue-cota-inf-min').value = u.cota_inferior_min != null ? u.cota_inferior_min : '';

        // Dimensiones
        document.getElementById('input-ue-dim-largo').value = u.dimension_largo_max != null ? u.dimension_largo_max : '';
        document.getElementById('input-ue-dim-ancho').value = u.dimension_ancho_max != null ? u.dimension_ancho_max : '';
        document.getElementById('input-ue-dim-alto').value = u.dimension_alto_max != null ? u.dimension_alto_max : '';

        // Sedimentaria / Constructiva
        document.getElementById('input-ue-sed-elementos').value = u.sedimentaria_elementos || '';
        document.getElementById('input-ue-sed-textura').value = u.sedimentaria_textura || '';
        document.getElementById('input-ue-sed-color').value = u.sedimentaria_color || '';
        document.getElementById('input-ue-sed-comp').value = u.sedimentaria_composicion || '';

        // Coords
        let coordsStr = '';
        if (u.polygon_coords) {
            coordsStr = typeof u.polygon_coords === 'string' ? u.polygon_coords : JSON.stringify(u.polygon_coords);
        }
        document.getElementById('input-ue-coords').value = coordsStr;

        modal.style.display = 'flex';
        modal.classList.add('active');
    }

    async saveUnidadForm() {
        const id = document.getElementById('input-ue-id').value.trim();
        if (!id) {
            alert('El identificador de UE es obligatorio (ej: 54, M8, 80).');
            return;
        }

        let coords = null;
        const coordsRaw = document.getElementById('input-ue-coords').value.trim();
        if (coordsRaw) {
            try {
                coords = JSON.parse(coordsRaw);
            } catch (e) {
                alert('Las coordenadas del polígono deben ser un JSON válido: [[lat, lon], ...]');
                return;
            }
        }

        const existingUnit = this.unidades.find(u => String(u.id) === String(id));
        if (existingUnit && (existingUnit.es_congelada === 1 || existingUnit.campana_id === 'CAMP_2024')) {
            const warnMsg = `Está intentando modificar los datos de la <strong>UE ${id}</strong> perteneciente a una campaña histórica congelada (<strong>${existingUnit.campana_id || 'Campaña 2024'}</strong>).<br><br>
            El principio de inmutabilidad arqueológica establece que <strong>estamos cambiando el pasado documentado</strong>.<br><br>
            Para corregir erratas justificadas o fallos materiales se permite forzar el guardado, pero por defecto se recomienda cancelar.<br><br>
            <strong>¿Desea modificar este registro histórico de todos modos?</strong>`;
            
            const accepted = await this.showAdvertenciaArqueologicaModal({
                title: `Modificación de Registro Histórico Congelado (${existingUnit.campana_id || '2024'})`,
                message: warnMsg,
                acceptText: 'Aceptar y Modificar Registro',
                cancelText: 'Cancelar (Recomendado)'
            });
            if (!accepted) {
                if (window.showToast) window.showToast('Operación cancelada. El registro histórico se mantiene intacto.', 'info');
                return;
            }
        }
        let oldCentroid = null;
        if (existingUnit && existingUnit.polygon_coords) {
            let oCoords = existingUnit.polygon_coords;
            if (typeof oCoords === 'string') {
                try { oCoords = JSON.parse(oCoords); } catch (e) { oCoords = null; }
            }
            oldCentroid = this.computePolygonCentroid(oCoords);
        }

        const payload = {
            id: id,
            yacimiento_id: 1,
            sondeo_id: document.getElementById('input-ue-sondeo').value,
            sector: document.getElementById('input-ue-sector').value,
            zona: document.getElementById('input-ue-zona').value,
            tipo: document.getElementById('input-ue-tipo').value,
            responsable: document.getElementById('input-ue-responsable').value,
            fecha_documentacion: document.getElementById('input-ue-fecha-doc').value,
            fase: document.getElementById('input-ue-fase').value,
            cota_superior_max: parseFloat(document.getElementById('input-ue-cota-sup-max').value) || null,
            cota_superior_min: parseFloat(document.getElementById('input-ue-cota-sup-min').value) || null,
            cota_inferior_max: parseFloat(document.getElementById('input-ue-cota-inf-max').value) || null,
            cota_inferior_min: parseFloat(document.getElementById('input-ue-cota-inf-min').value) || null,
            dimension_largo_max: parseFloat(document.getElementById('input-ue-dim-largo').value) || null,
            dimension_ancho_max: parseFloat(document.getElementById('input-ue-dim-ancho').value) || null,
            dimension_alto_max: parseFloat(document.getElementById('input-ue-dim-alto').value) || null,
            sedimentaria_elementos: document.getElementById('input-ue-sed-elementos').value,
            sedimentaria_textura: document.getElementById('input-ue-sed-textura').value,
            sedimentaria_color: document.getElementById('input-ue-sed-color').value,
            sedimentaria_composicion: document.getElementById('input-ue-sed-comp').value,
            polygon_coords: coords
        };

        try {
            const resp = await fetch('/api/unidades/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (resp.ok) {
                console.log('UE guardada con éxito en SQLite');
            }
        } catch (e) {
            console.warn('Error guardando UE en backend:', e);
        }

        // Solidary shift of associated bolsas & inventory if unit position moved
        const newCentroid = this.computePolygonCentroid(coords);
        if (oldCentroid && newCentroid) {
            const dLat = newCentroid.lat - oldCentroid.lat;
            const dLon = newCentroid.lon - oldCentroid.lon;
            if (Math.abs(dLat) > 0.000001 || Math.abs(dLon) > 0.000001) {
                this.bolsas.filter(b => String(b.unidad_id) === String(id)).forEach(b => {
                    if (b.lat != null && b.lon != null) {
                        b.lat = Math.round((b.lat + dLat) * 1000000) / 1000000;
                        b.lon = Math.round((b.lon + dLon) * 1000000) / 1000000;
                        this.updateBolsaPosition(b.id, b.lat, b.lon);
                    }
                });
                this.inventario.filter(inv => String(inv.unidad_id) === String(id)).forEach(inv => {
                    if (inv.lat != null && inv.lon != null) {
                        inv.lat = Math.round((inv.lat + dLat) * 1000000) / 1000000;
                        inv.lon = Math.round((inv.lon + dLon) * 1000000) / 1000000;
                        this.updateInventarioPosition(inv.id, inv.lat, inv.lon);
                    }
                });
                this.renderBolsasOnMap();
                this.renderInventarioOnMap();
                if (window.showToast) {
                    window.showToast(`✅ UE ${id} actualizada: bolsas e inventario desplazados solidariamente.`);
                }
            }
        }

        // Update local memory
        const idx = this.unidades.findIndex(u => u.id === id);
        if (idx >= 0) {
            this.unidades[idx] = Object.assign(this.unidades[idx], payload);
        } else {
            this.unidades.push(payload);
        }

        this.renderUnidadesOnMap();
        this.populateUnitSelects();
        if (this.renderGestionUnidadesTable) {
            this.renderGestionUnidadesTable();
        }

        const modal = document.getElementById('modal-alta-unidad');
        if (modal) modal.style.display = 'none';
    }

    /* -------------------------------------------------------------
     * 3. BOLSAS: DRAGGABLE MAP MARKERS & CONFIRMATION DIALOG
     * ------------------------------------------------------------- */
    renderBolsasOnMap() {
        if (!this.bolsasLayerGroup) return;
        this.bolsasLayerGroup.clearLayers();

        const self = this;
        this.bolsas.forEach(function(b) {
            // Determine position: if saved coords exist use them, otherwise centroid of unit
            let lat = b.lat;
            let lon = b.lon;

            if (lat == null || lon == null || !b.posicion_guardada) {
                const parentUnit = self.unidades.find(u => String(u.id) === String(b.unidad_id));
                if (parentUnit && parentUnit.polygon_coords) {
                    let coords = parentUnit.polygon_coords;
                    if (typeof coords === 'string') {
                        try { coords = JSON.parse(coords); } catch (e) { coords = null; }
                    }
                    const c = self.computePolygonCentroid(coords);
                    if (c) {
                        lat = c.lat;
                        lon = c.lon;
                    }
                }
            }

            if (lat == null || lon == null) return;

            // Custom bag icon
            const bagIcon = L.divIcon({
                className: 'bolsa-map-icon',
                html: '<div style="background: #0284c7; color: #ffffff; width: 26px; height: 26px; border-radius: 6px; display: flex; align-items: center; justify-content: center; border: 2px solid #ffffff; box-shadow: 0 3px 8px rgba(0,0,0,0.6); cursor: grab;">' +
                      '<i class="fa-solid fa-box-archive" style="font-size: 12px;"></i>' +
                      '</div>',
                iconSize: [26, 26],
                iconAnchor: [13, 13]
            });

            const marker = L.marker([lat, lon], {
                icon: bagIcon,
                draggable: true,
                title: 'Bolsa ' + b.numero_bolsa + ' (UE ' + b.unidad_id + ')'
            });

            marker.bindTooltip('<strong>Bolsa ' + b.numero_bolsa + '</strong> (UE ' + b.unidad_id + ')<br><span style="font-size:10px; color:#cbd5e1;">Arrastra para fijar geoposición</span>', {
                offset: [0, -10]
            });

            let isDragging = false;
            let dragEndTime = 0;

            marker.on('dragstart', function() {
                isDragging = true;
            });
            marker.on('drag', function() {
                isDragging = true;
            });

            // On click -> open bag photo preview only if not dragging (or place question if questionPinMode active)
            marker.on('click', function(e) {
                L.DomEvent.stopPropagation(e);
                if (window.campaignCtrl && window.campaignCtrl.questionPinMode) {
                    window.campaignCtrl.openCreateQuestionModal(e.latlng.lat, e.latlng.lng, { tipo: 'Bolsa', id: b.codigo || b.id || b.numero_bolsa });
                    return;
                }
                if (isDragging || (Date.now() - dragEndTime < 400)) {
                    return;
                }
                self.openBolsaPreview(b.id);
            });

            // DRAG END: Ask confirmation via interactive on-map popup
            marker.on('dragend', function(e) {
                isDragging = true;
                dragEndTime = Date.now();
                const newPos = marker.getLatLng();
                self.confirmRelocation('bolsa', b, marker, lat, lon, newPos);
                setTimeout(() => { isDragging = false; }, 400);
            });

            marker.addTo(self.bolsasLayerGroup);
        });
    }

    async updateBolsaPosition(bolsaId, lat, lon) {
        try {
            const resp = await fetch('/api/bolsas/update-position', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: bolsaId, lat: lat, lon: lon })
            });
            if (resp.ok) {
                console.log('Posición geofísica de bolsa actualizada en SQLite:', bolsaId);
            }
        } catch (e) {
            console.warn('Error actualizando posición de bolsa:', e);
        }
    }

    showAdvertenciaArqueologicaModal({ title, message, acceptText = 'Aceptar y Modificar', cancelText = 'Cancelar (Recomendado)' }) {
        return new Promise((resolve) => {
            const modal = document.getElementById('modal-advertencia-arqueologica');
            if (!modal) {
                const conf = confirm(title + '\n\n' + message.replace(/<[^>]+>/g, ''));
                resolve(conf);
                return;
            }
            const titleEl = document.getElementById('advertencia-modal-title');
            const msgEl = document.getElementById('advertencia-modal-message');
            const btnAccept = document.getElementById('btn-advertencia-aceptar');
            const btnCancel = document.getElementById('btn-advertencia-cancelar');
            const btnClose = document.getElementById('btn-advertencia-close');

            if (titleEl) titleEl.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> ${title}`;
            if (msgEl) msgEl.innerHTML = message;
            if (btnAccept) btnAccept.innerHTML = `<i class="fa-solid fa-check"></i> ${acceptText}`;
            if (btnCancel) btnCancel.innerHTML = `<i class="fa-solid fa-xmark"></i> ${cancelText}`;

            modal.style.display = 'flex';
            modal.classList.add('active');
            if (btnCancel) btnCancel.focus();
            setTimeout(() => {
                if (btnCancel) btnCancel.focus();
            }, 30);

            const cleanup = (result) => {
                modal.style.display = 'none';
                modal.classList.remove('active');
                btnAccept.onclick = null;
                btnCancel.onclick = null;
                if (btnClose) btnClose.onclick = null;
                resolve(result);
            };

            btnAccept.onclick = () => cleanup(true);
            btnCancel.onclick = () => cleanup(false);
            if (btnClose) btnClose.onclick = () => cleanup(false);
        });
    }

    confirmRelocation(tipo, item, marker, oldLat, oldLon, newPos) {
        const isBolsa = tipo === 'bolsa';
        const idTitle = isBolsa ? `Bolsa #${item.numero_bolsa}` : `Pieza #${item.numero_inventario}`;
        const ueInfo = `UE ${item.unidad_id}`;

        // SPATIAL CONTAINMENT CHECK: Findings must remain strictly inside parent UE polygon
        const parentUnit = this.unidades.find(u => String(u.id) === String(item.unidad_id));
        let parentCoords = null;
        if (parentUnit && parentUnit.polygon_coords) {
            parentCoords = typeof parentUnit.polygon_coords === 'string' ? JSON.parse(parentUnit.polygon_coords) : parentUnit.polygon_coords;
        }

        const hasPolygon = Array.isArray(parentCoords) && parentCoords.length >= 3;
        const isInside = hasPolygon ? this.isPointInPolygon(newPos.lat, newPos.lng, parentCoords) : true;

        if (hasPolygon && !isInside) {
            const warningMsg = `En la metodología arqueológica, las bolsas y hallazgos deben pertenecer estrictamente al polígono de su Unidad Estratigráfica.<br><br>
            Está intentando mover <strong>${idTitle}</strong> fuera del perímetro de la <strong>UE ${item.unidad_id}</strong>, lo que alteraría su adscripción contextual original.<br><br>
            <em>Por defecto se recomienda cancelar para salvaguardar la contención espacial. ¿Desea forzar la reubicación para corregir una errata espacial, o cancelar?</em>`;

            this.showAdvertenciaArqueologicaModal({
                title: `Restricción de Contención Espacial (UE ${item.unidad_id})`,
                message: warningMsg,
                acceptText: 'Forzar Reubicación',
                cancelText: 'Cancelar y Restaurar Posición'
            }).then(async (accepted) => {
                if (!accepted) {
                    marker.setLatLng([oldLat, oldLon]);
                    if (window.showToast) window.showToast('Reubicación cancelada. El elemento se mantiene en su posición original.', 'info');
                    return;
                }
                // Save relocation despite warning
                item.lat = newPos.lat;
                item.lon = newPos.lng;
                if (isBolsa) {
                    item.posicion_guardada = 1;
                    await this.updateBolsaPosition(item.id, newPos.lat, newPos.lng);
                } else {
                    await this.updateInventarioPosition(item.id, newPos.lat, newPos.lng);
                }
                if (this.renderGestionUnidadesTable) this.renderGestionUnidadesTable();
                if (this.selectUnidadInManager) this.selectUnidadInManager(item.unidad_id);
                if (isBolsa) this.renderBolsasOnMap();
                else this.renderInventarioOnMap();
                if (window.showToast) window.showToast(`⚠️ Reubicación forzada guardada para ${idTitle}.`, 'warning');
            });
            return;
        }

        const map = this.map;
        if (!map) return;

        const popupDiv = document.createElement('div');
        popupDiv.className = 'relocation-confirm-popup';
        popupDiv.style.cssText = 'min-width: 250px; font-family: "Inter", sans-serif; padding: 4px;';
        popupDiv.innerHTML = `
            <div style="font-weight: 700; color: #38bdf8; font-size: 13px; margin-bottom: 4px; display: flex; align-items: center; gap: 6px;">
                <i class="fa-solid fa-location-dot"></i> Relocalizar ${idTitle}
            </div>
            <div style="font-size: 11px; color: #cbd5e1; margin-bottom: 6px;">
                ${ueInfo} · ¿Guardar nueva posición geofísica en SQLite?
            </div>
            <div style="background: rgba(16,185,129,0.15); border: 1px solid rgba(16,185,129,0.3); color: #34d399; font-size: 10px; font-weight: 600; padding: 3px 8px; border-radius: 4px; margin-bottom: 8px; display: flex; align-items: center; gap: 4px;">
                <i class="fa-solid fa-circle-check"></i> Contención verificada: Dentro de UE ${item.unidad_id}
            </div>
            <div style="background: rgba(15,23,42,0.7); padding: 6px 8px; border-radius: 4px; font-family: 'JetBrains Mono', monospace; font-size: 10px; margin-bottom: 10px; border: 1px solid rgba(255,255,255,0.08);">
                <div style="color: #94a3b8;">Antes: ${Number(oldLat).toFixed(6)}, ${Number(oldLon).toFixed(6)}</div>
                <div style="color: #34d399; font-weight: bold;">Ahora: ${newPos.lat.toFixed(6)}, ${newPos.lng.toFixed(6)}</div>
            </div>
            <div style="display: flex; gap: 6px; justify-content: flex-end;">
                <button type="button" class="btn-cancel-reloc" style="background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.2); color: #fff; padding: 4px 10px; border-radius: 4px; font-size: 11px; cursor: pointer;">
                    Cancelar
                </button>
                <button type="button" class="btn-save-reloc" style="background: #0284c7; border: 1px solid #38bdf8; color: #fff; padding: 4px 12px; border-radius: 4px; font-size: 11px; font-weight: 600; cursor: pointer;">
                    <i class="fa-solid fa-check"></i> Guardar
                </button>
            </div>
        `;

        const popup = L.popup({
            closeButton: false,
            closeOnClick: false,
            autoClose: false,
            offset: [0, -14]
        })
        .setLatLng(newPos)
        .setContent(popupDiv)
        .openOn(map);

        const btnCancel = popupDiv.querySelector('.btn-cancel-reloc');
        const btnSave = popupDiv.querySelector('.btn-save-reloc');

        btnCancel.onclick = (e) => {
            if (e) {
                e.stopPropagation();
                e.preventDefault();
            }
            map.closePopup(popup);
            marker.setLatLng([oldLat, oldLon]);
        };

        btnSave.onclick = async (e) => {
            if (e) {
                e.stopPropagation();
                e.preventDefault();
            }
            btnSave.disabled = true;
            btnSave.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Guardando...';

            item.lat = newPos.lat;
            item.lon = newPos.lng;
            if (isBolsa) {
                item.posicion_guardada = 1;
                await this.updateBolsaPosition(item.id, newPos.lat, newPos.lng);
            } else {
                await this.updateInventarioPosition(item.id, newPos.lat, newPos.lng);
            }

            map.closePopup(popup);

            // Instant refresh of UE Manager views if active
            this.renderGestionUnidadesTable();
            this.selectUnidadInManager(item.unidad_id);
            if (isBolsa) {
                this.renderBolsasOnMap();
            } else {
                this.renderInventarioOnMap();
            }

            if (window.showToast) {
                window.showToast(`✅ Posición de ${idTitle} guardada en SQLite.`);
            } else {
                console.log(`✅ Posición de ${idTitle} guardada en SQLite.`);
            }
        };
    }

    openBolsaPreview(bolsaId) {
        const b = this.bolsas.find(x => x.id === bolsaId);
        if (!b) return;

        const modal = document.getElementById('modal-ficha-bolsa');
        if (!modal) return;

        document.getElementById('ficha-bolsa-title').textContent = 'BOLSA DE CAMPO #' + b.numero_bolsa + ' · UE ' + b.unidad_id;
        document.getElementById('ficha-bolsa-desc').textContent = b.descripcion || 'Sin descripción';
        document.getElementById('ficha-bolsa-coords').textContent = (b.lat && b.lon) ? b.lat.toFixed(6) + ', ' + b.lon.toFixed(6) : 'Pendiente de georreferenciar';

        // Direct coordinate editing for bolsas
        const bLatInput = document.getElementById('ficha-bolsa-lat-input');
        const bLonInput = document.getElementById('ficha-bolsa-lon-input');
        if (bLatInput && bLonInput) {
            bLatInput.value = b.lat != null ? Number(b.lat).toFixed(6) : '';
            bLonInput.value = b.lon != null ? Number(b.lon).toFixed(6) : '';
        }
        const btnSaveBolsaCoords = document.getElementById('btn-save-bolsa-coords');
        if (btnSaveBolsaCoords) {
            btnSaveBolsaCoords.onclick = async () => {
                const nLat = parseFloat(bLatInput.value);
                const nLon = parseFloat(bLonInput.value);
                if (isNaN(nLat) || isNaN(nLon)) {
                    alert('Por favor introduce coordenadas numéricas válidas para la bolsa.');
                    return;
                }

                // Containment check
                const parentUnit = this.unidades.find(u => String(u.id) === String(b.unidad_id));
                let parentCoords = null;
                if (parentUnit && parentUnit.polygon_coords) {
                    parentCoords = typeof parentUnit.polygon_coords === 'string' ? JSON.parse(parentUnit.polygon_coords) : parentUnit.polygon_coords;
                }
                if (Array.isArray(parentCoords) && parentCoords.length >= 3) {
                    if (!this.isPointInPolygon(nLat, nLon, parentCoords)) {
                        alert(`⚠️ Restricción Arqueológica: Las coordenadas (${nLat.toFixed(6)}, ${nLon.toFixed(6)}) quedan fuera del polígono de la UE ${b.unidad_id}. En la metodología arqueológica, todos los hallazgos deben permanecer dentro de su unidad estratigráfica.`);
                        return;
                    }
                }

                b.lat = nLat;
                b.lon = nLon;
                b.posicion_guardada = 1;
                await this.updateBolsaPosition(b.id, nLat, nLon);
                this.renderBolsasOnMap();
                document.getElementById('ficha-bolsa-coords').textContent = `${nLat.toFixed(6)}, ${nLon.toFixed(6)}`;
                
                // Refresh UE manager
                this.renderGestionUnidadesTable();
                this.selectUnidadInManager(b.unidad_id);

                if (window.showToast) {
                    window.showToast(`✅ Coordenadas de Bolsa #${b.numero_bolsa} guardadas en SQLite.`);
                } else {
                    alert(`✅ Coordenadas de Bolsa #${b.numero_bolsa} guardadas en SQLite.`);
                }
            };
        }

        // UE re-assignment controls
        const selUe = document.getElementById('select-ficha-bolsa-ue');
        const btnToggleUe = document.getElementById('btn-toggle-reassign-bolsa');
        const btnSaveUe = document.getElementById('btn-save-reassign-bolsa');
        const lblUe = document.getElementById('ficha-bolsa-ue');
        if (selUe && btnToggleUe && btnSaveUe && lblUe) {
            lblUe.textContent = 'UE ' + b.unidad_id;
            selUe.innerHTML = this.unidades.map(u => `<option value="${u.id}" ${String(u.id) === String(b.unidad_id) ? 'selected' : ''}>UE ${u.id} (${u.tipo})</option>`).join('');
            selUe.style.display = 'none';
            btnSaveUe.style.display = 'none';
            lblUe.style.display = '';
            btnToggleUe.style.display = '';

            btnToggleUe.onclick = () => {
                lblUe.style.display = 'none';
                selUe.style.display = '';
                btnSaveUe.style.display = '';
                btnToggleUe.style.display = 'none';
            };

            btnSaveUe.onclick = async () => {
                const newUeId = selUe.value;
                b.unidad_id = newUeId;
                try {
                    await fetch('/api/bolsas/save', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(b)
                    });
                } catch (e) {
                    console.warn('Error reasignando UE de bolsa:', e);
                }
                lblUe.textContent = 'UE ' + newUeId;
                lblUe.style.display = '';
                selUe.style.display = 'none';
                btnSaveUe.style.display = 'none';
                btnToggleUe.style.display = '';
                document.getElementById('ficha-bolsa-title').textContent = 'BOLSA DE CAMPO #' + b.numero_bolsa + ' · UE ' + newUeId;

                this.renderGestionUnidadesTable();
                this.selectUnidadInManager(newUeId);
                this.renderBolsasOnMap();
                if (window.showToast) window.showToast(`✅ Bolsa #${b.numero_bolsa} reasignada a UE ${newUeId}.`);
            };
        }

        // Goto map button
        const btnGotoMap = document.getElementById('btn-ficha-bolsa-goto-map');
        if (btnGotoMap) {
            btnGotoMap.onclick = () => {
                modal.style.display = 'none';
                modal.classList.remove('active');
                const modalGestion = document.getElementById('modal-gestion-unidades');
                if (modalGestion) {
                    modalGestion.style.display = 'none';
                    modalGestion.classList.remove('active');
                }
                this.zoomToBolsaOnMap(b.id);
            };
        }

        const imgEl = document.getElementById('ficha-bolsa-img');
        if (imgEl) {
            const imgSrc = b.imagen_url || '/bolsas/' + b.nombre_fichero;
            imgEl.src = imgSrc;
            imgEl.style.cursor = 'zoom-in';
            imgEl.title = 'Haz clic para ver foto en alta resolución';
            imgEl.onclick = () => window.openUniversalLightbox(imgSrc, 'Bolsa #' + b.numero_bolsa + ' · UE ' + b.unidad_id);
        }

        // Associated finds
        const invItems = this.inventario.filter(i => i.bolsa_id === b.id || String(i.unidad_id) === String(b.unidad_id));
        let itemsHtml = '';
        if (invItems.length > 0) {
            invItems.forEach(i => {
                itemsHtml += `
                <div class="ficha-subitem" onclick="window.stratigraphyCtrl.openFichaInventario(${i.id})" style="cursor: pointer;">
                    <i class="fa-solid fa-shapes" style="color: #38bdf8;"></i>
                    <span><strong>${i.numero_inventario}</strong> (${i.tipologia_forma || 'Cerámica'})</span>
                </div>`;
            });
        } else {
            itemsHtml = '<span style="font-size: 11px; color: var(--text-faint);">No hay piezas de inventario asignadas a esta bolsa.</span>';
        }
        document.getElementById('ficha-bolsa-items-list').innerHTML = itemsHtml;

        modal.classList.add('active');
        modal.style.display = 'flex';
    }

    /* -------------------------------------------------------------
     * 4. INVENTARIO & DIBUJOS (DRAGGABLE & COORD EDITING)
     * ------------------------------------------------------------- */
    renderInventarioOnMap() {
        if (!this.inventarioLayerGroup) return;
        this.inventarioLayerGroup.clearLayers();

        const self = this;
        this.inventario.forEach(function(inv) {
            if (inv.lat == null || inv.lon == null) return;

            const invIcon = L.divIcon({
                className: 'inv-map-icon',
                html: '<div style="background: #10b981; color: #ffffff; width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; border: 2px solid #ffffff; box-shadow: 0 2px 6px rgba(0,0,0,0.5); cursor: grab;">' +
                      '<i class="fa-solid fa-gem" style="font-size: 10px;"></i>' +
                      '</div>',
                iconSize: [22, 22],
                iconAnchor: [11, 11]
            });

            const marker = L.marker([inv.lat, inv.lon], {
                icon: invIcon,
                draggable: true,
                title: inv.numero_inventario + ': ' + (inv.tipologia_forma || '')
            });

            let isDragging = false;
            let dragEndTime = 0;

            marker.on('dragstart', function() {
                isDragging = true;
            });
            marker.on('drag', function() {
                isDragging = true;
            });

            marker.on('click', function(e) {
                L.DomEvent.stopPropagation(e);
                if (window.campaignCtrl && window.campaignCtrl.questionPinMode) {
                    window.campaignCtrl.openCreateQuestionModal(e.latlng.lat, e.latlng.lng, { tipo: 'Inventario', id: inv.numero_inventario || inv.id });
                    return;
                }
                if (isDragging || (Date.now() - dragEndTime < 400)) {
                    return;
                }
                self.openFichaInventario(inv.id);
            });

            marker.on('dragend', function(e) {
                isDragging = true;
                dragEndTime = Date.now();
                const newPos = marker.getLatLng();
                self.confirmRelocation('inventario', inv, marker, inv.lat, inv.lon, newPos);
                setTimeout(() => { isDragging = false; }, 400);
            });

            marker.addTo(self.inventarioLayerGroup);
        });
    }

    async updateInventarioPosition(invId, lat, lon) {
        try {
            const resp = await fetch('/api/inventario/update-position', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: invId, lat: lat, lon: lon })
            });
            if (resp.ok) {
                console.log('Posición de inventario actualizada en SQLite:', invId);
                const inv = this.inventario.find(x => x.id === invId);
                if (inv) {
                    inv.lat = lat;
                    inv.lon = lon;
                }
                this.renderInventarioOnMap();
            }
        } catch (e) {
            console.warn('Error actualizando posición de inventario:', e);
        }
    }

    openFichaInventario(invId) {
        const inv = this.inventario.find(x => x.id === invId);
        if (!inv) return;

        const modal = document.getElementById('modal-ficha-inventario');
        if (!modal) return;

        // Populate fields matching inventario .jpg
        document.getElementById('ficha-inv-title').textContent = 'FICHA DESCRIPTIVA DE MATERIAL CERÁMICO · ' + inv.numero_inventario;
        document.getElementById('ficha-inv-num').textContent = inv.numero_inventario;
        document.getElementById('ficha-inv-sigla').textContent = inv.sigla || 'A/DJ/2025/16/13068';
        document.getElementById('ficha-inv-intervencion').textContent = inv.intervencion || 'TEJADA LA VIEJA 2024';
        document.getElementById('ficha-inv-sector').textContent = inv.sector || 'H1';
        document.getElementById('ficha-inv-hoja').textContent = inv.hoja_numero || '44';
        document.getElementById('ficha-inv-fecha').textContent = inv.fecha || '10/08/2024';
        document.getElementById('ficha-inv-caja').textContent = inv.caja_numero || 'CAJA 12';

        // Direct coordinate editing for inventario
        const iLatInput = document.getElementById('ficha-inv-lat-input');
        const iLonInput = document.getElementById('ficha-inv-lon-input');
        if (iLatInput && iLonInput) {
            iLatInput.value = inv.lat != null ? Number(inv.lat).toFixed(6) : '';
            iLonInput.value = inv.lon != null ? Number(inv.lon).toFixed(6) : '';
        }
        const btnSaveInvCoords = document.getElementById('btn-save-inv-coords');
        if (btnSaveInvCoords) {
            btnSaveInvCoords.onclick = async () => {
                const nLat = parseFloat(iLatInput.value);
                const nLon = parseFloat(iLonInput.value);
                if (isNaN(nLat) || isNaN(nLon)) {
                    alert('Por favor introduce coordenadas numéricas válidas para la pieza.');
                    return;
                }

                // Containment check
                const parentUnit = this.unidades.find(u => String(u.id) === String(inv.unidad_id));
                let parentCoords = null;
                if (parentUnit && parentUnit.polygon_coords) {
                    parentCoords = typeof parentUnit.polygon_coords === 'string' ? JSON.parse(parentUnit.polygon_coords) : parentUnit.polygon_coords;
                }
                if (Array.isArray(parentCoords) && parentCoords.length >= 3) {
                    if (!this.isPointInPolygon(nLat, nLon, parentCoords)) {
                        alert(`⚠️ Restricción Arqueológica: Las coordenadas (${nLat.toFixed(6)}, ${nLon.toFixed(6)}) quedan fuera del polígono de la UE ${inv.unidad_id}. Todos los hallazgos deben permanecer dentro de su unidad estratigráfica.`);
                        return;
                    }
                }

                inv.lat = nLat;
                inv.lon = nLon;
                await this.updateInventarioPosition(inv.id, nLat, nLon);
                this.renderInventarioOnMap();

                // Refresh UE manager
                this.renderGestionUnidadesTable();
                this.selectUnidadInManager(inv.unidad_id);

                if (window.showToast) {
                    window.showToast(`✅ Coordenadas de la Pieza #${inv.numero_inventario} guardadas en SQLite.`);
                } else {
                    alert(`✅ Coordenadas de la Pieza #${inv.numero_inventario} guardadas en SQLite.`);
                }
            };
        }

        // UE re-assignment controls
        const selUe = document.getElementById('select-ficha-inv-ue');
        const btnToggleUe = document.getElementById('btn-toggle-reassign-inv');
        const btnSaveUe = document.getElementById('btn-save-reassign-inv');
        const lblUe = document.getElementById('ficha-inv-ue');
        if (selUe && btnToggleUe && btnSaveUe && lblUe) {
            lblUe.textContent = 'UE ' + inv.unidad_id;
            selUe.innerHTML = this.unidades.map(u => `<option value="${u.id}" ${String(u.id) === String(inv.unidad_id) ? 'selected' : ''}>UE ${u.id} (${u.tipo})</option>`).join('');
            selUe.style.display = 'none';
            btnSaveUe.style.display = 'none';
            lblUe.style.display = '';
            btnToggleUe.style.display = '';

            btnToggleUe.onclick = () => {
                lblUe.style.display = 'none';
                selUe.style.display = '';
                btnSaveUe.style.display = '';
                btnToggleUe.style.display = 'none';
            };

            btnSaveUe.onclick = async () => {
                const newUeId = selUe.value;
                inv.unidad_id = newUeId;
                try {
                    await fetch('/api/inventario/save', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(inv)
                    });
                } catch (e) {
                    console.warn('Error reasignando UE de inventario:', e);
                }
                lblUe.textContent = 'UE ' + newUeId;
                lblUe.style.display = '';
                selUe.style.display = 'none';
                btnSaveUe.style.display = 'none';
                btnToggleUe.style.display = '';

                this.renderGestionUnidadesTable();
                this.selectUnidadInManager(newUeId);
                this.renderInventarioOnMap();
                if (window.showToast) window.showToast(`✅ Pieza #${inv.numero_inventario} reasignada a UE ${newUeId}.`);
            };
        }

        // Goto map button
        const btnGotoMap = document.getElementById('btn-ficha-inv-goto-map');
        if (btnGotoMap) {
            btnGotoMap.onclick = () => {
                modal.style.display = 'none';
                modal.classList.remove('active');
                const modalGestion = document.getElementById('modal-gestion-unidades');
                if (modalGestion) {
                    modalGestion.style.display = 'none';
                    modalGestion.classList.remove('active');
                }
                this.zoomToInventarioOnMap(inv.id);
            };
        }

        // Técnica
        document.getElementById('ficha-inv-tec-factura').textContent = inv.tecnica_factura || 'A torno';
        document.getElementById('ficha-inv-tec-pared').textContent = inv.tecnica_pared || 'Media (8 mm)';
        document.getElementById('ficha-inv-tec-coccion').textContent = inv.tecnica_coccion || 'Oxidante';
        document.getElementById('ficha-inv-tec-color-pasta').textContent = inv.color_pasta || 'Naranja arcilloso 5YR 6/6';
        document.getElementById('ficha-inv-tec-color-sup').textContent = inv.color_superficie || 'Engobe amarillento 10YR 8/4';
        document.getElementById('ficha-inv-tec-textura').textContent = inv.textura || 'Áspera al tacto';
        document.getElementById('ficha-inv-tec-desgrasante').textContent = inv.desgrasante || 'Cuarzo y mica abundante';

        // Morfología & Tipología
        document.getElementById('ficha-inv-tip-uso').textContent = inv.tipologia_uso || 'Transporte';
        document.getElementById('ficha-inv-tip-forma').textContent = inv.tipologia_forma || 'ÁNFORA R-1';
        document.getElementById('ficha-inv-cronologia').textContent = inv.cronologia || 'S. VII - VI a.C.';
        document.getElementById('ficha-inv-morf-borde').textContent = inv.morfologia_borde || '-';
        document.getElementById('ficha-inv-morf-galbo').textContent = inv.morfologia_galbo || '-';
        document.getElementById('ficha-inv-morf-base').textContent = inv.morfologia_base || '-';
        document.getElementById('ficha-inv-morf-asa').textContent = inv.morfologia_asa || '-';
        document.getElementById('ficha-inv-observaciones').textContent = inv.observaciones || '-';

        // Digitized Drawing
        const drawingImg = document.getElementById('ficha-inv-dibujo');
        if (drawingImg) {
            if (inv.dibujo_url) {
                drawingImg.src = inv.dibujo_url;
                drawingImg.style.display = 'block';
                drawingImg.style.cursor = 'zoom-in';
                drawingImg.title = 'Haz clic para ampliar dibujo arqueológico a pantalla completa';
                drawingImg.onclick = () => window.openUniversalLightbox(inv.dibujo_url, 'Ficha Técnica: ' + inv.numero_inventario + ' · ' + (inv.tipologia_forma || 'Cerámica'));
            } else {
                drawingImg.style.display = 'none';
            }
        }

        modal.classList.add('active');
        modal.style.display = 'flex';
    }

    /* -------------------------------------------------------------
     * 5. MATRIZ DE HARRIS: STRATIGRAPHIC TOPOLOGY DIAGRAM & IMPORT
     * ------------------------------------------------------------- */
    openHarrisMatrixModal() {
        const modal = document.getElementById('modal-harris-matrix');
        if (!modal) return;
        modal.style.display = 'flex';
        this.renderHarrisDiagram();
    }

    renderHarrisDiagram() {
        const container = document.getElementById('harris-matrix-diagram');
        if (!container) return;

        // Filter by campaign if selected
        let units = this.unidades.slice();
        let relations = this.matrizHarris.slice();

        const harrisCampSelect = document.getElementById('harris-campaign-filter');
        const selCamp = harrisCampSelect ? harrisCampSelect.value : (this.harrisFilterCamp || 'all');

        if (selCamp && selCamp !== 'all') {
            units = units.filter(u => u.campana_id === selCamp || (!u.campana_id && selCamp === 'CAMP_2024'));
            const validIds = new Set(units.map(u => String(u.id)));
            relations = relations.filter(r => validIds.has(String(r.unidad_superior_id)) && validIds.has(String(r.unidad_inferior_id)));
        }

        // Build adjacency and parents map
        const parents = {};
        const children = {};
        units.forEach(u => {
            parents[u.id] = [];
            children[u.id] = [];
        });

        relations.forEach(r => {
            const sup = String(r.unidad_superior_id);
            const inf = String(r.unidad_inferior_id);
            if (!children[sup]) children[sup] = [];
            if (!parents[inf]) parents[inf] = [];
            children[sup].push({ id: inf, tipo: r.tipo_relacion });
            parents[inf].push({ id: sup, tipo: r.tipo_relacion });
        });

        // Compute stratigraphic level (0 = highest/youngest)
        const levels = {};
        const getLevel = function(uid, visited) {
            visited = visited || {};
            if (levels[uid] != null) return levels[uid];
            if (visited[uid]) return 0; // Avoid cycles
            visited[uid] = true;

            const pars = parents[uid] || [];
            if (pars.length === 0) {
                levels[uid] = 0;
                return 0;
            }

            let maxParentLevel = 0;
            for (let i = 0; i < pars.length; i++) {
                const pLvl = getLevel(pars[i].id, Object.assign({}, visited));
                if (pLvl > maxParentLevel) maxParentLevel = pLvl;
            }
            levels[uid] = maxParentLevel + 1;
            return levels[uid];
        };

        units.forEach(u => getLevel(u.id));

        // Group units by level
        const levelGroups = {};
        units.forEach(u => {
            const lvl = levels[u.id] || 0;
            if (!levelGroups[lvl]) levelGroups[lvl] = [];
            levelGroups[lvl].push(u);
        });

        const sortedLevels = Object.keys(levelGroups).map(Number).sort((a, b) => a - b);

        let html = `
        <div style="display: flex; justify-content: space-between; align-items: center; padding: 12px 20px; background: rgba(15,23,42,0.9); border-bottom: 1px solid var(--border-subtle);">
            <div style="display: flex; align-items: center; gap: 8px;">
                <span style="font-size: 11.5px; font-weight: 700; color: #fed7aa;"><i class="fa-solid fa-layer-group"></i> Vista Estratigráfica:</span>
                <select id="harris-campaign-filter" class="form-select" style="font-size: 11px; padding: 4px 8px;" onchange="window.stratigraphyCtrl.harrisFilterCamp = this.value; window.stratigraphyCtrl.renderHarrisDiagram();">
                    <option value="all" ${selCamp === 'all' ? 'selected' : ''}>Matriz Global Vigente (Última Reinterpretación)</option>
                    <option value="CAMP_2025" ${selCamp === 'CAMP_2025' ? 'selected' : ''}>Campaña 2025 (Estado al cierre de campaña)</option>
                    <option value="CAMP_2024" ${selCamp === 'CAMP_2024' ? 'selected' : ''}>Campaña 2024 (Estado al cierre de campaña)</option>
                    <option value="CAMP_2026" ${selCamp === 'CAMP_2026' ? 'selected' : ''}>Campaña 2026</option>
                </select>
            </div>
            <div style="font-size: 11px; color: var(--text-muted);">
                ${units.length} UEs activas · ${relations.length} relaciones topológicas
            </div>
        </div>
        <div class="harris-matrix-container" style="display: flex; flex-direction: column; gap: 28px; padding: 20px;">`;

        sortedLevels.forEach(lvl => {
            html += `
            <div class="harris-strata-tier" style="display: flex; align-items: center; gap: 16px;">
                <div class="strata-level-badge" style="width: 90px; font-size: 11px; font-weight: bold; color: var(--text-faint); text-transform: uppercase; letter-spacing: 0.5px;">
                    Nivel ${lvl + 1}
                </div>
                <div class="strata-units-row" style="display: flex; flex-wrap: wrap; gap: 16px; flex: 1;">
            `;

            levelGroups[lvl].forEach(u => {
                let badgeClass = 'badge-deposicional';
                let borderColor = '#f59e0b';
                if (u.tipo === 'Constructiva') {
                    badgeClass = 'badge-constructiva';
                    borderColor = '#ef4444';
                } else if (u.tipo === 'Negativa') {
                    badgeClass = 'badge-negativa';
                    borderColor = '#06b6d4';
                }

                const outRels = children[u.id] || [];
                let relSummary = '';
                if (outRels.length > 0) {
                    relSummary = '<div style="font-size: 9px; color: #94a3b8; margin-top: 4px; border-top: 1px dashed rgba(255,255,255,0.1); padding-top: 2px;">&darr; ' +
                        outRels.map(r => 'UE ' + r.id).join(', ') + '</div>';
                }

                const lumpingHtml = u.equivalente_a_ue ? `<div class="reint-badge-lumping" style="margin-top: 4px; font-size: 8.5px;"><i class="fa-solid fa-code-merge"></i> Fusión ⟷ UE ${u.equivalente_a_ue}</div>` : '';
                const frozenHtml = (u.es_congelada || u.campana_id === 'CAMP_2024') ? `<div class="frozen-base-badge" style="margin-top: 4px; font-size: 8.5px;"><i class="fa-solid fa-lock"></i> Congelada (${u.campana_id || '2024'})</div>` : '';

                html += `
                <div class="harris-node-card" onclick="window.stratigraphyCtrl.openFichaUnidad(window.stratigraphyCtrl.unidades.find(x => String(x.id) === String('${u.id}')))"
                     style="background: rgba(15,23,42,0.85); border: 2px solid ${borderColor}; border-radius: 8px; padding: 10px 14px; min-width: 140px; cursor: pointer; transition: transform 0.2s, box-shadow 0.2s; box-shadow: 0 4px 12px rgba(0,0,0,0.4);">
                    <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                        <span style="font-size: 14px; font-weight: 800; color: #ffffff;">UE ${u.id}</span>
                        <span class="ue-mini-tag ${badgeClass}" style="font-size: 9px; padding: 2px 6px; border-radius: 4px; text-transform: uppercase;">${u.tipo || 'Dep.'}</span>
                    </div>
                    <div style="font-size: 10px; color: var(--text-secondary); margin-top: 4px;">${u.sector || u.zona || 'Excavación'}</div>
                    ${lumpingHtml}
                    ${frozenHtml}
                    ${relSummary}
                </div>
                `;
            });

            html += `
                </div>
            </div>
            `;
        });

        html += '</div>';

        // Add summary of relationships table below
        html += '<div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--border-subtle);">';
        html += '<h4 style="font-size: 13px; color: #ffffff; margin-bottom: 10px;"><i class="fa-solid fa-arrows-up-down"></i> Relaciones Estratigráficas Registradas (' + relations.length + ')</h4>';
        html += '<table style="width: 100%; border-collapse: collapse; font-size: 11px; text-align: left;">';
        html += '<thead><tr style="border-bottom: 1px solid var(--border-subtle); color: var(--text-faint);"><th style="padding: 6px;">Unidad Superior (Arriba)</th><th style="padding: 6px;">Relación</th><th style="padding: 6px;">Unidad Inferior (Abajo)</th><th style="padding: 6px;">Acción</th></tr></thead>';
        html += '<tbody>';
        relations.forEach(r => {
            html += `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.04);">
                <td style="padding: 6px; color: #38bdf8; font-weight: bold;">UE ${r.unidad_superior_id}</td>
                <td style="padding: 6px; color: var(--copper-400);">${r.tipo_relacion.replace(/_/g, ' ')}</td>
                <td style="padding: 6px; color: #fb923c; font-weight: bold;">UE ${r.unidad_inferior_id}</td>
                <td style="padding: 6px;">
                    <button class="btn-micro" onclick="window.stratigraphyCtrl.deleteHarrisRelation(${r.id})" style="color: #ef4444;" title="Eliminar relación">&times;</button>
                </td>
            </tr>`;
        });
        html += '</tbody></table></div>';

        container.innerHTML = html;
    }

    async addHarrisRelation(supId, infId, tipoRel, obs) {
        if (!supId || !infId) {
            alert('Debes seleccionar ambas unidades para establecer la relación estratigráfica.');
            return;
        }
        if (String(supId) === String(infId)) {
            alert('Una unidad no puede relacionarse consigo misma.');
            return;
        }

        try {
            const resp = await fetch('/api/matriz-harris/add', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    unidad_superior_id: supId,
                    unidad_inferior_id: infId,
                    tipo_relacion: tipoRel || 'se_apoya_en',
                    observaciones: obs || ''
                })
            });
            if (resp.ok) {
                const res = await resp.json();
                this.matrizHarris.push({
                    id: res.id,
                    unidad_superior_id: supId,
                    unidad_inferior_id: infId,
                    tipo_relacion: tipoRel || 'se_apoya_en',
                    observaciones: obs || ''
                });
                this.renderHarrisDiagram();
            }
        } catch (e) {
            console.warn('Error añadiendo relación a matriz de Harris:', e);
        }
    }

    async deleteHarrisRelation(relId) {
        if (!window.confirm('¿Eliminar esta relación estratigráfica?')) return;
        try {
            const resp = await fetch('/api/matriz-harris/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: relId })
            });
            if (resp.ok) {
                this.matrizHarris = this.matrizHarris.filter(r => r.id !== relId);
                this.renderHarrisDiagram();
            }
        } catch (e) {
            console.warn('Error eliminando relación de Harris:', e);
        }
    }

    /**
     * Import Excel / CSV containing columns (unidad1, unidad2)
     * unidad1 está arriba y unidad2 está abajo
     */
    async importHarrisExcel(content) {
        if (!content || !content.trim()) return;

        const lines = content.trim().split(/\r?\n/);
        const rows = [];

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line || line.startsWith('#')) continue;

            // Delimiters: tab, comma, semicolon
            const parts = line.split(/[\t,;]+/).map(s => s.trim());
            if (parts.length >= 2) {
                const sup = parts[0];
                const inf = parts[1];
                // Skip header if line has "unidad"
                if (sup.toLowerCase().includes('unidad') && inf.toLowerCase().includes('unidad')) {
                    continue;
                }
                const tipo = parts.length > 2 && parts[2] ? parts[2] : 'se_apoya_en';
                const obs = parts.length > 3 ? parts[3] : 'Importado Excel';
                rows.push({
                    unidad1: sup,
                    unidad2: inf,
                    tipo: tipo,
                    obs: obs
                });
            }
        }

        if (rows.length === 0) {
            alert('No se detectaron filas válidas con pares de unidades.');
            return;
        }

        try {
            const resp = await fetch('/api/matriz-harris/import', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ rows: rows })
            });
            if (resp.ok) {
                const res = await resp.json();
                alert('Se importaron con éxito ' + res.imported_count + ' relaciones estratigráficas.');
                await this.loadAllData();
                this.renderHarrisDiagram();
            }
        } catch (e) {
            console.warn('Error importando relaciones de Harris:', e);
        }
    }

    populateUnitSelects() {
        const supSelect = document.getElementById('select-harris-superior');
        const infSelect = document.getElementById('select-harris-inferior');
        if (!supSelect || !infSelect) return;

        let options = '<option value="">-- Selecciona UE --</option>';
        this.unidades.forEach(u => {
            options += '<option value="' + u.id + '">UE ' + u.id + ' (' + u.tipo + ' - ' + (u.sector || 'H1') + ')</option>';
        });

        supSelect.innerHTML = options;
        infSelect.innerHTML = options;
    }

    bindEvents() {
        const self = this;

        // Navbar Button: Dibujar UE
        const btnDrawUnit = document.getElementById('btn-draw-unit');
        if (btnDrawUnit) {
            btnDrawUnit.onclick = function() {
                self.drawingMode = 'unit';
                self.toggleDrawingMode();
            };
        }

        // Navbar Dropdown: Dibujar Área Estructural
        const btnDrawArea = document.getElementById('btn-draw-structural-area');
        if (btnDrawArea) {
            btnDrawArea.onclick = function() {
                const drawMenu = document.getElementById('draw-dropdown-menu');
                if (drawMenu) drawMenu.style.display = 'none';
                self.startDrawingArea();
            };
        }

        // Generic Navbar Dropdowns setup
        const setupDropdownMenu = (btnId, menuId) => {
            const btn = document.getElementById(btnId);
            const menu = document.getElementById(menuId);
            if (!btn || !menu) return;
            btn.onclick = function(e) {
                e.stopPropagation();
                const isCurrentlyOpen = (menu.style.display === 'block');
                document.querySelectorAll('.nav-dropdown-menu').forEach(m => m.style.display = 'none');
                menu.style.display = isCurrentlyOpen ? 'none' : 'block';
            };
            document.addEventListener('click', function(e) {
                if (!btn.contains(e.target) && !menu.contains(e.target)) {
                    menu.style.display = 'none';
                }
            });
        };

        setupDropdownMenu('btn-draw-menu-toggle', 'draw-dropdown-menu');
        setupDropdownMenu('btn-entidades-menu-toggle', 'entidades-dropdown-menu');
        setupDropdownMenu('btn-bd-menu-toggle', 'bd-dropdown-menu');

        const btnMenuImportGpr = document.getElementById('btn-menu-import-geofisica');
        if (btnMenuImportGpr) {
            btnMenuImportGpr.onclick = function() {
                const drawMenu = document.getElementById('draw-dropdown-menu');
                if (drawMenu) drawMenu.style.display = 'none';
                self.openImportGeofisicaModal();
            };
        }

        const btnMenuImportOtrasMedidas = document.getElementById('btn-menu-import-otras-medidas');
        if (btnMenuImportOtrasMedidas) {
            btnMenuImportOtrasMedidas.onclick = function() {
                const drawMenu = document.getElementById('draw-dropdown-menu');
                if (drawMenu) drawMenu.style.display = 'none';
                const m = document.getElementById('modal-import-otras-medidas');
                if (m) m.style.display = 'flex';
            };
        }

        const btnImportOtrasTrigger = document.getElementById('btn-import-otras-medidas-trigger');
        if (btnImportOtrasTrigger) {
            btnImportOtrasTrigger.onclick = function() {
                const m = document.getElementById('modal-import-otras-medidas');
                if (m) m.style.display = 'flex';
            };
        }

        // Save Structural Area Modal Button
        const btnSaveArea = document.getElementById('btn-save-structural-area');
        if (btnSaveArea) {
            btnSaveArea.onclick = async function() {
                const aid = document.getElementById('input-area-id').value.trim();
                const nombre = document.getElementById('input-area-nombre').value.trim();
                const categoria = document.getElementById('input-area-categoria').value;
                const desc = document.getElementById('input-area-desc').value.trim();
                const color = document.getElementById('input-area-color').value;
                const fill_color = document.getElementById('input-area-fillcolor').value;
                const coordsRaw = document.getElementById('input-area-coords').value.trim();

                let coords = [];
                try {
                    coords = JSON.parse(coordsRaw);
                } catch(e) {
                    alert('Error en las coordenadas del polígono.');
                    return;
                }

                if (!nombre) {
                    alert('Por favor introduce un nombre para el área.');
                    return;
                }

                btnSaveArea.disabled = true;
                btnSaveArea.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Guardando...';

                try {
                    const resp = await fetch('/api/areas-estructurales/save', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            id: aid || ('AREA_' + Date.now().toString().slice(-6)),
                            nombre: nombre,
                            categoria: categoria,
                            descripcion: desc,
                            polygon_coords: coords,
                            color: color,
                            fill_color: fill_color,
                            fill_opacity: 0.25,
                            dash_array: categoria === 'muralla' ? null : '3, 3',
                            visible: 1
                        })
                    });

                    if (resp.ok) {
                        const modal = document.getElementById('modal-area-estructural');
                        if (modal) {
                            modal.style.display = 'none';
                            modal.classList.remove('active');
                        }
                        if (window.dataLoader) {
                            await window.dataLoader.loadLayers();
                            if (window.mapCtrl) {
                                window.mapCtrl.renderLayers(window.dataLoader.layers, document.getElementById('layers-container'));
                            }
                        }
                        if (window.showToast) {
                            window.showToast(`✅ Área "${nombre}" guardada en SQLite.`);
                        } else {
                            alert(`✅ Área "${nombre}" guardada con éxito.`);
                        }
                    } else {
                        throw new Error('Error en el servidor al guardar el área.');
                    }
                } catch(err) {
                    alert('Error al guardar área estructural: ' + err.message);
                } finally {
                    btnSaveArea.disabled = false;
                    btnSaveArea.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Guardar Área en SQLite';
                }
            };
        }

        // Navbar Button: Gestión de Unidades (UE)
        const btnOpenUnidades = document.getElementById('btn-open-unidades');
        if (btnOpenUnidades) {
            btnOpenUnidades.onclick = function() {
                self.openGestionUnidadesModal();
            };
        }

        const btnMenuOpenUnidades = document.getElementById('btn-menu-open-unidades');
        if (btnMenuOpenUnidades) {
            btnMenuOpenUnidades.onclick = function() {
                if (drawMenu) drawMenu.style.display = 'none';
                self.openGestionUnidadesModal();
            };
        }

        const btnCloseGestionUE = document.getElementById('btn-close-gestion-unidades');
        if (btnCloseGestionUE) {
            btnCloseGestionUE.onclick = function() {
                const modal = document.getElementById('modal-gestion-unidades');
                if (modal) {
                    modal.style.display = 'none';
                    modal.classList.remove('active');
                }
            };
        }

        const btnGestionNuevaUE = document.getElementById('btn-gestion-nueva-ue');
        if (btnGestionNuevaUE) {
            btnGestionNuevaUE.onclick = function() {
                self.openAltaUnidadModal();
            };
        }

        const btnGestionDibujarUE = document.getElementById('btn-gestion-dibujar-ue');
        if (btnGestionDibujarUE) {
            btnGestionDibujarUE.onclick = function() {
                const modal = document.getElementById('modal-gestion-unidades');
                if (modal) {
                    modal.style.display = 'none';
                    modal.classList.remove('active');
                }
                self.drawingMode = 'unit';
                self.toggleDrawingMode();
            };
        }

        // Navbar & Dropdown Buttons: Gestión de Áreas
        const btnOpenAreas = document.getElementById('btn-open-areas');
        if (btnOpenAreas) {
            btnOpenAreas.onclick = function() {
                self.openGestionAreasModal();
            };
        }

        const btnMenuOpenAreas = document.getElementById('btn-menu-open-areas');
        if (btnMenuOpenAreas) {
            btnMenuOpenAreas.onclick = function() {
                if (drawMenu) drawMenu.style.display = 'none';
                self.openGestionAreasModal();
            };
        }

        const btnCloseGestionAreas = document.getElementById('btn-close-gestion-areas');
        if (btnCloseGestionAreas) {
            btnCloseGestionAreas.onclick = function() {
                const modal = document.getElementById('modal-gestion-areas');
                if (modal) modal.style.display = 'none';
            };
        }

        const btnGestionNuevaArea = document.getElementById('btn-gestion-nueva-area');
        if (btnGestionNuevaArea) {
            btnGestionNuevaArea.onclick = function() {
                self.openAltaAreaModal();
            };
        }

        const btnGestionDibujarArea = document.getElementById('btn-gestion-dibujar-area');
        if (btnGestionDibujarArea) {
            btnGestionDibujarArea.onclick = function() {
                const modal = document.getElementById('modal-gestion-areas');
                if (modal) modal.style.display = 'none';
                self.startDrawingArea();
            };
        }

        const filterSearchArea = document.getElementById('area-filter-search');
        if (filterSearchArea) {
            filterSearchArea.addEventListener('input', () => self.renderGestionAreasTable());
        }

        const filterCatArea = document.getElementById('area-filter-cat');
        if (filterCatArea) {
            filterCatArea.addEventListener('change', () => self.renderGestionAreasTable());
        }

        const filterSearchUE = document.getElementById('ue-filter-search');
        if (filterSearchUE) {
            filterSearchUE.addEventListener('input', () => self.renderGestionUnidadesTable());
        }

        const filterTipoUE = document.getElementById('ue-filter-tipo');
        if (filterTipoUE) {
            filterTipoUE.addEventListener('change', () => self.renderGestionUnidadesTable());
        }

        const filterSectorUE = document.getElementById('ue-filter-sector');
        if (filterSectorUE) {
            filterSectorUE.addEventListener('change', () => self.renderGestionUnidadesTable());
        }

        // Navbar Button: Matriz de Harris
        const btnOpenHarris = document.getElementById('btn-open-harris');
        if (btnOpenHarris) {
            btnOpenHarris.onclick = function() {
                self.openHarrisMatrixModal();
            };
        }

        // Navbar Button: Inventario & Bolsas
        const btnOpenInv = document.getElementById('btn-open-inventario');
        if (btnOpenInv) {
            btnOpenInv.onclick = function() {
                const modal = document.getElementById('modal-catalogo-inventario');
                if (modal) {
                    modal.style.display = 'flex';
                    self.renderInventarioCatalog();
                }
            };
        }

        // Save Unit Form Button
        const btnSaveUE = document.getElementById('btn-save-ue');
        if (btnSaveUE) {
            btnSaveUE.onclick = function() {
                self.saveUnidadForm();
            };
        }

        // Add Harris Relation Button
        const btnAddRel = document.getElementById('btn-add-harris-rel');
        if (btnAddRel) {
            btnAddRel.onclick = function() {
                const sup = document.getElementById('select-harris-superior').value;
                const inf = document.getElementById('select-harris-inferior').value;
                const tipo = document.getElementById('select-harris-tipo').value;
                self.addHarrisRelation(sup, inf, tipo);
            };
        }

        // Import Harris Excel File / Text
        const btnImportHarris = document.getElementById('btn-import-harris-excel');
        if (btnImportHarris) {
            btnImportHarris.onclick = function() {
                const modal = document.getElementById('modal-import-harris');
                if (modal) modal.style.display = 'flex';
            };
        }

        const btnDoImport = document.getElementById('btn-do-import-harris');
        if (btnDoImport) {
            btnDoImport.onclick = function() {
                const text = document.getElementById('input-harris-excel-text').value;
                self.importHarrisExcel(text);
                const modal = document.getElementById('modal-import-harris');
                if (modal) modal.style.display = 'none';
            };
        }

        // Navbar Button: Gestor SQLite / Alta Simplificada
        const btnOpenSQLite = document.getElementById('btn-open-sqlite-manager');
        if (btnOpenSQLite) {
            btnOpenSQLite.onclick = function() {
                self.openSQLiteManager('unidades');
            };
        }

        // SQLite Manager Tab Switchers
        document.querySelectorAll('.sqlite-tab-btn').forEach(btn => {
            btn.onclick = function() {
                const tab = this.getAttribute('data-tab');
                self.switchSQLiteTab(tab);
            };
        });

        // Left Panel Button: + Geofísica Trigger
        const btnGeofisicaTrigger = document.getElementById('btn-import-geofisica-trigger');
        if (btnGeofisicaTrigger) {
            btnGeofisicaTrigger.onclick = function() {
                self.openImportGeofisicaModal();
            };
        }

        // Geophysics File input
        const geofisicaFileInput = document.getElementById('geofisica-file-input');
        if (geofisicaFileInput) {
            geofisicaFileInput.onchange = function(e) {
                if (e.target.files && e.target.files.length > 0) {
                    self.handleGeofisicaFile(e.target.files[0]);
                }
            };
        }

        // Geophysics Execute Import button
        const btnExecGeofisica = document.getElementById('btn-execute-geofisica-import');
        if (btnExecGeofisica) {
            btnExecGeofisica.onclick = function() {
                self.executeGeofisicaImport();
            };
        }

        // Modal Catalogo: + Carga Masiva Bolsas
        const btnOpenBatchBolsas = document.getElementById('btn-open-batch-bolsas');
        if (btnOpenBatchBolsas) {
            btnOpenBatchBolsas.onclick = function() {
                self.openBatchBolsasModal();
            };
        }

        // Batch Bolsas File input
        const batchBolsasFileInput = document.getElementById('batch-bolsas-file-input');
        if (batchBolsasFileInput) {
            batchBolsasFileInput.onchange = function(e) {
                if (e.target.files && e.target.files.length > 0) {
                    self.handleBatchBolsasFiles(e.target.files);
                }
            };
        }

        // Batch Bolsas Dropzone
        const batchBolsasDropzone = document.getElementById('batch-bolsas-dropzone');
        if (batchBolsasDropzone) {
            batchBolsasDropzone.ondragover = function(e) {
                e.preventDefault();
                batchBolsasDropzone.style.borderColor = '#38bdf8';
                batchBolsasDropzone.style.background = 'rgba(2, 132, 199, 0.12)';
            };
            batchBolsasDropzone.ondragleave = function(e) {
                e.preventDefault();
                batchBolsasDropzone.style.borderColor = 'rgba(2, 132, 199, 0.4)';
                batchBolsasDropzone.style.background = 'rgba(2, 132, 199, 0.04)';
            };
            batchBolsasDropzone.ondrop = function(e) {
                e.preventDefault();
                batchBolsasDropzone.style.borderColor = 'rgba(2, 132, 199, 0.4)';
                batchBolsasDropzone.style.background = 'rgba(2, 132, 199, 0.04)';
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                    self.handleBatchBolsasFiles(e.dataTransfer.files);
                }
            };
        }

        // Batch Bolsas Execute button
        const btnExecBatchBolsas = document.getElementById('btn-execute-batch-bolsas');
        if (btnExecBatchBolsas) {
            btnExecBatchBolsas.onclick = function() {
                self.executeBatchBolsasImport();
            };
        }
    }

    /* -------------------------------------------------------------
     * 6. CENTRO DE GESTIÓN Y ALTA SIMPLIFICADA DE TABLAS SQLITE
     * ------------------------------------------------------------- */
    openSQLiteManager(tab) {
        tab = tab || 'unidades';
        const modal = document.getElementById('modal-sqlite-manager');
        if (!modal) return;
        modal.style.display = 'flex';
        this.switchSQLiteTab(tab);
    }

    switchSQLiteTab(tab) {
        this.currentSQLiteTab = tab;
        document.querySelectorAll('.sqlite-tab-btn').forEach(b => {
            if (b.getAttribute('data-tab') === tab) {
                b.classList.add('active');
            } else {
                b.classList.remove('active');
            }
        });
        this.renderSQLiteTabContent(tab);
    }

    renderSQLiteTabContent(tab) {
        const container = document.getElementById('sqlite-tab-content-area');
        if (!container) return;

        switch (tab) {
            case 'unidades':
                this.renderSQLiteUnidades(container);
                break;
            case 'bolsas':
                this.renderSQLiteBolsas(container);
                break;
            case 'inventario':
                this.renderSQLiteInventario(container);
                break;
            case 'harris':
                this.renderSQLiteHarris(container);
                break;
            case 'sondeos':
                this.renderSQLiteSondeos(container);
                break;
            case 'capas':
                this.renderSQLiteCapas(container);
                break;
            case 'yacimiento':
                this.renderSQLiteYacimiento(container);
                break;
            default:
                this.renderSQLiteUnidades(container);
        }
    }

    /* TAB: UNIDADES */
    renderSQLiteUnidades(container) {
        const self = this;
        let html = `
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
            <div>
                <strong style="color: #ffffff; font-size: 13px;">Tabla: <code style="color: #f59e0b;">unidad</code> (${this.unidades.length} registros)</strong>
                <p style="font-size: 11px; color: var(--text-secondary); margin-top: 2px;">Unidades Estratigráficas registradas en SQLite con geometría y cotas.</p>
            </div>
            <button class="btn-action btn-copper" onclick="window.stratigraphyCtrl.openAltaUnidadModal()">
                <i class="fa-solid fa-plus-circle"></i> Nueva Unidad (UE)
            </button>
        </div>

        <div style="background: rgba(0,0,0,0.25); border: 1px solid var(--border-subtle); border-radius: 8px; overflow-x: auto; max-height: 480px;">
            <table style="width: 100%; border-collapse: collapse; font-size: 11px; text-align: left;">
                <thead>
                    <tr style="border-bottom: 1px solid var(--border-subtle); color: var(--text-faint); background: rgba(255,255,255,0.02);">
                        <th style="padding: 8px 10px;">ID</th>
                        <th style="padding: 8px 10px;">Tipo</th>
                        <th style="padding: 8px 10px;">Sondeo / Sector</th>
                        <th style="padding: 8px 10px;">Responsable</th>
                        <th style="padding: 8px 10px;">Fase</th>
                        <th style="padding: 8px 10px;">Cotas (Sup / Inf)</th>
                        <th style="padding: 8px 10px;">Bolsas / Hallazgos</th>
                        <th style="padding: 8px 10px; text-align: right;">Acciones</th>
                    </tr>
                </thead>
                <tbody>
        `;

        this.unidades.forEach(u => {
            const bCount = self.bolsas.filter(b => String(b.unidad_id) === String(u.id)).length;
            const iCount = self.inventario.filter(i => String(i.unidad_id) === String(u.id)).length;
            const cotas = (u.cota_superior_max != null ? u.cota_superior_max + 'm' : '-') + ' / ' + (u.cota_inferior_min != null ? u.cota_inferior_min + 'm' : '-');

            html += `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.04);">
                <td style="padding: 8px 10px; font-weight: bold; color: #f59e0b;">UE ${u.id}</td>
                <td style="padding: 8px 10px;"><span class="ue-mini-tag ${u.tipo === 'Constructiva' ? 'badge-constructiva' : u.tipo === 'Negativa' ? 'badge-negativa' : 'badge-deposicional'}" style="padding: 2px 6px; border-radius: 4px; font-size: 10px;">${u.tipo}</span></td>
                <td style="padding: 8px 10px;">${u.sondeo_id || 'H1'} (${u.sector || 'H1'})</td>
                <td style="padding: 8px 10px;">${u.responsable || 'Alberto Cruzado'}</td>
                <td style="padding: 8px 10px; color: var(--text-secondary);">${u.fase || 'Fase II'}</td>
                <td style="padding: 8px 10px; font-family: 'JetBrains Mono';">${cotas}</td>
                <td style="padding: 8px 10px;"><span style="color: #38bdf8;">${bCount} bolsas</span> · <span style="color: #10b981;">${iCount} piezas</span></td>
                <td style="padding: 8px 10px; text-align: right;">
                    <button class="btn-micro" onclick="window.stratigraphyCtrl.openFichaUnidad(window.stratigraphyCtrl.unidades.find(x => x.id === '${u.id}'))" title="Ver ficha completa"><i class="fa-solid fa-eye"></i></button>
                    <button class="btn-micro" onclick="window.stratigraphyCtrl.openAltaUnidadModal(window.stratigraphyCtrl.unidades.find(x => x.id === '${u.id}'))" title="Editar datos"><i class="fa-solid fa-pen"></i></button>
                    <button class="btn-micro" onclick="window.stratigraphyCtrl.deleteUnidad('${u.id}')" style="color: #ef4444;" title="Eliminar UE"><i class="fa-solid fa-trash"></i></button>
                </td>
            </tr>
            `;
        });

        html += `
                </tbody>
            </table>
        </div>
        `;
        container.innerHTML = html;
    }

    async deleteUnidad(uid) {
        if (!window.confirm('¿Eliminar la Unidad Estratigráfica UE ' + uid + ' y todas sus dependencias en cascada?')) return;
        try {
            const resp = await fetch('/api/unidades/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: uid })
            });
            if (resp.ok) {
                this.unidades = this.unidades.filter(u => u.id !== uid);
                this.renderUnidadesOnMap();
                this.renderSQLiteTabContent('unidades');
                this.populateUnitSelects();
            }
        } catch (e) {
            console.warn('Error eliminando unidad:', e);
        }
    }

    /* TAB: BOLSAS DE MUESTRA */
    renderSQLiteBolsas(container) {
        let ueOptions = this.unidades.map(u => `<option value="${u.id}">UE ${u.id} (${u.sector || 'H1'})</option>`).join('');

        let html = `
        <div style="background: rgba(15,23,42,0.8); border: 1px solid var(--border-subtle); border-radius: 8px; padding: 14px; margin-bottom: 16px;">
            <strong style="font-size: 12px; color: #38bdf8; display: block; margin-bottom: 10px;">
                <i class="fa-solid fa-plus-circle"></i> Alta Simplificada de Bolsa de Muestra
            </strong>
            <div style="display: grid; grid-template-columns: 1fr 1fr 2fr 1.5fr auto; gap: 10px; align-items: flex-end;">
                <div class="form-field">
                    <label>Unidad UE *</label>
                    <select id="quick-bolsa-ue">${ueOptions}</select>
                </div>
                <div class="form-field">
                    <label>Número Bolsa *</label>
                    <input type="text" id="quick-bolsa-num" placeholder="Ej: 204" required>
                </div>
                <div class="form-field">
                    <label>Descripción del Contenido</label>
                    <input type="text" id="quick-bolsa-desc" placeholder="Fragmentos de cerámica a mano con engobe">
                </div>
                <div class="form-field">
                    <label>Fichero Imagen</label>
                    <input type="text" id="quick-bolsa-img" placeholder="54_bolsa_204.jpg">
                </div>
                <button class="btn-action btn-copper" onclick="window.stratigraphyCtrl.saveQuickBolsa()" style="height: 34px;">
                    <i class="fa-solid fa-floppy-disk"></i> Guardar Bolsa
                </button>
            </div>
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <strong style="color: #ffffff; font-size: 13px;">Tabla: <code style="color: #38bdf8;">bolsas</code> (${this.bolsas.length} registros)</strong>
        </div>

        <div style="background: rgba(0,0,0,0.25); border: 1px solid var(--border-subtle); border-radius: 8px; overflow-x: auto; max-height: 400px;">
            <table style="width: 100%; border-collapse: collapse; font-size: 11px; text-align: left;">
                <thead>
                    <tr style="border-bottom: 1px solid var(--border-subtle); color: var(--text-faint); background: rgba(255,255,255,0.02);">
                        <th style="padding: 8px 10px;">Foto</th>
                        <th style="padding: 8px 10px;">Número</th>
                        <th style="padding: 8px 10px;">UE</th>
                        <th style="padding: 8px 10px;">Descripción</th>
                        <th style="padding: 8px 10px;">Geoposición (Lat, Lon)</th>
                        <th style="padding: 8px 10px;">Estado</th>
                        <th style="padding: 8px 10px; text-align: right;">Acciones</th>
                    </tr>
                </thead>
                <tbody>
        `;

        this.bolsas.forEach(b => {
            const imgSrc = b.imagen_url || ('/bolsas/' + b.nombre_fichero);
            const posTxt = (b.lat && b.lon) ? b.lat.toFixed(5) + ', ' + b.lon.toFixed(5) : 'Auto (Centroide UE)';
            const posStatus = b.posicion_guardada ? '<span style="color:#10b981;">Fijada</span>' : '<span style="color:var(--text-faint);">Por defecto</span>';

            html += `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.04);">
                <td style="padding: 6px 10px;">
                    <img src="${imgSrc}" style="width: 34px; height: 34px; object-fit: cover; border-radius: 4px; border: 1px solid var(--border-subtle);" onerror="this.src='/images/croquis.jpg'">
                </td>
                <td style="padding: 8px 10px; font-weight: bold; color: #38bdf8;">Bolsa #${b.numero_bolsa}</td>
                <td style="padding: 8px 10px; font-weight: 600; color: #f59e0b;">UE ${b.unidad_id}</td>
                <td style="padding: 8px 10px;">${b.descripcion || '-'}</td>
                <td style="padding: 8px 10px; font-family: 'JetBrains Mono';">${posTxt}</td>
                <td style="padding: 8px 10px;">${posStatus}</td>
                <td style="padding: 8px 10px; text-align: right;">
                    <button class="btn-micro" onclick="window.stratigraphyCtrl.openBolsaPreview(${b.id})" title="Ver foto y materiales"><i class="fa-solid fa-eye"></i></button>
                    <button class="btn-micro" onclick="window.stratigraphyCtrl.deleteBolsa(${b.id})" style="color: #ef4444;" title="Eliminar"><i class="fa-solid fa-trash"></i></button>
                </td>
            </tr>
            `;
        });

        html += `
                </tbody>
            </table>
        </div>
        `;
        container.innerHTML = html;
    }

    async saveQuickBolsa() {
        const ue = document.getElementById('quick-bolsa-ue').value;
        const num = document.getElementById('quick-bolsa-num').value.trim();
        const desc = document.getElementById('quick-bolsa-desc').value.trim();
        let imgName = document.getElementById('quick-bolsa-img').value.trim();

        if (!ue || !num) {
            alert('Debes indicar la Unidad y el Número de bolsa.');
            return;
        }

        if (!imgName) {
            imgName = ue + '_bolsa_' + num + '.jpg';
        }

        // Calculate centroid of unit for initial geophysical position
        let lat = 37.49655;
        let lon = -6.36290;
        const parentUnit = this.unidades.find(u => String(u.id) === String(ue));
        if (parentUnit && parentUnit.polygon_coords) {
            let coords = parentUnit.polygon_coords;
            if (typeof coords === 'string') {
                try { coords = JSON.parse(coords); } catch (e) { coords = null; }
            }
            const c = this.computePolygonCentroid(coords);
            if (c) {
                lat = c.lat;
                lon = c.lon;
            }
        }

        const payload = {
            unidad_id: ue,
            numero_bolsa: num,
            nombre_fichero: imgName,
            imagen_url: '/bolsas/' + imgName,
            descripcion: desc || 'Muestra de campo recogida en la UE ' + ue,
            lat: lat,
            lon: lon,
            posicion_guardada: 1
        };

        try {
            const resp = await fetch('/api/bolsas/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (resp.ok) {
                const res = await resp.json();
                payload.id = res.id;
                this.bolsas.push(payload);
                this.renderBolsasOnMap();
                this.renderSQLiteBolsas(document.getElementById('sqlite-tab-content-area'));
            }
        } catch (e) {
            console.warn('Error guardando bolsa:', e);
        }
    }

    async deleteBolsa(bid) {
        if (!window.confirm('¿Eliminar la bolsa de muestra #' + bid + '?')) return;
        try {
            const resp = await fetch('/api/bolsas/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: bid })
            });
            if (resp.ok) {
                this.bolsas = this.bolsas.filter(b => b.id !== bid);
                this.renderBolsasOnMap();
                this.renderSQLiteBolsas(document.getElementById('sqlite-tab-content-area'));
            }
        } catch (e) {
            console.warn('Error eliminando bolsa:', e);
        }
    }

    /* TAB: INVENTARIO CERÁMICO & DIBUJOS */
    renderSQLiteInventario(container) {
        let ueOptions = this.unidades.map(u => `<option value="${u.id}">UE ${u.id}</option>`).join('');

        let html = `
        <div style="background: rgba(15,23,42,0.8); border: 1px solid var(--border-subtle); border-radius: 8px; padding: 14px; margin-bottom: 16px;">
            <strong style="font-size: 12px; color: #10b981; display: block; margin-bottom: 10px;">
                <i class="fa-solid fa-plus-circle"></i> Alta Simplificada de Inventario (Hallazgo / Cerámica)
            </strong>
            <div style="display: grid; grid-template-columns: 1fr 1.5fr 1.5fr 1.5fr 1.5fr auto; gap: 10px; align-items: flex-end; margin-bottom: 8px;">
                <div class="form-field">
                    <label>Unidad UE *</label>
                    <select id="quick-inv-ue">${ueOptions}</select>
                </div>
                <div class="form-field">
                    <label>No. Inventario *</label>
                    <input type="text" id="quick-inv-num" placeholder="13068/603" required>
                </div>
                <div class="form-field">
                    <label>Forma / Tipología *</label>
                    <input type="text" id="quick-inv-forma" placeholder="ÁNFORA R-1 / PLATO ENGOBE ROJO">
                </div>
                <div class="form-field">
                    <label>Uso Arqueológico</label>
                    <select id="quick-inv-uso">
                        <option value="Mesa / Banquete">Mesa / Banquete</option>
                        <option value="Transporte">Transporte / Almacén</option>
                        <option value="Cocina">Cocina / Preparación</option>
                        <option value="Metalúrgica">Metalúrgica (Tobera/Crisol)</option>
                        <option value="Doméstica">Doméstica (Telar/Pesa)</option>
                    </select>
                </div>
                <div class="form-field">
                    <label>Cronología</label>
                    <input type="text" id="quick-inv-crono" value="S. VII - VI a.C.">
                </div>
                <button class="btn-action btn-copper" onclick="window.stratigraphyCtrl.saveQuickInventario()" style="height: 34px;">
                    <i class="fa-solid fa-floppy-disk"></i> Guardar Pieza
                </button>
            </div>
            <div style="display: grid; grid-template-columns: 2fr 2fr 1fr; gap: 10px;">
                <div class="form-field">
                    <label>Fábrica / Técnica / Color</label>
                    <input type="text" id="quick-inv-tec" placeholder="A torno rápido, pasta beige rosácea, engobe rojo bruñido">
                </div>
                <div class="form-field">
                    <label>Dibujo Arqueológico URL</label>
                    <input type="text" id="quick-inv-dibujo" placeholder="/dibujos/dibujo_13068_595.jpg">
                </div>
                <div class="form-field">
                    <label>Sigla Oficial</label>
                    <input type="text" id="quick-inv-sigla" value="A/DJ/2025/16/13068">
                </div>
            </div>
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <strong style="color: #ffffff; font-size: 13px;">Tabla: <code style="color: #10b981;">inventario</code> (${this.inventario.length} registros)</strong>
        </div>

        <div style="background: rgba(0,0,0,0.25); border: 1px solid var(--border-subtle); border-radius: 8px; overflow-x: auto; max-height: 400px;">
            <table style="width: 100%; border-collapse: collapse; font-size: 11px; text-align: left;">
                <thead>
                    <tr style="border-bottom: 1px solid var(--border-subtle); color: var(--text-faint); background: rgba(255,255,255,0.02);">
                        <th style="padding: 8px 10px;">Dibujo</th>
                        <th style="padding: 8px 10px;">No. Inv</th>
                        <th style="padding: 8px 10px;">Forma</th>
                        <th style="padding: 8px 10px;">Uso</th>
                        <th style="padding: 8px 10px;">UE</th>
                        <th style="padding: 8px 10px;">Cronología</th>
                        <th style="padding: 8px 10px;">Técnica / Fábrica</th>
                        <th style="padding: 8px 10px; text-align: right;">Acciones</th>
                    </tr>
                </thead>
                <tbody>
        `;

        this.inventario.forEach(inv => {
            const dibujoThumb = inv.dibujo_url ?
                `<img src="${inv.dibujo_url}" style="width: 32px; height: 32px; object-fit: contain; background: #fff; border-radius: 4px; padding: 2px;">` :
                `<div style="width: 32px; height: 32px; background: rgba(255,255,255,0.05); border-radius: 4px; display: flex; align-items: center; justify-content: center;"><i class="fa-solid fa-shapes"></i></div>`;

            html += `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.04);">
                <td style="padding: 6px 10px;">${dibujoThumb}</td>
                <td style="padding: 8px 10px; font-weight: bold; color: #10b981;">${inv.numero_inventario}</td>
                <td style="padding: 8px 10px; font-weight: 600; color: #ffffff;">${inv.tipologia_forma || 'Cerámica'}</td>
                <td style="padding: 8px 10px; color: var(--copper-400);">${inv.tipologia_uso || '-'}</td>
                <td style="padding: 8px 10px; font-weight: bold; color: #f59e0b;">UE ${inv.unidad_id}</td>
                <td style="padding: 8px 10px; color: var(--text-secondary);">${inv.cronologia || ''}</td>
                <td style="padding: 8px 10px; color: var(--text-muted);">${inv.tecnica_factura || ''} (${inv.color_superficie || ''})</td>
                <td style="padding: 8px 10px; text-align: right;">
                    <button class="btn-micro" onclick="window.stratigraphyCtrl.openFichaInventario(${inv.id})" title="Ver ficha completa"><i class="fa-solid fa-eye"></i></button>
                    <button class="btn-micro" onclick="window.stratigraphyCtrl.deleteInventario(${inv.id})" style="color: #ef4444;" title="Eliminar"><i class="fa-solid fa-trash"></i></button>
                </td>
            </tr>
            `;
        });

        html += `
                </tbody>
            </table>
        </div>
        `;
        container.innerHTML = html;
    }

    async saveQuickInventario() {
        const ue = document.getElementById('quick-inv-ue').value;
        const num = document.getElementById('quick-inv-num').value.trim();
        const forma = document.getElementById('quick-inv-forma').value.trim();
        const uso = document.getElementById('quick-inv-uso').value;
        const crono = document.getElementById('quick-inv-crono').value.trim();
        const tec = document.getElementById('quick-inv-tec').value.trim();
        const dibujo = document.getElementById('quick-inv-dibujo').value.trim();
        const sigla = document.getElementById('quick-inv-sigla').value.trim();

        if (!ue || !num || !forma) {
            alert('Debes indicar al menos la Unidad (UE), Número de inventario y Forma.');
            return;
        }

        // Posición dentro de la UE
        let lat = 37.49655;
        let lon = -6.36290;
        const parentUnit = this.unidades.find(u => String(u.id) === String(ue));
        if (parentUnit && parentUnit.polygon_coords) {
            let coords = parentUnit.polygon_coords;
            if (typeof coords === 'string') {
                try { coords = JSON.parse(coords); } catch (e) { coords = null; }
            }
            const c = this.computePolygonCentroid(coords);
            if (c) { lat = c.lat; lon = c.lon; }
        }

        const payload = {
            unidad_id: ue,
            numero_inventario: num,
            sigla: sigla || 'A/DJ/2025/16/13068',
            intervencion: 'TEJADA LA VIEJA 2024',
            area: 'GENERAL',
            sector: parentUnit ? (parentUnit.sector || 'H1') : 'H1',
            tipologia_forma: forma,
            tipologia_uso: uso,
            cronologia: crono,
            tecnica_factura: tec ? tec.split(',')[0] : 'A torno',
            color_superficie: tec || 'Engobe',
            dibujo_url: dibujo || null,
            lat: lat,
            lon: lon
        };

        try {
            const resp = await fetch('/api/inventario/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (resp.ok) {
                const res = await resp.json();
                payload.id = res.id;
                this.inventario.push(payload);
                this.renderInventarioOnMap();
                this.renderSQLiteInventario(document.getElementById('sqlite-tab-content-area'));
            }
        } catch (e) {
            console.warn('Error guardando inventario:', e);
        }
    }

    async deleteInventario(iid) {
        if (!window.confirm('¿Eliminar la pieza de inventario #' + iid + '?')) return;
        try {
            const resp = await fetch('/api/inventario/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: iid })
            });
            if (resp.ok) {
                this.inventario = this.inventario.filter(i => i.id !== iid);
                this.renderInventarioOnMap();
                this.renderSQLiteInventario(document.getElementById('sqlite-tab-content-area'));
            }
        } catch (e) {
            console.warn('Error eliminando inventario:', e);
        }
    }

    /* TAB: MATRIZ DE HARRIS */
    renderSQLiteHarris(container) {
        let ueOptions = this.unidades.map(u => `<option value="${u.id}">UE ${u.id}</option>`).join('');

        let html = `
        <div style="background: rgba(15,23,42,0.8); border: 1px solid var(--border-subtle); border-radius: 8px; padding: 14px; margin-bottom: 16px;">
            <strong style="font-size: 12px; color: #38bdf8; display: block; margin-bottom: 10px;">
                <i class="fa-solid fa-plus-circle"></i> Nueva Relación Estratigráfica
            </strong>
            <div style="display: grid; grid-template-columns: 1.5fr 1.2fr 1.5fr 2fr auto; gap: 10px; align-items: flex-end;">
                <div class="form-field">
                    <label>Unidad Superior (Arriba)</label>
                    <select id="quick-harris-sup">${ueOptions}</select>
                </div>
                <div class="form-field">
                    <label>Tipo Relación</label>
                    <select id="quick-harris-tipo">
                        <option value="se_apoya_en">se apoya en</option>
                        <option value="cubre_a">cubre a</option>
                        <option value="corta_a">corta a</option>
                        <option value="rellena_a">rellena a</option>
                        <option value="igual_a">igual a</option>
                    </select>
                </div>
                <div class="form-field">
                    <label>Unidad Inferior (Abajo)</label>
                    <select id="quick-harris-inf">${ueOptions}</select>
                </div>
                <div class="form-field">
                    <label>Observaciones</label>
                    <input type="text" id="quick-harris-obs" placeholder="Contacto neto / contacto difuso">
                </div>
                <button class="btn-action btn-copper" onclick="window.stratigraphyCtrl.saveQuickHarrisRel()" style="height: 34px;">
                    <i class="fa-solid fa-link"></i> Añadir
                </button>
            </div>
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <strong style="color: #ffffff; font-size: 13px;">Tabla: <code style="color: #38bdf8;">matriz_harris</code> (${this.matrizHarris.length} relaciones)</strong>
            <button class="btn-action" onclick="document.getElementById('modal-import-harris').style.display='flex'">
                <i class="fa-solid fa-file-excel"></i> Importar Excel
            </button>
        </div>

        <div style="background: rgba(0,0,0,0.25); border: 1px solid var(--border-subtle); border-radius: 8px; overflow-x: auto; max-height: 400px;">
            <table style="width: 100%; border-collapse: collapse; font-size: 11px; text-align: left;">
                <thead>
                    <tr style="border-bottom: 1px solid var(--border-subtle); color: var(--text-faint); background: rgba(255,255,255,0.02);">
                        <th style="padding: 8px 10px;">ID</th>
                        <th style="padding: 8px 10px;">Unidad Superior (Arriba)</th>
                        <th style="padding: 8px 10px;">Relación Biunívoca</th>
                        <th style="padding: 8px 10px;">Unidad Inferior (Abajo)</th>
                        <th style="padding: 8px 10px;">Observaciones</th>
                        <th style="padding: 8px 10px; text-align: right;">Acciones</th>
                    </tr>
                </thead>
                <tbody>
        `;

        this.matrizHarris.forEach(r => {
            html += `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.04);">
                <td style="padding: 8px 10px; color: var(--text-faint);">${r.id}</td>
                <td style="padding: 8px 10px; font-weight: bold; color: #38bdf8;">UE ${r.unidad_superior_id}</td>
                <td style="padding: 8px 10px; font-weight: 600; color: var(--copper-400);">${r.tipo_relacion.replace(/_/g, ' ')}</td>
                <td style="padding: 8px 10px; font-weight: bold; color: #fb923c;">UE ${r.unidad_inferior_id}</td>
                <td style="padding: 8px 10px; color: var(--text-secondary);">${r.observaciones || '-'}</td>
                <td style="padding: 8px 10px; text-align: right;">
                    <button class="btn-micro" onclick="window.stratigraphyCtrl.deleteHarrisRelation(${r.id}); window.stratigraphyCtrl.renderSQLiteHarris(document.getElementById('sqlite-tab-content-area'));" style="color: #ef4444;" title="Eliminar relación"><i class="fa-solid fa-trash"></i></button>
                </td>
            </tr>
            `;
        });

        html += `
                </tbody>
            </table>
        </div>
        `;
        container.innerHTML = html;
    }

    async saveQuickHarrisRel() {
        const sup = document.getElementById('quick-harris-sup').value;
        const inf = document.getElementById('quick-harris-inf').value;
        const tipo = document.getElementById('quick-harris-tipo').value;
        const obs = document.getElementById('quick-harris-obs').value.trim();

        if (sup === inf) {
            alert('Una unidad no puede relacionarse consigo misma.');
            return;
        }

        await this.addHarrisRelation(sup, inf, tipo, obs);
        this.renderSQLiteHarris(document.getElementById('sqlite-tab-content-area'));
    }

    /* TAB: SONDEOS / SECTORES */
    renderSQLiteSondeos(container) {
        let html = `
        <div style="background: rgba(15,23,42,0.8); border: 1px solid var(--border-subtle); border-radius: 8px; padding: 14px; margin-bottom: 16px;">
            <strong style="font-size: 12px; color: #f59e0b; display: block; margin-bottom: 10px;">
                <i class="fa-solid fa-plus-circle"></i> Alta Simplificada de Sondeo / Sector
            </strong>
            <div style="display: grid; grid-template-columns: 1fr 2fr 1.5fr 1fr auto; gap: 10px; align-items: flex-end;">
                <div class="form-field">
                    <label>Código Sector *</label>
                    <input type="text" id="quick-sondeo-id" placeholder="H6" required>
                </div>
                <div class="form-field">
                    <label>Nombre del Sector *</label>
                    <input type="text" id="quick-sondeo-nombre" placeholder="Sector H6 - Almacén Tartésico" required>
                </div>
                <div class="form-field">
                    <label>Zona</label>
                    <input type="text" id="quick-sondeo-zona" placeholder="Zona Oriental">
                </div>
                <div class="form-field">
                    <label>Campaña</label>
                    <input type="text" id="quick-sondeo-campana" value="TV26">
                </div>
                <button class="btn-action btn-copper" onclick="window.stratigraphyCtrl.saveQuickSondeo()" style="height: 34px;">
                    <i class="fa-solid fa-floppy-disk"></i> Guardar Sector
                </button>
            </div>
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <strong style="color: #ffffff; font-size: 13px;">Tabla: <code style="color: #f59e0b;">sondeo</code> (${this.sondeos.length} sectores)</strong>
        </div>

        <div style="background: rgba(0,0,0,0.25); border: 1px solid var(--border-subtle); border-radius: 8px; overflow-x: auto; max-height: 400px;">
            <table style="width: 100%; border-collapse: collapse; font-size: 11px; text-align: left;">
                <thead>
                    <tr style="border-bottom: 1px solid var(--border-subtle); color: var(--text-faint); background: rgba(255,255,255,0.02);">
                        <th style="padding: 8px 10px;">ID</th>
                        <th style="padding: 8px 10px;">Nombre del Sondeo</th>
                        <th style="padding: 8px 10px;">Zona</th>
                        <th style="padding: 8px 10px;">Campaña</th>
                        <th style="padding: 8px 10px;">Descripción</th>
                        <th style="padding: 8px 10px; text-align: right;">Acciones</th>
                    </tr>
                </thead>
                <tbody>
        `;

        this.sondeos.forEach(s => {
            html += `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.04);">
                <td style="padding: 8px 10px; font-weight: bold; color: #f59e0b;">${s.id}</td>
                <td style="padding: 8px 10px; font-weight: 600; color: #ffffff;">${s.nombre}</td>
                <td style="padding: 8px 10px;">${s.zona || '-'}</td>
                <td style="padding: 8px 10px; font-family: 'JetBrains Mono';">${s.campana || 'TV26'}</td>
                <td style="padding: 8px 10px; color: var(--text-secondary);">${s.descripcion || '-'}</td>
                <td style="padding: 8px 10px; text-align: right;">
                    <button class="btn-micro" onclick="window.stratigraphyCtrl.deleteSondeo('${s.id}')" style="color: #ef4444;" title="Eliminar"><i class="fa-solid fa-trash"></i></button>
                </td>
            </tr>
            `;
        });

        html += `
                </tbody>
            </table>
        </div>
        `;
        container.innerHTML = html;
    }

    async saveQuickSondeo() {
        const sid = document.getElementById('quick-sondeo-id').value.trim();
        const nom = document.getElementById('quick-sondeo-nombre').value.trim();
        const zona = document.getElementById('quick-sondeo-zona').value.trim();
        const camp = document.getElementById('quick-sondeo-campana').value.trim();

        if (!sid || !nom) {
            alert('Debes indicar el código y nombre del sondeo.');
            return;
        }

        const payload = { id: sid, nombre: nom, zona: zona, campana: camp || 'TV26' };
        try {
            const resp = await fetch('/api/sondeos/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (resp.ok) {
                const idx = this.sondeos.findIndex(s => s.id === sid);
                if (idx >= 0) this.sondeos[idx] = payload;
                else this.sondeos.push(payload);
                this.renderSQLiteSondeos(document.getElementById('sqlite-tab-content-area'));
            }
        } catch (e) {
            console.warn('Error guardando sondeo:', e);
        }
    }

    async deleteSondeo(sid) {
        if (!window.confirm('¿Eliminar el sector ' + sid + '?')) return;
        try {
            const resp = await fetch('/api/sondeos/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: sid })
            });
            if (resp.ok) {
                this.sondeos = this.sondeos.filter(s => s.id !== sid);
                this.renderSQLiteSondeos(document.getElementById('sqlite-tab-content-area'));
            }
        } catch (e) {
            console.warn('Error eliminando sondeo:', e);
        }
    }

    /* TAB: CAPAS DE IMAGEN */
    renderSQLiteCapas(container) {
        const layers = (this.overlayController ? this.overlayController.layers : []);
        let html = `
        <div style="background: rgba(15,23,42,0.8); border: 1px solid var(--border-subtle); border-radius: 8px; padding: 14px; margin-bottom: 16px;">
            <strong style="font-size: 12px; color: #a855f7; display: block; margin-bottom: 10px;">
                <i class="fa-solid fa-plus-circle"></i> Añadir Nueva Capa de Campo (Ortofoto / Croquis)
            </strong>
            <div style="display: grid; grid-template-columns: 2fr 2fr 1fr 1fr auto; gap: 10px; align-items: flex-end;">
                <div class="form-field">
                    <label>Nombre de la Capa *</label>
                    <input type="text" id="quick-capa-nombre" placeholder="Croquis Trinchera Sector H1" required>
                </div>
                <div class="form-field">
                    <label>URL / Ruta de Imagen *</label>
                    <input type="text" id="quick-capa-url" placeholder="/images/croquis.jpg" required>
                </div>
                <div class="form-field">
                    <label>Opacidad</label>
                    <input type="number" step="0.05" id="quick-capa-opacidad" value="0.85" min="0.1" max="1">
                </div>
                <div class="form-field">
                    <label>Color Transparente</label>
                    <input type="color" id="quick-capa-color" value="#ffffff" style="height: 32px; padding: 0;">
                </div>
                <button class="btn-action btn-copper" onclick="window.stratigraphyCtrl.saveQuickCapa()" style="height: 34px;">
                    <i class="fa-solid fa-floppy-disk"></i> Guardar Capa
                </button>
            </div>
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <strong style="color: #ffffff; font-size: 13px;">Tabla: <code style="color: #a855f7;">capas_imagen</code> (${layers.length} capas)</strong>
        </div>

        <div style="background: rgba(0,0,0,0.25); border: 1px solid var(--border-subtle); border-radius: 8px; overflow-x: auto; max-height: 400px;">
            <table style="width: 100%; border-collapse: collapse; font-size: 11px; text-align: left;">
                <thead>
                    <tr style="border-bottom: 1px solid var(--border-subtle); color: var(--text-faint); background: rgba(255,255,255,0.02);">
                        <th style="padding: 8px 10px;">Orden</th>
                        <th style="padding: 8px 10px;">Nombre</th>
                        <th style="padding: 8px 10px;">Ruta Imagen</th>
                        <th style="padding: 8px 10px;">Opacidad</th>
                        <th style="padding: 8px 10px;">Chroma Key</th>
                        <th style="padding: 8px 10px;">Georreferenciación</th>
                        <th style="padding: 8px 10px; text-align: right;">Acciones</th>
                    </tr>
                </thead>
                <tbody>
        `;

        layers.forEach(l => {
            const hasBounds = l.bounds ? '<span style="color:#10b981;">Calibrada</span>' : '<span style="color:var(--text-faint);">Sin calibrar</span>';
            html += `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.04);">
                <td style="padding: 8px 10px; font-weight: bold; color: var(--copper-400);">#${l.orden || 1}</td>
                <td style="padding: 8px 10px; font-weight: 600; color: #ffffff;">${l.nombre}</td>
                <td style="padding: 8px 10px; font-family: 'JetBrains Mono'; color: var(--text-secondary);">${l.imagen_url}</td>
                <td style="padding: 8px 10px;">${Math.round((l.opacidad || 0.85) * 100)}%</td>
                <td style="padding: 8px 10px;"><span style="display: inline-block; width: 12px; height: 12px; border-radius: 2px; background: ${l.color_invisibilidad || '#fff'}; vertical-align: middle; margin-right: 4px; border: 1px solid #666;"></span> ${l.color_invisibilidad || '#ffffff'}</td>
                <td style="padding: 8px 10px;">${hasBounds}</td>
                <td style="padding: 8px 10px; text-align: right;">
                    <button class="btn-micro" onclick="window.overlayCtrl.startCalibration(window.overlayCtrl.layers.find(x => x.id === ${l.id}))" title="Calibrar GCP"><i class="fa-solid fa-crosshairs"></i></button>
                    <button class="btn-micro" onclick="window.stratigraphyCtrl.deleteCapa(${l.id})" style="color: #ef4444;" title="Eliminar"><i class="fa-solid fa-trash"></i></button>
                </td>
            </tr>
            `;
        });

        html += `
                </tbody>
            </table>
        </div>
        `;
        container.innerHTML = html;
    }

    async saveQuickCapa() {
        const nom = document.getElementById('quick-capa-nombre').value.trim();
        const url = document.getElementById('quick-capa-url').value.trim();
        const op = parseFloat(document.getElementById('quick-capa-opacidad').value) || 0.85;
        const col = document.getElementById('quick-capa-color').value;

        if (!nom || !url) {
            alert('Debes indicar el nombre y la ruta de la imagen.');
            return;
        }

        const lat_c = 37.49655;
        const lon_c = -6.36290;
        const defaultBounds = [
            [lat_c - 0.00025, lon_c - 0.00045],
            [lat_c + 0.00025, lon_c + 0.00045]
        ];

        const payload = {
            nombre: nom,
            imagen_url: url,
            visible: 1,
            orden: (this.overlayController ? this.overlayController.layers.length + 1 : 1),
            opacidad: op,
            color_invisibilidad: col,
            tolerancia_invisibilidad: 32,
            bounds: defaultBounds
        };

        if (this.overlayController) {
            await this.overlayController.saveLayer(payload, true);
            this.renderSQLiteCapas(document.getElementById('sqlite-tab-content-area'));
        }
    }

    async deleteCapa(cid) {
        if (!window.confirm('¿Eliminar la capa de imagen #' + cid + '?')) return;
        try {
            const resp = await fetch('/api/capas-imagen/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: cid })
            });
            if (resp.ok) {
                if (this.overlayController) {
                    this.overlayController.layers = this.overlayController.layers.filter(l => l.id !== cid);
                    this.overlayController.renderAllOverlays();
                    this.renderSQLiteCapas(document.getElementById('sqlite-tab-content-area'));
                }
            }
        } catch (e) {
            console.warn('Error eliminando capa:', e);
        }
    }

    /* TAB: YACIMIENTO */
    renderSQLiteYacimiento(container) {
        const y = this.yacimiento || {
            nombre: 'Tejada la Vieja',
            latitud: 37.49655,
            longitud: -6.36290,
            municipio: 'Escacena del Campo (Huelva)',
            periodo: 'Tartésico / Orientalizante (Siglos VIII - IV a.C.)',
            descripcion: 'Oppidum fortificado tartésico de 6.5 ha, especializado en la metalurgia extractiva y copelación de plata y cobre.',
            zoom_inicial: 16,
            zoom_croquis: 20
        };

        let html = `
        <div style="background: rgba(15,23,42,0.8); border: 1px solid var(--border-subtle); border-radius: 8px; padding: 18px; max-width: 700px;">
            <strong style="font-size: 13px; color: var(--copper-400); display: block; margin-bottom: 12px;">
                <i class="fa-solid fa-monument"></i> Datos del Yacimiento Principal (Tabla: <code>yacimiento</code>)
            </strong>
            <div class="form-grid-2" style="margin-bottom: 10px;">
                <div class="form-field">
                    <label>Nombre del Yacimiento</label>
                    <input type="text" id="edit-yaci-nombre" value="${y.nombre || 'Tejada la Vieja'}">
                </div>
                <div class="form-field">
                    <label>Municipio y Provincia</label>
                    <input type="text" id="edit-yaci-muni" value="${y.municipio || 'Escacena del Campo (Huelva)'}">
                </div>
            </div>
            <div class="form-grid-2" style="margin-bottom: 10px;">
                <div class="form-field">
                    <label>Latitud Centro</label>
                    <input type="number" step="0.000001" id="edit-yaci-lat" value="${y.latitud || 37.49655}">
                </div>
                <div class="form-field">
                    <label>Longitud Centro</label>
                    <input type="number" step="0.000001" id="edit-yaci-lon" value="${y.longitud || -6.36290}">
                </div>
            </div>
            <div class="form-grid-3" style="margin-bottom: 10px;">
                <div class="form-field">
                    <label>Periodo Cronocultural</label>
                    <input type="text" id="edit-yaci-periodo" value="${y.periodo || 'Tartésico / Orientalizante'}">
                </div>
                <div class="form-field">
                    <label>Zoom Inicial</label>
                    <input type="number" id="edit-yaci-zoom-ini" value="${y.zoom_inicial || 16}" min="10" max="22">
                </div>
                <div class="form-field">
                    <label>Zoom Croquis (Metros)</label>
                    <input type="number" id="edit-yaci-zoom-croquis" value="${y.zoom_croquis || 20}" min="16" max="22">
                </div>
            </div>
            <div class="form-field" style="margin-bottom: 14px;">
                <label>Descripción Arqueológica</label>
                <textarea id="edit-yaci-desc" rows="4">${y.descripcion || ''}</textarea>
            </div>
            <div style="display: flex; justify-content: flex-end;">
                <button class="btn-action btn-copper" onclick="window.stratigraphyCtrl.saveYacimientoForm()">
                    <i class="fa-solid fa-floppy-disk"></i> Guardar Cambios en SQLite
                </button>
            </div>
        </div>
        `;
        container.innerHTML = html;
    }

    async saveYacimientoForm() {
        const payload = {
            nombre: document.getElementById('edit-yaci-nombre').value.trim(),
            municipio: document.getElementById('edit-yaci-muni').value.trim(),
            latitud: parseFloat(document.getElementById('edit-yaci-lat').value) || 37.49655,
            longitud: parseFloat(document.getElementById('edit-yaci-lon').value) || -6.36290,
            periodo: document.getElementById('edit-yaci-periodo').value.trim(),
            zoom_inicial: parseInt(document.getElementById('edit-yaci-zoom-ini').value, 10) || 16,
            zoom_croquis: parseInt(document.getElementById('edit-yaci-zoom-croquis').value, 10) || 20,
            descripcion: document.getElementById('edit-yaci-desc').value.trim()
        };

        try {
            const resp = await fetch('/api/yacimiento/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (resp.ok) {
                this.yacimiento = Object.assign(this.yacimiento || {}, payload);
                this.updateSiteBadge();
                alert('Datos de yacimiento actualizados con éxito en SQLite.');
            }
        } catch (e) {
            console.warn('Error guardando yacimiento:', e);
        }
    }

    renderInventarioCatalog() {
        this.currentInvTab = this.currentInvTab || 'mosaic';
        this.invSearchQuery = this.invSearchQuery || '';

        this.bindInventarioCatalogEvents();
        this.updateInventarioView();
    }

    bindInventarioCatalogEvents() {
        const self = this;
        const btnMosaic = document.getElementById('btn-inv-view-mosaic');
        const btnTable = document.getElementById('btn-inv-view-table');
        const btnBolsas = document.getElementById('btn-inv-view-bolsas');
        const inputSearch = document.getElementById('input-search-inventario');

        if (btnMosaic) {
            btnMosaic.onclick = () => {
                self.currentInvTab = 'mosaic';
                self.updateInventarioTabsUI();
                self.updateInventarioView();
            };
        }

        if (btnTable) {
            btnTable.onclick = () => {
                self.currentInvTab = 'table';
                self.updateInventarioTabsUI();
                self.updateInventarioView();
            };
        }

        if (btnBolsas) {
            btnBolsas.onclick = () => {
                self.currentInvTab = 'bolsas';
                self.updateInventarioTabsUI();
                self.updateInventarioView();
            };
        }

        if (inputSearch) {
            inputSearch.oninput = (e) => {
                self.invSearchQuery = (e.target.value || '').toLowerCase().trim();
                self.updateInventarioView();
            };
        }
    }

    updateInventarioTabsUI() {
        const btnMosaic = document.getElementById('btn-inv-view-mosaic');
        const btnTable = document.getElementById('btn-inv-view-table');
        const btnBolsas = document.getElementById('btn-inv-view-bolsas');

        [btnMosaic, btnTable, btnBolsas].forEach(b => {
            if (b) b.classList.remove('active');
        });

        if (this.currentInvTab === 'mosaic' && btnMosaic) btnMosaic.classList.add('active');
        if (this.currentInvTab === 'table' && btnTable) btnTable.classList.add('active');
        if (this.currentInvTab === 'bolsas' && btnBolsas) btnBolsas.classList.add('active');

        const gridEl = document.getElementById('catalogo-inventario-grid');
        const tableEl = document.getElementById('catalogo-inventario-table-view');
        const bolsasEl = document.getElementById('catalogo-inventario-bolsas-view');

        if (gridEl) gridEl.style.display = this.currentInvTab === 'mosaic' ? 'grid' : 'none';
        if (tableEl) tableEl.style.display = this.currentInvTab === 'table' ? 'block' : 'none';
        if (bolsasEl) bolsasEl.style.display = this.currentInvTab === 'bolsas' ? 'grid' : 'none';
    }

    updateInventarioView() {
        const query = this.invSearchQuery;

        // Filter items
        const filteredInv = this.inventario.filter(inv => {
            if (!query) return true;
            const fullTxt = `${inv.numero_inventario} ${inv.tipologia_forma || ''} UE_${inv.unidad_id} ${inv.sector || ''} ${inv.cronologia || ''} ${inv.tipologia_uso || ''}`.toLowerCase();
            return fullTxt.includes(query);
        });

        const filteredBolsas = this.bolsas.filter(b => {
            if (!query) return true;
            const fullTxt = `Bolsa_${b.numero_bolsa} UE_${b.unidad_id} ${b.descripcion || ''} ${b.sector || ''}`.toLowerCase();
            return fullTxt.includes(query);
        });

        // 1. Mosaic Grid
        const gridContainer = document.getElementById('catalogo-inventario-grid');
        if (gridContainer && this.currentInvTab === 'mosaic') {
            if (filteredInv.length === 0) {
                gridContainer.innerHTML = '<div style="grid-column: 1/-1; padding: 30px; text-align: center; color: var(--text-faint);">No se encontraron piezas que coincidan con la búsqueda.</div>';
            } else {
                let html = '';
                filteredInv.forEach(inv => {
                    const imgTag = inv.dibujo_url ?
                        `<div style="position: relative; overflow: hidden; border-radius: 6px; margin-bottom: 8px;">
                            <img src="${inv.dibujo_url}" style="width: 100%; height: 140px; object-fit: contain; background: #fff; padding: 6px; cursor: zoom-in;" title="Clic para ampliar a pantalla completa" onclick="event.stopPropagation(); window.openUniversalLightbox('${inv.dibujo_url}', 'Inventario #${inv.numero_inventario} · ${inv.tipologia_forma || 'Cerámica'}');">
                        </div>` :
                        `<div style="width: 100%; height: 140px; background: rgba(0,0,0,0.3); border-radius: 6px; display: flex; align-items: center; justify-content: center; margin-bottom: 8px;"><i class="fa-solid fa-shapes" style="font-size: 32px; color: var(--text-faint);"></i></div>`;

                    html += `
                    <div class="inv-card" onclick="window.stratigraphyCtrl.openFichaInventario(${inv.id})" style="background: rgba(255,255,255,0.03); border: 1px solid var(--border-subtle); border-radius: 8px; padding: 12px; cursor: pointer; transition: transform 0.2s, border-color 0.2s;">
                        ${imgTag}
                        <div style="font-size: 13px; font-weight: bold; color: #ffffff;">${inv.numero_inventario}</div>
                        <div style="font-size: 11px; color: var(--copper-400); font-weight: 600;">${inv.tipologia_forma || 'Cerámica'}</div>
                        <div style="font-size: 10px; color: var(--text-secondary); margin-top: 4px;">UE ${inv.unidad_id} · ${inv.sector || 'H1'} · ${inv.cronologia || ''}</div>
                    </div>
                    `;
                });
                gridContainer.innerHTML = html;
            }
        }

        // 2. Tabular View
        const tableContainer = document.getElementById('catalogo-inventario-table-view');
        if (tableContainer && this.currentInvTab === 'table') {
            let html = `
            <table style="width: 100%; border-collapse: collapse; font-size: 11px; text-align: left;">
                <thead>
                    <tr style="border-bottom: 1px solid var(--border-subtle); color: var(--text-faint); background: rgba(255,255,255,0.02);">
                        <th style="padding: 10px;">Foto/Dibujo</th>
                        <th style="padding: 10px;">No. Inventario</th>
                        <th style="padding: 10px;">Unidad UE</th>
                        <th style="padding: 10px;">Tipología / Forma</th>
                        <th style="padding: 10px;">Uso Arqueológico</th>
                        <th style="padding: 10px;">Cronología</th>
                        <th style="padding: 10px; text-align: right;">Acciones</th>
                    </tr>
                </thead>
                <tbody>
            `;

            if (filteredInv.length === 0) {
                html += `<tr><td colspan="7" style="padding: 24px; text-align: center; color: var(--text-faint);">No hay piezas que coincidan.</td></tr>`;
            } else {
                filteredInv.forEach(inv => {
                    const thumb = inv.dibujo_url ?
                        `<img src="${inv.dibujo_url}" style="width: 38px; height: 38px; object-fit: contain; background: #fff; border-radius: 4px; padding: 2px; cursor: zoom-in;" title="Ampliar" onclick="event.stopPropagation(); window.openUniversalLightbox('${inv.dibujo_url}', 'Inventario #${inv.numero_inventario} · ${inv.tipologia_forma || ''}');">` :
                        `<div style="width: 38px; height: 38px; background: rgba(255,255,255,0.05); border-radius: 4px; display: flex; align-items: center; justify-content: center;"><i class="fa-solid fa-shapes" style="color: var(--text-faint);"></i></div>`;

                    html += `
                    <tr style="border-bottom: 1px solid rgba(255,255,255,0.04); cursor: pointer;" onclick="window.stratigraphyCtrl.openFichaInventario(${inv.id})">
                        <td style="padding: 8px 10px;">${thumb}</td>
                        <td style="padding: 8px 10px; font-weight: bold; color: #ffffff;">${inv.numero_inventario}</td>
                        <td style="padding: 8px 10px; color: #38bdf8; font-weight: 600;">UE ${inv.unidad_id}</td>
                        <td style="padding: 8px 10px; color: var(--copper-400); font-weight: 600;">${inv.tipologia_forma || '-'}</td>
                        <td style="padding: 8px 10px; color: var(--text-secondary);">${inv.tipologia_uso || '-'}</td>
                        <td style="padding: 8px 10px; color: var(--text-faint);">${inv.cronologia || '-'}</td>
                        <td style="padding: 8px 10px; text-align: right;">
                            <button class="btn-micro" onclick="event.stopPropagation(); window.stratigraphyCtrl.openFichaInventario(${inv.id});" title="Ver Ficha Descriptiva"><i class="fa-solid fa-eye"></i> Ficha</button>
                        </td>
                    </tr>
                    `;
                });
            }

            html += `</tbody></table>`;
            tableContainer.innerHTML = html;
        }

        // 3. Bolsas View
        const bolsasContainer = document.getElementById('catalogo-inventario-bolsas-view');
        if (bolsasContainer && this.currentInvTab === 'bolsas') {
            if (filteredBolsas.length === 0) {
                bolsasContainer.innerHTML = '<div style="grid-column: 1/-1; padding: 30px; text-align: center; color: var(--text-faint);">No se encontraron bolsas.</div>';
            } else {
                let html = '';
                filteredBolsas.forEach(b => {
                    const imgSrc = b.imagen_url || '/bolsas/' + b.nombre_fichero;
                    const imgTag = `<div style="position: relative; overflow: hidden; border-radius: 6px; margin-bottom: 8px;">
                        <img src="${imgSrc}" style="width: 100%; height: 130px; object-fit: cover; background: #000; border-radius: 4px; cursor: zoom-in;" title="Clic para ampliar foto" onclick="event.stopPropagation(); window.openUniversalLightbox('${imgSrc}', 'Bolsa #${b.numero_bolsa} · UE ${b.unidad_id}');">
                    </div>`;

                    html += `
                    <div class="inv-card" onclick="window.stratigraphyCtrl.openBolsaPreview(${b.id})" style="background: rgba(255,255,255,0.03); border: 1px solid var(--border-subtle); border-radius: 8px; padding: 12px; cursor: pointer; transition: transform 0.2s, border-color 0.2s;">
                        ${imgTag}
                        <div style="font-size: 13px; font-weight: bold; color: #ffffff;">Bolsa #${b.numero_bolsa}</div>
                        <div style="font-size: 11px; color: #38bdf8; font-weight: 600;">UE ${b.unidad_id} · ${b.sector || 'H1'}</div>
                        <div style="font-size: 10px; color: var(--text-secondary); margin-top: 4px;">${b.descripcion || 'Muestra de campo'}</div>
                    </div>
                    `;
                });
                bolsasContainer.innerHTML = html;
            }
        }
    }

    /* -------------------------------------------------------------
     * 7. CARGA MASIVA DE BOLSAS (FOTOS + METADATOS TXT)
     * ------------------------------------------------------------- */
    openBatchBolsasModal() {
        const modal = document.getElementById('modal-batch-bolsas');
        if (!modal) return;

        // Populate UE selector
        const selUE = document.getElementById('batch-bolsas-default-ue');
        if (selUE) {
            selUE.innerHTML = '';
            (this.unidades || []).forEach(u => {
                const opt = document.createElement('option');
                opt.value = u.id;
                opt.textContent = `UE ${u.id} (${u.tipo || 'Deposicional'} · ${u.fase || 'Fase II'})`;
                selUE.appendChild(opt);
            });
        }

        this.batchBolsasPairs = [];
        const previewList = document.getElementById('batch-bolsas-preview-list');
        if (previewList) previewList.innerHTML = '<div style="padding: 20px; text-align: center; color: var(--text-faint);">Selecciona o arrastra fotos (.jpg, .png) y sus respectivos ficheros .txt para comenzar.</div>';

        const btnExec = document.getElementById('btn-execute-batch-bolsas');
        if (btnExec) btnExec.disabled = true;

        modal.style.display = 'flex';
    }

    async handleBatchBolsasFiles(files) {
        if (!files || files.length === 0) return;

        const fileMap = {};
        for (let i = 0; i < files.length; i++) {
            const f = files[i];
            const base = f.name.replace(/\.[^/.]+$/, "");
            const ext = f.name.split('.').pop().toLowerCase();
            if (!fileMap[base]) fileMap[base] = {};
            if (['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
                fileMap[base].imgFile = f;
            } else if (ext === 'txt') {
                fileMap[base].txtFile = f;
            }
        }

        const defaultUE = document.getElementById('batch-bolsas-default-ue')?.value || '14';
        const pairs = [];

        for (const [baseName, pair] of Object.entries(fileMap)) {
            if (!pair.imgFile) continue;

            let txtContent = "";
            if (pair.txtFile) {
                txtContent = await pair.txtFile.text();
            }

            // Parse metadata from TXT
            let bolsaName = baseName.replace(/_/g, ' ').replace(/^bolsa\s*/i, 'Bolsa ');
            let unidadId = defaultUE;
            let desc = "";
            let lat = null;
            let lon = null;

            if (txtContent) {
                const lines = txtContent.split(/\r?\n/);
                lines.forEach(l => {
                    const line = l.trim();
                    if (!line) return;
                    if (/^(nombre|bolsa|identificador)\s*[:=]\s*(.+)$/i.test(line)) {
                        bolsaName = line.replace(/^(nombre|bolsa|identificador)\s*[:=]\s*/i, '').trim();
                    } else if (/^(ue|unidad|unidad_id)\s*[:=]\s*(.+)$/i.test(line)) {
                        unidadId = line.replace(/^(ue|unidad|unidad_id)\s*[:=]\s*/i, '').trim();
                    } else if (/^(descripcion|desc|notas)\s*[:=]\s*(.+)$/i.test(line)) {
                        desc = line.replace(/^(descripcion|desc|notas)\s*[:=]\s*/i, '').trim();
                    } else if (/^(lat|latitud)\s*[:=]\s*([0-9.-]+)/i.test(line)) {
                        lat = parseFloat(line.replace(/^(lat|latitud)\s*[:=]\s*/i, '').trim());
                    } else if (/^(lon|lng|longitud)\s*[:=]\s*([0-9.-]+)/i.test(line)) {
                        lon = parseFloat(line.replace(/^(lon|lng|longitud)\s*[:=]\s*/i, '').trim());
                    } else if (!desc) {
                        desc = line;
                    }
                });
            }

            // If coordinates not found, use parent UE centroid or slight offset
            if (lat == null || lon == null || isNaN(lat) || isNaN(lon)) {
                const parentUE = (this.unidades || []).find(u => String(u.id) === String(unidadId));
                if (parentUE && parentUE.polygon_coords) {
                    let coords = parentUE.polygon_coords;
                    if (typeof coords === 'string') {
                        try { coords = JSON.parse(coords); } catch (e) { coords = null; }
                    }
                    const c = this.computePolygonCentroid(coords);
                    if (c) {
                        lat = c.lat + (Math.random() - 0.5) * 0.00004;
                        lon = c.lon + (Math.random() - 0.5) * 0.00004;
                    }
                }
            }
            if (lat == null || lon == null) {
                lat = 37.49655 + (Math.random() - 0.5) * 0.00008;
                lon = -6.36290 + (Math.random() - 0.5) * 0.00008;
            }

            // Read image as base64
            const imgData = await new Promise(resolve => {
                const reader = new FileReader();
                reader.onload = e => resolve(e.target.result);
                reader.readAsDataURL(pair.imgFile);
            });

            pairs.push({
                nombre_fichero: pair.imgFile.name,
                numero_bolsa: bolsaName,
                unidad_id: unidadId,
                descripcion: desc || `Muestra de campo recogida en UE ${unidadId}`,
                lat: Math.round(lat * 1000000) / 1000000,
                lon: Math.round(lon * 1000000) / 1000000,
                image_base64: imgData,
                has_txt: !!pair.txtFile
            });
        }

        this.batchBolsasPairs = pairs;
        this.renderBatchBolsasPreview();
    }

    renderBatchBolsasPreview() {
        const previewList = document.getElementById('batch-bolsas-preview-list');
        const btnExec = document.getElementById('btn-execute-batch-bolsas');
        if (!previewList) return;

        if (!this.batchBolsasPairs || this.batchBolsasPairs.length === 0) {
            previewList.innerHTML = '<div style="padding: 20px; text-align: center; color: var(--text-faint);">No se han detectado parejas válidas de foto y metadatos.</div>';
            if (btnExec) btnExec.disabled = true;
            return;
        }

        let html = '';
        this.batchBolsasPairs.forEach((b, idx) => {
            html += `
            <div style="display: flex; gap: 12px; align-items: center; background: rgba(255,255,255,0.03); border: 1px solid var(--border-subtle); border-radius: 6px; padding: 8px 12px;">
                <img src="${b.image_base64}" style="width: 48px; height: 48px; object-fit: cover; border-radius: 4px; background: #000;">
                <div style="flex: 1; min-width: 0;">
                    <div style="display: flex; justify-content: space-between; align-items: center;">
                        <strong style="color: #ffffff; font-size: 12px;">${b.numero_bolsa}</strong>
                        <span class="status-badge" style="font-size: 10px;">UE ${b.unidad_id}</span>
                    </div>
                    <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px; text-overflow: ellipsis; white-space: nowrap; overflow: hidden;">${b.descripcion}</div>
                    <div style="font-size: 10px; color: #38bdf8; font-family: 'JetBrains Mono'; margin-top: 2px;">
                        <i class="fa-solid fa-location-dot"></i> Lat: ${b.lat.toFixed(6)}, Lon: ${b.lon.toFixed(6)}
                        ${b.has_txt ? '<span style="color: #10b981; margin-left: 8px;"><i class="fa-solid fa-file-lines"></i> TXT Detectado</span>' : '<span style="color: #f59e0b; margin-left: 8px;"><i class="fa-solid fa-triangle-exclamation"></i> TXT No encontrado (Auto)</span>'}
                    </div>
                </div>
                <button type="button" class="btn-micro" onclick="window.stratigraphyCtrl.removeBatchPair(${idx})" style="color: #f87171;" title="Eliminar"><i class="fa-solid fa-trash"></i></button>
            </div>
            `;
        });

        previewList.innerHTML = html;
        if (btnExec) {
            btnExec.disabled = false;
            btnExec.innerHTML = `<i class="fa-solid fa-cloud-arrow-up"></i> Importar ${this.batchBolsasPairs.length} Bolsas a SQLite`;
        }
    }

    removeBatchPair(idx) {
        if (!this.batchBolsasPairs) return;
        this.batchBolsasPairs.splice(idx, 1);
        this.renderBatchBolsasPreview();
    }

    async executeBatchBolsasImport() {
        if (!this.batchBolsasPairs || this.batchBolsasPairs.length === 0) return;

        const btnExec = document.getElementById('btn-execute-batch-bolsas');
        if (btnExec) {
            btnExec.disabled = true;
            btnExec.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Importando bolsas en SQLite...';
        }

        try {
            const resp = await fetch('/api/bolsas/batch-upload', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ bolsas: this.batchBolsasPairs })
            });

            if (resp.ok) {
                const resData = await resp.json();
                await this.loadAll();
                this.renderBolsasOnMap();
                this.renderInventarioOnMap();

                const modal = document.getElementById('modal-batch-bolsas');
                if (modal) modal.style.display = 'none';

                alert(`✅ Carga masiva completada con éxito:\n${resData.count || this.batchBolsasPairs.length} bolsas guardadas en SQLite y geolocalizadas en el mapa.`);
            } else {
                throw new Error(`HTTP ${resp.status}`);
            }
        } catch (e) {
            alert(`Error al importar bolsas: ${e.message}`);
        } finally {
            if (btnExec) {
                btnExec.disabled = false;
                btnExec.innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i> Importar Bolsas a SQLite';
            }
        }
    }

    /* -------------------------------------------------------------
     * 8. INSPECCIÓN DE ÁREAS ESTRUCTURALES Y CÁLCULO DE CONTENIDO
     * ------------------------------------------------------------- */
    async inspectAreaEntities(areaId) {
        try {
            const resp = await fetch(`/api/areas-estructurales/contained-entities?area_id=${encodeURIComponent(areaId)}`);
            if (!resp.ok) throw new Error('Error al obtener contenido del área');
            const data = await resp.json();

            const modal = document.getElementById('modal-inspector-area');
            if (!modal) return;

            const area = data.area || {};
            document.getElementById('insp-area-title').textContent = area.nombre || areaId;
            document.getElementById('insp-area-desc').textContent = area.descripcion || 'Sin descripción arqueológica';

            // Stats Badges
            document.getElementById('insp-area-badge-samples').textContent = `${data.muestras_quimicas_count} muestras`;
            document.getElementById('insp-area-badge-ues').textContent = `${(data.unidades || []).length} UEs`;
            document.getElementById('insp-area-badge-bolsas').textContent = `${(data.bolsas || []).length} bolsas`;
            document.getElementById('insp-area-badge-inv').textContent = `${(data.inventario || []).length} piezas`;

            // Chemistry summary
            const stats = data.muestras_quimicas_stats || {};
            let chemHtml = '';
            ['Pb', 'Cu', 'Fe', 'P', 'Zn', 'As', 'Ca', 'K'].forEach(el => {
                if (stats[el]) {
                    chemHtml += `
                    <div class="stat-box" style="padding: 6px 10px;">
                        <div class="stat-title">${el} medio</div>
                        <div class="stat-value" style="font-size: 13px;">${stats[el].mean} <span style="font-size: 10px;">ppm</span></div>
                    </div>`;
                }
            });
            document.getElementById('insp-area-chem-grid').innerHTML = chemHtml || '<span style="color: var(--text-faint); font-size: 11px;">No hay muestras químicas dentro del área.</span>';

            // UEs list
            let uesHtml = '';
            (data.unidades || []).forEach(u => {
                uesHtml += `
                <div class="ficha-subitem" style="cursor: pointer;" onclick="window.stratigraphyCtrl.openFichaUE('${u.id}')">
                    <i class="fa-solid fa-cube" style="color: #f97316;"></i>
                    <span><strong>UE ${u.id}</strong> (${u.tipo} · ${u.fase || 'Fase II'})</span>
                </div>`;
            });
            document.getElementById('insp-area-ues-list').innerHTML = uesHtml || '<span style="color: var(--text-faint); font-size: 11px;">No hay UEs ubicadas dentro de esta área.</span>';

            // Inventario list
            let invHtml = '';
            (data.inventario || []).forEach(i => {
                invHtml += `
                <div class="ficha-subitem" style="cursor: pointer;" onclick="window.stratigraphyCtrl.openFichaInventario(${i.id})">
                    <i class="fa-solid fa-gem" style="color: #10b981;"></i>
                    <span><strong>${i.numero_inventario}</strong> (${i.tipologia_forma || 'Cerámica'} · ${i.cronologia || ''})</span>
                </div>`;
            });
            document.getElementById('insp-area-inv-list').innerHTML = invHtml || '<span style="color: var(--text-faint); font-size: 11px;">No hay piezas de inventario catalogadas dentro de esta área.</span>';

            // Consult with Ollama button
            const btnConsult = document.getElementById('btn-insp-area-consult-assistant');
            if (btnConsult) {
                btnConsult.onclick = () => {
                    modal.style.display = 'none';
                    const prompt = `Analiza detalladamente el área estructural '${area.nombre}' (${area.descripcion}). Contiene ${data.muestras_quimicas_count} muestras geoquímicas (con Pb medio de ${stats.Pb ? stats.Pb.mean : '-'} ppm y Cu medio de ${stats.Cu ? stats.Cu.mean : '-'} ppm), ${(data.unidades || []).length} UEs estratigráficas y ${(data.inventario || []).length} piezas cerámicas/metálicas. ¿Qué evidencias de actividad productiva o doméstica se desprenden?`;
                    const inputEl = document.getElementById('chat-user-input');
                    if (inputEl) {
                        inputEl.value = prompt;
                        const formEl = document.getElementById('chat-form');
                        if (formEl) formEl.dispatchEvent(new Event('submit', { cancelable: true }));
                    }
                };
            }

            modal.style.display = 'flex';
        } catch (e) {
            alert(`Error inspeccionando área: ${e.message}`);
        }
    }

    /* -------------------------------------------------------------
     * 9. IMPORTACIÓN DE CAPAS GEOFÍSICAS (GEORADAR / GPR / MAGNETOMETRÍA)
     * ------------------------------------------------------------- */
    openImportGeofisicaModal() {
        const modal = document.getElementById('modal-import-geofisica');
        if (!modal) return;
        this.importedGeofisicaPoints = [];
        modal.style.display = 'flex';
    }

    async handleGeofisicaFile(file) {
        if (!file) return;
        const text = await file.text();
        const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
        if (lines.length < 2) {
            alert('El archivo no contiene suficientes filas de datos.');
            return;
        }

        // Parse CSV or TSV
        const sep = lines[0].includes(';') ? ';' : (lines[0].includes('\t') ? '\t' : ',');
        const headers = lines[0].split(sep).map(h => h.trim().toLowerCase());

        // Find columns
        let latIdx = headers.findIndex(h => ['lat', 'latitud', 'y', 'latitude'].includes(h));
        let lonIdx = headers.findIndex(h => ['lon', 'lng', 'longitud', 'x', 'longitude'].includes(h));
        let valIdx = headers.findIndex(h => ['valor', 'val', 'amplitud', 'amp', 'res', 'mag', 'z', 'intensity'].includes(h));
        let depthIdx = headers.findIndex(h => ['profundidad', 'depth', 'cota', 'tiempo_ns'].includes(h));

        if (latIdx === -1) latIdx = 0;
        if (lonIdx === -1) lonIdx = 1;
        if (valIdx === -1) valIdx = 2;

        const points = [];
        for (let i = 1; i < lines.length; i++) {
            const cols = lines[i].split(sep).map(c => c.trim());
            if (cols.length <= Math.max(latIdx, lonIdx, valIdx)) continue;
            const pLat = parseFloat(cols[latIdx]);
            const pLon = parseFloat(cols[lonIdx]);
            const pVal = parseFloat(cols[valIdx]);
            const pDepth = depthIdx !== -1 ? parseFloat(cols[depthIdx]) : 0.6;

            if (!isNaN(pLat) && !isNaN(pLon) && !isNaN(pVal)) {
                points.push({
                    lat: Math.round(pLat * 1000000) / 1000000,
                    lon: Math.round(pLon * 1000000) / 1000000,
                    valor: Math.round(pVal * 100) / 100,
                    profundidad: !isNaN(pDepth) ? pDepth : 0.6
                });
            }
        }

        this.importedGeofisicaPoints = points;

        // Populate preview
        const previewEl = document.getElementById('geofisica-preview-stats');
        if (previewEl) {
            const vals = points.map(p => p.valor);
            const min = Math.min(...vals);
            const max = Math.max(...vals);
            previewEl.innerHTML = `
                <div style="font-size: 11px; color: #10b981; margin-top: 6px;">
                    ✅ <strong>${points.length} puntos geofísicos detectados</strong>.<br>
                    Rango de valores: <strong>${min}</strong> a <strong>${max}</strong>.
                </div>
            `;
            document.getElementById('geofisica-min-val').value = min;
            document.getElementById('geofisica-max-val').value = max;
        }
    }

    async executeGeofisicaImport() {
        if (!this.importedGeofisicaPoints || this.importedGeofisicaPoints.length === 0) {
            alert('Por favor carga un archivo CSV o Excel con datos geofísicos válidos.');
            return;
        }

        const nombre = document.getElementById('geofisica-nombre-input').value.trim() || 'Capa Georadar GPR TV26';
        const tipo = document.getElementById('geofisica-tipo-select').value || 'georadar';
        const unidad = document.getElementById('geofisica-unidad-input').value.trim() || 'ns';
        const desc = document.getElementById('geofisica-desc-input').value.trim() || 'Prospección geofísica incorporada';
        const minVal = parseFloat(document.getElementById('geofisica-min-val').value);
        const maxVal = parseFloat(document.getElementById('geofisica-max-val').value);

        try {
            const resp = await fetch('/api/capas-geofisica/import', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    nombre: nombre,
                    tipo: tipo,
                    descripcion: desc,
                    unidad_medida: unidad,
                    min_val: isNaN(minVal) ? null : minVal,
                    max_val: isNaN(maxVal) ? null : maxVal,
                    puntos: this.importedGeofisicaPoints
                })
            });

            if (resp.ok) {
                alert(`✅ Capa geofísica '${nombre}' guardada en SQLite.`);
                const modal = document.getElementById('modal-import-geofisica');
                if (modal) modal.style.display = 'none';

                // Reload layers and re-render
                if (window.mapCtrl && window.dataLoader) {
                    await window.dataLoader.loadLayers();
                    window.mapCtrl.renderLayers(window.dataLoader.layers, document.getElementById('layers-container'));
                }
            } else {
                throw new Error(`HTTP ${resp.status}`);
            }
        } catch (e) {
            alert(`Error guardando capa geofísica: ${e.message}`);
        }
    }

    /* -------------------------------------------------------------
     * 10. GESTIÓN INTEGRAL DE UNIDADES ESTRATIGRÁFICAS (UE) & CONTENIDO
     * ------------------------------------------------------------- */
    openGestionUnidadesModal(selectedUnitId = null) {
        const modal = document.getElementById('modal-gestion-unidades');
        if (!modal) return;

        // 1. Calculate & Render KPIs
        const total = this.unidades.length;
        const constr = this.unidades.filter(u => u.tipo === 'Constructiva').length;
        const depo = this.unidades.filter(u => u.tipo === 'Deposicional').length;
        const neg = this.unidades.filter(u => u.tipo === 'Negativa').length;
        const nBolsas = this.bolsas.length;
        const nInv = this.inventario.length;

        const elTotal = document.getElementById('kpi-ue-total');
        if (elTotal) elTotal.textContent = total;
        const elConstr = document.getElementById('kpi-ue-constructivas');
        if (elConstr) elConstr.textContent = constr;
        const elDepo = document.getElementById('kpi-ue-deposicionales');
        if (elDepo) elDepo.textContent = depo;
        const elNeg = document.getElementById('kpi-ue-negativas');
        if (elNeg) elNeg.textContent = neg;
        const elBolsas = document.getElementById('kpi-ue-bolsas');
        if (elBolsas) elBolsas.textContent = nBolsas;
        const elInv = document.getElementById('kpi-ue-inventario');
        if (elInv) elInv.textContent = nInv;

        // 2. Populate Sector filter options
        const sectorSelect = document.getElementById('ue-filter-sector');
        if (sectorSelect) {
            const sectors = Array.from(new Set(this.unidades.map(u => u.sector || u.zona || 'H1').filter(Boolean))).sort();
            sectorSelect.innerHTML = '<option value="">Todos los Sectores</option>' +
                sectors.map(s => `<option value="${s}">${s}</option>`).join('');
        }

        // 3. Render Table
        this.renderGestionUnidadesTable(selectedUnitId);

        modal.style.display = 'flex';
        modal.classList.add('active');
    }

    renderGestionUnidadesTable(selectedUnitId = null) {
        const tbody = document.getElementById('tbody-unidades-gestion');
        if (!tbody) return;

        const searchInput = document.getElementById('ue-filter-search');
        const q = searchInput ? searchInput.value.trim().toLowerCase() : '';
        const tipoFilter = document.getElementById('ue-filter-tipo') ? document.getElementById('ue-filter-tipo').value : '';
        const sectorFilter = document.getElementById('ue-filter-sector') ? document.getElementById('ue-filter-sector').value : '';

        const filtered = this.unidades.filter(u => {
            if (tipoFilter && u.tipo !== tipoFilter) return false;
            if (sectorFilter && (u.sector || u.zona || '') !== sectorFilter) return false;
            if (q) {
                const str = `${u.id} ${u.sector || ''} ${u.zona || ''} ${u.tipo || ''} ${u.fase || ''} ${u.responsable || ''} ${u.sedimentaria_composicion || ''}`.toLowerCase();
                if (!str.includes(q)) return false;
            }
            return true;
        });

        const countLabel = document.getElementById('ue-table-count');
        if (countLabel) countLabel.textContent = `Mostrando ${filtered.length} de ${this.unidades.length} unidades`;

        if (filtered.length === 0) {
            tbody.innerHTML = `<tr><td colspan="6" style="padding: 24px; text-align: center; color: var(--text-muted);">No se encontraron unidades que coincidan con los filtros.</td></tr>`;
            return;
        }

        let html = '';
        filtered.forEach(u => {
            const uBolsas = this.bolsas.filter(b => String(b.unidad_id) === String(u.id)).length;
            const uInv = this.inventario.filter(i => String(i.unidad_id) === String(u.id)).length;
            
            let coords = u.polygon_coords;
            if (typeof coords === 'string') {
                try { coords = JSON.parse(coords); } catch (e) { coords = null; }
            }
            const hasPoly = Array.isArray(coords) && coords.length >= 3;
            const polyBadge = hasPoly ? 
                `<span style="color: #34d399; font-size: 10px;"><i class="fa-solid fa-draw-polygon"></i> ${coords.length} pts</span>` : 
                `<span style="color: var(--text-faint); font-size: 10px;"><i class="fa-solid fa-circle-exclamation"></i> Pendiente</span>`;

            let badgeClass = 'badge-ue-tipo-deposicional';
            if (u.tipo === 'Constructiva') badgeClass = 'badge-ue-tipo-constructiva';
            else if (u.tipo === 'Negativa') badgeClass = 'badge-ue-tipo-negativa';

            const isSelected = selectedUnitId ? String(u.id) === String(selectedUnitId) : false;
            const rowBg = isSelected ? 'background: rgba(245, 158, 11, 0.12); border-left: 3px solid #f59e0b;' : '';

            html += `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.04); transition: background 0.15s; ${rowBg}" class="ue-table-row" id="ue-row-${u.id}">
                <td style="padding: 8px 10px; font-weight: 800; color: #ffffff; font-family: 'JetBrains Mono', monospace;">UE ${u.id}</td>
                <td style="padding: 8px 10px;"><span class="badge-ue-tipo ${badgeClass}">${u.tipo || 'Deposicional'}</span></td>
                <td style="padding: 8px 10px; color: #cbd5e1;">${u.sector || u.zona || 'H1'} <span style="font-size: 9.5px; color: var(--text-faint);">(${u.fase || 'Tartésico'})</span></td>
                <td style="padding: 8px 10px;">
                    <span style="background: rgba(2,132,199,0.18); color: #38bdf8; padding: 2px 5px; border-radius: 4px; font-size: 10px; margin-right: 4px; border: 1px solid rgba(2,132,199,0.3);">
                        <i class="fa-solid fa-box-archive"></i> ${uBolsas}
                    </span>
                    <span style="background: rgba(16,185,129,0.18); color: #34d399; padding: 2px 5px; border-radius: 4px; font-size: 10px; border: 1px solid rgba(16,185,129,0.3);">
                        <i class="fa-solid fa-gem"></i> ${uInv}
                    </span>
                </td>
                <td style="padding: 8px 10px;">${polyBadge}</td>
                <td style="padding: 8px 10px; text-align: right; white-space: nowrap;">
                    <button type="button" class="btn-micro" onclick="window.stratigraphyCtrl.selectUnidadInManager('${u.id}')" title="Ver contenido y hallazgos" style="color: #38bdf8; background: rgba(56,189,248,0.1); border-color: rgba(56,189,248,0.3);">
                        <i class="fa-solid fa-list-check"></i> Contenido
                    </button>
                    <button type="button" class="btn-micro" onclick="window.stratigraphyCtrl.zoomToUnidadOnMap('${u.id}')" title="Centrar e iluminar en el mapa" style="color: #f59e0b; background: rgba(245,158,11,0.1); border-color: rgba(245,158,11,0.3);">
                        <i class="fa-solid fa-crosshairs"></i>
                    </button>
                    <button type="button" class="btn-micro" onclick="window.stratigraphyCtrl.openMoverUnidadModal('${u.id}')" title="Desplazar UE y sus hallazgos solidariamente" style="color: #a78bfa; background: rgba(167,139,250,0.1); border-color: rgba(167,139,250,0.3);">
                        <i class="fa-solid fa-arrows-up-down-left-right"></i>
                    </button>
                    <button type="button" class="btn-micro" onclick="window.stratigraphyCtrl.openEditUnidad('${u.id}')" title="Editar atributos">
                        <i class="fa-solid fa-pen"></i>
                    </button>
                    <button type="button" class="btn-micro" onclick="window.stratigraphyCtrl.deleteUnidadFromManager('${u.id}')" style="color: #ef4444;" title="Eliminar UE">
                        <i class="fa-solid fa-trash"></i>
                    </button>
                </td>
            </tr>
            `;
        });

        tbody.innerHTML = html;

        // Auto-select unit if needed
        const unitToSelect = selectedUnitId || (filtered.length > 0 ? filtered[0].id : null);
        if (unitToSelect) {
            this.selectUnidadInManager(unitToSelect);
        }
    }

    selectUnidadInManager(unidadId) {
        const u = this.unidades.find(x => String(x.id) === String(unidadId));
        if (!u) return;

        // Highlight active row in table
        document.querySelectorAll('.ue-table-row').forEach(r => {
            r.style.background = '';
            r.style.borderLeft = '';
        });
        const activeRow = document.getElementById('ue-row-' + unidadId);
        if (activeRow) {
            activeRow.style.background = 'rgba(245, 158, 11, 0.12)';
            activeRow.style.borderLeft = '3px solid #f59e0b';
        }

        const container = document.getElementById('ue-detail-panel-container');
        if (!container) return;

        // 1. Bolsas
        const uBolsas = this.bolsas.filter(b => String(b.unidad_id) === String(u.id));
        // 2. Inventario
        const uInv = this.inventario.filter(i => String(i.unidad_id) === String(u.id));

        // 3. Containment check on chemical samples
        let coords = u.polygon_coords;
        if (typeof coords === 'string') {
            try { coords = JSON.parse(coords); } catch (e) { coords = null; }
        }
        const hasPoly = Array.isArray(coords) && coords.length >= 3;

        const allPoints = (window.app && window.app.dataLoader && window.app.dataLoader.points) ? 
            window.app.dataLoader.points : 
            ((window.dataLoader && window.dataLoader.points) ? window.dataLoader.points : (window.GEOCHEMICAL_POINTS || []));
        const chemInside = hasPoly ? allPoints.filter(p => this.isPointInPolygon(p.lat, p.lon, coords)) : [];

        let chemStatsHtml = '';
        if (chemInside.length > 0) {
            const pbMean = (chemInside.reduce((acc, p) => acc + (p.Pb || 0), 0) / chemInside.length).toFixed(1);
            const cuMean = (chemInside.reduce((acc, p) => acc + (p.Cu || 0), 0) / chemInside.length).toFixed(1);
            const feMean = (chemInside.reduce((acc, p) => acc + (p.Fe || 0), 0) / chemInside.length).toFixed(0);
            const pMean = (chemInside.reduce((acc, p) => acc + (p.P || 0), 0) / chemInside.length).toFixed(0);

            chemStatsHtml = `
            <div style="background: rgba(15,23,42,0.6); border: 1px solid rgba(245,158,11,0.25); border-radius: 6px; padding: 8px 10px; margin-top: 6px;">
                <div style="font-size: 10px; color: #f59e0b; font-weight: 700; margin-bottom: 4px; display: flex; justify-content: space-between;">
                    <span><i class="fa-solid fa-flask"></i> ${chemInside.length} Muestras Geoquímicas ICP-OES en el polígono</span>
                </div>
                <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; font-size: 10px; font-family: 'JetBrains Mono'; text-align: center;">
                    <div style="background: rgba(0,0,0,0.2); padding: 3px; border-radius: 4px;"><span style="color:#94a3b8;">Pb:</span> <strong style="color:#f97316;">${pbMean}</strong></div>
                    <div style="background: rgba(0,0,0,0.2); padding: 3px; border-radius: 4px;"><span style="color:#94a3b8;">Cu:</span> <strong style="color:#38bdf8;">${cuMean}</strong></div>
                    <div style="background: rgba(0,0,0,0.2); padding: 3px; border-radius: 4px;"><span style="color:#94a3b8;">Fe:</span> <strong style="color:#f87171;">${feMean}</strong></div>
                    <div style="background: rgba(0,0,0,0.2); padding: 3px; border-radius: 4px;"><span style="color:#94a3b8;">P:</span> <strong style="color:#34d399;">${pMean}</strong></div>
                </div>
            </div>`;
        } else {
            chemStatsHtml = `<div style="font-size: 10px; color: var(--text-faint); margin-top: 4px;">Sin estaciones químicas registradas dentro de esta unidad.</div>`;
        }

        // 4. Harris relations
        const relsSup = this.matrizHarris.filter(m => String(m.unidad_inferior_id) === String(u.id));
        const relsInf = this.matrizHarris.filter(m => String(m.unidad_superior_id) === String(u.id));

        let harrisHtml = '';
        if (relsSup.length > 0) {
            harrisHtml += `<div style="margin-bottom: 6px;"><span style="color: #38bdf8; font-size: 10px; font-weight: 700;">Superiores (la cubren):</span> ` +
                relsSup.map(r => `<span class="badge-rel" onclick="window.stratigraphyCtrl.navigateToHarrisUnidad('${r.unidad_superior_id}')" title="Clic para situarse en UE ${r.unidad_superior_id}">UE ${r.unidad_superior_id} (${r.tipo_relacion}) <i class="fa-solid fa-arrow-right" style="font-size:9px;"></i></span>`).join(' ') + `</div>`;
        }
        if (relsInf.length > 0) {
            harrisHtml += `<div><span style="color: #fb923c; font-size: 10px; font-weight: 700;">Inferiores (las cubre):</span> ` +
                relsInf.map(r => `<span class="badge-rel" onclick="window.stratigraphyCtrl.navigateToHarrisUnidad('${r.unidad_inferior_id}')" title="Clic para situarse en UE ${r.unidad_inferior_id}">UE ${r.unidad_inferior_id} (${r.tipo_relacion}) <i class="fa-solid fa-arrow-right" style="font-size:9px;"></i></span>`).join(' ') + `</div>`;
        }
        if (!harrisHtml) {
            harrisHtml = `<span style="font-size: 10px; color: var(--text-faint);">Sin relaciones estratigráficas en el DAG.</span>`;
        }

        // Build Detail HTML
        let html = `
        <div style="border-bottom: 1px solid var(--border-subtle); padding-bottom: 10px;">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 6px;">
                <div>
                    <h3 style="margin: 0; font-size: 16px; font-weight: 800; color: #ffffff; display: flex; align-items: center; gap: 8px;">
                        <span>UE ${u.id}</span>
                        <span class="badge-ue-tipo ${u.tipo === 'Constructiva' ? 'badge-ue-tipo-constructiva' : (u.tipo === 'Negativa' ? 'badge-ue-tipo-negativa' : 'badge-ue-tipo-deposicional')}">${u.tipo}</span>
                    </h3>
                    <div style="font-size: 11px; color: #cbd5e1; margin-top: 2px;">
                        Sector: <strong>${u.sector || 'H1'}</strong> · Zona: <strong>${u.zona || 'Excavación'}</strong> · Fase: <strong>${u.fase || 'Tartésico'}</strong>
                    </div>
                </div>
                <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                    <button type="button" class="btn-micro" onclick="window.stratigraphyCtrl.zoomToUnidadOnMap('${u.id}')" style="color: #f59e0b; border-color: rgba(245,158,11,0.4);" title="Centrar en el mapa">
                        <i class="fa-solid fa-crosshairs"></i> Centrar
                    </button>
                    <button type="button" class="btn-micro" onclick="window.stratigraphyCtrl.openMoverUnidadModal('${u.id}')" style="color: #a78bfa; border-color: rgba(167,139,250,0.4);" title="Mover UE y todo su contenido solidariamente">
                        <i class="fa-solid fa-arrows-up-down-left-right"></i> Mover
                    </button>
                    <button type="button" class="btn-micro" onclick="window.stratigraphyCtrl.openEditUnidad('${u.id}')" style="color: #e2e8f0; border-color: rgba(255,255,255,0.2);" title="Editar ficha de la UE">
                        <i class="fa-solid fa-pen"></i> Editar
                    </button>
                    <button type="button" class="btn-micro" onclick="window.stratigraphyCtrl.openFichaUnidad(window.stratigraphyCtrl.unidades.find(x => String(x.id) === String('${u.id}')))" style="color: #38bdf8; border-color: rgba(56,189,248,0.4);" title="Ficha completa de campo">
                        <i class="fa-solid fa-file-invoice"></i> Ficha
                    </button>
                </div>
            </div>

            <!-- Cotas y topografía -->
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 10px; background: rgba(0,0,0,0.3); padding: 6px 8px; border-radius: 6px; font-family: 'JetBrains Mono', monospace;">
                <div><span style="color: var(--text-faint);">Cota Superior:</span> <strong style="color: #fff;">${u.cota_superior_max != null ? u.cota_superior_max + ' m' : '-'}</strong></div>
                <div><span style="color: var(--text-faint);">Cota Inferior:</span> <strong style="color: #fff;">${u.cota_inferior_max != null ? u.cota_inferior_max + ' m' : '-'}</strong></div>
            </div>
        </div>

        <!-- Section 1: Bolsas de Campo -->
        <div>
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                <strong style="font-size: 11px; color: #38bdf8; text-transform: uppercase; letter-spacing: 0.5px;">
                    <i class="fa-solid fa-box-archive"></i> Bolsas de Campo (${uBolsas.length})
                </strong>
                <span style="font-size: 9.5px; color: var(--text-muted);"><i class="fa-solid fa-shield-halved" style="color:#10b981;"></i> Contención en UE</span>
            </div>
            <div style="display: flex; flex-direction: column; gap: 6px; max-height: 140px; overflow-y: auto;">
        `;

        if (uBolsas.length === 0) {
            html += `<div style="font-size: 10px; color: var(--text-faint); padding: 8px; background: rgba(0,0,0,0.2); border-radius: 4px;">No hay bolsas asociadas a esta UE.</div>`;
        } else {
            uBolsas.forEach(b => {
                const bInside = (hasPoly && b.lat && b.lon) ? this.isPointInPolygon(b.lat, b.lon, coords) : true;
                const imgSrc = b.imagen_url || ('/bolsas/' + b.nombre_fichero);
                html += `
                <div class="ue-findings-card">
                    <img src="${imgSrc}" style="width: 32px; height: 32px; object-fit: cover; border-radius: 4px; border: 1px solid rgba(255,255,255,0.1);" onerror="this.src='/images/croquis.jpg'">
                    <div style="flex: 1; min-width: 0;">
                        <div style="font-weight: 700; color: #fff; font-size: 11px;">Bolsa #${b.numero_bolsa}</div>
                        <div style="font-size: 10px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${b.descripcion || 'Material de campo'}</div>
                    </div>
                    <div>
                        ${bInside ? 
                            '<span class="ue-containment-badge ue-containment-ok" title="Ubicación verificada dentro del perímetro"><i class="fa-solid fa-check"></i> En UE</span>' : 
                            '<span class="ue-containment-badge ue-containment-warn" title="Coordenada asignada fuera de los vértices"><i class="fa-solid fa-location-dot"></i> Fijada</span>'}
                    </div>
                    <div style="display: flex; gap: 4px;">
                        <button type="button" class="btn-micro" onclick="window.stratigraphyCtrl.zoomToBolsaOnMap(${b.id})" title="Ver y centrar en el mapa principal" style="color: #f59e0b; border-color: rgba(245,158,11,0.3);">
                            <i class="fa-solid fa-map-pin"></i>
                        </button>
                        <button type="button" class="btn-micro" onclick="window.stratigraphyCtrl.openBolsaPreview(${b.id})" title="Ver foto y ficha de materiales">
                            <i class="fa-solid fa-eye"></i>
                        </button>
                    </div>
                </div>
                `;
            });
        }

        html += `
            </div>
        </div>

        <!-- Section 2: Hallazgos e Inventario Cerámico -->
        <div>
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                <strong style="font-size: 11px; color: #10b981; text-transform: uppercase; letter-spacing: 0.5px;">
                    <i class="fa-solid fa-gem"></i> Hallazgos e Inventario (${uInv.length})
                </strong>
                <span style="font-size: 9.5px; color: var(--text-muted);"><i class="fa-solid fa-shield-halved" style="color:#10b981;"></i> Contención en UE</span>
            </div>
            <div style="display: flex; flex-direction: column; gap: 6px; max-height: 140px; overflow-y: auto;">
        `;

        if (uInv.length === 0) {
            html += `<div style="font-size: 10px; color: var(--text-faint); padding: 8px; background: rgba(0,0,0,0.2); border-radius: 4px;">No hay piezas de inventario catalogadas en esta UE.</div>`;
        } else {
            uInv.forEach(i => {
                const iInside = (hasPoly && i.lat && i.lon) ? this.isPointInPolygon(i.lat, i.lon, coords) : true;
                const thumb = i.dibujo_url ? `<img src="${i.dibujo_url}" style="width: 32px; height: 32px; object-fit: contain; background: #fff; border-radius: 4px; padding: 2px;">` : `<div style="width: 32px; height: 32px; background: rgba(255,255,255,0.05); border-radius: 4px; display: flex; align-items: center; justify-content: center; color: #10b981;"><i class="fa-solid fa-shapes"></i></div>`;
                html += `
                <div class="ue-findings-card">
                    ${thumb}
                    <div style="flex: 1; min-width: 0;">
                        <div style="font-weight: 700; color: #fff; font-size: 11px;">${i.numero_inventario} <span style="font-size: 10px; color: #94a3b8; font-weight: normal;">(${i.tipologia_forma || 'Cerámica'})</span></div>
                        <div style="font-size: 10px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${i.cronologia || 'Tartésico'} · ${i.sigla || ''}</div>
                    </div>
                    <div>
                        ${iInside ? 
                            '<span class="ue-containment-badge ue-containment-ok" title="Ubicación verificada dentro del perímetro"><i class="fa-solid fa-check"></i> En UE</span>' : 
                            '<span class="ue-containment-badge ue-containment-warn" title="Coordenada asignada fuera de los vértices"><i class="fa-solid fa-location-dot"></i> Fijada</span>'}
                    </div>
                    <div style="display: flex; gap: 4px;">
                        <button type="button" class="btn-micro" onclick="window.stratigraphyCtrl.zoomToInventarioOnMap(${i.id})" title="Ver y centrar en el mapa principal" style="color: #f59e0b; border-color: rgba(245,158,11,0.3);">
                            <i class="fa-solid fa-map-pin"></i>
                        </button>
                        <button type="button" class="btn-micro" onclick="window.stratigraphyCtrl.openFichaInventario(${i.id})" title="Ficha técnica completa y dibujo">
                            <i class="fa-solid fa-eye"></i>
                        </button>
                    </div>
                </div>
                `;
            });
        }

        html += `
            </div>
        </div>

        <!-- Section 3: Analítica Geoquímica ICP-OES en el polígono -->
        <div>
            ${chemStatsHtml}
        </div>

        <!-- Section 4: Harris Matrix relations -->
        <div style="background: rgba(0,0,0,0.3); border: 1px solid rgba(255,255,255,0.06); border-radius: 6px; padding: 8px 10px;">
            <div style="font-size: 10px; color: var(--text-muted); text-transform: uppercase; font-weight: 700; margin-bottom: 4px;">
                <i class="fa-solid fa-sitemap"></i> Secuencia Estratigráfica (Harris)
            </div>
            ${harrisHtml}
        </div>
        `;

        container.innerHTML = html;
    }

    zoomToUnidadOnMap(unidadId) {
        const u = this.unidades.find(x => String(x.id) === String(unidadId));
        if (!u) return;

        let coords = u.polygon_coords;
        if (typeof coords === 'string') {
            try { coords = JSON.parse(coords); } catch (e) { coords = null; }
        }

        const map = this.map;
        if (!map) return;

        // Close modal so user sees the map
        const modal = document.getElementById('modal-gestion-unidades');
        if (modal) modal.style.display = 'none';

        if (Array.isArray(coords) && coords.length >= 3) {
            const poly = L.polygon(coords);
            const bounds = poly.getBounds();
            map.flyToBounds(bounds, { maxZoom: 21, padding: [60, 60], duration: 1.2 });

            // Highlight polygon flash
            const highlight = L.polygon(coords, {
                color: '#f59e0b',
                weight: 5,
                fillColor: '#f59e0b',
                fillOpacity: 0.5,
                dashArray: '4, 4'
            }).addTo(map);

            setTimeout(() => {
                map.removeLayer(highlight);
            }, 3000);

            if (window.showToast) {
                window.showToast(`🎯 Centrado en UE ${u.id} (${u.tipo} - ${u.sector || 'H1'}).`);
            }
        } else {
            if (window.showToast) {
                window.showToast(`ℹ️ UE ${u.id} no posee polígono delimitado todavía.`);
            }
        }
    }

    openEditUnidad(unidadId) {
        const u = this.unidades.find(x => String(x.id) === String(unidadId));
        if (u) {
            this.openAltaUnidadModal(u);
        } else {
            if (window.showToast) window.showToast('Unidad no encontrada: ' + unidadId, 'error');
        }
    }

    navigateToHarrisUnidad(unidadId) {
        this.selectUnidadInManager(unidadId);
        const row = document.getElementById('ue-row-' + unidadId);
        if (row) {
            row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        if (window.showToast) {
            window.showToast(`🔍 Situado en UE ${unidadId} desde la secuencia de Harris.`);
        }
    }

    zoomToBolsaOnMap(bolsaId) {
        const b = this.bolsas.find(x => x.id === bolsaId);
        if (!b || b.lat == null || b.lon == null) {
            alert('Esta bolsa no posee coordenadas geográficas registradas.');
            return;
        }

        const modal = document.getElementById('modal-gestion-unidades');
        if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('active');
        }

        const map = this.map;
        if (!map) return;

        map.flyTo([b.lat, b.lon], 21, { duration: 1.2 });

        const pulse = L.circleMarker([b.lat, b.lon], {
            radius: 18,
            color: '#38bdf8',
            fillColor: '#38bdf8',
            fillOpacity: 0.45,
            weight: 3
        }).addTo(map);

        setTimeout(() => {
            if (map && pulse) map.removeLayer(pulse);
        }, 3500);

        if (window.showToast) {
            window.showToast(`📍 Visualizando Bolsa #${b.numero_bolsa} (UE ${b.unidad_id}).`);
        }
    }

    zoomToInventarioOnMap(invId) {
        const inv = this.inventario.find(x => x.id === invId);
        if (!inv || inv.lat == null || inv.lon == null) {
            alert('Esta pieza de inventario no posee coordenadas geográficas registradas.');
            return;
        }

        const modal = document.getElementById('modal-gestion-unidades');
        if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('active');
        }

        const map = this.map;
        if (!map) return;

        map.flyTo([inv.lat, inv.lon], 21, { duration: 1.2 });

        const pulse = L.circleMarker([inv.lat, inv.lon], {
            radius: 18,
            color: '#10b981',
            fillColor: '#10b981',
            fillOpacity: 0.45,
            weight: 3
        }).addTo(map);

        setTimeout(() => {
            if (map && pulse) map.removeLayer(pulse);
        }, 3500);

        if (window.showToast) {
            window.showToast(`💎 Visualizando Pieza #${inv.numero_inventario} (UE ${inv.unidad_id}).`);
        }
    }

    stepMoverInputs(dim, step) {
        const id = dim === 'dlat' ? 'mover-ue-dlat-m' : 'mover-ue-dlon-m';
        const el = document.getElementById(id);
        if (el) {
            const current = parseFloat(el.value) || 0;
            el.value = (current + step).toFixed(1);
        }
    }

    openMoverUnidadModal(unidadId) {
        const u = this.unidades.find(x => String(x.id) === String(unidadId));
        if (!u) return;

        let coords = u.polygon_coords;
        if (typeof coords === 'string') {
            try { coords = JSON.parse(coords); } catch (e) { coords = null; }
        }
        const hasPoly = Array.isArray(coords) && coords.length >= 3;
        const uBolsas = this.bolsas.filter(b => String(b.unidad_id) === String(unidadId));
        const uInv = this.inventario.filter(i => String(i.unidad_id) === String(unidadId));

        const modal = document.getElementById('modal-mover-unidad');
        if (!modal) return;

        document.getElementById('mover-ue-title').textContent = `Desplazar UE ${u.id} y su Contenido Solidariamente`;
        
        const summary = document.getElementById('mover-ue-summary');
        if (summary) {
            summary.innerHTML = `
                <div style="font-weight: 700; color: #fff; font-size: 12px; margin-bottom: 4px;">
                    UE ${u.id} · <span style="color:#f59e0b;">${u.tipo}</span> (${u.sector || 'H1'} - ${u.fase || 'Tartésico'})
                </div>
                <div style="display: flex; gap: 12px; font-size: 11px;">
                    <span><i class="fa-solid fa-draw-polygon" style="color: #34d399;"></i> Polígono: <strong>${hasPoly ? coords.length + ' vértices' : 'Sin polígono'}</strong></span>
                    <span><i class="fa-solid fa-box-archive" style="color: #38bdf8;"></i> Bolsas: <strong>${uBolsas.length}</strong></span>
                    <span><i class="fa-solid fa-gem" style="color: #10b981;"></i> Inventario: <strong>${uInv.length}</strong></span>
                </div>
                <div style="font-size: 10px; color: #94a3b8; margin-top: 6px;">
                    Al aplicar el desplazamiento, la delimitación poligonal de la unidad y todas las bolsas y piezas de inventario se moverán conjuntamente para preservar la estricta contención estratigráfica.
                </div>
            `;
        }

        const inputDLat = document.getElementById('mover-ue-dlat-m');
        const inputDLon = document.getElementById('mover-ue-dlon-m');
        if (inputDLat) inputDLat.value = '1.0';
        if (inputDLon) inputDLon.value = '1.0';

        const btnAplicar = document.getElementById('btn-aplicar-mover-ue');
        if (btnAplicar) {
            btnAplicar.onclick = async () => {
                const dLatM = parseFloat(inputDLat.value) || 0;
                const dLonM = parseFloat(inputDLon.value) || 0;
                if (dLatM === 0 && dLonM === 0) {
                    alert('Introduce un desplazamiento en metros distinto de cero.');
                    return;
                }

                // 1 meter lat ~ 0.000009 deg, 1 meter lon ~ 0.000011 deg
                const deltaLat = dLatM * 0.000009;
                const deltaLon = dLonM * 0.000011;

                btnAplicar.disabled = true;
                btnAplicar.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Desplazando...';

                await this.moveUnidadWithContent(unidadId, deltaLat, deltaLon);
                modal.style.display = 'none';
                modal.classList.remove('active');
                btnAplicar.disabled = false;
                btnAplicar.innerHTML = '<i class="fa-solid fa-check"></i> Aplicar Desplazamiento';

                this.renderGestionUnidadesTable(unidadId);
                this.selectUnidadInManager(unidadId);
                if (window.showToast) {
                    window.showToast(`✅ UE ${unidadId} y sus hallazgos desplazados ${dLatM}m N / ${dLonM}m E.`);
                }
            };
        }

        const btnMoverEnMapa = document.getElementById('btn-mover-ue-en-mapa');
        if (btnMoverEnMapa) {
            btnMoverEnMapa.onclick = () => {
                modal.style.display = 'none';
                modal.classList.remove('active');
                const modalGestion = document.getElementById('modal-gestion-unidades');
                if (modalGestion) {
                    modalGestion.style.display = 'none';
                    modalGestion.classList.remove('active');
                }
                this.startInteractiveMapMove(unidadId);
            };
        }

        modal.classList.add('active');
        modal.style.display = 'flex';
    }

    startInteractiveMapMove(unidadId) {
        const u = this.unidades.find(x => String(x.id) === String(unidadId));
        if (!u) return;
        let coords = u.polygon_coords;
        if (typeof coords === 'string') {
            try { coords = JSON.parse(coords); } catch(e) { coords = null; }
        }
        if (!Array.isArray(coords) || coords.length < 3) {
            alert('La UE no tiene polígono definido para mover.');
            return;
        }

        const map = this.map;
        if (!map) return;

        // Calculate centroid
        const avgLat = coords.reduce((acc, p) => acc + p[0], 0) / coords.length;
        const avgLon = coords.reduce((acc, p) => acc + p[1], 0) / coords.length;

        map.flyTo([avgLat, avgLon], 20, { duration: 1.0 });

        // Add temporary drag handle
        const dragIcon = L.divIcon({
            className: 'ue-drag-handle',
            html: '<div style="background: #a78bfa; color: #fff; width: 36px; height: 36px; border-radius: 50%; display: flex; align-items: center; justify-content: center; border: 3px solid #fff; box-shadow: 0 4px 12px rgba(0,0,0,0.6); cursor: grab; font-size: 16px;">' +
                  '<i class="fa-solid fa-arrows-up-down-left-right"></i>' +
                  '</div>',
            iconSize: [36, 36],
            iconAnchor: [18, 18]
        });

        const handle = L.marker([avgLat, avgLon], {
            icon: dragIcon,
            draggable: true,
            zIndexOffset: 1000
        }).addTo(map);

        handle.bindTooltip(`<strong>Arrastra para mover UE ${u.id}</strong><br>Todo su contenido se moverá solidariamente`, {
            permanent: true,
            direction: 'top',
            offset: [0, -18]
        }).openTooltip();

        let oldPos = { lat: avgLat, lng: avgLon };

        handle.on('dragend', async () => {
            const newPos = handle.getLatLng();
            const dLat = newPos.lat - oldPos.lat;
            const dLon = newPos.lng - oldPos.lng;

            map.removeLayer(handle);

            await this.moveUnidadWithContent(unidadId, dLat, dLon);
            if (window.showToast) {
                window.showToast(`🎯 UE ${unidadId} y sus contenidos desplazados a su nueva posición.`);
            }
        });

        if (window.showToast) {
            window.showToast(`📍 Modo Mover UE ${unidadId} activado: Arrastra el icono morado central.`);
        }
    }

    async moveUnidadWithContent(unidadId, deltaLat, deltaLon) {
        const u = this.unidades.find(x => String(x.id) === String(unidadId));
        if (!u) return;

        let coords = u.polygon_coords;
        if (typeof coords === 'string') {
            try { coords = JSON.parse(coords); } catch (e) { coords = null; }
        }
        if (Array.isArray(coords)) {
            u.polygon_coords = coords.map(pt => [
                Math.round((pt[0] + deltaLat) * 1000000) / 1000000,
                Math.round((pt[1] + deltaLon) * 1000000) / 1000000
            ]);
        }

        // Shift all bolsas belonging to this UE
        let bCount = 0;
        this.bolsas.filter(b => String(b.unidad_id) === String(unidadId)).forEach(b => {
            if (b.lat != null && b.lon != null) {
                b.lat = Math.round((b.lat + deltaLat) * 1000000) / 1000000;
                b.lon = Math.round((b.lon + deltaLon) * 1000000) / 1000000;
                bCount++;
                this.updateBolsaPosition(b.id, b.lat, b.lon);
            }
        });

        // Shift all inventario belonging to this UE
        let iCount = 0;
        this.inventario.filter(inv => String(inv.unidad_id) === String(unidadId)).forEach(inv => {
            if (inv.lat != null && inv.lon != null) {
                inv.lat = Math.round((inv.lat + deltaLat) * 1000000) / 1000000;
                inv.lon = Math.round((inv.lon + deltaLon) * 1000000) / 1000000;
                iCount++;
                this.updateInventarioPosition(inv.id, inv.lat, inv.lon);
            }
        });

        // Save UE in SQLite
        try {
            await fetch('/api/unidades/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(u)
            });
        } catch (e) {
            console.warn('Error guardando desplazamiento de UE en backend:', e);
        }

        this.renderUnidadesOnMap();
        this.renderBolsasOnMap();
        this.renderInventarioOnMap();

        if (window.showToast) {
            window.showToast(`✅ UE ${unidadId} y sus ${bCount} bolsas + ${iCount} hallazgos desplazados solidariamente.`);
        }
    }

    async deleteUnidadFromManager(unidadId) {
        if (!confirm(`¿Eliminar de forma permanente la UE ${unidadId} de la base de datos SQLite?`)) {
            return;
        }

        try {
            const resp = await fetch('/api/unidades/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: unidadId })
            });

            if (resp.ok) {
                this.unidades = this.unidades.filter(u => String(u.id) !== String(unidadId));
                this.renderUnidadesOnMap();
                this.populateUnitSelects();
                this.renderGestionUnidadesTable();
                if (window.showToast) {
                    window.showToast(`✅ UE ${unidadId} eliminada.`);
                }
            } else {
                throw new Error('Error en el servidor al eliminar');
            }
        } catch (e) {
            alert(`Error al eliminar UE: ${e.message}`);
        }
    }

    /* -------------------------------------------------------------
     * 10. GESTIÓN INTEGRAL DE ÁREAS ARQUEOLÓGICAS (POLÍGONOS)
     * ------------------------------------------------------------- */
    async openGestionAreasModal(selectedAreaId = null) {
        const modal = document.getElementById('modal-gestion-areas');
        if (!modal) return;

        modal.style.display = 'flex';
        modal.classList.add('active');

        await this.renderGestionAreasTable(selectedAreaId);
    }

    async renderGestionAreasTable(selectedAreaId = null) {
        let areas = [];
        try {
            const resp = await fetch('/api/areas-estructurales');
            if (resp.ok) {
                const data = await resp.json();
                areas = data.areas_estructurales || [];
            }
        } catch (e) {
            console.error('Error cargando áreas:', e);
        }

        if (areas.length === 0 && window.dataLoader && window.dataLoader.layers) {
            areas = (window.dataLoader.layers || [])
                .filter(l => l.group === 'structures')
                .map(l => ({
                    id: l.id,
                    nombre: l.title,
                    categoria: l.type,
                    descripcion: l.desc,
                    polygon_coords: l.coords,
                    color: l.style ? l.style.color : '#38bdf8',
                    fill_color: l.style ? l.style.fillColor : '#0284c7',
                    visible: 1
                }));
        }

        this.cachedAreas = areas;

        // KPI Metrics
        const kpiTotal = document.getElementById('kpi-area-total');
        const kpiVis = document.getElementById('kpi-area-visibles');
        const kpiUEs = document.getElementById('kpi-area-ues');
        const kpiChem = document.getElementById('kpi-area-quimica');
        const kpiInv = document.getElementById('kpi-area-inventario');

        if (kpiTotal) kpiTotal.textContent = areas.length;
        if (kpiVis) kpiVis.textContent = areas.filter(a => a.visible !== 0).length;
        if (kpiUEs) kpiUEs.textContent = (this.unidades || []).length;
        if (kpiChem) kpiChem.textContent = (window.dataLoader?.samples?.length || 223);
        if (kpiInv) kpiInv.textContent = (this.inventario || []).length;

        // Filtering
        const searchInput = document.getElementById('area-filter-search');
        const catSelect = document.getElementById('area-filter-cat');
        const query = (searchInput?.value || '').toLowerCase().trim();
        const cat = (catSelect?.value || '').toLowerCase().trim();

        const filtered = areas.filter(a => {
            const matchQ = !query || 
                (a.nombre || '').toLowerCase().includes(query) || 
                (a.descripcion || '').toLowerCase().includes(query) ||
                (a.id || '').toLowerCase().includes(query);
            const matchC = !cat || (a.categoria || '').toLowerCase() === cat;
            return matchQ && matchC;
        });

        const countEl = document.getElementById('area-table-count');
        if (countEl) countEl.textContent = `Mostrando ${filtered.length} de ${areas.length} áreas`;

        const tbody = document.getElementById('tbody-areas-gestion');
        if (!tbody) return;
        tbody.innerHTML = '';

        if (filtered.length === 0) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 24px;">No se encontraron áreas arqueológicas coincidentes.</td></tr>`;
            return;
        }

        filtered.forEach((area) => {
            const tr = document.createElement('tr');
            tr.style.cssText = 'border-bottom: 1px solid rgba(255,255,255,0.06); cursor: pointer; transition: background 0.15s;';
            tr.id = `row-area-${area.id}`;

            const isSelected = selectedAreaId && String(area.id) === String(selectedAreaId);
            if (isSelected) {
                tr.classList.add('table-row-selected');
            }

            const coordsLen = Array.isArray(area.polygon_coords) ? area.polygon_coords.length : 0;
            const catBadgeColor = area.categoria === 'muralla' ? '#f59e0b' : (area.categoria === 'metalurgia' ? '#ef4444' : '#38bdf8');
            const isVis = area.visible !== 0;

            tr.innerHTML = `
                <td style="padding: 8px 10px; text-align: center;" onclick="event.stopPropagation();">
                    <input type="checkbox" id="manage-chk-area-${area.id}" ${isVis ? 'checked' : ''} style="accent-color: #38bdf8; cursor: pointer;">
                </td>
                <td style="padding: 8px 10px; text-align: center;" onclick="event.stopPropagation();">
                    <div style="display: flex; gap: 3px; justify-content: center;">
                        <button type="button" class="btn-order-z" title="Subir de capa (traer al frente)" onclick="window.stratigraphyCtrl.moveAreaZOrder('${area.id}', -1)">
                            <i class="fa-solid fa-arrow-up"></i>
                        </button>
                        <button type="button" class="btn-order-z" title="Bajar de capa (enviar al fondo)" onclick="window.stratigraphyCtrl.moveAreaZOrder('${area.id}', 1)">
                            <i class="fa-solid fa-arrow-down"></i>
                        </button>
                    </div>
                </td>
                <td style="padding: 8px 10px;">
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <span style="display: inline-block; width: 10px; height: 10px; border-radius: 3px; background: ${area.fill_color || area.color || '#38bdf8'}; border: 1px solid ${area.color || '#fff'};"></span>
                        <strong>${area.nombre || area.id}</strong>
                    </div>
                </td>
                <td style="padding: 8px 10px;">
                    <span style="display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 600; background: rgba(255,255,255,0.06); color: ${catBadgeColor}; border: 1px solid rgba(255,255,255,0.1);">
                        ${area.categoria || 'Estructura'}
                    </span>
                </td>
                <td style="padding: 8px 10px; text-align: center; color: #94a3b8; font-family: 'JetBrains Mono';">
                    ${coordsLen} pts
                </td>
                <td style="padding: 8px 10px; text-align: right;" onclick="event.stopPropagation();">
                    <div style="display: flex; gap: 4px; justify-content: flex-end;">
                        <button type="button" class="btn-micro" title="Inspeccionar Contenido y Calcular Hallazgos" onclick="window.stratigraphyCtrl.inspectAreaEntities('${area.id}')">
                            <i class="fa-solid fa-calculator" style="color: #38bdf8;"></i>
                        </button>
                        <button type="button" class="btn-micro" title="Editar Vértices Arrastrables en Mapa" onclick="window.stratigraphyCtrl.enableAreaVertexEditing('${area.id}')">
                            <i class="fa-solid fa-arrows-up-down-left-right" style="color: #f59e0b;"></i>
                        </button>
                        <button type="button" class="btn-micro" title="Editar Metadatos" onclick="window.stratigraphyCtrl.openEditAreaModal('${area.id}')">
                            <i class="fa-solid fa-pen-to-square"></i>
                        </button>
                        <button type="button" class="btn-micro" title="Eliminar Área de SQLite" style="color: #ef4444;" onclick="window.stratigraphyCtrl.deleteArea('${area.id}')">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>
                    </div>
                </td>
            `;

            const chk = tr.querySelector(`#manage-chk-area-${area.id}`);
            if (chk) {
                chk.addEventListener('change', (e) => {
                    const checked = e.target.checked;
                    area.visible = checked ? 1 : 0;
                    if (window.mapCtrl) {
                        window.mapCtrl.setAreaVisibility(area.id, checked);
                    }
                    if (kpiVis) {
                        kpiVis.textContent = areas.filter(a => a.visible !== 0).length;
                    }
                });
            }

            tr.addEventListener('click', () => {
                tbody.querySelectorAll('tr').forEach(r => r.classList.remove('table-row-selected'));
                tr.classList.add('table-row-selected');
                this.renderAreaDetailPanel(area);
            });

            tbody.appendChild(tr);
        });

        // Auto-select first or targeted area in panel
        const target = selectedAreaId 
            ? filtered.find(a => String(a.id) === String(selectedAreaId)) 
            : filtered[0];
        if (target) {
            this.renderAreaDetailPanel(target);
        }
    }

    renderAreaDetailPanel(area) {
        const container = document.getElementById('area-detail-panel-container');
        if (!container || !area) return;

        const coordsLen = Array.isArray(area.polygon_coords) ? area.polygon_coords.length : 0;
        const color = area.color || '#38bdf8';
        const fillColor = area.fill_color || '#0284c7';

        container.innerHTML = `
            <div style="border-bottom: 1px solid var(--border-subtle); padding-bottom: 10px;">
                <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
                    <div>
                        <div style="font-size: 15px; font-weight: 800; color: #fff; display: flex; align-items: center; gap: 8px;">
                            <span style="display: inline-block; width: 12px; height: 12px; border-radius: 3px; background: ${fillColor}; border: 2px solid ${color};"></span>
                            <span>${area.nombre || area.id}</span>
                        </div>
                        <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">
                            ID: <strong style="color: #38bdf8;">${area.id}</strong> · Categoría: <strong style="color: #f59e0b;">${area.categoria || 'Estructura'}</strong>
                        </div>
                    </div>
                    <span style="font-family: 'JetBrains Mono'; font-size: 10.5px; background: rgba(56,189,248,0.15); color: #38bdf8; padding: 2px 8px; border-radius: 4px; border: 1px solid rgba(56,189,248,0.3);">
                        ${coordsLen} vértices
                    </span>
                </div>
                <p style="font-size: 11.5px; color: #cbd5e1; margin-top: 8px; line-height: 1.5; background: rgba(0,0,0,0.25); padding: 8px 12px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.05);">
                    ${area.descripcion || 'Sin descripción arqueológica detallada.'}
                </p>
            </div>

            <!-- Action buttons -->
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
                <button type="button" class="btn-action" style="font-size: 11px; justify-content: center;" onclick="window.stratigraphyCtrl.flyToAreaAndHighlight('${area.id}')">
                    <i class="fa-solid fa-crosshairs" style="color: #38bdf8;"></i> Centrar en Mapa
                </button>
                <button type="button" class="btn-action btn-copper" style="font-size: 11px; justify-content: center;" onclick="window.stratigraphyCtrl.enableAreaVertexEditing('${area.id}')">
                    <i class="fa-solid fa-arrows-up-down-left-right"></i> Mover Vértices
                </button>
            </div>

            <!-- Contained Entities Quick Loader -->
            <div style="background: rgba(0,0,0,0.3); border: 1px solid rgba(255,255,255,0.06); border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 8px;">
                <div style="font-size: 11px; font-weight: 700; color: #cbd5e1; display: flex; justify-content: space-between; align-items: center;">
                    <span><i class="fa-solid fa-calculator" style="color: #38bdf8;"></i> Cálculo Espacial de Contenido</span>
                    <button type="button" class="btn-micro" style="font-size: 10px;" onclick="window.stratigraphyCtrl.inspectAreaEntities('${area.id}')">
                        Ver Informe Completo <i class="fa-solid fa-arrow-up-right-from-square"></i>
                    </button>
                </div>
                <div style="font-size: 11px; color: var(--text-secondary); line-height: 1.4;">
                    El polígono vectorial abarca muestras geoquímicas superficiales, unidades estratigráficas (UEs) con sus hallazgos asociados (bolsas e inventario), y cortes del subsuelo.
                </div>
                <button type="button" class="btn-action" style="font-size: 11px; background: rgba(56,189,248,0.2); border-color: #38bdf8; color: #fff; justify-content: center; margin-top: 4px;" onclick="window.stratigraphyCtrl.inspectAreaEntities('${area.id}')">
                    <i class="fa-solid fa-magnifying-glass-chart"></i> Calcular Entidades Contenidas y Geoquímica Media
                </button>
            </div>
        `;
    }

    flyToAreaAndHighlight(areaId) {
        if (window.mapCtrl) {
            window.mapCtrl.flyToArea(areaId);
        }
        const modal = document.getElementById('modal-gestion-areas');
        if (modal) modal.style.display = 'none';
    }

    enableAreaVertexEditing(areaId) {
        const modal = document.getElementById('modal-gestion-areas');
        if (modal) modal.style.display = 'none';

        if (window.mapCtrl) {
            window.mapCtrl.startAreaVertexEditing(areaId);
        }
    }

    openEditAreaModal(areaId) {
        const area = (this.cachedAreas || []).find(a => String(a.id) === String(areaId));
        if (!area) return;

        const modal = document.getElementById('modal-area-estructural');
        if (!modal) return;

        document.getElementById('input-area-id').value = area.id;
        document.getElementById('input-area-nombre').value = area.nombre || '';
        document.getElementById('input-area-categoria').value = area.categoria || 'metalurgia';
        document.getElementById('input-area-desc').value = area.descripcion || '';
        document.getElementById('input-area-color').value = area.color || '#38bdf8';
        document.getElementById('input-area-fillcolor').value = area.fill_color || '#0284c7';
        document.getElementById('input-area-coords').value = JSON.stringify(area.polygon_coords || []);

        modal.style.display = 'flex';
        modal.classList.add('active');
    }

    async deleteArea(areaId) {
        const area = (this.cachedAreas || []).find(a => String(a.id) === String(areaId));
        const nombre = area ? area.nombre : areaId;

        if (!confirm(`¿Desea eliminar el área arqueológica "${nombre}" de la base de datos SQLite?\nEsta acción retirará el polígono de los mapas y cálculos de contención.`)) {
            return;
        }

        try {
            const resp = await fetch('/api/areas-estructurales/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: areaId })
            });

            if (!resp.ok) throw new Error('Error al eliminar área en el servidor');

            if (window.showToast) {
                window.showToast(`🗑️ Área "${nombre}" eliminada de SQLite.`);
            }

            if (window.dataLoader) {
                await window.dataLoader.loadLayers();
                if (window.mapCtrl) {
                    window.mapCtrl.renderLayers(window.dataLoader.layers, document.getElementById('layers-container'));
                }
            }

            await this.renderGestionAreasTable();
        } catch (err) {
            alert('Error eliminando área: ' + err.message);
        }
    }

    moveAreaZOrder(areaId, direction) {
        if (!this.cachedAreas || this.cachedAreas.length === 0) return;
        const idx = this.cachedAreas.findIndex(a => String(a.id) === String(areaId));
        if (idx === -1) return;

        const targetIdx = idx + direction;
        if (targetIdx < 0 || targetIdx >= this.cachedAreas.length) return;

        // Swap positions in array
        const temp = this.cachedAreas[idx];
        this.cachedAreas[idx] = this.cachedAreas[targetIdx];
        this.cachedAreas[targetIdx] = temp;

        // Re-render map layers with new stacking order (top item in table is rendered last on map to sit on top)
        if (window.mapCtrl) {
            window.mapCtrl.manualAreaOrder = true;
        }
        if (window.dataLoader) {
            const otherLayers = (window.dataLoader.layers || []).filter(l => l.group !== 'structures');
            const newStructures = [...this.cachedAreas].reverse().map(a => ({
                id: a.id,
                group: 'structures',
                type: a.categoria || 'estructura',
                title: a.nombre,
                desc: a.descripcion,
                coords: a.polygon_coords,
                style: {
                    color: a.color || '#38bdf8',
                    weight: 2.5,
                    dashArray: a.dash_array,
                    fillColor: a.fill_color || '#64748b',
                    fillOpacity: a.fill_opacity || 0.2
                }
            }));
            window.dataLoader.layers = [...otherLayers, ...newStructures];
            if (window.mapCtrl) {
                window.mapCtrl.renderLayers(window.dataLoader.layers, document.getElementById('layers-container'));
            }
        }

        this.renderGestionAreasTable(areaId);
    }
}

window.StratigraphyController = StratigraphyController;


