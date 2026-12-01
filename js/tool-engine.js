/**
 * tool-engine.js - Agentic Tool Calling Engine for Archaeological Data & UI Inspection
 * 
 * Provides executable tools for the Ollama assistant:
 * - Querying, inspecting and applying filters on the live ICP-OES dataset
 * - Knowing the exact result and state of applied filters
 * - Inspecting visible points and structures (with point-in-polygon tests)
 * - Accessing all textual archaeological materials, excavation diaries and PRISMA reports
 * - Performing spatial buffer and proximity calculations
 */

class ToolEngine {
    constructor(dataLoader, options = {}) {
        this.dataLoader = dataLoader;
        this.options = options;

        // Current Filter State
        this.activeElement = options.defaultElement || 'Pb';
        this.thresholdMin = 0;
        this.thresholdMax = null;
        this.activeSector = null;
        this.activeLayerIds = new Set(['WALL_01', 'METALLURGY_ZONE', 'DOMESTIC_ZONE']);
        this.selectedPoint = null;
        this.selectedPoints = [];

        // Tool execution history
        this.executionLog = [];

        // Callbacks for UI sync
        this.onFilterStateChanged = null;
        this.onToolExecuted = null;
    }

    setFilterStateChangeCallback(cb) {
        this.onFilterStateChanged = cb;
    }

    setToolExecutedCallback(cb) {
        this.onToolExecuted = cb;
    }

    /**
     * Point-in-polygon ray-casting test
     * polygon is an array of [lat, lon]
     */
    isPointInPolygon(lat, lon, polygon) {
        if (!polygon || polygon.length < 3) return false;
        let inside = false;
        for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
            const xi = polygon[i][0], yi = polygon[i][1];
            const xj = polygon[j][0], yj = polygon[j][1];
            const intersect = ((yi > lon) !== (yj > lon)) &&
                (lat < (xj - xi) * (lon - yi) / (yj - yi) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    }

    /**
     * Haversine distance in meters
     */
    haversineDistanceMeters(lat1, lon1, lat2, lon2) {
        const R = 6371000;
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLon = (lon2 - lon1) * Math.PI / 180;
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                  Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                  Math.sin(dLon / 2) * Math.sin(dLon / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return R * c;
    }

    /**
     * Finds which structures contain a given point
     */
    getStructuresForPoint(lat, lon) {
        const matched = [];
        (this.dataLoader.layers || []).forEach(layer => {
            if (layer.coords && this.isPointInPolygon(lat, lon, layer.coords)) {
                matched.push({
                    id: layer.id,
                    title: layer.title,
                    type: layer.type
                });
            }
        });
        return matched;
    }

    /**
     * Evaluates which points currently pass all active filters
     */
    getVisiblePoints() {
        if (!this.dataLoader.points) return [];
        const elem = this.activeElement;
        const minVal = this.thresholdMin;
        const maxVal = this.thresholdMax;

        return this.dataLoader.points.filter(pt => {
            const val = pt[elem];
            if (typeof val !== 'number' || isNaN(val)) return false;
            if (minVal !== null && minVal !== undefined && val < minVal) return false;
            if (maxVal !== null && maxVal !== undefined && val > maxVal) return false;

            if (this.activeSector) {
                const layer = (this.dataLoader.layers || []).find(l => l.id === this.activeSector);
                if (layer && layer.coords) {
                    if (!this.isPointInPolygon(pt.lat, pt.lon, layer.coords)) return false;
                }
            }

            return true;
        });
    }

    // ==========================================
    // TOOL DEFINITIONS (Ollama / Function Calling)
    // ==========================================
    getToolDefinitions() {
        return [
            {
                type: "function",
                function: {
                    name: "get_current_filter_state",
                    description: "Obtiene el estado actual de los filtros aplicados en la plataforma cartográfica: elemento geoquímico seleccionado, umbral de concentración mínimo y máximo, capas activas y recuento de muestras que pasan el filtro.",
                    parameters: {
                        type: "object",
                        properties: {},
                        required: []
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "apply_filters",
                    description: "Aplica o modifica filtros en la interfaz: selecciona el elemento activo, define el umbral de concentración mínimo (ppm) o máximo, activa/desactiva capas y opcionalmente enfoca un sector. Devuelve de inmediato el nuevo estado y el resumen estadístico de las muestras resultantes.",
                    parameters: {
                        type: "object",
                        properties: {
                            element: {
                                type: "string",
                                description: "Símbolo del elemento geoquímico (ej: 'Pb', 'Cu', 'Fe', 'P', 'As', 'Zn', 'Ca', 'K')."
                            },
                            min_val: {
                                type: "number",
                                description: "Umbral mínimo de concentración en ppm (las muestras con valor menor se filtran)."
                            },
                            max_val: {
                                type: "number",
                                description: "Umbral máximo opcional de concentración en ppm."
                            },
                            sector_structure_id: {
                                type: "string",
                                description: "ID de estructura o sector para filtrar espacialmente (ej: 'METALLURGY_ZONE', 'DOMESTIC_ZONE', 'WALL_01', 'PRISMA_IOI_01')."
                            },
                            enable_layers: {
                                type: "array",
                                items: { type: "string" },
                                description: "IDs de capas a activar (ej: ['METALLURGY_ZONE', 'PRISMA_IOI_01'])."
                            },
                            fly_to: {
                                type: "boolean",
                                description: "Si es true, la vista cartográfica vuela hacia el centro de las muestras filtradas."
                            }
                        },
                        required: []
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "get_filter_results",
                    description: "Examina los resultados detallados de las muestras visibles tras los filtros actuales (o con criterios ad-hoc). Devuelve recuento exacto, estadísticas (media, mediana, máximo, percentil 85), lista de muestras ordenadas por anomalía con sus coordenadas y estructuras en las que se ubican.",
                    parameters: {
                        type: "object",
                        properties: {
                            limit: {
                                type: "integer",
                                description: "Número máximo de muestras detalladas a devolver (por defecto 10)."
                            },
                            sort_by: {
                                type: "string",
                                description: "Elemento por el que ordenar las muestras (por defecto el elemento activo)."
                            },
                            sort_order: {
                                type: "string",
                                enum: ["desc", "asc"],
                                description: "Orden descendente ('desc', mayores valores primero) o ascendente ('asc')."
                            },
                            structure_id: {
                                type: "string",
                                description: "Filtrar resultados solo a muestras ubicadas dentro de esta estructura arqueológica."
                            }
                        },
                        required: []
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "get_visible_structures",
                    description: "Inspecciona las estructuras arqueológicas y capas cartográficas (Muralla Tartésica, Sector Metalúrgico Corte 3, Barrio Residencial, Anomalía PRISMA, Zonas Prometedoras MDE), indicando su descripción histórica, tipología y cuántas muestras activas caen dentro de sus perímetros.",
                    parameters: {
                        type: "object",
                        properties: {
                            only_active: {
                                type: "boolean",
                                description: "Si es true, solo devuelve las capas actualmente marcadas como visibles."
                            }
                        },
                        required: []
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "query_textual_materials",
                    description: "Consulta la base de datos RAG Vectorial (Retrieval-Augmented Generation con embeddings neuronales nomic-embed-text 768d y similitud coseno) de documentos y textos arqueológicos. Recupera los chunks más afines semánticamente y las citas textuales exactas que dan soporte a la evaluación (diarios de campo, UEs, análisis PRISMA, actas e informes). Debes referenciar el documento y el chunk exacto en tu respuesta.",
                    parameters: {
                        type: "object",
                        properties: {
                            query: {
                                type: "string",
                                description: "Palabras clave o pregunta de búsqueda para el RAG (ej: 'copelacion plata corte 4', 'litargirio UE 304', 'prisma oxidos hierro', 'fosforo residuo organico')."
                            },
                            category: {
                                type: "string",
                                enum: ["all", "excavation", "remote_sensing", "geochemistry", "archaeology", "machine_learning", "project_governance"],
                                description: "Categoría temática opcional a filtrar."
                            },
                            limit: {
                                type: "integer",
                                description: "Número de chunks relevantes a recuperar (por defecto 3)."
                            }
                        },
                        required: ["query"]
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "spatial_buffer_analysis",
                    description: "Calcula un buffer o radio de proximidad espacial (en metros) alrededor de unas coordenadas o estructura arqueológica para identificar qué muestras se encuentran en el entorno y cuáles son sus perfiles geoquímicos.",
                    parameters: {
                        type: "object",
                        properties: {
                            center_lat: {
                                type: "number",
                                description: "Latitud del centro del buffer."
                            },
                            center_lon: {
                                type: "number",
                                description: "Longitud del centro del buffer."
                            },
                            structure_id: {
                                type: "string",
                                description: "ID de estructura alternativa cuyo centroide se usará como referencia (ej: 'METALLURGY_ZONE')."
                            },
                            radius_meters: {
                                type: "number",
                                description: "Radio de búsqueda en metros (por defecto 50)."
                            },
                            elements: {
                                type: "array",
                                items: { type: "string" },
                                description: "Elementos a resumir estadísticamente dentro del buffer (ej: ['Pb', 'Cu', 'Fe', 'P', 'As'])."
                            }
                        },
                        required: ["radius_meters"]
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "get_selected_points_analysis",
                    description: "Obtiene el análisis estadístico multielemental completo (media, mínimo, máximo de Pb, Cu, Zn, Fe, P, etc.), centroide, coordenadas y estructuras arqueológicas de los puntos o muestras seleccionados manualmente en el mapa (mediante clic simple o selección múltiple con Ctrl+Clic).",
                    parameters: {
                        type: "object",
                        properties: {},
                        required: []
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "get_point_details",
                    description: "Obtiene el perfil de laboratorio multielemental completo de una muestra específica a partir de su código numérico (ej: 2101027).",
                    parameters: {
                        type: "object",
                        properties: {
                            point_id: {
                                description: "Identificador numérico o alfanumérico de la muestra (ej: 2101027)."
                            }
                        },
                        required: ["point_id"]
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "reset_filters",
                    description: "Restablece todos los filtros aplicados a los valores por defecto (umbral mínimo en 0, todas las muestras activas, capas habituales).",
                    parameters: {
                        type: "object",
                        properties: {},
                        required: []
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "ingest_textual_material",
                    description: "Descarga e indexa permanentemente en la base de datos un nuevo documento o material arqueológico: soporta URLs web, PDFs completos en línea, subida de archivos o texto plano de diarios de campo. Queda disponible de inmediato para responder a consultas.",
                    parameters: {
                        type: "object",
                        properties: {
                            type: {
                                type: "string",
                                enum: ["url", "text", "file"],
                                description: "Tipo de material: 'url' para descargar e indexar una web o PDF online, 'text' para añadir texto plano directo, o 'file' para archivo."
                            },
                            url: {
                                type: "string",
                                description: "URL de la página web o del archivo PDF a descargar."
                            },
                            title: {
                                type: "string",
                                description: "Título descriptivo del documento."
                            },
                            content: {
                                type: "string",
                                description: "Contenido textual si el tipo es 'text'."
                            },
                            category: {
                                type: "string",
                                enum: ["excavation", "remote_sensing", "geochemistry", "archaeology", "project_governance"],
                                description: "Categoría del documento."
                            },
                            tags: {
                                type: "array",
                                items: { type: "string" },
                                description: "Etiquetas temáticas (ej: ['#diario_campo', '#plata'])."
                            }
                        },
                        required: ["type"]
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "search_scientific_papers",
                    description: "Busca papers y publicaciones científicas y arqueológicas en repositorios abiertos (Crossref, DOI, arXiv) sobre el tema de estudio (metalurgia tartésica, plata, geoquímica, copelación, Tejada la Vieja, faja pirítica, excavaciones, etc.). Devuelve títulos, autores, resúmenes, enlaces DOI/URL y permite descargarlos para ingesta permanente en el RAG.",
                    parameters: {
                        type: "object",
                        properties: {
                            query: {
                                type: "string",
                                description: "Términos de búsqueda científica (ej: 'Tejada la Vieja metalurgia plata', 'Tartessos copelacion', 'galena argentifera faja piritica')."
                            },
                            limit: {
                                type: "integer",
                                description: "Número de papers a recuperar (por defecto 5)."
                            }
                        },
                        required: ["query"]
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "get_screen_selection_context",
                    description: "Obtiene el contexto arqueológico grounded completo de las entidades visibles y seleccionadas actualmente en pantalla: puntos químicos seleccionados, Unidades Estratigráficas (UE), piezas de inventario cerámico/metálico con sus dibujos y cronología, bolsas activas, relaciones de la Matriz de Harris y áreas estructurales (Muralla, Barrio Metalúrgico).",
                    parameters: {
                        type: "object",
                        properties: {},
                        required: []
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "search_bolsas_multicampaign",
                    description: "Busca bolsas de materiales arqueológicos a través de múltiples campañas filtrando por sigla descriptiva (yacimiento_año_ordinal ej: TEJ_2024_008), tipología/material, UE, campaña, y rango cronológico amplio (ej: Siglo V a.C., Siglo VI a.C., Siglo I d.C.). Devuelve trazabilidad completa de acciones y usuarios responsables.",
                    parameters: {
                        type: "object",
                        properties: {
                            sigla: { type: "string", description: "Sigla de la bolsa (ej: 'TEJ_2024_008' o '008')" },
                            tipologia: { type: "string", description: "Tipo de material o contenido (ej: 'cerámica fenicia', 'escoria', 'carbón', 'adobes')" },
                            ue_id: { type: "string", description: "Identificador de la UE contenedora (ej: '102', '104')" },
                            campana_id: { type: "string", description: "ID de la campaña (ej: 'CAMP_2024', 'CAMP_2025')" },
                            cronologia: { type: "string", description: "Rango cronológico o siglo (ej: 'Siglo V a.C.', 'Siglo VI a.C.')" }
                        },
                        required: []
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "generate_docx_report",
                    description: "Genera y produce un informe oficial descargable en formato Word (.docx) con membrete institucional, tablas estructuradas y trazabilidad completa de usuarios para consultas de bolsas, inventario o actividades de diario de campo.",
                    parameters: {
                        type: "object",
                        properties: {
                            tipo: { type: "string", enum: ["bolsas", "diario", "query"], description: "Tipo de informe a generar" },
                            titulo: { type: "string", description: "Título del informe" },
                            campana_id: { type: "string", description: "Campaña a filtrar (opcional)" },
                            fecha_inicio: { type: "string", description: "Fecha inicial YYYY-MM-DD para diario" },
                            fecha_fin: { type: "string", description: "Fecha final YYYY-MM-DD para diario" }
                        },
                        required: ["tipo"]
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "query_graph_sparql_rag",
                    description: "Consulta el Grafo Ontológico Arqueológico de Tejada la Vieja mediante SPARQL o razonamiento semántico para resolver relaciones topológicas (Matriz de Harris, cubrición estratigráfica), taxonómicas (estructuras negativas vs positivas, niveles de combustión) y reinterpretaciones (Lumping y Splitting).",
                    parameters: {
                        type: "object",
                        properties: {
                            query_type: { type: "string", enum: ["reason", "sparql", "summary"], description: "Tipo de consulta al grafo" },
                            concept_query: { type: "string", description: "Pregunta en lenguaje natural para el razonador ontológico" },
                            sparql_query: { type: "string", description: "Consulta SPARQL formal SELECT/WHERE (opcional)" }
                        },
                        required: []
                    }
                }
            }
        ];
    }

    // ==========================================
    // TOOL EXECUTION DISPATCHER
    // ==========================================
    async executeTool(name, args = {}) {
        const getTimeNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
        const startTime = getTimeNow();
        let result;

        try {
            switch (name) {
                case 'get_current_filter_state':
                    result = this.toolGetCurrentFilterState(args);
                    break;
                case 'apply_filters':
                    result = this.toolApplyFilters(args);
                    break;
                case 'get_filter_results':
                    result = this.toolGetFilterResults(args);
                    break;
                case 'get_visible_structures':
                    result = this.toolGetVisibleStructures(args);
                    break;
                case 'query_textual_materials':
                    result = await this.toolQueryTextualMaterials(args);
                    break;
                case 'ingest_textual_material':
                    result = await this.toolIngestTextualMaterial(args);
                    break;
                case 'spatial_buffer_analysis':
                    result = this.toolSpatialBufferAnalysis(args);
                    break;
                case 'get_point_details':
                    result = this.toolGetPointDetails(args);
                    break;
                case 'get_selected_points_analysis':
                    result = this.toolGetSelectedPointsAnalysis(args);
                    break;
                case 'reset_filters':
                    result = this.toolResetFilters(args);
                    break;
                case 'search_scientific_papers':
                    result = await this.toolSearchScientificPapers(args);
                    break;
                case 'get_screen_selection_context':
                    result = this.toolGetScreenSelectionContext(args);
                    break;
                case 'search_bolsas_multicampaign':
                    result = await this.toolSearchBolsasMulticampaign(args);
                    break;
                case 'generate_docx_report':
                    result = await this.toolGenerateDocxReport(args);
                    break;
                case 'query_graph_sparql_rag':
                    result = await this.toolQueryGraphSparqlRag(args);
                    break;
                default:
                    throw new Error(`Herramienta desconocida: '${name}'`);
            }
        } catch (err) {
            result = {
                success: false,
                error: err.message
            };
        }

        const durationMs = Math.round(getTimeNow() - startTime);

        const logEntry = {
            id: `call_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
            timestamp: new Date().toLocaleTimeString(),
            tool: name,
            args: args,
            result: result,
            durationMs: durationMs
        };

        this.executionLog.unshift(logEntry);
        if (this.executionLog.length > 50) this.executionLog.pop();

        if (typeof this.onToolExecuted === 'function') {
            this.onToolExecuted(logEntry);
        }

        return result;
    }

    // ==========================================
    // TOOL IMPLEMENTATIONS
    // ==========================================

    toolGetCurrentFilterState(args = {}) {
        const visiblePts = this.getVisiblePoints();
        const totalPts = (this.dataLoader.points || []).length;
        const stats = this.dataLoader.getStats(this.activeElement, this.thresholdMin, this.thresholdMax, visiblePts);
        const meta = this.dataLoader.getElementMetadata(this.activeElement);

        return {
            success: true,
            active_element: this.activeElement,
            element_name: meta.name || this.activeElement,
            unit: meta.unit || 'ppm',
            threshold_min: this.thresholdMin,
            threshold_max: this.thresholdMax,
            active_sector: this.activeSector,
            active_layer_ids: Array.from(this.activeLayerIds),
            visible_samples_count: visiblePts.length,
            total_samples_count: totalPts,
            percentage_visible: totalPts > 0 ? ((visiblePts.length / totalPts) * 100).toFixed(1) + '%' : '0%',
            stats: {
                mean: Number(stats.mean.toFixed(2)),
                median: Number(stats.median.toFixed(2)),
                max: Number(stats.max.toFixed(2)),
                min: Number(stats.min.toFixed(2)),
                p85: Number(stats.p85.toFixed(2)),
                std: Number(stats.std.toFixed(2))
            }
        };
    }

    toolApplyFilters(args = {}) {
        const changes = {};

        if (args.element && typeof args.element === 'string') {
            const avail = this.dataLoader.getMeasurements();
            const matched = avail.find(m => m.toLowerCase() === args.element.trim().toLowerCase());
            if (matched) {
                this.activeElement = matched;
                changes.element = matched;
            } else if (avail.includes(args.element)) {
                this.activeElement = args.element;
                changes.element = args.element;
            }
        }

        if (args.min_val !== undefined && args.min_val !== null) {
            this.thresholdMin = Number(args.min_val);
            changes.threshold_min = this.thresholdMin;
        }

        if (args.max_val !== undefined) {
            this.thresholdMax = args.max_val !== null ? Number(args.max_val) : null;
            changes.threshold_max = this.thresholdMax;
        }

        if (args.sector_structure_id !== undefined) {
            this.activeSector = args.sector_structure_id || null;
            changes.active_sector = this.activeSector;
        }

        if (Array.isArray(args.enable_layers)) {
            args.enable_layers.forEach(ly => this.activeLayerIds.add(ly));
            changes.enabled_layers = args.enable_layers;
        }

        // Notify UI to update controls, sliders, map and blackboard
        if (typeof this.onFilterStateChanged === 'function') {
            this.onFilterStateChanged({
                element: this.activeElement,
                thresholdMin: this.thresholdMin,
                thresholdMax: this.thresholdMax,
                activeSector: this.activeSector,
                activeLayers: Array.from(this.activeLayerIds),
                flyTo: args.fly_to || false
            });
        }

        // Now compute results immediately after applying filter
        const visiblePts = this.getVisiblePoints();
        const stats = this.dataLoader.getStats(this.activeElement, this.thresholdMin, this.thresholdMax, visiblePts);
        const meta = this.dataLoader.getElementMetadata(this.activeElement);

        // Identify which archaeological structures contain these samples
        const structureCounts = {};
        visiblePts.forEach(pt => {
            const structs = this.getStructuresForPoint(pt.lat, pt.lon);
            structs.forEach(s => {
                structureCounts[s.title] = (structureCounts[s.title] || 0) + 1;
            });
        });

        // Top 5 anomalous samples
        const sorted = [...visiblePts].sort((a, b) => (b[this.activeElement] || 0) - (a[this.activeElement] || 0));
        const topSamples = sorted.slice(0, 5).map(p => ({
            id: p.id,
            [this.activeElement]: p[this.activeElement],
            lat: p.lat,
            lon: p.lon
        }));

        return {
            success: true,
            filter_applied: changes,
            results_summary: {
                element: this.activeElement,
                unit: meta.unit || 'ppm',
                visible_samples_count: visiblePts.length,
                total_samples_count: (this.dataLoader.points || []).length,
                stats: {
                    mean: Number(stats.mean.toFixed(2)),
                    median: Number(stats.median.toFixed(2)),
                    max: Number(stats.max.toFixed(2)),
                    min: Number(stats.min.toFixed(2)),
                    p85: Number(stats.p85.toFixed(2))
                },
                top_anomalous_samples: topSamples,
                distribution_by_structure: structureCounts
            }
        };
    }

    toolGetFilterResults(args = {}) {
        let pts = this.getVisiblePoints();
        const elem = args.sort_by || this.activeElement;
        const sortOrder = args.sort_order || 'desc';
        const limit = args.limit || 10;

        if (args.structure_id) {
            const layer = (this.dataLoader.layers || []).find(l => l.id === args.structure_id);
            if (layer && layer.coords) {
                pts = pts.filter(p => this.isPointInPolygon(p.lat, p.lon, layer.coords));
            }
        }

        const stats = this.dataLoader.getStats(elem, null, null, pts);

        // Sort samples
        pts.sort((a, b) => {
            const valA = a[elem] || 0;
            const valB = b[elem] || 0;
            return sortOrder === 'asc' ? (valA - valB) : (valB - valA);
        });

        const samplesDetail = pts.slice(0, limit).map(p => {
            const structures = this.getStructuresForPoint(p.lat, p.lon).map(s => s.title);
            return {
                id: p.id,
                lat: p.lat,
                lon: p.lon,
                [elem]: p[elem],
                Pb: p.Pb,
                Cu: p.Cu,
                Fe: p.Fe,
                P: p.P,
                As: p.As,
                Zn: p.Zn,
                structures: structures.length > 0 ? structures : ['Área no adscrita a estructura exhumada']
            };
        });

        return {
            success: true,
            total_matching_samples: pts.length,
            element_analyzed: elem,
            limit_returned: samplesDetail.length,
            stats: {
                mean: Number(stats.mean.toFixed(2)),
                median: Number(stats.median.toFixed(2)),
                max: Number(stats.max.toFixed(2)),
                min: Number(stats.min.toFixed(2)),
                p85: Number(stats.p85.toFixed(2)),
                std: Number(stats.std.toFixed(2))
            },
            samples: samplesDetail
        };
    }

    toolGetVisibleStructures(args = {}) {
        const layers = this.dataLoader.layers || [];
        const visiblePts = this.getVisiblePoints();

        const results = layers
            .filter(ly => !args.only_active || this.activeLayerIds.has(ly.id))
            .map(ly => {
                let insideCount = 0;
                const sampleIds = [];

                if (ly.coords) {
                    visiblePts.forEach(pt => {
                        if (this.isPointInPolygon(pt.lat, pt.lon, ly.coords)) {
                            insideCount++;
                            if (sampleIds.length < 8) sampleIds.push(pt.id);
                        }
                    });
                }

                return {
                    id: ly.id,
                    title: ly.title,
                    type: ly.type,
                    group: ly.group,
                    is_active_in_ui: this.activeLayerIds.has(ly.id),
                    desc: ly.desc,
                    active_samples_inside: insideCount,
                    sample_ids_sample: sampleIds
                };
            });

        return {
            success: true,
            total_structures: results.length,
            structures: results
        };
    }

    async toolQueryTextualMaterials(args = {}) {
        const query = (args.query || '').trim();
        const category = args.category || 'all';
        const limit = args.limit || 3;

        // Query Vector RAG Database (nomic-embed-text 768d + Exact Citation Extractor)
        const chunks = await this.dataLoader.queryRAG(query, limit, category);

        if (chunks && chunks.length > 0) {
            return {
                success: true,
                query: query,
                rag_engine: "Dense_Vector_Embeddings_nomic_embed_text",
                embedding_model: chunks[0].embedding_model || "nomic-embed-text (768d)",
                total_chunks_matched: chunks.length,
                matched_chunks: chunks.map(c => ({
                    document_title: c.doc_title,
                    doc_id: c.doc_id,
                    chunk_id: c.chunk_id,
                    chunk_index: c.chunk_index,
                    page: c.page || 1,
                    relevance_score: c.score,
                    cosine_similarity: c.cosine_similarity !== undefined ? c.cosine_similarity : null,
                    confidence: c.confidence_pct,
                    exact_citation: c.exact_citation,
                    corte: c.corte || undefined,
                    stratigraphy: c.stratigraphy || undefined,
                    analitica_asociada: c.analitica_asociada || undefined,
                    context_snippet: c.text
                }))
            };
        }

        // Fallback: If no direct RAG chunks found, check if whole corpus has any match
        let corpus = this.dataLoader.textualMaterials || [];
        if (corpus.length > 0) {
            const first = corpus[0];
            return {
                success: true,
                query: query,
                total_chunks_matched: 0,
                note: "No se encontraron chunks con alta similitud para la consulta específica; se referencia el contexto general del yacimiento.",
                matched_chunks: [{
                    document_title: first.title,
                    doc_id: first.id,
                    chunk_id: `CHK_${first.id}_0`,
                    chunk_index: 0,
                    page: 1,
                    relevance_score: 1.0,
                    confidence: "50%",
                    exact_citation: (first.citas_clave && first.citas_clave[0]) ? first.citas_clave[0] : (first.content ? first.content.slice(0, 150) : ""),
                    context_snippet: (first.content || "").slice(0, 350)
                }]
            };
        }

        return {
            success: false,
            query: query,
            error: "La base de datos documental no contiene textos cargados actualmente."
        };
    }

    toolSpatialBufferAnalysis(args = {}) {
        const radius = Number(args.radius_meters) || 50;
        let cLat = args.center_lat;
        let cLon = args.center_lon;

        if ((cLat === undefined || cLon === undefined) && args.structure_id) {
            const struct = (this.dataLoader.layers || []).find(l => l.id === args.structure_id);
            if (struct && struct.coords && struct.coords.length > 0) {
                const sumLat = struct.coords.reduce((acc, c) => acc + c[0], 0);
                const sumLon = struct.coords.reduce((acc, c) => acc + c[1], 0);
                cLat = sumLat / struct.coords.length;
                cLon = sumLon / struct.coords.length;
            }
        }

        if (cLat === undefined || cLon === undefined) {
            throw new Error("Se requieren coordenadas de centro (center_lat, center_lon) o un structure_id válido.");
        }

        const allPts = this.dataLoader.points || [];
        const inBuffer = [];

        allPts.forEach(pt => {
            const dist = this.haversineDistanceMeters(cLat, cLon, pt.lat, pt.lon);
            if (dist <= radius) {
                inBuffer.push({
                    point: pt,
                    distance_meters: Math.round(dist)
                });
            }
        });

        const targetElems = args.elements || ['Pb', 'Cu', 'Fe', 'P', 'As', 'Zn'];
        const statsSummary = {};

        targetElems.forEach(elem => {
            const vals = inBuffer
                .map(item => item.point[elem])
                .filter(v => typeof v === 'number' && !isNaN(v));

            if (vals.length > 0) {
                const sum = vals.reduce((a, b) => a + b, 0);
                statsSummary[elem] = {
                    mean: Number((sum / vals.length).toFixed(1)),
                    max: Math.max(...vals),
                    min: Math.min(...vals)
                };
            }
        });

        return {
            success: true,
            center: [Number(cLat.toFixed(6)), Number(cLon.toFixed(6))],
            radius_meters: radius,
            samples_in_buffer: inBuffer.length,
            stats_by_element: statsSummary,
            samples_preview: inBuffer.slice(0, 8).map(ib => ({
                id: ib.point.id,
                distance_m: ib.distance_meters,
                Pb: ib.point.Pb,
                Cu: ib.point.Cu,
                Fe: ib.point.Fe
            }))
        };
    }

    toolGetPointDetails(args = {}) {
        const pid = args.point_id;
        const pt = (this.dataLoader.points || []).find(p => String(p.id) === String(pid));

        if (!pt) {
            throw new Error(`Muestra no encontrada con ID: '${pid}'`);
        }

        const structs = this.getStructuresForPoint(pt.lat, pt.lon);

        return {
            success: true,
            point: {
                id: pt.id,
                coordinates: { lat: pt.lat, lon: pt.lon },
                measurements: pt,
                inside_structures: structs.map(s => s.title)
            }
        };
    }

    toolResetFilters(args = {}) {
        this.activeElement = 'Pb';
        this.thresholdMin = 0;
        this.thresholdMax = null;
        this.activeSector = null;
        this.activeLayerIds = new Set(['WALL_01', 'METALLURGY_ZONE', 'DOMESTIC_ZONE']);

        if (typeof this.onFilterStateChanged === 'function') {
            this.onFilterStateChanged({
                element: this.activeElement,
                thresholdMin: 0,
                thresholdMax: null,
                activeSector: null,
                activeLayers: Array.from(this.activeLayerIds),
                flyTo: false
            });
        }

        const visiblePts = this.getVisiblePoints();

        return {
            success: true,
            message: "Filtros restablecidos a los valores por defecto.",
            active_element: "Pb",
            threshold_min: 0,
            visible_samples: visiblePts.length
        };
    }

    setSelectedPoints(points) {
        this.selectedPoints = Array.isArray(points) ? points : (points ? [points] : []);
    }

    getSelectedPoints() {
        return this.selectedPoints || [];
    }

    clearSelectedPoints() {
        this.selectedPoints = [];
    }

    toolGetSelectedPointsAnalysis() {
        const pts = this.selectedPoints || [];
        if (pts.length === 0) {
            return {
                success: true,
                status: "empty",
                count: 0,
                message: "No hay muestras seleccionadas manualmente en el mapa en este momento. Puede hacer clic en cualquier punto del mapa para seleccionarlo, o mantener la tecla Ctrl (o Cmd en macOS) y hacer clic en varios puntos para seleccionarlos a la vez.",
                recommendation: "Haga clic o Ctrl+Clic sobre las muestras en el mapa."
            };
        }

        const isMulti = pts.length > 1;
        const pointIds = pts.map(p => p.id);
        const geochemPts = pts.filter(p => !p.isGeofisica);
        const geophysPts = pts.filter(p => p.isGeofisica);

        // Centroid calculation
        const sumLat = pts.reduce((acc, p) => acc + p.lat, 0);
        const sumLon = pts.reduce((acc, p) => acc + p.lon, 0);
        const centroid = {
            lat: Number((sumLat / pts.length).toFixed(6)),
            lon: Number((sumLon / pts.length).toFixed(6))
        };

        // Intersecting structures
        const structuresMap = {};
        pts.forEach(p => {
            const structs = this.getStructuresForPoint(p.lat, p.lon);
            structs.forEach(s => {
                if (!structuresMap[s.id]) {
                    structuresMap[s.id] = { id: s.id, title: s.title, type: s.type, points_inside: [] };
                }
                structuresMap[s.id].points_inside.push(p.id);
            });
        });
        const structuresInvolved = Object.values(structuresMap);

        // Multi-element statistics (for geochemical samples)
        const keyElements = ['Pb', 'Cu', 'Zn', 'As', 'Fe', 'P', 'Ca', 'Mn', 'K', 'Al'];
        const extraElements = (this.dataLoader.measurements || []).filter(el => !keyElements.includes(el));
        const allElements = keyElements.concat(extraElements);

        const elementStats = {};
        if (geochemPts.length > 0) {
            allElements.forEach(el => {
                const vals = geochemPts
                    .map(p => p[el])
                    .filter(v => typeof v === 'number' && !isNaN(v));
                if (vals.length > 0) {
                    const sum = vals.reduce((a, b) => a + b, 0);
                    const mean = Number((sum / vals.length).toFixed(2));
                    const min = Math.min(...vals);
                    const max = Math.max(...vals);
                    elementStats[el] = {
                        mean: mean,
                        min: min,
                        max: max,
                        count: vals.length
                    };
                }
            });
        }

        // Geophysics statistics
        let geophysicsStats = null;
        if (geophysPts.length > 0) {
            const ampVals = geophysPts.map(p => p.valor || p.amplitud || 0);
            geophysicsStats = {
                count: geophysPts.length,
                mean_amplitude: Number((ampVals.reduce((a, b) => a + b, 0) / ampVals.length).toFixed(1)),
                max_amplitude: Math.max(...ampVals),
                min_amplitude: Math.min(...ampVals),
                depths_involved: [...new Set(geophysPts.map(p => p.profundidad))],
                anomalies: [...new Set(geophysPts.map(p => p.anomalia_tipo))]
            };
        }

        // Archaeological interpretation
        const interpretations = [];
        const pbMean = elementStats['Pb'] ? elementStats['Pb'].mean : 0;
        const cuMean = elementStats['Cu'] ? elementStats['Cu'].mean : 0;
        const feMean = elementStats['Fe'] ? elementStats['Fe'].mean : 0;
        const pMean = elementStats['P'] ? elementStats['P'].mean : 0;

        if (pbMean >= 150 || cuMean >= 40) {
            interpretations.push(`Anomalía metalúrgica acusada: la media de Pb (${pbMean} ppm) y/o Cu (${cuMean} ppm) supera los umbrales de referencia del oppidum, compatible con escoriales de fundición o zonas de copelación.`);
        }
        if (pMean >= 1000) {
            interpretations.push(`Firma antrópica/doméstica: media de Fósforo (P) de ${pMean} ppm, indicativa de acumulación continuada de materia orgánica o cenizas.`);
        }
        if (feMean >= 25000) {
            interpretations.push(`Alta concentración de hierro (${feMean} ppm), correspondiente a escorias fayalíticas o nódulos gossan.`);
        }
        if (geophysicsStats) {
            interpretations.push(`Prospección Geofísica GPR: ${geophysicsStats.count} reflexiones con amplitud media de ${geophysicsStats.mean_amplitude} ns (máx ${geophysicsStats.max_amplitude} ns) detectadas a profundidades de ${geophysicsStats.depths_involved.join(', ')} m. Compatible con alineamientos de muros o cimentaciones ciclópeas.`);
        }
        if (geochemPts.length > 0 && geophysPts.length > 0) {
            interpretations.push(`Correlación Multi-sensor Directa: Coincidencia espacial entre alta resistividad/amplitud radar subsuperficial y anomalías químicas superficiales, delimitando zonas de hábitat con cimentación y escoriales metalúrgicos asociados.`);
        }

        return {
            success: true,
            status: "active",
            mode: isMulti ? "multi_selection" : "single_selection",
            count: pts.length,
            geochemical_count: geochemPts.length,
            geophysics_count: geophysPts.length,
            selected_ids: pointIds,
            centroid: centroid,
            structures_involved: structuresInvolved,
            element_statistics: elementStats,
            geophysics_statistics: geophysicsStats,
            active_filters: {
                quimico: (window.app && window.app.currentElement) || 'Pb',
                umbral: (window.app && window.app.activeThreshold != null) ? window.app.activeThreshold : 'todos',
                geofisica: (window.mapCtrl && window.mapCtrl.geofisicaFilter) ? window.mapCtrl.geofisicaFilter : null
            },
            interpretations: interpretations,
            points_summary: pts.map(p => ({
                id: p.id,
                isGeofisica: !!p.isGeofisica,
                lat: p.lat,
                lon: p.lon,
                valor: p.valor,
                profundidad: p.profundidad,
                Pb: p.Pb,
                Cu: p.Cu,
                Zn: p.Zn,
                Fe: p.Fe,
                P: p.P
            }))
        };
    }

    async toolIngestTextualMaterial(args = {}) {
        const res = await this.dataLoader.addTextualMaterial(args);
        return {
            success: res.success,
            message: res.message || "Material textual ingerido correctamente y almacenado en la base de datos.",
            document: res.document,
            total_documents: res.total_documents
        };
    }

    async toolSearchScientificPapers(args = {}) {
        const query = args.query || 'Tejada la Vieja Tartessos metalurgia';
        const limit = args.limit || 5;
        try {
            const resp = await fetch(`/api/research/search-papers?q=${encodeURIComponent(query)}&limit=${limit}`);
            if (resp.ok) {
                const data = await resp.json();
                if (window.renderAssistantPapersTray) {
                    window.renderAssistantPapersTray(data.papers || []);
                }
                return {
                    success: true,
                    query: data.query,
                    count: data.count,
                    papers: data.papers,
                    instruccion_asistente: "Presenta la relación de papers encontrados indicando Título, Autores, Año y una síntesis de su aportación a Tejada la Vieja. Informa al usuario de que puede pulsar el botón 'Ingerir en RAG' para incorporar cualquiera de ellos al Data Lake permanente."
                };
            } else {
                throw new Error(`Error en servidor: ${resp.status}`);
            }
        } catch (e) {
            return {
                success: false,
                error: `Error al buscar papers: ${e.message}`
            };
        }
    }

    toolGetScreenSelectionContext(args = {}) {
        const context = {
            timestamp: new Date().toISOString(),
            yacimiento: "Tejada la Vieja",
            quimica_seleccionada: null,
            geofisica_seleccionada: null,
            filtros_activos: null,
            unidades_seleccionadas: [],
            inventario_visible: [],
            bolsas_visibles: [],
            matriz_harris: [],
            areas_estructurales: []
        };

        const geochemPts = (this.selectedPoints || []).filter(p => !p.isGeofisica);
        const geophysPts = (this.selectedPoints || []).filter(p => p.isGeofisica);

        // 1. Quimica seleccionada
        if (geochemPts.length > 0) {
            const elements = ['Pb', 'Cu', 'Fe', 'P', 'Ca', 'Zn', 'As', 'Mn', 'K', 'Sr', 'Al', 'Mg'];
            const stats = {};
            elements.forEach(el => {
                const vals = geochemPts.map(p => p[el]).filter(v => typeof v === 'number' && !isNaN(v));
                if (vals.length > 0) {
                    stats[el] = {
                        mean: Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100,
                        max: Math.max(...vals),
                        min: Math.min(...vals)
                    };
                }
            });
            context.quimica_seleccionada = {
                count: geochemPts.length,
                muestras_ids: geochemPts.map(p => p.id),
                media_elementos: stats,
                centroide: {
                    lat: geochemPts.reduce((a, b) => a + b.lat, 0) / geochemPts.length,
                    lon: geochemPts.reduce((a, b) => a + b.lon, 0) / geochemPts.length
                }
            };
        }

        // 2. Geofisica seleccionada
        if (geophysPts.length > 0) {
            const ampVals = geophysPts.map(p => p.valor || p.amplitud || 0);
            const avgAmp = ampVals.reduce((a, b) => a + b, 0) / ampVals.length;
            context.geofisica_seleccionada = {
                count: geophysPts.length,
                amplitud_media_ns: Math.round(avgAmp * 100) / 100,
                amplitud_max_ns: Math.max(...ampVals),
                amplitud_min_ns: Math.min(...ampVals),
                profundidades: [...new Set(geophysPts.map(p => p.profundidad))],
                anomalias: [...new Set(geophysPts.map(p => p.anomalia_tipo))],
                puntos: geophysPts.map(p => ({
                    id: p.id,
                    amplitud: p.valor,
                    profundidad: p.profundidad,
                    anomalia: p.anomalia_tipo,
                    layer: p.layerTitle,
                    lat: p.lat,
                    lon: p.lon
                }))
            };
        }

        // 3. Filtros Activos del Workspace
        context.filtros_activos = {
            elemento_quimico: (window.app && window.app.currentElement) || 'Pb',
            umbral_quimico_ppm: (window.app && window.app.activeThreshold != null) ? window.app.activeThreshold : 'todos',
            geofisica_filtro: (window.mapCtrl && window.mapCtrl.geofisicaFilter) ? {
                amplitud_min_ns: window.mapCtrl.geofisicaFilter.minVal,
                corte_profundidad_m: window.mapCtrl.geofisicaFilter.depth
            } : null,
            capas_visibles: window.mapCtrl ? Object.keys(window.mapCtrl.layerGroups).filter(k => window.mapCtrl.map.hasLayer(window.mapCtrl.layerGroups[k])) : []
        };

        // 4. Unidades y Harris
        if (window.stratigraphyCtrl) {
            context.unidades_seleccionadas = (window.stratigraphyCtrl.unidades || []).map(u => ({
                id: u.id,
                tipo: u.tipo,
                fase: u.fase,
                zona: u.zona,
                sector: u.sector,
                cota_superior: u.cota_superior_max,
                cota_inferior: u.cota_inferior_min,
                responsable: u.responsable
            }));

            context.matriz_harris = (window.stratigraphyCtrl.matrizHarris || []).map(h => ({
                superior: h.unidad_superior_id,
                inferior: h.unidad_inferior_id,
                relacion: h.tipo_relacion
            }));

            context.bolsas_visibles = (window.stratigraphyCtrl.bolsas || []).map(b => ({
                id: b.id,
                unidad_id: b.unidad_id,
                numero_bolsa: b.numero_bolsa,
                descripcion: b.descripcion,
                coords: [b.lat, b.lon]
            }));

            context.inventario_visible = (window.stratigraphyCtrl.inventario || []).map(i => ({
                id: i.id,
                unidad_id: i.unidad_id,
                numero_inventario: i.numero_inventario,
                tipologia_forma: i.tipologia_forma,
                tipologia_uso: i.tipologia_uso,
                cronologia: i.cronologia,
                tecnica_factura: i.tecnica_factura,
                observaciones: i.observaciones,
                coords: [i.lat, i.lon]
            }));
        }

        // 5. Áreas Estructurales
        if (this.dataLoader && this.dataLoader.layers) {
            context.areas_estructurales = this.dataLoader.layers.map(l => ({
                id: l.id,
                nombre: l.title,
                categoria: l.type,
                descripcion: l.desc
            }));
        }

        // 6. Campañas y Preguntas de Campo
        if (window.campaignCtrl) {
            context.campanas_activas = window.campaignCtrl.activeCampaigns || ['all'];
            context.preguntas_campo = (window.campaignCtrl.questions || []).map(q => ({
                id: q.id,
                ordinal: q.ordinal,
                tipo_vinculo: q.tipo_vinculo,
                ue_id: q.ue_id,
                pregunta: q.pregunta,
                respuesta: q.respuesta,
                estado: q.estado
            }));
            context.diarios_recientes = (window.campaignCtrl.diaryEntries || []).slice(0, 5).map(d => ({
                id: d.id,
                fecha: d.fecha,
                campana_id: d.campana_id,
                sector: d.sector_corte,
                autor_nombre: d.autor_nombre,
                resumen: (d.texto_narrativo || '').slice(0, 120) + '...'
            }));
        }

        const qSummary = context.quimica_seleccionada ? `${context.quimica_seleccionada.count} muestras químicas` : 'Sin química seleccionada';
        const gfSummary = context.geofisica_seleccionada ? `${context.geofisica_seleccionada.count} reflexiones GPR (media: ${context.geofisica_seleccionada.amplitud_media_ns} ns)` : 'Sin geofísica seleccionada';
        const campSummary = context.campanas_activas ? `Campañas: [${context.campanas_activas.join(', ')}]` : '';

        return {
            success: true,
            grounded_context: context,
            resumen_seleccion: `Contexto en pantalla: ${qSummary}; ${gfSummary}; ${campSummary}; ${context.unidades_seleccionadas.length} UEs activas; ${context.inventario_visible.length} piezas de inventario; ${context.matriz_harris.length} relaciones estratigráficas Harris.`
        };
    }

    async toolSearchBolsasMulticampaign(args = {}) {
        try {
            const res = await fetch('/api/bolsas');
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const rawBolsas = await res.json();
            let allBolsas = Array.isArray(rawBolsas) ? rawBolsas : (rawBolsas.bolsas || []);

            // Filter by sigla (e.g. TEJ_2024_008 or 2024_008 or 008)
            if (args.sigla) {
                const sTerm = String(args.sigla).toLowerCase().trim();
                allBolsas = allBolsas.filter(b => 
                    (b.sigla_completa && b.sigla_completa.toLowerCase().includes(sTerm)) ||
                    (b.numero_bolsa && String(b.numero_bolsa).includes(sTerm))
                );
            }

            // Filter by campana_id
            if (args.campana_id && args.campana_id !== 'all') {
                allBolsas = allBolsas.filter(b => b.campana_id === args.campana_id);
            }

            // Filter by ue_id
            if (args.ue_id) {
                const ueTerm = String(args.ue_id).replace(/^ue\s*/i, '').trim();
                allBolsas = allBolsas.filter(b => String(b.unidad_id) === ueTerm);
            }

            // Filter by tipologia / material / contenido
            if (args.tipologia) {
                const tTerm = String(args.tipologia).toLowerCase().trim();
                allBolsas = allBolsas.filter(b => {
                    const desc = ((b.descripcion || '') + ' ' + (b.tipo_material || '')).toLowerCase();
                    if (desc.includes(tTerm)) return true;
                    if ((tTerm.includes('combust') || tTerm.includes('fuego') || tTerm.includes('hogar')) &&
                        (desc.includes('ceniza') || desc.includes('carb') || desc.includes('hogar') || desc.includes('fuego') || desc.includes('cocida'))) {
                        return true;
                    }
                    if (tTerm.includes('cerám') || tTerm.includes('ceram')) {
                        return desc.includes('cerám') || desc.includes('ceram') || desc.includes('ánfora') || desc.includes('plato') || desc.includes('vasija') || desc.includes('galbo');
                    }
                    if (tTerm.includes('metal') || tTerm.includes('escoria')) {
                        return desc.includes('escoria') || desc.includes('plata') || desc.includes('plomo') || desc.includes('litargirio') || desc.includes('bronce') || desc.includes('cobre');
                    }
                    return false;
                });
            }

            // Filter by cronologia (e.g. "siglo v ac", "siglo vi ac", "siglo i dc", or number range)
            if (args.cronologia) {
                const cTerm = String(args.cronologia).toLowerCase().trim();
                allBolsas = allBolsas.filter(b => {
                    const txt = (b.cronologia_texto || '').toLowerCase();
                    if (txt.includes(cTerm)) return true;
                    if (cTerm.includes('siglo v') && (txt.includes('v a.c') || txt.includes('vi - v') || (b.cronologia_inicio <= -450 && b.cronologia_fin >= -550))) return true;
                    if (cTerm.includes('siglo vi') && (txt.includes('vi a.c') || txt.includes('vii - vi') || (b.cronologia_inicio <= -550 && b.cronologia_fin >= -650))) return true;
                    if (cTerm.includes('siglo i') && (txt.includes('i d.c') || txt.includes('i a.c') || (b.cronologia_inicio <= 100 && b.cronologia_fin >= -100))) return true;
                    return false;
                });
            }

            // Enrich each bag with user traceability and linked inventory items
            const enriched = [];
            for (const b of allBolsas) {
                let trazabilidad = [];
                try {
                    const tRes = await fetch(`/api/acciones-trazabilidad?tipo_entidad=bolsa&entidad_id=${b.id}`);
                    if (tRes.ok) {
                        const tData = await tRes.json();
                        trazabilidad = Array.isArray(tData) ? tData : (tData.acciones || []);
                    }
                } catch(e) {}

                enriched.push({
                    id: b.id,
                    sigla: b.sigla_completa || `TEJ_${b.campana_id || '2024'}_${String(b.id).padStart(3, '0')}`,
                    campana: b.campana_id || 'CAMP_2024',
                    ue_id: b.unidad_id,
                    cronologia: b.cronologia_texto || 'Siglo VI - V a.C.',
                    fecha_recuperacion: b.fecha_recuperacion || b.created_at,
                    descripcion: b.descripcion,
                    coordenadas: [b.lat, b.lon],
                    trazabilidad_acciones: trazabilidad.map(a => ({
                        accion: a.tipo_accion,
                        usuario: a.usuario_nombre || a.usuario_id,
                        funcion: a.usuario_funcion,
                        fecha: a.fecha_accion,
                        observaciones: a.observaciones
                    }))
                });
            }

            return {
                success: true,
                count: enriched.length,
                bolsas: enriched,
                filtros_aplicados: args
            };
        } catch(err) {
            return { success: false, error: err.message };
        }
    }

    async toolGenerateDocxReport(args = {}) {
        try {
            const tipo = args.tipo || 'bolsas';
            let endpoint = '/api/reports/query-docx';
            let payload = {};

            if (tipo === 'diario') {
                endpoint = '/api/reports/diary-docx';
                const dRes = await fetch('/api/diario-campo' + (args.campana_id ? `?campana_id=${args.campana_id}` : ''));
                const entries = dRes.ok ? await dRes.json() : [];
                payload = {
                    diary_entries: entries,
                    campana_name: args.campana_name || args.campana_id || 'Campaña General'
                };
            } else {
                let items = args.items || [];
                if (!items.length) {
                    const bRes = await this.toolSearchBolsasMulticampaign(args.filtros || {});
                    items = bRes.bolsas || [];
                }
                payload = {
                    title: args.titulo || 'Informe Oficial de Bolsas y Materiales Arqueológicos',
                    entity_type: tipo,
                    items: items,
                    metadata: {
                        fecha_generacion: new Date().toLocaleDateString('es-ES'),
                        filtros: args.filtros || {},
                        campana: args.campana_id || 'Multicampaña'
                    }
                };
            }

            const res = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            return {
                success: true,
                filename: data.filename,
                download_url: data.download_url,
                mensaje: `Informe Word (.docx) generado satisfactoriamente: "${data.filename}".`
            };
        } catch(err) {
            return { success: false, error: err.message };
        }
    }

    async toolQueryGraphSparqlRag(args = {}) {
        try {
            const mode = args.query_type || 'reason';
            if (mode === 'sparql' && args.sparql_query) {
                const res = await fetch('/api/graph/sparql', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ query: args.sparql_query })
                });
                return await res.json();
            } else {
                const queryText = args.concept_query || args.query || 'Estructuras y ontología';
                const res = await fetch('/api/graph/reason', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ query: queryText })
                });
                return await res.json();
            }
        } catch(err) {
            return { success: false, error: err.message };
        }
    }
}

window.ToolEngine = ToolEngine;

