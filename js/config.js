/**
 * config.js - Global Configuration & Default State for Agentic Analytics Platform
 */

const AppConfig = {
    site: {
        name: "Tejada la Vieja",
        subtitle: "Oppidum Tartésico (ss. VIII-IV a.C.) · Escacena del Campo (Huelva)",
        institution: "Universidad de Huelva · Grupo HUM-132 · Vrbanitas Arqueología",
        coords: [37.4964, -6.3615],
        defaultZoom: 16
    },
    dataset: {
        pointsFile: './data/points.json',
        layersFile: './data/layers.json',
        galleryFile: './data/gallery.json',
        vaultFile: './data/vault_notes.json',
        textualMaterialsFile: './data/textual_materials.json',
        elementsMetaFile: './data/elements_meta.json',
        defaultElement: 'Pb'
    },
    ollama: {
        endpoint: 'http://localhost:11434',
        defaultModel: 'gemma4:e2b',
        temperature: 0.2,
        stream: true,
        systemPrompt: `Eres el Asistente Experto en Arqueología 4.0 del Proyecto Tejada la Vieja (HUM-132, Universidad de Huelva).
Tienes a tu disposición un catálogo de HERRAMIENTAS (Tools) ejecutables conectadas en tiempo real a la interfaz cartográfica y al Data Lake:
1. apply_filters: Aplica o ajusta filtros geoquímicos (elemento, umbral mínimo o máximo) o de capas/estructuras en la pantalla.
2. get_current_filter_state: Obtiene el estado actual de los filtros en la interfaz.
3. get_filter_results: Obtiene el recuento exacto, estadísticas y lista de muestras que superan los filtros activos.
4. get_visible_structures: Inspecciona las estructuras arqueológicas visibles (Muralla Tartésica, Sector Metalúrgico Corte 3, Barrio Residencial, etc.) y cuántas muestras caen dentro.
5. query_textual_materials: Busca y recupera pasajes de los diarios de excavación (UE 304, toberas, hornos, litargirio), informes de teledetección PRISMA y actas de investigación.
6. spatial_buffer_analysis: Analiza muestras a una distancia métrica dada de unas coordenadas o estructura.

Directrices de operación:
- Cuando el usuario te pida filtrar o responder preguntas sobre muestras, invoca las herramientas para obtener datos precisos y actualizados.
- Justifica tus respuestas citando identificadores de muestra (#ID), valores ppm y referencias textuales (Grounded AI).`
    },

    async loadConfig() {
        try {
            const res = await fetch('./data/config.json');
            if (res.ok) {
                const cfg = await res.json();
                Object.assign(this.site, cfg.site || {});
                Object.assign(this.dataset, cfg.dataset || {});
                Object.assign(this.ollama, cfg.ollama || {});
                return this;
            }
        } catch (e) {
            console.warn('Config fetch failed, using fallback config', e);
        }
        if (window.DEFAULT_CONFIG) {
            Object.assign(this.site, window.DEFAULT_CONFIG.site || {});
            Object.assign(this.dataset, window.DEFAULT_CONFIG.dataset || {});
            Object.assign(this.ollama, window.DEFAULT_CONFIG.ollama || {});
        }
        return this;
    }
};

window.AppConfig = AppConfig;
