/**
 * data-loader.js - Dynamic & Decoupled Data Loader with Textual Corpus Indexing
 */

class DataLoader {
    constructor() {
        this.points = [];
        this.measurements = [];
        this.layers = [];
        this.gallery = [];
        this.elementsMeta = {};
        this.vaultNotes = [];
        this.textualMaterials = [];
    }

    async init() {
        await Promise.all([
            this.loadElementsMeta(),
            this.loadPoints(),
            this.loadLayers(),
            this.loadGallery(),
            this.loadVaultNotes(),
            this.loadTextualMaterials()
        ]);
        return this;
    }

    async loadPoints() {
        // 1. Try SQLite Data Lake endpoint
        try {
            const res = await fetch('/api/muestras-quimicas');
            if (res.ok) {
                const data = await res.json();
                if (data.muestras_quimicas && Array.isArray(data.muestras_quimicas) && data.muestras_quimicas.length > 0) {
                    console.log(`Cargadas ${data.muestras_quimicas.length} muestras químicas desde SQLite Data Lake`);
                    this.setPoints(data.muestras_quimicas);
                    return this.points;
                }
            }
        } catch (e) {
            console.warn('Fallo al obtener muestras desde /api/muestras-quimicas, probando JSON', e);
        }

        // 2. Fallback to points.json
        try {
            const res = await fetch('./data/points.json');
            if (res.ok) {
                const data = await res.json();
                this.setPoints(data);
                return this.points;
            }
        } catch (e) {
            console.warn('Fetch points from ./data/points.json failed, checking fallback', e);
        }

        if (window.DEFAULT_POINTS && Array.isArray(window.DEFAULT_POINTS)) {
            this.setPoints(window.DEFAULT_POINTS);
            return this.points;
        }

        console.error('No points data could be loaded');
        this.points = [];
        return this.points;
    }

    setPoints(data) {
        if (!Array.isArray(data)) {
            throw new Error('Points data must be an array of objects');
        }
        this.points = data;
        this.discoverMeasurements();
    }

    discoverMeasurements() {
        if (!this.points || this.points.length === 0) {
            this.measurements = [];
            return;
        }

        const excluded = new Set(['id', 'lat', 'lon', 'latitude', 'longitude', 'x', 'y', 'z', 'name', 'code', 'sample', 'tag', 'sector']);
        const detected = new Set();

        this.points.forEach(pt => {
            Object.keys(pt).forEach(k => {
                if (!excluded.has(k.toLowerCase()) && typeof pt[k] === 'number' && !isNaN(pt[k])) {
                    detected.add(k);
                }
            });
        });

        this.measurements = Array.from(detected);
        console.log(`Discovered ${this.measurements.length} generic measurements:`, this.measurements);
    }

    getMeasurements() {
        return this.measurements;
    }

    getElementMetadata(key) {
        if (this.elementsMeta[key]) {
            return this.elementsMeta[key];
        }
        return {
            name: key,
            symbol: key,
            unit: 'ppm',
            category: 'Medida Personalizada',
            desc: `Concentración o valor del indicador ${key}.`
        };
    }

    getStats(key, minThreshold = null, maxThreshold = null, subset = null) {
        const source = subset || this.points;
        if (!source || source.length === 0 || !key) {
            return { count: 0, min: 0, max: 0, mean: 0, median: 0, p85: 0, std: 0, activeCount: 0 };
        }

        const allVals = source
            .map(p => p[key])
            .filter(v => typeof v === 'number' && !isNaN(v))
            .sort((a, b) => a - b);

        if (allVals.length === 0) {
            return { count: 0, min: 0, max: 0, mean: 0, median: 0, p85: 0, std: 0, activeCount: 0 };
        }

        const min = allVals[0];
        const max = allVals[allVals.length - 1];
        const count = allVals.length;

        const effectiveMin = (minThreshold !== null && minThreshold !== undefined) ? minThreshold : min;
        const effectiveMax = (maxThreshold !== null && maxThreshold !== undefined) ? maxThreshold : max;

        const activeVals = allVals.filter(v => v >= effectiveMin && v <= effectiveMax);

        if (activeVals.length === 0) {
            return { count, min, max, mean: 0, median: 0, p85: 0, std: 0, activeCount: 0 };
        }

        const sum = activeVals.reduce((a, b) => a + b, 0);
        const mean = sum / activeVals.length;
        const median = activeVals[Math.floor(activeVals.length / 2)];
        const p85 = activeVals[Math.floor(activeVals.length * 0.85)];

        const variance = activeVals.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / activeVals.length;
        const std = Math.sqrt(variance);

        return {
            count,
            activeCount: activeVals.length,
            min,
            max,
            mean,
            median,
            p85,
            std
        };
    }

    async loadLayers() {
        // 1. Try SQLite: load structural areas, PRISMA anomalies and geophysics from SQLite
        try {
            const [resAreas, resPrisma, resGeofisica] = await Promise.all([
                fetch('/api/areas-estructurales'),
                fetch('/api/anomalias-satelite'),
                fetch('/api/capas-geofisica')
            ]);
            if (resAreas.ok) {
                const dataAreas = await resAreas.json();
                const areas = (dataAreas.areas_estructurales || []).map(a => ({
                    id: a.id,
                    group: "structures",
                    type: a.categoria || "estructura",
                    title: a.nombre,
                    desc: a.descripcion,
                    coords: a.polygon_coords,
                    style: {
                        color: a.color || "#cbd5e1",
                        weight: 2.5,
                        dashArray: a.dash_array,
                        fillColor: a.fill_color || "#64748b",
                        fillOpacity: a.fill_opacity || 0.2
                    }
                }));

                let prismas = [];
                if (resPrisma.ok) {
                    const dataPrisma = await resPrisma.json();
                    prismas = (dataPrisma.anomalias_satelite || []).map(p => ({
                        id: p.id,
                        group: "prisma",
                        type: p.tipo || "prisma_fe",
                        title: p.nombre,
                        desc: p.descripcion,
                        coords: p.polygon_coords,
                        style: {
                            color: p.color || "#06b6d4",
                            weight: 2,
                            dashArray: p.dash_array || "4, 4",
                            fillColor: p.fill_color || "#06b6d4",
                            fillOpacity: p.fill_opacity || 0.3
                        }
                    }));
                }

                let geofisicas = [];
                if (resGeofisica && resGeofisica.ok) {
                    const dataGeof = await resGeofisica.json();
                    geofisicas = (dataGeof.capas_geofisica || []).map(g => {
                        let pts = g.puntos_json;
                        if (typeof pts === 'string') {
                            try { pts = JSON.parse(pts); } catch (e) { pts = []; }
                        }
                        let bounds = g.bounds;
                        if (typeof bounds === 'string') {
                            try { bounds = JSON.parse(bounds); } catch (e) { bounds = []; }
                        }
                        const isGeoradar = (!g.tipo || g.tipo === 'georadar');
                        return {
                            id: isGeoradar ? `geofisica_${g.id}` : `otras_medidas_${g.id}`,
                            layer_id: g.id,
                            group: isGeoradar ? "geofisica" : "otras_medidas",
                            type: g.tipo || (isGeoradar ? "georadar" : "otras_medidas"),
                            title: g.nombre,
                            desc: g.descripcion,
                            unidad_medida: g.unidad_medida || (isGeoradar ? 'ns' : 'Ω·m'),
                            min_val: g.min_val != null ? g.min_val : 0,
                            max_val: g.max_val != null ? g.max_val : 200,
                            points: pts || [],
                            coords: bounds && bounds.length >= 2 ? [
                                [bounds[0][0], bounds[0][1]],
                                [bounds[0][0], bounds[1][1]],
                                [bounds[1][0], bounds[1][1]],
                                [bounds[1][0], bounds[0][1]]
                            ] : [],
                            style: {
                                color: "#f59e0b",
                                weight: 2,
                                dashArray: "3, 3",
                                fillColor: "#d97706",
                                fillOpacity: 0.1
                            }
                        };
                    });
                }

                if (areas.length > 0 || geofisicas.length > 0) {
                    this.layers = [...areas, ...prismas, ...geofisicas];
                    console.log(`Cargadas ${this.layers.length} capas espaciales (estructuras + satélite + geofísica) desde SQLite`);
                    return this.layers;
                }
            }
        } catch (e) {
            console.warn('Fallo cargando capas desde SQLite, usando fallback', e);
        }

        // Fallback to layers.json / DEFAULT_LAYERS (filter out geomorph)
        try {
            const res = await fetch('./data/layers.json');
            if (res.ok) {
                const data = await res.json();
                this.layers = (data.features || []).filter(f => f.group !== 'geomorph');
                return this.layers;
            }
        } catch (e) {
            console.warn('Fetch layers from ./data/layers.json failed', e);
        }
        if (window.DEFAULT_LAYERS && window.DEFAULT_LAYERS.features) {
            this.layers = (window.DEFAULT_LAYERS.features || []).filter(f => f.group !== 'geomorph');
        }
        return this.layers;
    }

    async loadElementsMeta(url = './data/elements_meta.json') {
        try {
            const res = await fetch(url);
            if (res.ok) {
                this.elementsMeta = await res.json();
                return this.elementsMeta;
            }
        } catch (e) {
            console.warn(`Fetch elements_meta from ${url} failed`, e);
        }
        if (window.DEFAULT_ELEMENTS_META) {
            this.elementsMeta = window.DEFAULT_ELEMENTS_META;
        }
        return this.elementsMeta;
    }

    async loadGallery(url = './data/gallery.json') {
        try {
            const res = await fetch(url);
            if (res.ok) {
                const data = await res.json();
                this.gallery = data.items || [];
                return this.gallery;
            }
        } catch (e) {
            console.warn(`Fetch gallery from ${url} failed`, e);
        }
        if (window.DEFAULT_GALLERY && window.DEFAULT_GALLERY.items) {
            this.gallery = window.DEFAULT_GALLERY.items;
        }
        return this.gallery;
    }

    async loadVaultNotes(url = './data/vault_notes.json') {
        try {
            const res = await fetch(url);
            if (res.ok) {
                const data = await res.json();
                this.vaultNotes = data.notes || [];
                return this.vaultNotes;
            }
        } catch (e) {
            console.warn(`Fetch vault notes from ${url} failed`, e);
        }
        if (window.DEFAULT_VAULT_NOTES && window.DEFAULT_VAULT_NOTES.notes) {
            this.vaultNotes = window.DEFAULT_VAULT_NOTES.notes;
        }
        return this.vaultNotes;
    }

    async loadTextualMaterials(url = './data/textual_materials.json') {
        try {
            const isHttp = typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http');
            const fetchUrl = isHttp ? `/api/textual-materials?_t=${Date.now()}` : `${url}?_t=${Date.now()}`;
            const res = await fetch(fetchUrl);
            if (res.ok) {
                const data = await res.json();
                this.textualMaterials = data.corpus || (Array.isArray(data) ? data : []);
                return this.textualMaterials;
            }
        } catch (e) {
            console.warn(`Fetch textual materials failed, attempting fallback`, e);
        }
        if (window.DEFAULT_TEXTUAL_CORPUS && window.DEFAULT_TEXTUAL_CORPUS.corpus) {
            this.textualMaterials = window.DEFAULT_TEXTUAL_CORPUS.corpus;
        }
        return this.textualMaterials;
    }

    getAllTextualMaterials() {
        return this.textualMaterials;
    }

    async addTextualMaterial(docPayload) {
        // 1. Try server persistence via POST /api/textual-materials/add
        if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
            try {
                const res = await fetch('/api/textual-materials/add', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(docPayload)
                });
                if (res.ok) {
                    const result = await res.json();
                    if (result.success) {
                        // Reload or add to in-memory corpus
                        await this.loadTextualMaterials();
                        return result;
                    }
                }
            } catch (err) {
                console.warn('Error connecting to /api/textual-materials/add, using local fallback:', err);
            }
        }

        // 2. Local fallback if offline or standalone file://
        const newDoc = {
            id: `DOC_${Date.now()}_LOCAL`,
            title: docPayload.title || "Documento Local",
            category: docPayload.category || "archaeology",
            campaign: docPayload.campaign || new Date().getFullYear(),
            corte: docPayload.corte || "",
            stratigraphy: docPayload.stratigraphy || "",
            sector: docPayload.sector || "Oppidum General",
            tags: docPayload.tags || ["#local"],
            analitica_asociada: docPayload.analitica_asociada || "",
            content: docPayload.content || "",
            citas_clave: docPayload.citas_clave || [docPayload.title || "Nota local"],
            created_at: new Date().toISOString()
        };

        this.textualMaterials.unshift(newDoc);
        return {
            success: true,
            document: newDoc,
            total_documents: this.textualMaterials.length,
            is_local: true
        };
    }

    async deleteTextualMaterial(docId) {
        if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
            try {
                const res = await fetch('/api/textual-materials/delete', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id: docId })
                });
                if (res.ok) {
                    await this.loadTextualMaterials();
                    return true;
                }
            } catch (e) {
                console.warn('Error deleting from server:', e);
            }
        }

        this.textualMaterials = this.textualMaterials.filter(d => d.id !== docId);
        return true;
    }

    async queryRAG(queryText, topK = 4, category = null) {
        if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
            try {
                const res = await fetch('/api/rag/query', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ query: queryText, top_k: topK, category: category })
                });
                if (res.ok) {
                    const data = await res.json();
                    return data.results || [];
                }
            } catch (e) {
                console.warn('Error querying server RAG, using fallback:', e);
            }
        }

        // Client-side fallback if offline
        const ragIndex = (window.DEFAULT_RAG_INDEX && window.DEFAULT_RAG_INDEX.chunks) ? window.DEFAULT_RAG_INDEX.chunks : [];
        if (!ragIndex.length) return [];

        const terms = queryText.toLowerCase().replace(/[^a-z0-9áéíóúüñ_]/g, ' ').split(/\s+/).filter(w => w.length > 2);
        const scored = [];

        ragIndex.forEach(chunk => {
            if (category && category !== 'all' && chunk.category !== category) return;
            let score = 0;
            const fullText = (chunk.text + ' ' + chunk.doc_title + ' ' + (chunk.stratigraphy || '') + ' ' + (chunk.corte || '')).toLowerCase();
            terms.forEach(term => {
                if (fullText.includes(term)) {
                    score += 1.0;
                    if (chunk.doc_title && chunk.doc_title.toLowerCase().includes(term)) score += 2.0;
                    if ((chunk.stratigraphy || '').toLowerCase().includes(term)) score += 2.5;
                }
            });
            if (score > 0) {
                scored.push(Object.assign({}, chunk, { score: score, confidence_pct: '90%' }));
            }
        });

        scored.sort((a, b) => b.score - a.score);
        return scored.slice(0, topK);
    }

    async getRAGStatus() {
        if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
            try {
                const res = await fetch(`/api/rag/status?_t=${Date.now()}`);
                if (res.ok) return await res.json();
            } catch (e) {
                console.warn('Error getting RAG status:', e);
            }
        }
        return {
            status: 'offline_ready',
            total_documents: this.textualMaterials.length,
            total_chunks: (window.DEFAULT_RAG_INDEX && window.DEFAULT_RAG_INDEX.chunks) ? window.DEFAULT_RAG_INDEX.chunks.length : 0,
            avg_chunk_tokens: 50.0,
            last_updated: new Date().toISOString(),
            unresolved_errors: 0
        };
    }

    async rebuildRAG() {
        if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
            try {
                const res = await fetch('/api/rag/rebuild', { method: 'POST' });
                if (res.ok) return await res.json();
            } catch (e) {
                console.warn('Error rebuilding RAG:', e);
            }
        }
        return { success: false, error: 'Servidor no disponible' };
    }

    async getIngestionErrors() {
        if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
            try {
                const res = await fetch(`/api/ingestion-errors?_t=${Date.now()}`);
                if (res.ok) {
                    const data = await res.json();
                    return data.errors || [];
                }
            } catch (e) {
                console.warn('Error fetching ingestion errors:', e);
            }
        }
        return [];
    }

    async retryIngestionError(errorId) {
        if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
            try {
                const res = await fetch('/api/ingestion-errors/retry', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ error_id: errorId })
                });
                const data = await res.json();
                if (res.ok && data.success) {
                    await this.loadTextualMaterials();
                }
                return data;
            } catch (e) {
                return { success: false, error: e.message };
            }
        }
        return { success: false, error: 'Servidor no disponible' };
    }

    async clearIngestionError(errorId) {
        if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
            try {
                const res = await fetch('/api/ingestion-errors/clear', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ error_id: errorId })
                });
                return await res.json();
            } catch (e) {
                console.warn('Error clearing error:', e);
            }
        }
        return { success: false };
    }

    parseCSV(text) {
        const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
        if (lines.length < 2) throw new Error('El archivo CSV debe tener encabezados y al menos una fila de datos');

        const separator = lines[0].includes(';') ? ';' : ',';
        const headers = lines[0].split(separator).map(h => h.trim().replace(/^["']|["']$/g, ''));

        const latIdx = headers.findIndex(h => ['lat', 'latitude', 'latitud', 'y'].includes(h.toLowerCase()));
        const lonIdx = headers.findIndex(h => ['lon', 'long', 'longitude', 'longitud', 'x'].includes(h.toLowerCase()));

        if (latIdx === -1 || lonIdx === -1) {
            throw new Error(`No se encontraron columnas de coordenadas ('lat' y 'lon') en los encabezados: ${headers.join(', ')}`);
        }

        const idIdx = headers.findIndex(h => ['id', 'codigo', 'code', 'sample', 'muestra'].includes(h.toLowerCase()));

        const points = [];
        for (let i = 1; i < lines.length; i++) {
            const row = lines[i].split(separator).map(c => c.trim().replace(/^["']|["']$/g, ''));
            if (row.length < headers.length) continue;

            const lat = parseFloat(row[latIdx]);
            const lon = parseFloat(row[lonIdx]);
            if (isNaN(lat) || isNaN(lon)) continue;

            const pt = {
                id: idIdx !== -1 && row[idIdx] ? (isNaN(Number(row[idIdx])) ? row[idIdx] : Number(row[idIdx])) : (2100000 + i),
                lat: lat,
                lon: lon
            };

            headers.forEach((h, col) => {
                if (col !== latIdx && col !== lonIdx && col !== idIdx) {
                    const val = parseFloat(row[col]);
                    if (!isNaN(val)) {
                        pt[h] = val;
                    }
                }
            });

            points.push(pt);
        }

        return points;
    }
}

window.DataLoader = DataLoader;
