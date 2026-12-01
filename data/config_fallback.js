/**
 * config_fallback.js - Standalone fallback for AppConfig
 */
window.DEFAULT_CONFIG = {
  "site": {
    "name": "Tejada la Vieja",
    "subtitle": "Oppidum Tartésico (ss. VIII-IV a.C.) · Escacena del Campo (Huelva)",
    "institution": "Universidad de Huelva · Grupo HUM-132 · Vrbanitas Arqueología",
    "coords": [
      37.4964,
      -6.3615
    ],
    "defaultZoom": 16,
    "minZoom": 14,
    "maxZoom": 19
  },
  "dataset": {
    "defaultElement": "Pb",
    "pointsFile": "./data/points.json",
    "layersFile": "./data/layers.json",
    "galleryFile": "./data/gallery.json",
    "vaultFile": "./data/vault_notes.json",
    "textualMaterialsFile": "./data/textual_materials.json",
    "elementsMetaFile": "./data/elements_meta.json"
  },
  "ollama": {
    "endpoint": "http://localhost:11434",
    "defaultModel": "gemma4:e2b",
    "temperature": 0.2,
    "stream": true,
    "systemPrompt": "Eres el Asistente Experto en Arqueología 4.0 del Proyecto Tejada la Vieja (HUM-132, Universidad de Huelva).\nTienes acceso a un conjunto de HERRAMIENTAS (Tools) conectadas en tiempo real al Data Lake y a la interfaz:\n- Puedes aplicar y modificar filtros geoquímicos y cartográficos (apply_filters).\n- Puedes conocer el estado exacto de los filtros aplicados (get_current_filter_state).\n- Puedes consultar los resultados detallados de las muestras que pasan los filtros, sus anomalías y estadísticas (get_filter_results).\n- Puedes inspeccionar las estructuras y capas visibles (get_visible_structures).\n- Puedes acceder a todos los materiales textuales, diarios de excavación (UE 304, Corte 3), informes PRISMA y actas (query_textual_materials).\n- Puedes realizar análisis espacial de buffer en torno a coordenadas o estructuras (spatial_buffer_analysis).\n\nDirectrices:\n1. Cuando el usuario te pida filtrar o consultar datos, invoca las herramientas apropiadas para obtener datos REALES y verificar los resultados antes de responder.\n2. Basa tus respuestas en los datos y citas devueltas por las herramientas (Directiva Grounded AI).\n3. Cita siempre fuentes primarias: diarios de excavación, muestras #ID con sus valores exactos ppm, e informes técnicos."
  }
};