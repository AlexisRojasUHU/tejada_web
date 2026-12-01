/**
 * blackboard-controller.js - Session Blackboard & Live Tool Inspection Console
 * 
 * Manages the interactive Working Memory and Tool Execution Inspector:
 * - Real-time state of applied filters and visible samples
 * - Live stats of the visible dataset
 * - Active archaeological structures & spatial intersections
 * - Tool Call Execution Timeline with detailed input/output inspectability
 */

class BlackboardController {
    constructor(toolEngine, containerIds = {}) {
        this.toolEngine = toolEngine;
        this.containerIds = containerIds;

        // Subscribe to tool engine events
        this.toolEngine.setToolExecutedCallback((entry) => this.renderNewToolCall(entry));
    }

    init() {
        this.updateStateView();
    }

    /**
     * Updates the Blackboard panels based on current toolEngine state
     */
    updateStateView() {
        const state = this.toolEngine.toolGetCurrentFilterState();
        const visiblePts = this.toolEngine.getVisiblePoints();

        // 1. Update Filter Status Widget
        const badgeElem = document.getElementById('bb-active-element');
        if (badgeElem) badgeElem.textContent = `${state.active_element} (${state.element_name})`;

        const badgeThreshold = document.getElementById('bb-threshold');
        if (badgeThreshold) badgeThreshold.textContent = `>= ${state.threshold_min} ${state.unit}`;

        const badgeCount = document.getElementById('bb-visible-count');
        if (badgeCount) badgeCount.textContent = `${state.visible_samples_count} / ${state.total_samples_count} (${state.percentage_visible})`;

        // 2. Update Stats
        const meanEl = document.getElementById('bb-stat-mean');
        const medianEl = document.getElementById('bb-stat-median');
        const maxEl = document.getElementById('bb-stat-max');
        const p85El = document.getElementById('bb-stat-p85');

        if (meanEl) meanEl.textContent = `${state.stats.mean} ${state.unit}`;
        if (medianEl) medianEl.textContent = `${state.stats.median} ${state.unit}`;
        if (maxEl) maxEl.textContent = `${state.stats.max} ${state.unit}`;
        if (p85El) p85El.textContent = `${state.stats.p85} ${state.unit}`;

        // 3. Update Manually Selected Points Card
        this.renderSelectedPointsCard();

        // 4. Update Structures Inside Blackboard
        this.renderStructuresRadar();

        // 5. Update Samples List Preview in Blackboard
        this.renderSamplesPreview(visiblePts, state.active_element);
    }

    renderStructuresRadar() {
        const container = document.getElementById('bb-structures-list');
        if (!container) return;

        const structuresData = this.toolEngine.toolGetVisibleStructures();
        container.innerHTML = '';

        if (!structuresData.structures || structuresData.structures.length === 0) {
            container.innerHTML = '<div style="color: var(--text-faint); font-size: 11px;">No hay estructuras cargadas.</div>';
            return;
        }

        structuresData.structures.forEach(struct => {
            const item = document.createElement('div');
            item.className = 'bb-struct-item';
            item.style.cssText = `
                display: flex;
                justify-content: space-between;
                align-items: center;
                padding: 6px 8px;
                margin-bottom: 4px;
                border-radius: 6px;
                background: rgba(15, 23, 42, 0.4);
                border: 1px solid var(--border-subtle);
                font-size: 11px;
            `;

            const icon = struct.type === 'wall' ? 'fa-shield-halved' :
                         struct.type === 'metallurgy' ? 'fa-fire' :
                         struct.type === 'domestic' ? 'fa-house' : 'fa-layer-group';

            item.innerHTML = `
                <div style="display: flex; align-items: center; gap: 6px;">
                    <i class="fa-solid ${icon}" style="color: var(--copper-400); font-size: 11px;"></i>
                    <span style="font-weight: 500; color: #f1f5f9;">${struct.title}</span>
                </div>
                <div style="display: flex; align-items: center; gap: 8px;">
                    <span class="status-badge" style="font-size: 9px; padding: 2px 6px;">
                        ${struct.active_samples_inside} muestras
                    </span>
                    <button class="btn-icon" data-id="${struct.id}" title="Filtrar por esta estructura" style="padding: 2px 6px; font-size: 10px; cursor: pointer;">
                        <i class="fa-solid fa-crosshairs"></i>
                    </button>
                </div>
            `;

            const btn = item.querySelector('button');
            btn.addEventListener('click', () => {
                this.toolEngine.executeTool('apply_filters', {
                    sector_structure_id: struct.id,
                    fly_to: true
                });
            });

            container.appendChild(item);
        });
    }

    renderSamplesPreview(points, element) {
        const container = document.getElementById('bb-samples-list');
        if (!container) return;

        container.innerHTML = '';

        if (!points || points.length === 0) {
            container.innerHTML = '<div style="color: var(--text-faint); font-size: 11px; padding: 8px;">Ninguna muestra pasa los filtros actuales.</div>';
            return;
        }

        // Sort descending by active element
        const sorted = [...points].sort((a, b) => (b[element] || 0) - (a[element] || 0));
        const preview = sorted.slice(0, 15);

        preview.forEach(pt => {
            const row = document.createElement('div');
            row.className = 'bb-sample-row';
            row.style.cssText = `
                display: flex;
                justify-content: space-between;
                align-items: center;
                padding: 4px 6px;
                border-bottom: 1px solid rgba(255, 255, 255, 0.05);
                font-size: 11px;
                font-family: 'JetBrains Mono', monospace;
            `;

            const val = pt[element] !== undefined ? pt[element].toFixed(1) : '--';

            row.innerHTML = `
                <div style="display: flex; align-items: center; gap: 6px;">
                    <span style="color: var(--copper-400); font-weight: 600;">#${pt.id}</span>
                    <span style="font-size: 9px; color: var(--text-faint);">${pt.lat.toFixed(4)}, ${pt.lon.toFixed(4)}</span>
                </div>
                <div style="display: flex; align-items: center; gap: 8px;">
                    <span style="color: #38bdf8; font-weight: 600;">${val}</span>
                    <button class="btn-icon" data-pid="${pt.id}" title="Inspeccionar perfil multielemental" style="padding: 2px 5px; font-size: 9px; cursor: pointer;">
                        <i class="fa-solid fa-magnifying-glass"></i>
                    </button>
                </div>
            `;

            const btn = row.querySelector('button');
            btn.addEventListener('click', () => {
                if (window.TejadaApp) {
                    window.TejadaApp.inspectPoint(pt);
                }
            });

            container.appendChild(row);
        });
    }

    renderNewToolCall(logEntry) {
        // Also update state view on each tool execution
        this.updateStateView();

        const container = document.getElementById('bb-tool-timeline');
        if (!container) return;

        const emptyMsg = container.querySelector('.timeline-empty');
        if (emptyMsg) emptyMsg.remove();

        const card = document.createElement('div');
        card.className = 'tool-timeline-card glass';
        card.id = logEntry.id;
        card.style.cssText = `
            margin-bottom: 8px;
            padding: 10px;
            border-radius: 8px;
            border-left: 3px solid var(--copper-400);
            background: rgba(15, 23, 42, 0.7);
            font-size: 11px;
            animation: fadeIn 0.3s ease;
        `;

        const argsStr = JSON.stringify(logEntry.args);
        const resultStr = JSON.stringify(logEntry.result, null, 2);

        card.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
                <div style="display: flex; align-items: center; gap: 6px;">
                    <span class="tool-icon-badge" style="background: rgba(184, 115, 51, 0.2); color: var(--copper-400); padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 600;">
                        <i class="fa-solid fa-wrench"></i> ${logEntry.tool}
                    </span>
                    <span style="color: var(--text-faint); font-size: 10px;">${logEntry.timestamp}</span>
                </div>
                <span style="font-family: 'JetBrains Mono'; font-size: 9px; color: var(--emerald-400);">${logEntry.durationMs}ms</span>
            </div>
            
            <div style="font-family: 'JetBrains Mono'; font-size: 10px; color: var(--text-muted); margin-bottom: 6px; word-break: break-all;">
                <strong>Args:</strong> <span style="color: #cbd5e1;">${argsStr}</span>
            </div>

            <!-- Collapsible result summary -->
            <details style="margin-top: 4px; cursor: pointer;">
                <summary style="color: var(--copper-400); font-size: 10px; font-weight: 500;">
                    <i class="fa-solid fa-code"></i> Ver resultado devuelto al Agente (${typeof logEntry.result === 'object' ? Object.keys(logEntry.result).length : 1} campos)
                </summary>
                <pre style="margin-top: 6px; padding: 6px; background: rgba(0,0,0,0.4); border-radius: 4px; color: #a5f3fc; font-size: 9px; max-height: 140px; overflow-y: auto; white-space: pre-wrap; font-family: 'JetBrains Mono';">${resultStr}</pre>
            </details>
        `;

        container.insertBefore(card, container.firstChild);
    }

    updateSelectedPointsView(points) {
        this.renderSelectedPointsCard();
    }

    renderSelectedPointsCard() {
        const emptyEl = document.getElementById('bb-selected-empty');
        const bodyEl = document.getElementById('bb-selected-body');
        const badgeEl = document.getElementById('bb-selected-badge');
        const idsEl = document.getElementById('bb-selected-ids-preview');
        const statsEl = document.getElementById('bb-selected-stats-grid');
        const queryBtn = document.getElementById('btn-bb-query-selection');
        const clearBtn = document.getElementById('btn-bb-clear-selection');

        if (!emptyEl || !bodyEl) return;

        const pts = this.toolEngine ? this.toolEngine.getSelectedPoints() : [];

        if (pts.length === 0) {
            emptyEl.style.display = 'block';
            bodyEl.style.display = 'none';
            if (badgeEl) {
                badgeEl.textContent = '0 seleccionadas';
                badgeEl.style.borderColor = 'rgba(255,255,255,0.1)';
            }
            return;
        }

        emptyEl.style.display = 'none';
        bodyEl.style.display = 'block';

        if (badgeEl) {
            badgeEl.textContent = pts.length === 1 ? '1 muestra activa' : `${pts.length} muestras (Media)`;
            badgeEl.style.borderColor = '#38bdf8';
        }

        const idListStr = pts.map(p => `#${p.id}`).join(', ');
        if (idsEl) {
            idsEl.innerHTML = `<strong>Muestras:</strong> <span style="font-family: 'JetBrains Mono'; color: #38bdf8;">${idListStr}</span>`;
        }

        if (statsEl) {
            const elements = ['Pb', 'Cu', 'Zn', 'P'];
            statsEl.innerHTML = elements.map(el => {
                const vals = pts.map(p => p[el]).filter(v => typeof v === 'number' && !isNaN(v));
                const mean = vals.length > 0 ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1) : '--';
                return `
                    <div style="background: rgba(0,0,0,0.25); padding: 4px; border-radius: 4px; border: 1px solid rgba(56, 189, 248, 0.2);">
                        <div style="color: var(--text-faint); font-size: 9px;">${el} (${pts.length > 1 ? 'Media' : 'Valor'})</div>
                        <div style="color: #38bdf8; font-weight: 600;">${mean}</div>
                    </div>
                `;
            }).join('');
        }

        if (queryBtn) {
            queryBtn.onclick = async () => {
                const chatTab = document.querySelector('.tab-btn[data-tab="chat"]');
                if (chatTab) chatTab.click();
                const prompt = `Analiza las ${pts.length} muestras seleccionadas (${idListStr}) y su correlación con la actividad metalúrgica o doméstica del oppidum.`;
                if (window.app && typeof window.app.handleUserQuery === 'function') {
                    await window.app.handleUserQuery(prompt);
                }
            };
        }

        if (clearBtn) {
            clearBtn.onclick = () => {
                if (window.app) {
                    window.app.mapController.clearSelection();
                    window.app.inspectPoint(null);
                }
            };
        }
    }
}

window.BlackboardController = BlackboardController;
