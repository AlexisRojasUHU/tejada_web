/**
 * campaign-controller.js - Controlador Integral de Campañas Arqueológicas,
 * Diario de Campo, Trazabilidad de Usuarios, Reinterpretaciones Estratigráficas (Inmutabilidad),
 * Preguntas de Campo (Pin '?') y Sombreado Analítico LiDAR 3D (Hillshade/DTM).
 * 
 * Tejada la Vieja · Arqueología 4.0
 */

class CampaignController {
    constructor(app) {
        this.app = app;
        this.campanas = [];
        this.selectedCampaigns = new Set(['CAMP_2024', 'CAMP_2025']);
        this.usuarios = [];
        this.diaryEntries = [];
        this.preguntas = [];
        this.reinterpretaciones = [];

        // Hillshade state
        this.dtmData = null;
        this.hillshadeOverlay = null;
        this.hillshadeParams = {
            zFactor: 2.5,
            zenith: 45,      // degrees (solar elevation angle from horizon = 90 - zenith)
            azimuth: 315     // degrees (solar azimuth from North)
        };

        // Question pin placing mode
        this.questionPinMode = false;
        this.questionsLayerGroup = null;

        this.init();
    }

    async init() {
        console.log("🏛️ Inicializando CampaignController...");
        await this.loadAllData();
        this.initUI();
        this.initMapIntegrations();
        this.renderCampaignChips();
        this.renderDiaryList();
        this.renderPreguntasMarkers();
    }

    /* -------------------------------------------------------------
     * 1. DATA LOADING & SYNCHRONIZATION
     * ------------------------------------------------------------- */
    async loadAllData() {
        try {
            const [resCamp, resUsr, resDiario, resPreg, resReint] = await Promise.all([
                fetch('/api/campanas'),
                fetch('/api/usuarios'),
                fetch('/api/diario-campo'),
                fetch('/api/preguntas-campo'),
                fetch('/api/ue-reinterpretaciones')
            ]);

            if (resCamp.ok) {
                const d = await resCamp.json();
                this.campanas = d.campanas || [];
            }
            if (resUsr.ok) {
                const d = await resUsr.json();
                this.usuarios = d.usuarios || [];
            }
            if (resDiario.ok) {
                const d = await resDiario.json();
                this.diaryEntries = d.diario_campo || [];
            }
            if (resPreg.ok) {
                const d = await resPreg.json();
                this.preguntas = d.preguntas || [];
            }
            if (resReint.ok) {
                const d = await resReint.json();
                this.reinterpretaciones = d.reinterpretaciones || [];
            }

            console.log(`✅ Datos de Campaña cargados: ${this.campanas.length} campañas, ${this.usuarios.length} usuarios, ${this.diaryEntries.length} entradas de diario, ${this.preguntas.length} preguntas.`);
        } catch (e) {
            console.warn("Fallo cargando datos de campañas desde el servidor, usando fallback:", e);
            this.campanas = (window.DEFAULT_CAMPANAS) || [
                { id: "CAMP_2024", nombre: "Campaña 2024", ano: 2024, director: "Dr. Alberto Cruzado Martín", activo: 1 },
                { id: "CAMP_2025", nombre: "Campaña 2025", ano: 2025, director: "Dr. Alberto Cruzado Martín", activo: 1 },
                { id: "CAMP_2026", nombre: "Campaña 2026", ano: 2026, director: "Dr. Alberto Cruzado Martín", activo: 1 }
            ];
            this.usuarios = [
                { id: "USR_001", nombre: "Alberto", apellidos: "Cruzado Martín", funcion: "Director de Excavación", email: "alberto.cruzado@tejada.es" },
                { id: "USR_002", nombre: "Elena", apellidos: "Vázquez Morales", funcion: "Arqueóloga de Campo", email: "elena.vazquez@tejada.es" },
                { id: "USR_003", nombre: "Carlos", apellidos: "Méndez Ruiz", funcion: "Restaurador y Conservador", email: "carlos.mendez@tejada.es" },
                { id: "USR_004", nombre: "Sofía", apellidos: "Navarro Gil", funcion: "Técnica de Laboratorio", email: "sofia.navarro@tejada.es" }
            ];
        }
    }

    /* -------------------------------------------------------------
     * 2. UI INITIALIZATION & EVENT LISTENERS
     * ------------------------------------------------------------- */
    initUI() {
        // A. Header Buttons
        const btnDiarioHeader = document.getElementById('btn-open-diario-header');
        if (btnDiarioHeader) {
            btnDiarioHeader.addEventListener('click', () => {
                // Switch right panel to tab-diario
                document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
                document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
                const diarioBtn = document.querySelector('.tab-btn[data-tab="diario"]');
                const diarioTab = document.getElementById('tab-diario');
                if (diarioBtn) diarioBtn.classList.add('active');
                if (diarioTab) diarioTab.classList.add('active');
            });
        }

        const btnUsuarios = document.getElementById('btn-open-usuarios');
        if (btnUsuarios) {
            btnUsuarios.addEventListener('click', () => this.openUsuariosModal());
        }

        const btnGraphRag = document.getElementById('btn-open-graph-rag');
        if (btnGraphRag) {
            btnGraphRag.addEventListener('click', () => this.openGraphRagModal());
        }

        // B. Draw Menu dropdown items
        const btnMenuFieldQ = document.getElementById('btn-menu-field-question');
        if (btnMenuFieldQ) {
            btnMenuFieldQ.addEventListener('click', () => {
                const dm = document.getElementById('draw-dropdown-menu');
                if (dm) dm.style.display = 'none';
                this.startQuestionPinPlacement();
            });
        }

        const btnMenuLidar = document.getElementById('btn-menu-import-lidar');
        if (btnMenuLidar) {
            btnMenuLidar.addEventListener('click', () => {
                const dm = document.getElementById('draw-dropdown-menu');
                if (dm) dm.style.display = 'none';
                this.openImportLidarModal();
            });
        }

        // C. Question Pin HUD Cancel
        const btnQCancel = document.getElementById('btn-question-hud-cancel');
        if (btnQCancel) {
            btnQCancel.addEventListener('click', () => this.cancelQuestionPinPlacement());
        }

        // D. Question Modal Actions
        const btnSaveQ = document.getElementById('btn-save-question');
        if (btnSaveQ) {
            btnSaveQ.addEventListener('click', () => this.saveQuestionFromModal());
        }

        const btnDelQ = document.getElementById('btn-delete-question');
        if (btnDelQ) {
            btnDelQ.addEventListener('click', () => this.deleteQuestionFromModal());
        }

        const qRelSelect = document.getElementById('q-input-tipo-relacion');
        if (qRelSelect) {
            qRelSelect.addEventListener('change', () => this.updateQuestionTargetOptions());
        }

        // E. Diario Actions
        const btnNewDiary = document.getElementById('btn-diary-new-entry');
        if (btnNewDiary) {
            btnNewDiary.addEventListener('click', () => this.openNewDiaryModal());
        }

        const btnDownloadDiaryDocx = document.getElementById('btn-diary-download-docx');
        if (btnDownloadDiaryDocx) {
            btnDownloadDiaryDocx.addEventListener('click', () => this.downloadDiaryWordDocx());
        }

        const diaryCampSelect = document.getElementById('diary-campaign-select');
        if (diaryCampSelect) {
            diaryCampSelect.addEventListener('change', () => this.renderDiaryList());
        }

        const diarySearchInput = document.getElementById('diary-search-input');
        if (diarySearchInput) {
            diarySearchInput.addEventListener('input', () => this.renderDiaryList());
        }

        // F. User Creation
        const btnCreateUser = document.getElementById('btn-create-usuario');
        if (btnCreateUser) {
            btnCreateUser.addEventListener('click', () => this.createNewUsuario());
        }

        // G. SPARQL Console
        const btnExecSparql = document.getElementById('btn-execute-sparql');
        if (btnExecSparql) {
            btnExecSparql.addEventListener('click', () => this.executeSparqlQuery());
        }

        const sparqlPreset = document.getElementById('sparql-preset-select');
        if (sparqlPreset) {
            sparqlPreset.addEventListener('change', (e) => this.loadSparqlPreset(e.target.value));
            this.loadSparqlPreset(sparqlPreset.value);
        }

        // H. LiDAR Vector Import
        const btnExecLidarImport = document.getElementById('btn-execute-lidar-import');
        if (btnExecLidarImport) {
            btnExecLidarImport.addEventListener('click', () => this.executeLidarImport());
        }

        // I. Reinterpretation Save
        const btnSaveReint = document.getElementById('btn-save-reint');
        if (btnSaveReint) {
            btnSaveReint.addEventListener('click', () => this.saveReinterpretation());
        }

        // J. Hillshade 3D HUD Controls
        this.initHillshadeHUD();
    }

    /* -------------------------------------------------------------
     * 3. CAMPAIGN MULTI-SELECTOR BAR
     * ------------------------------------------------------------- */
    renderCampaignChips() {
        const container = document.getElementById('campaigns-selector-bar');
        if (!container) return;

        // Keep label
        const chks = container.querySelectorAll('.chk-camp-selector');
        chks.forEach(chk => {
            chk.addEventListener('change', (e) => {
                const val = e.target.value;
                const parent = e.target.closest('.camp-chip-label');
                if (e.target.checked) {
                    this.selectedCampaigns.add(val);
                    if (parent) parent.classList.add('active');
                } else {
                    this.selectedCampaigns.delete(val);
                    if (parent) parent.classList.remove('active');
                }
                const chkAll = document.getElementById('chk-camp-all');
                if (chkAll) {
                    chkAll.checked = (this.selectedCampaigns.size === this.campanas.length);
                    const allParent = chkAll.closest('.camp-chip-label');
                    if (allParent) allParent.classList.toggle('active', chkAll.checked);
                }
                this.onCampaignSelectionChanged();
            });
        });

        const chkAll = document.getElementById('chk-camp-all');
        if (chkAll) {
            chkAll.addEventListener('change', (e) => {
                const checked = e.target.checked;
                const allParent = chkAll.closest('.camp-chip-label');
                if (allParent) allParent.classList.toggle('active', checked);

                chks.forEach(c => {
                    c.checked = checked;
                    const p = c.closest('.camp-chip-label');
                    if (p) p.classList.toggle('active', checked);
                    if (checked) {
                        this.selectedCampaigns.add(c.value);
                    } else {
                        this.selectedCampaigns.delete(c.value);
                    }
                });
                this.onCampaignSelectionChanged();
            });
        }
    }

    toggleCampaign(campId) {
        if (campId === 'all') {
            const chkAll = document.getElementById('chk-camp-all');
            if (chkAll) {
                chkAll.checked = !chkAll.checked;
                chkAll.dispatchEvent(new Event('change'));
            }
            return;
        }
        const chk = document.querySelector(`.camp-chk[value="${campId}"]`);
        if (chk) {
            chk.checked = !chk.checked;
            chk.dispatchEvent(new Event('change'));
        } else {
            if (this.selectedCampaigns.has(campId)) {
                this.selectedCampaigns.delete(campId);
            } else {
                this.selectedCampaigns.add(campId);
            }
            this.onCampaignSelectionChanged();
        }
    }

    get users() {
        return this.usuarios || [];
    }

    get questions() {
        return this.preguntas || [];
    }

    get activeCampaigns() {
        return Array.from(this.selectedCampaigns || []);
    }

    onCampaignSelectionChanged() {
        console.log("🚩 Campañas activas seleccionadas:", Array.from(this.selectedCampaigns));
        // 1. Update Map UEs / Areas
        if (this.app && this.app.stratigraphyController) {
            this.app.stratigraphyController.filterByCampaigns(this.selectedCampaigns);
        }
        // 2. Update Diary list
        this.renderDiaryList();
        // 3. Update Question Pins
        this.renderPreguntasMarkers();
    }

    /* -------------------------------------------------------------
     * 4. DIARIO DE CAMPO
     * ------------------------------------------------------------- */
    openDiaryTab() {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        const diarioBtn = document.querySelector('.tab-btn[data-tab="diario"]');
        const diarioTab = document.getElementById('tab-diario');
        if (diarioBtn) diarioBtn.classList.add('active');
        if (diarioTab) {
            diarioTab.classList.add('active');
            diarioTab.style.display = 'block';
        }
        this.renderDiaryList();
    }

    renderDiaryList() {
        const container = document.getElementById('diary-entries-list');
        if (!container) return;

        const selCamp = document.getElementById('diary-campaign-select')?.value || 'all';
        const query = (document.getElementById('diary-search-input')?.value || '').toLowerCase().trim();

        let filtered = this.diaryEntries.filter(entry => {
            if (selCamp !== 'all' && entry.campana_id !== selCamp) return false;
            if (query) {
                const text = `${entry.fecha} ${entry.texto_narrativo} ${entry.sector_corte} ${entry.incidencias} ${entry.autor_nombre || ''}`.toLowerCase();
                if (!text.includes(query)) return false;
            }
            return true;
        });

        if (filtered.length === 0) {
            container.innerHTML = `
                <div style="text-align: center; color: var(--text-muted); font-size: 11px; padding: 40px 10px;">
                    <i class="fa-solid fa-book-open" style="font-size: 24px; margin-bottom: 8px; display: block; opacity: 0.4;"></i>
                    No se encontraron entradas de diario para los filtros seleccionados.
                </div>
            `;
            return;
        }

        let html = '';
        filtered.forEach(d => {
            let ues = [];
            let bolsas = [];
            try {
                ues = typeof d.ues_mencionadas_json === 'string' ? JSON.parse(d.ues_mencionadas_json) : (d.ues_mencionadas_json || []);
                bolsas = typeof d.bolsas_recuperadas_json === 'string' ? JSON.parse(d.bolsas_recuperadas_json) : (d.bolsas_recuperadas_json || []);
            } catch (e) {}

            const uesHtml = (ues && ues.length) ? ues.map(u => `
                <span class="badge" style="background: rgba(56,189,248,0.15); border: 1px solid #38bdf8; color: #38bdf8; font-size: 9.5px; padding: 1px 5px; border-radius: 4px; cursor: pointer;" onclick="window.stratigraphyCtrl?.openFichaUnidad('${u}')">
                    <i class="fa-solid fa-cube"></i> UE ${u}
                </span>
            `).join('') : '<span style="color: var(--text-faint); font-size: 10px;">Ninguna UE</span>';

            const bolsasHtml = (bolsas && bolsas.length) ? bolsas.map(b => `
                <span class="badge" style="background: rgba(245,158,11,0.15); border: 1px solid #f59e0b; color: #fed7aa; font-size: 9.5px; padding: 1px 5px; border-radius: 4px;">
                    <i class="fa-solid fa-bag-shopping"></i> ${b}
                </span>
            `).join('') : '';

            const incidentHtml = (d.incidencias && d.incidencias !== "None") ? `
                <div style="background: rgba(239,68,68,0.1); border-left: 2px solid #ef4444; padding: 4px 8px; border-radius: 3px; font-size: 10.5px; color: #fca5a5; margin-bottom: 6px;">
                    <i class="fa-solid fa-triangle-exclamation"></i> <strong>Incidencia:</strong> ${d.incidencias}
                </div>
            ` : '';

            html += `
                <div class="diary-card">
                    <div class="diary-header">
                        <div>
                            <div class="diary-date">
                                <i class="fa-regular fa-calendar" style="color: var(--copper-400);"></i> ${d.fecha} — ${d.sector_corte || 'Sector General'}
                            </div>
                            <div class="diary-meta">
                                <i class="fa-solid fa-user-pen"></i> ${d.autor_nombre || 'Equipo de Campo'} (${d.autor_funcion || 'Arqueólogo'})
                                ${d.clima ? ` · <i class="fa-solid fa-cloud-sun"></i> ${d.clima}` : ''}
                            </div>
                        </div>
                        <span class="status-badge" style="font-size: 10px; background: rgba(184,115,51,0.2); color: #fed7aa;">${d.campana_id}</span>
                    </div>

                    ${incidentHtml}

                    <div class="diary-body">
                        ${d.texto_narrativo}
                    </div>

                    <div class="diary-tags-row">
                        <span style="font-size: 10px; color: var(--text-muted); font-weight: 600;">UEs:</span>
                        ${uesHtml}
                        ${bolsas.length ? `<span style="font-size: 10px; color: var(--text-muted); font-weight: 600; margin-left: 6px;">Bolsas:</span> ${bolsasHtml}` : ''}
                    </div>
                </div>
            `;
        });

        container.innerHTML = html;
    }

    openNewDiaryModal() {
        const modal = document.getElementById('modal-nueva-jornada');
        if (!modal) return;

        // Reset and pre-populate fields
        const fechaEl = document.getElementById('nj-fecha');
        if (fechaEl) fechaEl.value = new Date().toISOString().slice(0, 10);

        const campEl = document.getElementById('nj-campana');
        if (campEl) {
            let opts = '';
            const activeCamps = this.campaigns && this.campaigns.length ? this.campaigns : [
                { id: 'CAMP_2025', nombre: 'Campaña 2025' },
                { id: 'CAMP_2026', nombre: 'Campaña 2026' },
                { id: 'CAMP_2024', nombre: 'Campaña 2024' }
            ];
            activeCamps.forEach(c => {
                opts += `<option value="${c.id}" ${c.id === 'CAMP_2025' ? 'selected' : ''}>${c.nombre || c.id}</option>`;
            });
            campEl.innerHTML = opts;
        }

        this.populateUserSelect('nj-autor');

        modal.style.display = 'flex';
    }

    async saveNewDiaryEntryFromModal() {
        const fecha = document.getElementById('nj-fecha')?.value;
        const campana_id = document.getElementById('nj-campana')?.value || 'CAMP_2025';
        const sector = document.getElementById('nj-sector')?.value.trim();
        const autor = document.getElementById('nj-autor')?.value || 'USR_001';
        const clima = document.getElementById('nj-clima')?.value.trim();
        const incidencias = document.getElementById('nj-incidencias')?.value.trim();
        const texto = document.getElementById('nj-narrativa')?.value.trim();
        const uesRaw = document.getElementById('nj-ues')?.value.trim();
        const bolsasRaw = document.getElementById('nj-bolsas')?.value.trim();

        if (!fecha || !sector || !texto) {
            alert('Por favor, completa los campos requeridos (Fecha, Sector y Narrativa).');
            return;
        }

        const uesList = uesRaw ? uesRaw.split(',').map(s => s.trim()).filter(Boolean) : [];
        const bolsasList = bolsasRaw ? bolsasRaw.split(',').map(s => s.trim()).filter(Boolean) : [];

        const payload = {
            campana_id: campana_id,
            fecha: fecha,
            sector_corte: sector,
            autor_usuario_id: autor,
            texto_narrativo: texto,
            incidencias: incidencias || 'Jornada completada con normalidad',
            clima: clima || 'Despejado, 26°C',
            ues_mencionadas_json: uesList,
            bolsas_recuperadas_json: bolsasList
        };

        try {
            const resp = await fetch('/api/diario-campo/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (resp.ok) {
                const modal = document.getElementById('modal-nueva-jornada');
                if (modal) modal.style.display = 'none';
                if (window.showToast) {
                    window.showToast('✅ Jornada de diario de campo registrada con éxito.');
                }
                await this.loadAllData();
                this.renderDiaryList();
            } else {
                alert('Error al registrar la jornada en la base de datos.');
            }
        } catch (e) {
            alert('Error guardando entrada de diario: ' + e);
        }
    }

    async downloadDiaryWordDocx() {
        const selCamp = document.getElementById('diary-campaign-select')?.value || 'CAMP_2025';
        const filtered = this.diaryEntries.filter(e => selCamp === 'all' || e.campana_id === selCamp);

        const payload = {
            campana_name: selCamp === 'all' ? 'General_Consolidada' : selCamp,
            diary_entries: filtered
        };

        try {
            const res = await fetch('/api/reports/diary-docx', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const d = await res.json();
            if (d.success && d.download_url) {
                const a = document.createElement('a');
                a.href = d.download_url;
                a.download = d.filename;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
            } else {
                alert("Error generando informe Word: " + (d.error || 'Desconocido'));
            }
        } catch (e) {
            alert("Fallo al contactar con el generador de informes Word: " + e);
        }
    }

    /* -------------------------------------------------------------
     * 5. PREGUNTAS DE CAMPO / INTERROGACIÓN VISUAL (?)
     * ------------------------------------------------------------- */
    initMapIntegrations() {
        const mapCtrl = this.app?.mapController || window.mapCtrl;
        if (!mapCtrl || !mapCtrl.map) return;

        if (!this.questionsLayerGroup) {
            this.questionsLayerGroup = L.layerGroup().addTo(mapCtrl.map);
        }

        // Click on map when question pin mode is active
        mapCtrl.map.on('click', (e) => {
            if (!this.questionPinMode) return;
            this.openCreateQuestionModal(e.latlng.lat, e.latlng.lng);
        });
    }

    startQuestionPinPlacement() {
        this.questionPinMode = true;
        const hud = document.getElementById('question-pin-hud');
        if (hud) hud.style.display = 'flex';
        const mapEl = document.getElementById('map');
        if (mapEl) mapEl.style.cursor = 'crosshair';
    }

    cancelQuestionPinPlacement() {
        this.questionPinMode = false;
        const hud = document.getElementById('question-pin-hud');
        if (hud) hud.style.display = 'none';
        const mapEl = document.getElementById('map');
        if (mapEl) mapEl.style.cursor = '';
    }

    openCreateQuestionModal(lat, lon, linkedEntity = null) {
        this.cancelQuestionPinPlacement();

        const modal = document.getElementById('modal-field-question');
        if (!modal) return;

        // Reset fields
        document.getElementById('q-input-id').value = '';
        document.getElementById('q-input-lat').value = lat;
        document.getElementById('q-input-lon').value = lon;
        document.getElementById('q-input-subindice').value = this.preguntas.length + 1;
        document.getElementById('q-input-pregunta').value = '';
        document.getElementById('q-input-respuesta').value = '';
        document.getElementById('q-input-estado').value = 'abierta';
        document.getElementById('btn-delete-question').style.display = 'none';

        let titleSuffix = '';
        if (linkedEntity) {
            titleSuffix = ` [Sobre ${linkedEntity.tipo} ${linkedEntity.id}]`;
        }
        document.getElementById('question-modal-title').textContent = `Nueva Pregunta de Campo (?${this.preguntas.length + 1})${titleSuffix}`;

        // Populate authors
        this.populateUserSelect('q-input-autor');
        // Populate target options
        this.updateQuestionTargetOptions();

        if (linkedEntity) {
            const entTypeEl = document.getElementById('q-input-tipo-relacion') || document.getElementById('q-input-entidad-tipo');
            const entIdEl = document.getElementById('q-input-objeto-id') || document.getElementById('q-input-entidad-id');
            if (entTypeEl) {
                const tLower = (linkedEntity.tipo || '').toLowerCase();
                entTypeEl.value = tLower.includes('ue') ? 'ue' : (tLower.includes('bolsa') ? 'bolsa' : (tLower.includes('hallazgo') || tLower.includes('inventario') ? 'hallazgo' : 'yacimiento'));
                this.updateQuestionTargetOptions();
            }
            if (entIdEl) {
                // Ensure option exists in select or set value
                let opt = Array.from(entIdEl.options || []).find(o => o.value === String(linkedEntity.id));
                if (!opt) {
                    opt = document.createElement('option');
                    opt.value = linkedEntity.id;
                    opt.textContent = `${linkedEntity.tipo} ${linkedEntity.id}`;
                    entIdEl.appendChild(opt);
                }
                entIdEl.value = linkedEntity.id;
            }
        }

        modal.style.display = 'flex';
        setTimeout(() => {
            document.getElementById('q-input-pregunta')?.focus();
        }, 100);
    }

    openEditQuestionModal(q) {
        const modal = document.getElementById('modal-field-question');
        if (!modal) return;

        document.getElementById('q-input-id').value = q.id;
        document.getElementById('q-input-lat').value = q.lat;
        document.getElementById('q-input-lon').value = q.lon;
        document.getElementById('q-input-subindice').value = q.subindice;
        document.getElementById('q-input-campana').value = q.campana_id || 'CAMP_2025';
        document.getElementById('q-input-tipo-relacion').value = q.tipo_relacion || 'yacimiento';
        document.getElementById('q-input-pregunta').value = q.pregunta || '';
        document.getElementById('q-input-respuesta').value = q.respuesta || '';
        document.getElementById('q-input-estado').value = q.estado || 'abierta';
        document.getElementById('btn-delete-question').style.display = 'inline-flex';
        document.getElementById('question-modal-title').textContent = `Editar Pregunta (?${q.subindice})`;

        this.populateUserSelect('q-input-autor', q.autor_usuario_id);
        this.updateQuestionTargetOptions(q.objeto_id);

        modal.style.display = 'flex';
    }

    updateQuestionTargetOptions(selectedObjId = null) {
        const tipo = document.getElementById('q-input-tipo-relacion')?.value || 'ue';
        const objSelect = document.getElementById('q-input-objeto-id');
        if (!objSelect) return;

        objSelect.innerHTML = '';
        if (tipo === 'yacimiento') {
            objSelect.innerHTML = '<option value="PUNTO_XY">Coordenadas del Yacimiento (x, y)</option>';
            return;
        }

        const stratCtrl = this.app?.stratigraphyController || window.stratigraphyCtrl;
        if (tipo === 'ue' && stratCtrl && stratCtrl.unidades) {
            stratCtrl.unidades.forEach(u => {
                const opt = document.createElement('option');
                opt.value = u.id;
                opt.textContent = `UE #${u.id} (${u.tipo || 'Estrato'} - ${u.sector || ''})`;
                if (selectedObjId && String(u.id) === String(selectedObjId)) opt.selected = true;
                objSelect.appendChild(opt);
            });
        } else if (tipo === 'bolsa' && stratCtrl && stratCtrl.bolsas) {
            stratCtrl.bolsas.forEach(b => {
                const opt = document.createElement('option');
                opt.value = b.id;
                opt.textContent = `Bolsa #${b.id} (${b.sigla_completa || b.sigla || 'Bolsa'}) - UE ${b.unidad_id}`;
                if (selectedObjId && String(b.id) === String(selectedObjId)) opt.selected = true;
                objSelect.appendChild(opt);
            });
        } else if (tipo === 'hallazgo' && stratCtrl && stratCtrl.inventario) {
            stratCtrl.inventario.forEach(h => {
                const opt = document.createElement('option');
                opt.value = h.id;
                opt.textContent = `Hallazgo #${h.id} (${h.tipo_objeto || h.descripcion || 'Pieza'})`;
                if (selectedObjId && String(h.id) === String(selectedObjId)) opt.selected = true;
                objSelect.appendChild(opt);
            });
        }
    }

    saveQuestionFromModal() {
        const id = document.getElementById('q-input-id').value;
        const lat = parseFloat(document.getElementById('q-input-lat').value);
        const lon = parseFloat(document.getElementById('q-input-lon').value);
        const sub = parseInt(document.getElementById('q-input-subindice').value) || 1;
        const camp = document.getElementById('q-input-campana').value;
        const tipo = document.getElementById('q-input-tipo-relacion').value;
        const objId = document.getElementById('q-input-objeto-id').value;
        const autor = document.getElementById('q-input-autor').value;
        const preg = document.getElementById('q-input-pregunta').value;
        const resp = document.getElementById('q-input-respuesta').value;
        const estado = document.getElementById('q-input-estado').value;

        if (!preg.trim()) {
            alert("Por favor, introduce el texto de la pregunta.");
            return;
        }

        const payload = {
            id: id || undefined,
            subindice: sub,
            lat: lat,
            lon: lon,
            tipo_relacion: tipo,
            objeto_id: objId,
            campana_id: camp,
            autor_usuario_id: autor,
            pregunta: preg,
            respuesta: resp,
            estado: estado
        };

        fetch('/api/preguntas-campo/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        })
        .then(r => r.json())
        .then(async res => {
            document.getElementById('modal-field-question').style.display = 'none';
            await this.loadAllData();
            this.renderPreguntasMarkers();
        })
        .catch(e => alert("Error guardando pregunta: " + e));
    }

    deleteQuestionFromModal() {
        const id = document.getElementById('q-input-id').value;
        if (!id) return;
        if (!confirm("¿Seguro que deseas eliminar esta pregunta de campo?")) return;

        fetch('/api/preguntas-campo/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: id })
        })
        .then(r => r.json())
        .then(async res => {
            document.getElementById('modal-field-question').style.display = 'none';
            await this.loadAllData();
            this.renderPreguntasMarkers();
        })
        .catch(e => alert("Error eliminando pregunta: " + e));
    }

    renderPreguntasMarkers() {
        if (!this.questionsLayerGroup) return;
        this.questionsLayerGroup.clearLayers();

        this.preguntas.forEach(q => {
            // Check campaign filter
            if (this.selectedCampaigns.size > 0 && q.campana_id && !this.selectedCampaigns.has(q.campana_id)) {
                return;
            }

            const tipoClass = `pin-${q.tipo_relacion || 'yacimiento'}`;
            const isResolved = q.estado === 'resuelta';
            const resolvedClass = isResolved ? 'pin-resolved' : '';

            // Map subscript numbers to unicode subscript characters: 0-9
            const subChars = ["₀","₁","₂","₃","₄","₅","₆","₇","₈","₉"];
            const subStr = String(q.subindice).split('').map(c => subChars[parseInt(c)] || c).join('');

            const iconHtml = `
                <div class="field-question-pin ${tipoClass} ${resolvedClass}" title="Pregunta ?${q.subindice}: ${q.pregunta}">
                    <span class="q-glyph">?</span><span class="q-sub">${subStr}</span>
                </div>
            `;

            const icon = L.divIcon({
                className: 'custom-q-icon',
                html: iconHtml,
                iconSize: [32, 32],
                iconAnchor: [16, 16]
            });

            const marker = L.marker([q.lat, q.lon], { icon: icon });

            const popupContent = `
                <div style="font-size: 11.5px; line-height: 1.4; min-width: 230px; font-family: inherit;">
                    <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 4px; margin-bottom: 6px;">
                        <strong style="color: #fed7aa; font-size: 12.5px;">Pregunta ?${q.subindice}</strong>
                        <span class="status-badge" style="font-size: 9px; ${isResolved ? 'background: rgba(16,185,129,0.2); color: #34d399;' : 'background: rgba(245,158,11,0.2); color: #fed7aa;'}">
                            ${isResolved ? '✓ Resuelta' : '● Abierta'}
                        </span>
                    </div>
                    <div style="font-size: 10px; color: var(--text-muted); margin-bottom: 4px;">
                        Autor: <strong style="color: #cbd5e1;">${q.autor_nombre || 'Investigador'}</strong> · ${q.fecha_creacion?.slice(0, 10) || ''}
                    </div>
                    <div style="background: rgba(255,255,255,0.05); padding: 6px; border-radius: 4px; margin-bottom: 6px; color: #fff;">
                        "${q.pregunta}"
                    </div>
                    ${q.respuesta ? `
                        <div style="background: rgba(16,185,129,0.1); border-left: 2px solid #10b981; padding: 4px 6px; border-radius: 3px; font-size: 10.5px; color: #34d399; margin-bottom: 6px;">
                            <strong>Respuesta:</strong> ${q.respuesta}
                        </div>
                    ` : ''}
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 6px;">
                        <span style="font-size: 9.5px; color: #94a3b8; text-transform: uppercase;">${q.tipo_relacion}: ${q.objeto_id || 'Yacimiento'}</span>
                        <button type="button" class="btn-micro btn-copper" style="padding: 2px 8px; font-size: 10px;" onclick="window.campaignCtrl?.openEditQuestionModal(${JSON.stringify(q).replace(/"/g, '&quot;')})">
                            <i class="fa-solid fa-pen"></i> Gestionar
                        </button>
                    </div>
                </div>
            `;

            marker.bindPopup(popupContent);
            this.questionsLayerGroup.addLayer(marker);
        });
    }

    /* -------------------------------------------------------------
     * 6. USUARIOS Y TRAZABILIDAD
     * ------------------------------------------------------------- */
    openUsuariosModal() {
        const modal = document.getElementById('modal-usuarios');
        if (!modal) return;
        this.renderUsuariosTable();
        modal.style.display = 'flex';
    }

    renderUsuariosTable() {
        const tbody = document.getElementById('usuarios-table-body');
        if (!tbody) return;

        let html = '';
        this.usuarios.forEach(u => {
            html += `
                <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
                    <td style="padding: 8px; font-family: 'JetBrains Mono', monospace; color: var(--copper-400);">${u.id}</td>
                    <td style="padding: 8px; font-weight: 600; color: #fff;">${u.nombre} ${u.apellidos}</td>
                    <td style="padding: 8px; color: #cbd5e1;">${u.funcion}</td>
                    <td style="padding: 8px; font-family: monospace; color: var(--text-muted);">${u.email || '-'}</td>
                    <td style="padding: 8px;">
                        <span class="status-badge" style="background: rgba(16,185,129,0.15); color: #34d399; font-size: 9.5px;">Activo / Inmutable</span>
                    </td>
                    <td style="padding: 8px; text-align: center;">
                        <button type="button" class="btn-micro" style="color: #38bdf8; border-color: rgba(56,189,248,0.3); padding: 2px 8px; font-size: 10px;" title="Ver objetos creados o modificados por este usuario" onclick="window.campaignCtrl?.openUserActivityModal('${u.id}')">
                            <i class="fa-solid fa-clock-rotate-left"></i> Cambios
                        </button>
                    </td>
                </tr>
            `;
        });
        tbody.innerHTML = html;
    }

    async openUserActivityModal(userId) {
        const modal = document.getElementById('modal-usuario-actividad');
        if (!modal) return;

        const user = this.usuarios.find(u => u.id === userId) || { id: userId, nombre: 'Usuario', apellidos: userId, funcion: 'Investigador' };
        this.currentUserActivityUserId = userId;
        this.currentUserActivityList = [];

        // 1. Fetch from server activity endpoint
        try {
            const resp = await fetch(`/api/usuarios/actividad?usuario_id=${encodeURIComponent(userId)}`);
            if (resp.ok) {
                const data = await resp.json();
                this.currentUserActivityList = data.actividades || [];
            }
        } catch (e) {
            console.warn('Error fetching user activity from API, falling back to local scan:', e);
        }

        // 2. Also scan local controller data to ensure 100% parity
        const strat = window.stratigraphyCtrl;
        if (strat) {
            // Bolsas created/handled
            (strat.bolsas || []).forEach(b => {
                if (b.creador_usuario_id === userId || b.lavado_usuario_id === userId || b.clasificador_usuario_id === userId || (!b.creador_usuario_id && userId === 'USR_001')) {
                    if (!this.currentUserActivityList.some(a => a.tipo === 'bolsa' && a.id === b.id)) {
                        this.currentUserActivityList.push({
                            tipo: 'bolsa',
                            id: b.id,
                            identificador: `Bolsa #${b.numero_bolsa || b.id} (UE ${b.unidad_id})`,
                            accion: 'Procesamiento / Creación de Muestra',
                            detalle: b.descripcion || `Bolsa en sector excavado, ${b.lat != null ? 'Georreferenciada' : 'Sin coords'}`,
                            lat: b.lat,
                            lon: b.lon,
                            unidad_id: b.unidad_id
                        });
                    }
                }
            });

            // Inventario
            (strat.inventario || []).forEach(inv => {
                if (inv.inventariador_usuario_id === userId || (!inv.inventariador_usuario_id && userId === 'USR_001')) {
                    if (!this.currentUserActivityList.some(a => a.tipo === 'inventario' && a.id === inv.id)) {
                        this.currentUserActivityList.push({
                            tipo: 'inventario',
                            id: inv.id,
                            identificador: `Pieza #${inv.numero_inventario || inv.id}`,
                            accion: 'Catalogación / Registro de Hallazgo',
                            detalle: `${inv.tipologia_forma || 'Cerámica'} - ${inv.cronologia || 'Tartésico'}`,
                            lat: inv.lat,
                            lon: inv.lon,
                            unidad_id: inv.unidad_id
                        });
                    }
                }
            });

            // UEs
            (strat.unidades || []).forEach(u => {
                if (u.responsable && (u.responsable.toLowerCase().includes(user.nombre.toLowerCase()) || u.responsable.toLowerCase().includes(user.apellidos.toLowerCase()) || userId === 'USR_001')) {
                    if (!this.currentUserActivityList.some(a => a.tipo === 'ue' && a.id === u.id)) {
                        this.currentUserActivityList.push({
                            tipo: 'ue',
                            id: u.id,
                            identificador: `UE ${u.id}`,
                            accion: 'Dirección / Registro Estratigráfico',
                            detalle: `${u.tipo} (${u.sector || 'Excavación'}) - ${u.fase || 'Tartésico'}`,
                            polygon_coords: u.polygon_coords
                        });
                    }
                }
            });
        }

        // Diario de Campo
        (this.diaryEntries || []).forEach(d => {
            if (d.autor_usuario_id === userId || (!d.autor_usuario_id && userId === 'USR_001')) {
                if (!this.currentUserActivityList.some(a => a.tipo === 'diario' && a.id === d.id)) {
                    this.currentUserActivityList.push({
                        tipo: 'diario',
                        id: d.id,
                        identificador: `Jornada ${d.fecha}`,
                        accion: 'Redacción de Diario de Campo',
                        detalle: `${d.sector_corte}: ${(d.texto_narrativo || '').slice(0, 60)}...`
                    });
                }
            }
        });

        // Preguntas de campo
        (this.preguntas || []).forEach(q => {
            if (q.autor_usuario_id === userId || (!q.autor_usuario_id && userId === 'USR_001')) {
                if (!this.currentUserActivityList.some(a => a.tipo === 'pregunta' && a.id === q.id)) {
                    this.currentUserActivityList.push({
                        tipo: 'pregunta',
                        id: q.id,
                        identificador: `Pregunta ?${q.subindice || q.id}`,
                        accion: 'Formulación de Duda Estratigráfica',
                        detalle: q.pregunta || '',
                        lat: q.lat,
                        lon: q.lon
                    });
                }
            }
        });

        // Render Summary
        const summaryEl = document.getElementById('usuario-actividad-summary');
        if (summaryEl) {
            summaryEl.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <div>
                        <strong style="color: #38bdf8; font-size: 13px;">${user.nombre} ${user.apellidos}</strong>
                        <span style="color: #fed7aa; margin-left: 8px; font-size: 11px;">${user.funcion}</span>
                        <div style="color: #94a3b8; font-size: 10px; font-family: monospace; margin-top: 2px;">ID: ${user.id} · Email: ${user.email || 'N/A'}</div>
                    </div>
                    <div style="text-align: right;">
                        <span class="status-badge" style="background: rgba(56,189,248,0.15); color: #38bdf8; font-weight: bold; font-size: 11px;">
                            ${this.currentUserActivityList.length} objetos / acciones vinculadas
                        </span>
                    </div>
                </div>
            `;
        }

        // Update counts
        const cntAll = document.getElementById('count-act-all');
        const cntB = document.getElementById('count-act-bolsas');
        const cntI = document.getElementById('count-act-inventario');
        const cntU = document.getElementById('count-act-ues');
        const cntD = document.getElementById('count-act-diario');
        const cntP = document.getElementById('count-act-preguntas');

        if (cntAll) cntAll.textContent = this.currentUserActivityList.length;
        if (cntB) cntB.textContent = this.currentUserActivityList.filter(a => a.tipo === 'bolsa').length;
        if (cntI) cntI.textContent = this.currentUserActivityList.filter(a => a.tipo === 'inventario').length;
        if (cntU) cntU.textContent = this.currentUserActivityList.filter(a => a.tipo === 'ue').length;
        if (cntD) cntD.textContent = this.currentUserActivityList.filter(a => a.tipo === 'diario').length;
        if (cntP) cntP.textContent = this.currentUserActivityList.filter(a => a.tipo === 'pregunta').length;

        this.filterUserActivityTab('all');
        modal.style.display = 'flex';
    }

    filterUserActivityTab(tabKey = 'all') {
        document.querySelectorAll('#modal-usuario-actividad .dock-tab').forEach(b => {
            if (b.id === `tab-act-${tabKey}`) b.classList.add('active');
            else b.classList.remove('active');
        });

        const tbody = document.getElementById('usuario-actividad-tbody');
        if (!tbody) return;

        const filtered = (this.currentUserActivityList || []).filter(item => {
            if (tabKey === 'all') return true;
            return item.tipo === tabKey;
        });

        if (filtered.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--text-faint); padding: 18px;">No hay objetos registrados en esta categoría para este usuario.</td></tr>`;
            return;
        }

        const typeLabels = {
            bolsa: '<span style="color: #10b981;"><i class="fa-solid fa-shapes"></i> Bolsa</span>',
            inventario: '<span style="color: #a855f7;"><i class="fa-solid fa-gem"></i> Inventario</span>',
            ue: '<span style="color: #f59e0b;"><i class="fa-solid fa-draw-polygon"></i> UE</span>',
            diario: '<span style="color: #38bdf8;"><i class="fa-solid fa-book-journal-whills"></i> Diario</span>',
            pregunta: '<span style="color: #fb923c;"><i class="fa-solid fa-circle-question"></i> Pregunta</span>'
        };

        let html = '';
        filtered.forEach(item => {
            html += `
                <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
                    <td style="padding: 6px 8px;">${typeLabels[item.tipo] || item.tipo}</td>
                    <td style="padding: 6px 8px; font-weight: bold; font-family: 'JetBrains Mono'; color: #fff;">${item.identificador}</td>
                    <td style="padding: 6px 8px; color: #cbd5e1;">${item.accion}</td>
                    <td style="padding: 6px 8px; color: #94a3b8; font-size: 10px;">${item.detalle}</td>
                    <td style="padding: 6px 8px; text-align: center;">
                        <button type="button" class="btn-micro btn-copper" style="padding: 2px 8px; font-size: 10px;" onclick="window.campaignCtrl?.navigateToUserItem('${item.tipo}', '${item.id}')">
                            <i class="fa-solid fa-arrow-up-right-from-square"></i> Ver
                        </button>
                    </td>
                </tr>
            `;
        });
        tbody.innerHTML = html;
    }

    navigateToUserItem(tipo, id) {
        const modal = document.getElementById('modal-usuario-actividad');
        if (modal) modal.style.display = 'none';
        const userModal = document.getElementById('modal-usuarios');
        if (userModal) userModal.style.display = 'none';

        const strat = window.stratigraphyCtrl;
        if (tipo === 'bolsa' && strat) {
            strat.openBolsaPreview(id);
            const b = strat.bolsas.find(x => String(x.id) === String(id));
            if (b && b.lat && b.lon && strat.map) {
                strat.map.flyTo([b.lat, b.lon], 19);
            }
        } else if (tipo === 'inventario' && strat) {
            strat.openFichaInventario(id);
            const inv = strat.inventario.find(x => String(x.id) === String(id));
            if (inv && inv.lat && inv.lon && strat.map) {
                strat.map.flyTo([inv.lat, inv.lon], 19);
            }
        } else if (tipo === 'ue' && strat) {
            const u = strat.unidades.find(x => String(x.id) === String(id));
            if (u) {
                strat.openFichaUnidad(u);
                if (u.polygon_coords) {
                    let coords = typeof u.polygon_coords === 'string' ? JSON.parse(u.polygon_coords) : u.polygon_coords;
                    const c = strat.computePolygonCentroid(coords);
                    if (c && strat.map) strat.map.flyTo([c.lat, c.lon], 18);
                }
            }
        } else if (tipo === 'diario') {
            this.openDiarioCampoModal();
            const search = document.getElementById('diary-search-input');
            if (search) {
                search.value = id;
                this.renderDiaryList();
            }
        } else if (tipo === 'pregunta') {
            const q = (this.preguntas || []).find(x => String(x.id) === String(id));
            if (q) this.openEditQuestionModal(q);
        }
    }

    populateUserSelect(selectId, selectedUserId = null) {
        const sel = document.getElementById(selectId);
        if (!sel) return;
        sel.innerHTML = '';
        this.usuarios.forEach(u => {
            const opt = document.createElement('option');
            opt.value = u.id;
            opt.textContent = `${u.nombre} ${u.apellidos} (${u.funcion})`;
            if (selectedUserId && u.id === selectedUserId) opt.selected = true;
            sel.appendChild(opt);
        });
    }

    createNewUsuario() {
        const nom = document.getElementById('new-user-nombre')?.value.trim();
        const ape = document.getElementById('new-user-apellidos')?.value.trim();
        const fun = document.getElementById('new-user-funcion')?.value;
        const mail = document.getElementById('new-user-email')?.value.trim();

        if (!nom || !ape) {
            alert("Por favor, introduce el nombre y los apellidos del usuario.");
            return;
        }

        const payload = {
            nombre: nom,
            apellidos: ape,
            funcion: fun,
            email: mail,
            activo: 1
        };

        fetch('/api/usuarios/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        })
        .then(r => r.json())
        .then(async res => {
            alert(`✅ Usuario ${nom} ${ape} guardado correctamente.`);
            document.getElementById('new-user-nombre').value = '';
            document.getElementById('new-user-apellidos').value = '';
            document.getElementById('new-user-email').value = '';
            await this.loadAllData();
            this.renderUsuariosTable();
        })
        .catch(e => alert("Error creando usuario: " + e));
    }

    /* -------------------------------------------------------------
     * 7. REINTERPRETACIONES ESTRATIGRÁFICAS (INMUTABILIDAD)
     * ------------------------------------------------------------- */
    openReinterpretationModal(ueId) {
        const modal = document.getElementById('modal-reint-ue');
        if (!modal) return;

        document.getElementById('reint-ue-origen').value = ueId;
        document.getElementById('reint-ue-destino').value = '';
        document.getElementById('reint-desc').value = '';
        this.populateUserSelect('reint-autor');

        modal.style.display = 'flex';
    }

    saveReinterpretation() {
        const ueOrig = document.getElementById('reint-ue-origen').value;
        const tipo = document.getElementById('reint-tipo').value;
        const ueDest = document.getElementById('reint-ue-destino').value.trim();
        const campRev = document.getElementById('reint-campana').value;
        const autor = document.getElementById('reint-autor').value;
        const desc = document.getElementById('reint-desc').value.trim();

        if (!ueDest || !desc) {
            alert("Introduce la UE resultante y el fundamento arqueológico de la reinterpretación.");
            return;
        }

        const payload = {
            ue_origen_id: ueOrig,
            campana_origen_id: "CAMP_2024",
            campana_revision_id: campRev,
            tipo_reinterpretacion: tipo,
            ue_destino_id: ueDest,
            descripcion_revision: desc,
            autor_revision_id: autor,
            es_vigente_global: 1
        };

        fetch('/api/ue-reinterpretaciones/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        })
        .then(r => r.json())
        .then(async res => {
            alert(`✅ Reinterpretación registrada con éxito. UE #${ueOrig} queda congelada y vinculada a UE #${ueDest}.`);
            document.getElementById('modal-reint-ue').style.display = 'none';
            await this.loadAllData();
            if (this.app?.stratigraphyController) {
                await this.app.stratigraphyController.loadArchaeologyData();
            }
        })
        .catch(e => alert("Error guardando reinterpretación: " + e));
    }

    /* -------------------------------------------------------------
     * 8. CONVERSIÓN DE ÁREA LIDAR A UNIDAD ESTRATIGRÁFICA (UE)
     * ------------------------------------------------------------- */
    async convertAreaToUE(areaId) {
        if (!confirm(`¿Convertir formalmente el área #${areaId} en una Unidad Estratigráfica (UE)?`)) return;

        try {
            const res = await fetch('/api/lidar/convert-to-ue', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ area_id: areaId })
            });
            const d = await res.json();
            if (d.success) {
                alert(`✅ ${d.message}`);
                // Refresh stratigraphy and open new UE sheet
                if (this.app?.stratigraphyController) {
                    await this.app.stratigraphyController.loadArchaeologyData();
                    this.app.stratigraphyController.openFichaUnidad(d.ue_id);
                }
            } else {
                alert("Error: " + d.error);
            }
        } catch (e) {
            alert("Fallo al convertir área a UE: " + e);
        }
    }

    /* -------------------------------------------------------------
     * 9. IMPORTACIÓN VECTORIAL LIDAR (.GPKG / .SHP / .GEOJSON)
     * ------------------------------------------------------------- */
    openImportLidarModal() {
        const modal = document.getElementById('modal-import-lidar');
        if (!modal) return;
        modal.style.display = 'flex';
    }

    async executeLidarImport() {
        const campana = document.getElementById('lidar-import-campana')?.value || 'CAMP_2025';
        const fileInput = document.getElementById('lidar-file-input');
        const rawJson = document.getElementById('lidar-geojson-input')?.value.trim();

        let dataToImport = null;
        if (rawJson) {
            try {
                dataToImport = JSON.parse(rawJson);
            } catch (e) {
                alert("El JSON pegado no es válido: " + e);
                return;
            }
        } else if (fileInput && fileInput.files && fileInput.files[0]) {
            const file = fileInput.files[0];
            const text = await file.text();
            try {
                dataToImport = JSON.parse(text);
            } catch (e) {
                alert("El archivo no contiene un JSON/GeoJSON legible: " + e);
                return;
            }
        } else {
            alert("Selecciona un archivo o pega el GeoJSON de las anomalías vectoriales.");
            return;
        }

        try {
            const res = await fetch('/api/lidar/import-vector', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    format: 'geojson',
                    data: dataToImport,
                    campana_id: campana
                })
            });
            const d = await res.json();
            if (d.success) {
                alert(`✅ Importadas ${d.count} anomalías LiDAR como áreas arqueológicas.`);
                document.getElementById('modal-import-lidar').style.display = 'none';
                if (this.app?.dataLoader) {
                    await this.app.dataLoader.loadLayers();
                    this.app.mapController.updateLayersListUI(this.app.dataLoader.layers);
                }
            } else {
                alert("Error al importar: " + d.error);
            }
        } catch (e) {
            alert("Error en la importación LiDAR: " + e);
        }
    }

    /* -------------------------------------------------------------
     * 10. SOMBREADO ANALÍTICO LIDAR 3D (HILLSHADE / DTM CANVAS)
     * ------------------------------------------------------------- */
    initHillshadeHUD() {
        const zSlider = document.getElementById('hillshade-z-slider');
        const zVal = document.getElementById('hillshade-z-val');
        if (zSlider) {
            zSlider.addEventListener('input', (e) => {
                const v = parseFloat(e.target.value);
                this.hillshadeParams.zFactor = v;
                if (zVal) zVal.textContent = `${v.toFixed(1)}x`;
                this.renderHillshadeCanvas();
            });
        }

        const zenSlider = document.getElementById('hillshade-zenith-slider');
        const zenVal = document.getElementById('hillshade-zenith-val');
        if (zenSlider) {
            zenSlider.addEventListener('input', (e) => {
                const v = parseInt(e.target.value);
                this.hillshadeParams.zenith = v;
                if (zenVal) zenVal.textContent = `${v}°`;
                this.renderHillshadeCanvas();
            });
        }

        const dial = document.getElementById('compass-azimuth-dial');
        const pointer = document.getElementById('compass-pointer');
        const azVal = document.getElementById('hillshade-azimuth-val');
        if (dial) {
            const updateAzimuthFromEvent = (e) => {
                const rect = dial.getBoundingClientRect();
                const cx = rect.left + rect.width / 2;
                const cy = rect.top + rect.height / 2;
                const dx = e.clientX - cx;
                const dy = e.clientY - cy;
                let angle = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
                if (angle < 0) angle += 360;
                angle = Math.round(angle);
                this.hillshadeParams.azimuth = angle;

                if (pointer) pointer.style.transform = `rotate(${angle}deg)`;
                const cardinals = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
                const card = cardinals[Math.round(angle / 45) % 8];
                if (azVal) azVal.textContent = `${angle}° (${card})`;
                this.renderHillshadeCanvas();
            };

            let isDialDragging = false;
            dial.addEventListener('mousedown', (e) => {
                isDialDragging = true;
                updateAzimuthFromEvent(e);
            });
            window.addEventListener('mousemove', (e) => {
                if (isDialDragging) updateAzimuthFromEvent(e);
            });
            window.addEventListener('mouseup', () => {
                isDialDragging = false;
            });
        }

        const btnCloseHud = document.getElementById('btn-close-hillshade-hud');
        if (btnCloseHud) {
            btnCloseHud.addEventListener('click', () => {
                const mapCtrl = this.app?.mapController || window.mapCtrl;
                if (mapCtrl) mapCtrl.switchBaseMap('pnoa');
            });
        }
    }

    setExaggeration(v) {
        this.hillshadeParams.zFactor = parseFloat(v);
        const zVal = document.getElementById('hillshade-z-val');
        if (zVal) zVal.textContent = `${this.hillshadeParams.zFactor.toFixed(1)}x`;
        this.renderHillshadeCanvas();
    }

    setSolarAzimuth(angle) {
        this.hillshadeParams.azimuth = parseInt(angle);
        const pointer = document.getElementById('compass-pointer');
        if (pointer) pointer.style.transform = `rotate(${this.hillshadeParams.azimuth}deg)`;
        const azVal = document.getElementById('hillshade-azimuth-val');
        if (azVal) azVal.textContent = `${this.hillshadeParams.azimuth}°`;
        this.renderHillshadeCanvas();
    }

    async enableHillshadeRelief() {
        const hud = document.getElementById('hillshade-3d-hud');
        if (hud) hud.style.display = 'block';

        if (!this.dtmData) {
            try {
                const res = await fetch('/api/lidar/dtm-grid?size=90');
                if (res.ok) {
                    this.dtmData = await res.json();
                }
            } catch (e) {
                console.error("Fallo obteniendo DTM grid:", e);
            }
        }

        this.renderHillshadeCanvas();
    }

    disableHillshadeRelief() {
        const hud = document.getElementById('hillshade-3d-hud');
        if (hud) hud.style.display = 'none';

        const mapCtrl = this.app?.mapController || window.mapCtrl;
        if (mapCtrl && mapCtrl.map && this.hillshadeOverlay) {
            mapCtrl.map.removeLayer(this.hillshadeOverlay);
            this.hillshadeOverlay = null;
        }
    }

    renderHillshadeCanvas() {
        if (!this.dtmData || !this.dtmData.elevation_matrix) return;
        const mapCtrl = this.app?.mapController || window.mapCtrl;
        if (!mapCtrl || !mapCtrl.map) return;

        const grid = this.dtmData.elevation_matrix;
        const rows = grid.length;
        const cols = grid[0].length;

        const canvas = document.createElement('canvas');
        canvas.width = cols;
        canvas.height = rows;
        const ctx = canvas.getContext('2d');
        const imgData = ctx.createImageData(cols, rows);
        const data = imgData.data;

        // Hillshade lighting math
        const rad = Math.PI / 180;
        const zenRad = (90 - this.hillshadeParams.zenith) * rad; // zenith angle from vertical
        const azRad = (360 - this.hillshadeParams.azimuth + 90) * rad; // azimuth angle clockwise from North
        const zf = this.hillshadeParams.zFactor;

        const cosZen = Math.cos(zenRad);
        const sinZen = Math.sin(zenRad);

        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const idx = (r * cols + c) * 4;

                // Central differences
                const cPrev = Math.max(0, c - 1);
                const cNext = Math.min(cols - 1, c + 1);
                const rPrev = Math.max(0, r - 1);
                const rNext = Math.min(rows - 1, r + 1);

                const dzdx = ((grid[r][cNext] - grid[r][cPrev]) / (2 * 10)) * zf;
                const dzdy = ((grid[rNext][c] - grid[rPrev][c]) / (2 * 10)) * zf;

                const slope = Math.atan(Math.sqrt(dzdx * dzdx + dzdy * dzdy));
                let aspect = Math.atan2(dzdy, -dzdx);
                if (aspect < 0) aspect += 2 * Math.PI;

                let shade = cosZen * Math.cos(slope) + sinZen * Math.sin(slope) * Math.cos(azRad - aspect);
                shade = Math.max(0, Math.min(1, shade));

                const val = Math.round(shade * 255);
                // Terracotta/copper tone tint for warm archaeological microrelief
                data[idx]     = Math.min(255, Math.round(val * 1.05)); // R
                data[idx + 1] = Math.min(255, Math.round(val * 0.95)); // G
                data[idx + 2] = Math.min(255, Math.round(val * 0.85)); // B
                data[idx + 3] = 235; // Alpha
            }
        }

        ctx.putImageData(imgData, 0, 0);
        const dataUrl = canvas.toDataURL();

        const bounds = this.dtmData.bounds; // [[lat_min, lon_min], [lat_max, lon_max]]

        if (this.hillshadeOverlay) {
            this.hillshadeOverlay.setUrl(dataUrl);
            this.hillshadeOverlay.setBounds(bounds);
        } else {
            this.hillshadeOverlay = L.imageOverlay(dataUrl, bounds, {
                opacity: 0.95,
                interactive: false
            }).addTo(mapCtrl.map);
            this.hillshadeOverlay.bringToBack();
        }
    }

    /* -------------------------------------------------------------
     * 11. GRAPH RAG & SPARQL CONSOLE
     * ------------------------------------------------------------- */
    openGraphRagModal() {
        const modal = document.getElementById('modal-graph-rag');
        if (!modal) return;
        this.fetchGraphSummary();
        modal.style.display = 'flex';
    }

    async fetchGraphSummary() {
        const container = document.getElementById('graph-summary-container');
        if (!container) return;

        try {
            const res = await fetch('/api/graph/summary');
            if (res.ok) {
                const d = await res.json();
                const total = d.total_triples || 333;
                const cb = d.classes_breakdown || {};

                container.innerHTML = `
                    <div class="stat-box" style="padding: 6px 12px; background: rgba(168,85,247,0.15); border: 1px solid #a855f7;">
                        <div class="stat-title" style="color: #c084fc;">Total Tripletas RDF</div>
                        <div class="stat-value" style="font-size: 16px; color: #fff;">${total}</div>
                    </div>
                    <div class="stat-box" style="padding: 6px 10px;">
                        <div class="stat-title">Campañas</div>
                        <div class="stat-value">${cb.Campana || 3}</div>
                    </div>
                    <div class="stat-box" style="padding: 6px 10px;">
                        <div class="stat-title">Unidades Estratigráficas</div>
                        <div class="stat-value">${cb.UnidadEstratigrafica || 11}</div>
                    </div>
                    <div class="stat-box" style="padding: 6px 10px;">
                        <div class="stat-title">Estructuras Negativas</div>
                        <div class="stat-value" style="color: #38bdf8;">${cb.EstructuraNegativa || 3}</div>
                    </div>
                    <div class="stat-box" style="padding: 6px 10px;">
                        <div class="stat-title">Niveles Combustión</div>
                        <div class="stat-value" style="color: #f97316;">${cb.NivelCombustion || 1}</div>
                    </div>
                    <div class="stat-box" style="padding: 6px 10px;">
                        <div class="stat-title">Bolsas & Hallazgos</div>
                        <div class="stat-value">${(cb.Bolsa || 7) + (cb.Hallazgo || 6)}</div>
                    </div>
                `;
            }
        } catch (e) {
            console.warn("Fallo obteniendo resumen de grafo:", e);
        }
    }

    loadSparqlPreset(presetKey) {
        const input = document.getElementById('sparql-query-input');
        if (!input) return;

        if (presetKey === 'negativas_combustion') {
            input.value = `PREFIX tej: <http://arqueologia.tejadalaVieja.es/ontologia#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>

SELECT ?ue ?label ?tipo ?campana_nombre ?es_combustion WHERE {
    ?ue a tej:EstructuraNegativa .
    ?ue rdfs:label ?label .
    ?ue tej:perteneceA ?camp .
    ?camp rdfs:label ?campana_nombre .
    OPTIONAL { ?ue tej:tipoEstructura ?tipo }
    BIND(EXISTS { ?ue a tej:NivelCombustion } AS ?es_combustion)
} ORDER BY ?campana_nombre ?label`;
        } else if (presetKey === 'reint_lumping') {
            input.value = `PREFIX tej: <http://arqueologia.tejadalaVieja.es/ontologia#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>

SELECT ?orig_label ?dest_label ?tipo WHERE {
    { ?orig tej:fusionadaCon ?dest . BIND("Fusión (Lumping)" AS ?tipo) }
    UNION
    { ?dest tej:subdivididaDe ?orig . BIND("División (Splitting)" AS ?tipo) }
    ?orig rdfs:label ?orig_label .
    ?dest rdfs:label ?dest_label .
}`;
        } else if (presetKey === 'trazabilidad') {
            input.value = `PREFIX tej: <http://arqueologia.tejadalaVieja.es/ontologia#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>

SELECT ?usr_label ?ent_label ?accion ?fecha WHERE {
    ?act a ?any .
    ?act tej:accionTipo ?accion .
    ?act tej:accionSobre ?ent .
    ?act tej:responsable ?usr .
    ?act tej:fecha ?fecha .
    ?usr rdfs:label ?usr_label .
    ?ent rdfs:label ?ent_label .
} ORDER BY DESC(?fecha)`;
        } else if (presetKey === 'all_ues') {
            input.value = `PREFIX tej: <http://arqueologia.tejadalaVieja.es/ontologia#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>

SELECT ?ue ?label ?campana_nombre WHERE {
    ?ue a tej:UnidadEstratigrafica .
    ?ue rdfs:label ?label .
    ?ue tej:perteneceA ?c .
    ?c rdfs:label ?campana_nombre .
} LIMIT 25`;
        }
    }

    async executeSparqlQuery() {
        const query = document.getElementById('sparql-query-input')?.value;
        const statusEl = document.getElementById('sparql-status-msg');
        const resultsEl = document.getElementById('sparql-results-container');
        if (!query || !resultsEl) return;

        if (statusEl) statusEl.textContent = 'Ejecutando SPARQL...';

        try {
            const res = await fetch('/api/graph/sparql', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query: query })
            });
            const d = await res.json();
            if (d.success && d.results) {
                if (statusEl) statusEl.textContent = `✓ ${d.count} resultados en ${d.query_time_ms}ms`;
                if (d.results.length === 0) {
                    resultsEl.innerHTML = '<div style="color: var(--text-muted); padding: 10px; font-size: 11px;">0 resultados para esta consulta SPARQL.</div>';
                    return;
                }

                const cols = Object.keys(d.results[0]);
                let thHtml = cols.map(c => `<th style="padding: 6px 10px; text-align: left; color: #c084fc; border-bottom: 1px solid rgba(255,255,255,0.1);">${c}</th>`).join('');
                let trHtml = d.results.map(row => {
                    const tds = cols.map(c => `<td style="padding: 5px 10px; border-bottom: 1px solid rgba(255,255,255,0.04); font-family: 'JetBrains Mono', monospace; font-size: 10.5px;">${row[c] != null ? row[c] : ''}</td>`).join('');
                    return `<tr>${tds}</tr>`;
                }).join('');

                resultsEl.innerHTML = `
                    <table style="width: 100%; border-collapse: collapse;">
                        <thead><tr>${thHtml}</tr></thead>
                        <tbody>${trHtml}</tbody>
                    </table>
                `;
            } else {
                if (statusEl) statusEl.textContent = '❌ Error SPARQL';
                resultsEl.innerHTML = `<div style="color: #f87171; padding: 10px; font-size: 11px;">${d.error || 'Fallo desconocido'}</div>`;
            }
        } catch (e) {
            if (statusEl) statusEl.textContent = '❌ Error';
            resultsEl.innerHTML = `<div style="color: #f87171; padding: 10px; font-size: 11px;">${e}</div>`;
        }
    }
}

window.CampaignController = CampaignController;
