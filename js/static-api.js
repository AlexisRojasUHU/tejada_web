/**
 * static-api.js - Versión iPad / estática del prototipo.
 *
 * No hay servidor Python: este archivo intercepta las llamadas a /api/*
 * y responde con una copia de los datos del servidor (data/static_api.js).
 * Los cambios (guardar, borrar...) se aceptan pero no se conservan al recargar.
 * El chat de IA (Ollama) no está disponible en esta versión.
 */
(function () {
    'use strict';
    var DATA = window.__STATIC_API__ || {};
    var origFetch = window.fetch ? window.fetch.bind(window) : null;

    // localStorage puede no estar disponible en algunos navegadores/marcos: sustituto en memoria
    try {
        var k = '__tejada_test__';
        window.localStorage.setItem(k, '1');
        window.localStorage.removeItem(k);
    } catch (e) {
        var mem = {};
        var fake = {
            getItem: function (key) { return Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : null; },
            setItem: function (key, v) { mem[key] = String(v); },
            removeItem: function (key) { delete mem[key]; },
            clear: function () { mem = {}; },
            key: function (i) { return Object.keys(mem)[i] || null; },
            get length() { return Object.keys(mem).length; }
        };
        try { Object.defineProperty(window, 'localStorage', { value: fake, configurable: true }); } catch (e2) { /* sin almacenamiento */ }
    }

    function jsonResponse(body, status) {
        return Promise.resolve(new Response(JSON.stringify(body), {
            status: status || 200,
            headers: { 'Content-Type': 'application/json' }
        }));
    }

    function unavailable(msg) {
        return jsonResponse({ status: 'error', error: msg || 'No disponible en la versión iPad (sin servidor).' }, 503);
    }

    function splitApi(raw) {
        if (typeof raw !== 'string') return null;
        var s = raw;
        if (/^https?:\/\//i.test(s)) {
            try {
                var u = new URL(s);
                if (u.origin !== location.origin) return null;
                s = u.pathname + u.search;
            } catch (e) { return null; }
        }
        if (s.indexOf('/api/') !== 0) return null;
        var q = s.indexOf('?');
        var path = q === -1 ? s : s.slice(0, q);
        var params = q === -1 ? '' : s.slice(q + 1);
        params = params.split('&').filter(function (p) { return p && p.indexOf('_t=') !== 0; }).join('&');
        return { path: path, query: params };
    }

    var WRITE_RE = /\/(save|delete|update|update-position|add|import|orden|clear|retry|batch-upload|transform-content|convert-to-ue|import-vector)$/;

    window.fetch = function (input, init) {
        var raw = typeof input === 'string' ? input : (input && input.url) || '';
        var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();

        // Ollama directo (localhost:11434): no existe en el iPad
        if (/\/\/(localhost|127\.0\.0\.1):11434/.test(raw)) {
            return Promise.reject(new TypeError('Ollama no está disponible en la versión iPad.'));
        }

        var api = splitApi(raw);
        if (!api) {
            return origFetch ? origFetch(input, init) : Promise.reject(new TypeError('fetch no disponible'));
        }

        if (api.path.indexOf('/api/ollama') === 0 || api.path === '/api/chat' || api.path === '/api/generate' || api.path === '/api/tags') {
            return unavailable('El asistente de IA no está disponible en la versión iPad.');
        }

        if (method === 'GET') {
            var full = api.query ? api.path + '?' + api.query : api.path;
            var hit = DATA[full] || DATA[api.path];
            if (api.path.indexOf('/api/research/search-papers') === 0) {
                return jsonResponse({ status: 'error', papers: [], results: [], error: 'La búsqueda de artículos necesita el servidor.' }, 503);
            }
            if (hit && hit.body !== null && hit.body !== undefined) {
                return jsonResponse(JSON.parse(JSON.stringify(hit.body)), hit.status || 200);
            }
            if (api.path.indexOf('/api/usuarios/actividad') === 0) return jsonResponse({ status: 'ok', actividad: [] });
            if (api.path.indexOf('/api/acciones-trazabilidad') === 0) return jsonResponse({ status: 'ok', acciones: [] });
            if (api.path.indexOf('/api/areas-estructurales/contained-entities') === 0) return jsonResponse({ status: 'ok', unidades: [], bolsas: [], inventario: [], sondeos: [] });
            return unavailable();
        }

        // Escrituras: se aceptan para que la interfaz siga funcionando, pero no se guardan
        if (WRITE_RE.test(api.path)) {
            showBanner();
            return jsonResponse({ status: 'ok', success: true, ok: true, demo: true, message: 'Versión iPad: el cambio no se guarda al recargar.' });
        }

        // Consultas que requieren Python (RAG, grafo, informes...): la app usa su alternativa local
        return unavailable();
    };

    // Aviso discreto de versión de demostración
    var bannerShown = false;
    function showBanner() {
        if (bannerShown || !document.body) return;
        bannerShown = true;
        var b = document.createElement('div');
        b.setAttribute('role', 'status');
        b.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:99999;' +
            'max-width:min(92vw,560px);padding:10px 40px 10px 14px;border-radius:10px;background:rgba(17,24,39,.94);' +
            'color:#f9fafb;font:14px/1.4 Inter,system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35)';
        b.textContent = 'Versión iPad (sin servidor): puedes consultar todo, pero los cambios no se guardan al recargar y el chat de IA no está disponible.';
        var x = document.createElement('button');
        x.type = 'button';
        x.setAttribute('aria-label', 'Cerrar aviso');
        x.textContent = '×';
        x.style.cssText = 'position:absolute;top:2px;right:4px;width:36px;height:36px;border:0;background:none;color:inherit;font-size:22px;cursor:pointer';
        x.onclick = function () { b.remove(); };
        b.appendChild(x);
        document.body.appendChild(b);
        setTimeout(function () { if (b.parentNode) b.remove(); }, 12000);
    }
    window.addEventListener('DOMContentLoaded', function () { setTimeout(showBanner, 1500); });
})();
