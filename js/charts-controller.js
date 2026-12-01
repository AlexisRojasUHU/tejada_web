/**
 * charts-controller.js - Chart.js Visualizations (Inspector Bar & PRISMA Spectra)
 */

class ChartsController {
    constructor() {
        this.sampleChartInstance = null;
        this.spectraChartInstance = null;
        this.bottomChartInstance = null;
    }

    renderSampleChart(pointOrPoints, maybeElements = []) {
        // Support both renderSampleChart(pts, elems) and renderSampleChart('sampleChart', pts, elems)
        let points = pointOrPoints;
        let availableElements = maybeElements;
        if (typeof points === 'string') {
            points = arguments[1];
            availableElements = arguments[2] || [];
        }

        const canvas = document.getElementById('sampleChart');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');

        if (this.sampleChartInstance) {
            this.sampleChartInstance.destroy();
            this.sampleChartInstance = null;
        }

        if (!points) return;
        const pts = Array.isArray(points) ? points : [points];
        if (pts.length === 0) return;

        const isMulti = pts.length > 1;

        // Check if points are purely geophysics
        const geophysPts = pts.filter(p => p && p.isGeofisica);
        const geochemPts = pts.filter(p => p && !p.isGeofisica);

        if (geochemPts.length === 0 && geophysPts.length > 0) {
            // Render Geophysics Inspector Profile
            const avgAmp = (geophysPts.reduce((a, b) => a + (b.valor || 0), 0) / geophysPts.length).toFixed(1);
            const maxAmp = Math.max(...geophysPts.map(p => p.valor || 0));
            const avgProf = (geophysPts.reduce((a, b) => a + (b.profundidad || 0), 0) / geophysPts.length).toFixed(2);
            
            const labels = isMulti 
                ? ['Amplitud Media', 'Amplitud Máx', 'Prof. Media (x50)', 'Reflexiones']
                : ['Amplitud (ns)', 'Nivel Señal (%)', 'Prof. (cm)', 'Reflexión'];
            
            const dataVals = isMulti
                ? [parseFloat(avgAmp), maxAmp, parseFloat(avgProf) * 50, geophysPts.length]
                : [
                    geophysPts[0].valor || 0,
                    Math.round(((geophysPts[0].valor || 0) / 185) * 100),
                    Math.round((geophysPts[0].profundidad || 0) * 100),
                    1
                ];

            this.sampleChartInstance = new Chart(ctx, {
                type: 'bar',
                data: {
                    labels: labels,
                    datasets: [{
                        label: isMulti ? `Georadar (${geophysPts.length} reflexiones)` : (geophysPts[0].layerTitle || 'Reflexión GPR'),
                        data: dataVals,
                        backgroundColor: ['#f59e0b', '#ef4444', '#38bdf8', '#10b981'],
                        borderRadius: 4
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { display: isMulti, labels: { color: '#f59e0b', font: { size: 10, family: 'JetBrains Mono' } } },
                        tooltip: {
                            callbacks: {
                                label: (c) => `${c.label}: ${c.raw}`
                            }
                        }
                    },
                    scales: {
                        y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#94a3b8', font: { size: 9 } } },
                        x: { grid: { display: false }, ticks: { color: '#cbd5e1', font: { size: 9 } } }
                    }
                }
            });
            return;
        }

        // Pick elements present in samples, prioritizing primary archaeological markers
        const priority = ['Pb', 'Cu', 'Zn', 'As', 'Fe', 'P', 'Ca', 'Mn', 'K', 'Al'];
        const chosen = [];

        priority.forEach(el => {
            const hasVal = pts.some(p => p && typeof p[el] === 'number' && !isNaN(p[el]));
            if (hasVal) {
                chosen.push(el);
            }
        });

        // Add any additional dynamic measurements
        (availableElements || []).forEach(el => {
            if (!chosen.includes(el) && chosen.length < 9) {
                const hasVal = pts.some(p => p && typeof p[el] === 'number' && !isNaN(p[el]));
                if (hasVal) {
                    chosen.push(el);
                }
            }
        });

        if (chosen.length === 0) return;

        // Compute statistics (mean, min, max, count) for each chosen element
        const statsPerElement = {};
        chosen.forEach(el => {
            const vals = pts
                .map(p => p ? p[el] : undefined)
                .filter(v => typeof v === 'number' && !isNaN(v));
            if (vals.length > 0) {
                const sum = vals.reduce((a, b) => a + b, 0);
                const mean = sum / vals.length;
                const min = Math.min(...vals);
                const max = Math.max(...vals);
                statsPerElement[el] = { mean: mean, min: min, max: max, count: vals.length };
            } else {
                statsPerElement[el] = { mean: 0, min: 0, max: 0, count: 0 };
            }
        });

        const labels = chosen;
        const displayVals = chosen.map(el => {
            const meanVal = statsPerElement[el].mean;
            if (el === 'Fe' || el === 'Al') return meanVal / 200;
            if (el === 'Ca' || el === 'K') return meanVal / 50;
            if (el === 'P') return meanVal / 5;
            return meanVal;
        });

        const colors = [
            '#f97316', '#ea580c', '#38bdf8', '#ef4444',
            '#eab308', '#10b981', '#94a3b8', '#a855f7', '#06b6d4'
        ];

        const datasetLabel = isMulti 
            ? `Media (${pts.length} muestras)` 
            : `Muestra #${pts[0].id || '1'}`;

        this.sampleChartInstance = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: datasetLabel,
                    data: displayVals,
                    backgroundColor: colors.slice(0, chosen.length),
                    borderRadius: 4
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        display: isMulti,
                        labels: {
                            color: '#38bdf8',
                            font: { size: 10, family: 'JetBrains Mono' },
                            boxWidth: 10
                        }
                    },
                    tooltip: {
                        callbacks: {
                            label: function(context) {
                                const idx = context.dataIndex;
                                const elem = chosen[idx];
                                const stat = statsPerElement[elem];
                                if (isMulti) {
                                    return `${elem}: Media ${stat.mean.toFixed(1)} ppm [Mín: ${stat.min.toFixed(1)}, Máx: ${stat.max.toFixed(1)}, n=${stat.count}]`;
                                } else {
                                    return `${elem}: ${stat.mean.toLocaleString()} ppm`;
                                }
                            }
                        }
                    }
                },
                scales: {
                    y: {
                        grid: { color: 'rgba(255,255,255,0.05)' },
                        ticks: { color: '#94a3b8', font: { size: 9 } }
                    },
                    x: {
                        grid: { display: false },
                        ticks: { color: '#cbd5e1', font: { size: 10, family: 'JetBrains Mono' } }
                    }
                }
            }
        });
    }

    initSpectraChart() {
        const canvas = document.getElementById('spectraChart');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');

        const wavelengths = [];
        const soilReflectance = [];
        const slagReflectance = [];

        for (let w = 400; w <= 2450; w += 50) {
            wavelengths.push(`${w}nm`);
            let soil = 0.15 + (w - 400) * 0.00015;
            if (w >= 1350 && w <= 1450) soil *= 0.65;
            if (w >= 1850 && w <= 1950) soil *= 0.55;
            if (w >= 2200 && w <= 2350) soil *= 0.85;
            soilReflectance.push(soil);

            let slag = 0.10 + (w - 400) * 0.0001;
            if (w >= 700 && w <= 950) slag *= 0.70; // IOI absorption
            if (w >= 1350 && w <= 1450) slag *= 0.60;
            if (w >= 1850 && w <= 1950) slag *= 0.50;
            slagReflectance.push(slag);
        }

        if (this.spectraChartInstance) {
            this.spectraChartInstance.destroy();
        }

        this.spectraChartInstance = new Chart(ctx, {
            type: 'line',
            data: {
                labels: wavelengths,
                datasets: [
                    {
                        label: 'Escorial / Hornos (Fe IOI)',
                        data: slagReflectance,
                        borderColor: '#b87333',
                        backgroundColor: 'rgba(184, 115, 51, 0.15)',
                        borderWidth: 2,
                        fill: true,
                        pointRadius: 0,
                        tension: 0.3
                    },
                    {
                        label: 'Suelo Natural / Fondo',
                        data: soilReflectance,
                        borderColor: '#64748b',
                        borderWidth: 1.5,
                        borderDash: [4, 4],
                        pointRadius: 0,
                        tension: 0.3
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { labels: { color: '#cbd5e1', font: { size: 10 } } }
                },
                scales: {
                    y: {
                        grid: { color: 'rgba(255,255,255,0.05)' },
                        ticks: { color: '#94a3b8', font: { size: 9 } }
                    },
                    x: {
                        grid: { display: false },
                        ticks: { color: '#94a3b8', font: { size: 8 }, maxTicksLimit: 8 }
                    }
                }
            }
        });
    }

    renderBottomHistogram(canvasIdOrPoints, maybePoints, maybeActiveTab) {
        let canvasId = 'dockHistogramChart';
        let points = canvasIdOrPoints;
        let activeTab = 'combined';

        if (typeof canvasIdOrPoints === 'string') {
            canvasId = canvasIdOrPoints;
            points = maybePoints || [];
            activeTab = maybeActiveTab || 'combined';
        } else {
            activeTab = maybePoints || 'combined';
        }

        const canvas = document.getElementById(canvasId);
        if (!canvas) return;
        const ctx = canvas.getContext('2d');

        if (this.bottomChartInstance) {
            this.bottomChartInstance.destroy();
            this.bottomChartInstance = null;
        }

        if (!points || !Array.isArray(points) || points.length === 0) return;

        const geochemPts = points.filter(p => p && !p.isGeofisica);
        const geophysPts = points.filter(p => p && p.isGeofisica);

        let labels = [];
        let datasets = [];

        if (activeTab === 'geochemistry') {
            const elems = ['Pb', 'Cu', 'Zn', 'As', 'Fe', 'P', 'Ca', 'Mn', 'K', 'Al'];
            const activeElems = elems.filter(el => geochemPts.some(p => typeof p[el] === 'number' && !isNaN(p[el])));
            labels = activeElems;
            const values = activeElems.map(el => {
                const vals = geochemPts.map(p => p[el]).filter(v => typeof v === 'number' && !isNaN(v));
                if (vals.length === 0) return 0;
                const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
                if (el === 'Fe' || el === 'Al') return Math.round(mean / 100);
                if (el === 'Ca' || el === 'K') return Math.round(mean / 20);
                if (el === 'P') return Math.round(mean / 5);
                return Math.round(mean);
            });
            datasets = [{
                label: `Geoquímica media (${geochemPts.length} muestras, ppm)`,
                data: values,
                backgroundColor: ['#f97316', '#ea580c', '#38bdf8', '#ef4444', '#eab308', '#10b981', '#94a3b8', '#a855f7', '#06b6d4', '#64748b'].slice(0, activeElems.length),
                borderRadius: 4
            }];
        } else if (activeTab === 'geophysics') {
            if (geophysPts.length <= 15) {
                labels = geophysPts.map((p, idx) => `R-${idx + 1} (${p.profundidad}m)`);
                datasets = [{
                    label: `Amplitud de Reflexión GPR (ns)`,
                    data: geophysPts.map(p => p.valor || p.amplitud || 0),
                    backgroundColor: geophysPts.map(p => {
                        const v = p.valor || p.amplitud || 0;
                        return v >= 120 ? '#ef4444' : (v >= 65 ? '#f59e0b' : '#38bdf8');
                    }),
                    borderRadius: 4
                }];
            } else {
                // Bin histogram: [15-40, 41-70, 71-100, 101-135, 136-185]
                labels = ['15-40 ns (Bajo)', '41-70 ns (Medio)', '71-100 ns (Alto)', '101-135 ns (Fuerte)', '136-185 ns (Anomalía Máx)'];
                const bins = [0, 0, 0, 0, 0];
                geophysPts.forEach(p => {
                    const v = p.valor || p.amplitud || 0;
                    if (v <= 40) bins[0]++;
                    else if (v <= 70) bins[1]++;
                    else if (v <= 100) bins[2]++;
                    else if (v <= 135) bins[3]++;
                    else bins[4]++;
                });
                datasets = [{
                    label: `Frecuencia de Reflexiones GPR (${geophysPts.length} total)`,
                    data: bins,
                    backgroundColor: ['#38bdf8', '#06b6d4', '#eab308', '#f97316', '#ef4444'],
                    borderRadius: 4
                }];
            }
        } else if (activeTab === 'depth') {
            const depths = [0.5, 1.0, 1.5, 2.0];
            labels = depths.map(d => `${d} m`);
            const depthCounts = depths.map(d => geophysPts.filter(p => Math.abs((p.profundidad || 0) - d) <= 0.25).length);
            datasets = [{
                label: `Reflexiones por rodaja de profundidad (${geophysPts.length} total)`,
                data: depthCounts,
                backgroundColor: ['#38bdf8', '#0284c7', '#2563eb', '#1d4ed8'],
                borderRadius: 4
            }];
        } else {
            // Combined Multi-sensor Histogram
            if (geochemPts.length > 0 && geophysPts.length > 0) {
                // Dual/multi-sensor comparison
                const pbVals = geochemPts.map(p => p.Pb).filter(v => typeof v === 'number');
                const cuVals = geochemPts.map(p => p.Cu).filter(v => typeof v === 'number');
                const feVals = geochemPts.map(p => p.Fe).filter(v => typeof v === 'number');
                const pVals = geochemPts.map(p => p.P).filter(v => typeof v === 'number');
                const meanPb = pbVals.length ? pbVals.reduce((a, b) => a + b, 0) / pbVals.length : 0;
                const meanCu = cuVals.length ? cuVals.reduce((a, b) => a + b, 0) / cuVals.length : 0;
                const meanFe = feVals.length ? (feVals.reduce((a, b) => a + b, 0) / feVals.length) / 100 : 0;
                const meanP = pVals.length ? (pVals.reduce((a, b) => a + b, 0) / pVals.length) / 10 : 0;

                const gprVals = geophysPts.map(p => p.valor || p.amplitud || 0);
                const avgGpr = gprVals.length ? gprVals.reduce((a, b) => a + b, 0) / gprVals.length : 0;
                const maxGpr = gprVals.length ? Math.max(...gprVals) : 0;
                const avgDepth = (geophysPts.reduce((a, b) => a + (b.profundidad || 0), 0) / geophysPts.length) * 50;

                labels = ['Pb (ppm)', 'Cu (ppm)', 'Fe (/100)', 'P (/10)', 'GPR Media (ns)', 'GPR Máx (ns)', 'Profundidad (x50)'];
                datasets = [{
                    label: `Correlación Multi-sensor (${geochemPts.length} geoquímicas + ${geophysPts.length} geofísicas)`,
                    data: [Math.round(meanPb), Math.round(meanCu), Math.round(meanFe), Math.round(meanP), Math.round(avgGpr), Math.round(maxGpr), Math.round(avgDepth)],
                    backgroundColor: ['#f97316', '#ea580c', '#ef4444', '#eab308', '#f59e0b', '#dc2626', '#38bdf8'],
                    borderRadius: 4
                }];
            } else if (geophysPts.length > 0) {
                // Pure geophysics combined view
                const gprVals = geophysPts.map(p => p.valor || p.amplitud || 0);
                const avgGpr = (gprVals.reduce((a, b) => a + b, 0) / gprVals.length).toFixed(1);
                const maxGpr = Math.max(...gprVals);
                const minGpr = Math.min(...gprVals);
                labels = ['Amplitud Mín', 'Amplitud Media', 'Amplitud Máx', 'Nivel Normalizado (%)', 'Reflexiones Detectadas'];
                datasets = [{
                    label: `Perfil Integrado Georadar (${geophysPts.length} reflexiones)`,
                    data: [minGpr, parseFloat(avgGpr), maxGpr, Math.round((parseFloat(avgGpr) / 185) * 100), geophysPts.length],
                    backgroundColor: ['#38bdf8', '#f59e0b', '#ef4444', '#10b981', '#a855f7'],
                    borderRadius: 4
                }];
            } else {
                // Pure geochemical combined view
                const elems = ['Pb', 'Cu', 'Zn', 'As', 'Fe', 'P', 'Ca'];
                labels = elems.map(el => `${el} medio (ppm)`);
                const vals = elems.map(el => {
                    const vList = geochemPts.map(p => p[el]).filter(v => typeof v === 'number');
                    if (vList.length === 0) return 0;
                    const m = vList.reduce((a, b) => a + b, 0) / vList.length;
                    if (el === 'Fe') return Math.round(m / 100);
                    if (el === 'Ca') return Math.round(m / 20);
                    if (el === 'P') return Math.round(m / 5);
                    return Math.round(m);
                });
                datasets = [{
                    label: `Firma Geoquímica Multielemental (${geochemPts.length} muestras)`,
                    data: vals,
                    backgroundColor: ['#f97316', '#ea580c', '#38bdf8', '#ef4444', '#eab308', '#10b981', '#94a3b8'],
                    borderRadius: 4
                }];
            }
        }

        this.bottomChartInstance = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: datasets
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: { duration: 300 },
                plugins: {
                    legend: {
                        display: true,
                        labels: {
                            color: '#38bdf8',
                            font: { size: 10, family: 'JetBrains Mono' },
                            boxWidth: 10
                        }
                    },
                    tooltip: {
                        callbacks: {
                            label: function(context) {
                                return `${context.dataset.label}: ${context.raw}`;
                            }
                        }
                    }
                },
                scales: {
                    y: {
                        grid: { color: 'rgba(255,255,255,0.06)' },
                        ticks: { color: '#94a3b8', font: { size: 9, family: 'JetBrains Mono' } }
                    },
                    x: {
                        grid: { display: false },
                        ticks: { color: '#cbd5e1', font: { size: 9.5, family: 'JetBrains Mono' } }
                    }
                }
            }
        });
    }
}

window.ChartsController = ChartsController;
