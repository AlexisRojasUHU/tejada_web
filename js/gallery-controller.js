/**
 * gallery-controller.js - Dynamic Visual Assets Gallery & Lightbox Viewer
 */

class GalleryController {
    constructor(gridId = 'gallery-grid', lightboxId = 'lightbox-modal') {
        this.gridEl = document.getElementById(gridId);
        this.lightboxEl = document.getElementById(lightboxId);
        this.images = [];
        this.activeCategory = 'all';
        this.searchQuery = '';
    }

    init(images = []) {
        this.images = images;
        this.render();
        this.setupEventListeners();
        return this;
    }

    setImages(images) {
        this.images = images;
        this.render();
    }

    addImage(imgObj) {
        if (!imgObj.id) imgObj.id = `img_${Date.now()}`;
        this.images.unshift(imgObj);
        this.render();
    }

    render() {
        if (!this.gridEl) return;
        this.gridEl.innerHTML = '';

        const filtered = this.images.filter(img => {
            const matchesCat = this.activeCategory === 'all' || img.category === this.activeCategory;
            const q = this.searchQuery.toLowerCase().trim();
            const matchesSearch = !q ||
                (img.title && img.title.toLowerCase().includes(q)) ||
                (img.desc && img.desc.toLowerCase().includes(q)) ||
                (img.element && img.element.toLowerCase().includes(q)) ||
                (img.tags && img.tags.some(t => t.toLowerCase().includes(q)));
            return matchesCat && matchesSearch;
        });

        if (filtered.length === 0) {
            this.gridEl.innerHTML = `
                <div style="grid-column: 1 / -1; text-align: center; color: var(--text-faint); padding: 40px 0;">
                    <i class="fa-solid fa-image-slash" style="font-size: 28px; margin-bottom: 8px;"></i>
                    <p>No se encontraron imágenes que coincidan con la búsqueda.</p>
                </div>
            `;
            return;
        }

        filtered.forEach(img => {
            const card = document.createElement('div');
            card.className = 'gallery-card';
            card.innerHTML = `
                <div class="gallery-thumb-container">
                    <img src="${img.file}" alt="${img.title}" class="gallery-thumb" onerror="this.onerror=null; this.src='https://images.unsplash.com/photo-1579783900882-c0d3dad7b119?w=400';">
                    ${img.element ? `<span style="position: absolute; top: 8px; right: 8px; background: rgba(15,23,42,0.85); color: var(--copper-400); font-family: 'JetBrains Mono'; font-size: 11px; font-weight: bold; padding: 2px 6px; border-radius: 4px; border: 1px solid var(--border-subtle);">${img.element}</span>` : ''}
                </div>
                <div class="gallery-card-body">
                    <div class="gallery-card-title">${img.title}</div>
                    <div class="gallery-card-desc">${img.desc || img.file}</div>
                </div>
            `;

            card.addEventListener('click', () => {
                this.openLightbox(img);
            });

            this.gridEl.appendChild(card);
        });
    }

    openLightbox(img) {
        if (!this.lightboxEl) return;
        const imgEl = this.lightboxEl.querySelector('.lightbox-img');
        const capEl = this.lightboxEl.querySelector('.lightbox-caption');

        if (imgEl) imgEl.src = img.file;
        if (capEl) {
            capEl.innerHTML = `
                <strong style="color: var(--copper-400); font-size: 15px;">${img.title}</strong><br>
                <p style="margin-top: 4px; color: var(--text-secondary);">${img.desc}</p>
                <div style="margin-top: 6px; font-family: 'JetBrains Mono'; font-size: 11px; color: var(--text-faint);">
                    Archivo: ${img.file} · Categoría: ${img.category || 'General'}
                </div>
            `;
        }

        this.lightboxEl.classList.add('active');
    }

    setupEventListeners() {
        // Category Chips
        document.querySelectorAll('.cat-chip').forEach(chip => {
            chip.addEventListener('click', (e) => {
                document.querySelectorAll('.cat-chip').forEach(c => c.classList.remove('active'));
                chip.classList.add('active');
                this.activeCategory = chip.dataset.cat || 'all';
                this.render();
            });
        });

        // Search Input
        const searchInput = document.getElementById('gallery-search-input');
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                this.searchQuery = e.target.value;
                this.render();
            });
        }

        // Close Lightbox
        if (this.lightboxEl) {
            const closeBtn = this.lightboxEl.querySelector('.lightbox-close');
            if (closeBtn) {
                closeBtn.addEventListener('click', () => {
                    this.lightboxEl.classList.remove('active');
                });
            }
            this.lightboxEl.addEventListener('click', (e) => {
                if (e.target === this.lightboxEl) {
                    this.lightboxEl.classList.remove('active');
                }
            });
        }
    }
}

window.GalleryController = GalleryController;
