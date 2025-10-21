// IRIS & CO - Main Application JavaScript

// Global State
const AppState = {
  cart: [],
  sessionId: localStorage.getItem('iris_session') || generateSessionId(),
  currency: 'USD',
  products: [],
  collections: []
};

// Generate session ID
function generateSessionId() {
  const id = 'session_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
  localStorage.setItem('iris_session', id);
  return id;
}

// Pre-loader Animation
window.addEventListener('load', () => {
  setTimeout(() => {
    const preloader = document.getElementById('preloader');
    if (preloader) {
      preloader.classList.add('hidden');
      setTimeout(() => preloader.remove(), 800);
    }
  }, 2200); // Show text for 2.2 seconds then fade out
});

// Hero Carousel
const HeroCarousel = {
  currentSlide: 0,
  slides: [],
  taglines: [],
  interval: null,
  duration: 5000, // 5 seconds per slide

  init() {
    this.slides = document.querySelectorAll('.hero-slide');
    this.taglines = document.querySelectorAll('.hero-tagline');
    this.indicators = document.querySelectorAll('.hero-carousel-indicator');
    
    if (this.slides.length === 0) return;
    
    // Show first slide
    this.showSlide(0);
    
    // Start auto-rotation
    this.startAutoRotate();
    
    // Add indicator click handlers
    this.indicators.forEach((indicator, index) => {
      indicator.addEventListener('click', () => {
        this.goToSlide(index);
      });
    });
  },

  showSlide(index) {
    // Remove active class from all
    this.slides.forEach(slide => slide.classList.remove('active'));
    this.taglines.forEach(tagline => tagline.classList.remove('active'));
    this.indicators.forEach(indicator => {
      indicator.classList.remove('active');
      indicator.style.setProperty('--progress', '0%');
    });
    
    // Add active class to current
    if (this.slides[index]) {
      this.slides[index].classList.add('active');
    }
    if (this.taglines[index]) {
      this.taglines[index].classList.add('active');
    }
    if (this.indicators[index]) {
      this.indicators[index].classList.add('active');
    }
    
    this.currentSlide = index;
  },

  nextSlide() {
    const next = (this.currentSlide + 1) % this.slides.length;
    this.showSlide(next);
  },

  goToSlide(index) {
    this.stopAutoRotate();
    this.showSlide(index);
    this.startAutoRotate();
  },

  startAutoRotate() {
    this.stopAutoRotate();
    this.interval = setInterval(() => {
      this.nextSlide();
    }, this.duration);
  },

  stopAutoRotate() {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
  }
};

// Initialize hero carousel after DOM loads
document.addEventListener('DOMContentLoaded', () => {
  HeroCarousel.init();
});

// Sticky Header on Scroll
let lastScroll = 0;
window.addEventListener('scroll', () => {
  const header = document.querySelector('.main-header');
  const currentScroll = window.pageYOffset;
  
  if (currentScroll > 100) {
    header.classList.add('scrolled');
  } else {
    header.classList.remove('scrolled');
  }
  
  lastScroll = currentScroll;
});

// Initialize App
document.addEventListener('DOMContentLoaded', async () => {
  await loadProducts();
  await loadCart();
  initializeFilters();
  initializeSearch();
  updateCartCount();
});

// Load Products from API
async function loadProducts(filters = {}) {
  try {
    showLoading();
    
    let url = '/api/products?';
    if (filters.collection) url += `collection=${filters.collection}&`;
    if (filters.featured) url += `featured=true&`;
    if (filters.search) url += `search=${encodeURIComponent(filters.search)}&`;
    
    const response = await fetch(url);
    const data = await response.json();
    
    if (data.success) {
      AppState.products = data.data;
      renderProducts(data.data);
    }
  } catch (error) {
    console.error('Error loading products:', error);
    showError('Failed to load products. Please try again.');
  } finally {
    hideLoading();
  }
}

// Render Products Grid
function renderProducts(products) {
  const container = document.getElementById('products-grid');
  if (!container) return;
  
  if (products.length === 0) {
    container.innerHTML = '<p class="no-products">No products found matching your criteria.</p>';
    return;
  }
  
  container.innerHTML = products.map(product => {
    const primaryImage = product.images.find(img => img.is_primary) || product.images[0];
    const hasDiscount = product.compare_at_price && product.compare_at_price > product.price;
    
    return `
      <div class="product-card" data-product-id="${product.id}">
        <div class="product-image-container">
          <img src="${primaryImage?.url || '/static/images/placeholder.jpg'}" 
               alt="${product.name}" 
               class="product-image"
               loading="lazy">
          ${product.is_featured ? '<span class="product-badge">Featured</span>' : ''}
          ${product.is_bestseller ? '<span class="product-badge">Bestseller</span>' : ''}
          <button class="product-quick-view" onclick="openQuickView('${product.slug}')">
            Quick View
          </button>
        </div>
        <div class="product-info">
          <div class="product-collection">${formatCollection(product.collection)}</div>
          <h3 class="product-name">${product.name}</h3>
          <div class="product-price">
            <span class="price-current">${formatPrice(product.price, product.currency)}</span>
            ${hasDiscount ? `<span class="price-original">${formatPrice(product.compare_at_price, product.currency)}</span>` : ''}
          </div>
        </div>
      </div>
    `;
  }).join('');
  
  // Add click handlers
  document.querySelectorAll('.product-card').forEach(card => {
    card.addEventListener('click', (e) => {
      if (!e.target.classList.contains('product-quick-view')) {
        const productId = card.dataset.productId;
        const product = AppState.products.find(p => p.id == productId);
        if (product) {
          window.location.href = `/shop/${product.slug}`;
        }
      }
    });
  });
}

// Format collection name
function formatCollection(collection) {
  const map = {
    'festival-fusion': 'Festival Fusion',
    'resort-elegance': 'Resort Elegance',
    'urban-chic': 'Urban Chic'
  };
  return map[collection] || collection;
}

// Format price
function formatPrice(price, currency = 'USD') {
  const symbols = {
    USD: '$', EUR: '€', GBP: '£', AED: 'AED ',
    INR: '₹', BRL: 'R$', CAD: 'C$', AUD: 'A$'
  };
  return `${symbols[currency] || '$'}${price.toFixed(2)}`;
}

// Quick View Modal
async function openQuickView(slug) {
  try {
    const response = await fetch(`/api/products/${slug}`);
    const data = await response.json();
    
    if (data.success) {
      showQuickViewModal(data.data);
    }
  } catch (error) {
    console.error('Error loading product:', error);
  }
}

function showQuickViewModal(product) {
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.innerHTML = `
    <div class="modal-content quick-view-modal">
      <button class="modal-close" onclick="closeModal()">&times;</button>
      <div class="quick-view-grid">
        <div class="quick-view-images">
          <img src="${product.images[0]?.url}" alt="${product.name}" class="quick-view-main-image">
          <div class="quick-view-thumbnails">
            ${product.images.map((img, i) => `
              <img src="${img.url}" alt="${product.name}" 
                   class="thumbnail ${i === 0 ? 'active' : ''}"
                   onclick="changeQuickViewImage('${img.url}')">
            `).join('')}
          </div>
        </div>
        <div class="quick-view-details">
          <h2>${product.name}</h2>
          <div class="product-collection">${formatCollection(product.collection)}</div>
          <div class="product-price">
            <span class="price-current">${formatPrice(product.price, product.currency)}</span>
            ${product.compare_at_price ? `<span class="price-original">${formatPrice(product.compare_at_price, product.currency)}</span>` : ''}
          </div>
          <p class="product-description">${product.description}</p>
          
          ${product.variants.length > 0 ? `
            <div class="size-selector">
              <label>Select Size:</label>
              <div class="size-options">
                ${product.variants.map(v => `
                  <button class="size-btn ${v.stock_quantity > 0 ? '' : 'out-of-stock'}" 
                          data-variant-id="${v.id}"
                          ${v.stock_quantity === 0 ? 'disabled' : ''}>
                    ${v.size}
                  </button>
                `).join('')}
              </div>
            </div>
          ` : ''}
          
          <button class="btn btn-primary add-to-cart-btn" onclick="addToCart(${product.id})">
            Add to Cart
          </button>
          <a href="/shop/${product.slug}" class="btn btn-secondary">View Full Details</a>
        </div>
      </div>
    </div>
  `;
  
  document.body.appendChild(modal);
  setTimeout(() => modal.classList.add('active'), 10);
}

function changeQuickViewImage(url) {
  const mainImage = document.querySelector('.quick-view-main-image');
  if (mainImage) mainImage.src = url;
  
  document.querySelectorAll('.thumbnail').forEach(thumb => thumb.classList.remove('active'));
  event.target.classList.add('active');
}

function closeModal() {
  const modal = document.querySelector('.modal-overlay');
  if (modal) {
    modal.classList.remove('active');
    setTimeout(() => modal.remove(), 300);
  }
}

// Cart Operations
async function loadCart() {
  try {
    const response = await fetch(`/api/cart/${AppState.sessionId}`);
    const data = await response.json();
    
    if (data.success) {
      AppState.cart = data.data;
      updateCartCount();
    }
  } catch (error) {
    console.error('Error loading cart:', error);
  }
}

async function addToCart(productId, variantId = null, quantity = 1) {
  try {
    const response = await fetch('/api/cart', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: AppState.sessionId,
        product_id: productId,
        variant_id: variantId,
        quantity: quantity
      })
    });
    
    const data = await response.json();
    
    if (data.success) {
      await loadCart();
      showNotification('Item added to cart!', 'success');
      closeModal();
    } else {
      showNotification(data.error || 'Failed to add item', 'error');
    }
  } catch (error) {
    console.error('Error adding to cart:', error);
    showNotification('Failed to add item to cart', 'error');
  }
}

function updateCartCount() {
  const cartCount = document.querySelector('.cart-count');
  if (cartCount) {
    const totalItems = AppState.cart.reduce((sum, item) => sum + item.quantity, 0);
    cartCount.textContent = totalItems;
    cartCount.style.display = totalItems > 0 ? 'flex' : 'none';
  }
}

// Open cart sidebar
function openCart() {
  // Will implement cart sidebar in next iteration
  window.location.href = '/cart';
}

// Filters
function initializeFilters() {
  document.querySelectorAll('.filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      
      const collection = btn.dataset.collection;
      loadProducts({ collection: collection === 'all' ? null : collection });
    });
  });
}

// Search
function initializeSearch() {
  const searchInput = document.getElementById('search-input');
  if (searchInput) {
    let searchTimeout;
    searchInput.addEventListener('input', (e) => {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        loadProducts({ search: e.target.value });
      }, 500);
    });
  }
}

// Notifications
function showNotification(message, type = 'info') {
  const notification = document.createElement('div');
  notification.className = `notification notification-${type}`;
  notification.textContent = message;
  
  document.body.appendChild(notification);
  setTimeout(() => notification.classList.add('show'), 10);
  
  setTimeout(() => {
    notification.classList.remove('show');
    setTimeout(() => notification.remove(), 300);
  }, 3000);
}

// Loading states
function showLoading() {
  const container = document.getElementById('products-grid');
  if (container) {
    container.classList.add('loading');
  }
}

function hideLoading() {
  const container = document.getElementById('products-grid');
  if (container) {
    container.classList.remove('loading');
  }
}

function showError(message) {
  showNotification(message, 'error');
}

// Smooth scroll for anchor links
document.querySelectorAll('a[href^="#"]').forEach(anchor => {
  anchor.addEventListener('click', function (e) {
    e.preventDefault();
    const target = document.querySelector(this.getAttribute('href'));
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
});

// Export for use in HTML onclick handlers
window.openQuickView = openQuickView;
window.closeModal = closeModal;
window.addToCart = addToCart;
window.openCart = openCart;
window.changeQuickViewImage = changeQuickViewImage;
