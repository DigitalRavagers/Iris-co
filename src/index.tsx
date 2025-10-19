import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serveStatic } from 'hono/cloudflare-workers';
import type { CloudflareBindings } from './types/schema';
import * as db from './lib/db';
import * as payment from './lib/payment';
import * as seo from './lib/seo';

const app = new Hono<{ Bindings: CloudflareBindings }>();

// Enable CORS for API routes
app.use('/api/*', cors());

// Serve static files from public directory
app.use('/static/*', serveStatic({ root: './public' }));
app.use('/favicon.ico', serveStatic({ path: './public/favicon.ico' }));

// ============================================
// API ROUTES - PRODUCTS
// ============================================

app.get('/api/products', async (c) => {
  const { DB } = c.env;
  const collection = c.req.query('collection');
  const featured = c.req.query('featured') === 'true';
  const bestseller = c.req.query('bestseller') === 'true';
  const newArrival = c.req.query('new') === 'true';
  const search = c.req.query('search');

  const products = await db.getProducts(DB, {
    collection,
    is_featured: featured || undefined,
    is_bestseller: bestseller || undefined,
    is_new_arrival: newArrival || undefined,
    search
  });

  return c.json({ success: true, data: products });
});

app.get('/api/products/:slug', async (c) => {
  const { DB } = c.env;
  const slug = c.req.param('slug');

  const product = await db.getProductBySlug(DB, slug);

  if (!product) {
    return c.json({ success: false, error: 'Product not found' }, 404);
  }

  // Get reviews
  const reviews = await db.getProductReviews(DB, product.id);

  return c.json({ success: true, data: { product, reviews } });
});

app.get('/api/collections', async (c) => {
  return c.json({
    success: true,
    data: [
      {
        slug: 'festival-fusion',
        name: 'Festival Fusion',
        description: 'Rich, embellished kaftans for celebrations and special occasions'
      },
      {
        slug: 'resort-elegance',
        name: 'Resort Elegance',
        description: 'Breezy, vacation-ready kaftans for beach and leisure'
      },
      {
        slug: 'urban-chic',
        name: 'Urban Chic',
        description: 'Minimalist, sophisticated kaftans for everyday elegance'
      }
    ]
  });
});

// ============================================
// API ROUTES - CART
// ============================================

app.get('/api/cart/:sessionId', async (c) => {
  const { DB } = c.env;
  const sessionId = c.req.param('sessionId');

  const cart = await db.getCart(DB, sessionId);

  return c.json({ success: true, data: cart });
});

app.post('/api/cart', async (c) => {
  const { DB } = c.env;
  const { sessionId, productId, variantId, quantity } = await c.req.json();

  await db.addToCart(DB, sessionId, productId, variantId, quantity);

  return c.json({ success: true, message: 'Item added to cart' });
});

app.put('/api/cart/:itemId', async (c) => {
  const { DB } = c.env;
  const itemId = parseInt(c.req.param('itemId'));
  const { quantity } = await c.req.json();

  await db.updateCartItem(DB, itemId, quantity);

  return c.json({ success: true, message: 'Cart updated' });
});

app.delete('/api/cart/:itemId', async (c) => {
  const { DB } = c.env;
  const itemId = parseInt(c.req.param('itemId'));

  await db.removeFromCart(DB, itemId);

  return c.json({ success: true, message: 'Item removed from cart' });
});

// ============================================
// API ROUTES - CHECKOUT & ORDERS
// ============================================

app.post('/api/orders', async (c) => {
  const { DB } = c.env;
  const orderData = await c.req.json();

  // Validate cart items
  const cart = await db.getCart(DB, orderData.sessionId);
  if (cart.length === 0) {
    return c.json({ success: false, error: 'Cart is empty' }, 400);
  }

  // Calculate totals
  let subtotal = 0;
  const items = cart.map(item => {
    subtotal += item.product.price * item.quantity;
    return {
      product_id: item.product_id,
      variant_id: item.variant_id,
      quantity: item.quantity
    };
  });

  // Get shipping zone and calculate shipping
  const shippingZone = await db.getShippingZoneByCountry(DB, orderData.shipping_address.country);
  const shipping_cost = shippingZone ? db.calculateShipping(shippingZone, subtotal) : 0;

  // Apply discount if provided
  let discount = 0;
  if (orderData.discount_code) {
    const discountCode = await db.validateDiscountCode(DB, orderData.discount_code, subtotal);
    if (discountCode) {
      discount = discountCode.type === 'percentage'
        ? subtotal * (discountCode.value / 100)
        : discountCode.value;
      await db.applyDiscountCode(DB, discountCode.id);
    }
  }

  // Calculate tax (example: 10% - adjust based on country)
  const tax = (subtotal - discount) * 0.1;
  const total = subtotal + shipping_cost + tax - discount;

  // Generate order number
  const orderNumber = `IRIS${Date.now()}${Math.random().toString(36).substring(7).toUpperCase()}`;

  // Determine currency based on shipping country
  const currency = payment.getCurrencyByCountry(orderData.shipping_address.country);

  // Create order
  const orderId = await db.createOrder(DB, {
    order_number: orderNumber,
    guest_email: orderData.customer_email,
    items,
    shipping_address: orderData.shipping_address,
    billing_address: orderData.billing_address,
    subtotal,
    shipping_cost,
    tax,
    discount,
    total,
    currency
  });

  // Clear cart
  await db.clearCart(DB, orderData.sessionId);

  return c.json({
    success: true,
    data: {
      order_id: orderId,
      order_number: orderNumber,
      total,
      currency
    }
  });
});

app.get('/api/orders/:orderNumber', async (c) => {
  const { DB } = c.env;
  const orderNumber = c.req.param('orderNumber');

  const order = await db.getOrderByNumber(DB, orderNumber);
  if (!order) {
    return c.json({ success: false, error: 'Order not found' }, 404);
  }

  const items = await db.getOrderItems(DB, order.id);

  return c.json({ success: true, data: { order, items } });
});

// ============================================
// API ROUTES - PAYMENT
// ============================================

app.post('/api/payment/create-intent', async (c) => {
  const { DB } = c.env;
  const { order_id, payment_method } = await c.req.json();

  const order = await db.getOrder(DB, order_id);
  if (!order) {
    return c.json({ success: false, error: 'Order not found' }, 404);
  }

  try {
    if (payment_method === 'stripe') {
      const stripeKey = c.env.STRIPE_SECRET_KEY || 'sk_test_placeholder';
      const intent = await payment.createStripePaymentIntent(
        stripeKey,
        order.total,
        order.currency,
        order.id,
        order.guest_email || ''
      );

      await db.updateOrderPaymentStatus(DB, order.id, 'pending', intent.paymentIntentId);

      return c.json({
        success: true,
        data: {
          client_secret: intent.clientSecret,
          payment_intent_id: intent.paymentIntentId
        }
      });
    } else if (payment_method === 'razorpay') {
      const razorpayKey = c.env.RAZORPAY_KEY_ID || 'rzp_test_placeholder';
      const razorpaySecret = c.env.RAZORPAY_KEY_SECRET || 'placeholder';
      
      const razorpayOrder = await payment.createRazorpayOrder(
        razorpayKey,
        razorpaySecret,
        order.total,
        order.currency,
        order.id
      );

      return c.json({
        success: true,
        data: razorpayOrder
      });
    }

    return c.json({ success: false, error: 'Invalid payment method' }, 400);
  } catch (error: any) {
    return c.json({ success: false, error: error.message }, 500);
  }
});

app.post('/api/payment/confirm', async (c) => {
  const { DB } = c.env;
  const { order_id, payment_intent_id, payment_method } = await c.req.json();

  try {
    let verified = false;

    if (payment_method === 'stripe') {
      const stripeKey = c.env.STRIPE_SECRET_KEY || 'sk_test_placeholder';
      verified = await payment.verifyStripePayment(stripeKey, payment_intent_id);
    }

    if (verified) {
      await db.updateOrderPaymentStatus(DB, order_id, 'paid', payment_intent_id);
      return c.json({ success: true, message: 'Payment confirmed' });
    } else {
      await db.updateOrderPaymentStatus(DB, order_id, 'failed');
      return c.json({ success: false, error: 'Payment verification failed' }, 400);
    }
  } catch (error: any) {
    return c.json({ success: false, error: error.message }, 500);
  }
});

// ============================================
// API ROUTES - REVIEWS
// ============================================

app.post('/api/reviews', async (c) => {
  const { DB } = c.env;
  const reviewData = await c.req.json();

  await db.createReview(DB, reviewData);

  return c.json({ success: true, message: 'Review submitted for approval' });
});

// ============================================
// API ROUTES - SHIPPING
// ============================================

app.get('/api/shipping/:country', async (c) => {
  const { DB } = c.env;
  const country = c.req.param('country');
  const cartTotal = parseFloat(c.req.query('total') || '0');

  const zone = await db.getShippingZoneByCountry(DB, country);
  if (!zone) {
    return c.json({ success: false, error: 'Shipping not available to this country' }, 400);
  }

  const cost = db.calculateShipping(zone, cartTotal);

  return c.json({
    success: true,
    data: {
      cost,
      free_threshold: zone.free_shipping_threshold,
      estimated_days: `${zone.estimated_days_min}-${zone.estimated_days_max} days`
    }
  });
});

// ============================================
// SEO ROUTES
// ============================================

app.get('/sitemap.xml', async (c) => {
  const { DB } = c.env;
  const products = await db.getProducts(DB);
  const baseUrl = 'https://irisandco.com'; // Update with actual domain

  const sitemap = seo.generateSitemap(products, baseUrl);

  c.header('Content-Type', 'application/xml');
  return c.body(sitemap);
});

app.get('/robots.txt', (c) => {
  const robots = `User-agent: *
Allow: /
Sitemap: https://irisandco.com/sitemap.xml

# Disallow admin routes
Disallow: /admin/
Disallow: /api/`;

  c.header('Content-Type', 'text/plain');
  return c.body(robots);
});

// ============================================
// FRONTEND PAGES
// ============================================

app.get('/', (c) => {
  return c.html(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>IRIS & CO - Effortless Elegance in Every Kaftan</title>
        <meta name="description" content="Discover premium adjustable kaftans for the modern woman. From festival celebrations to resort elegance, find your perfect style with IRIS & CO." />
        <script src="https://cdn.tailwindcss.com"></script>
        <script>
          tailwind.config = {
            theme: {
              extend: {
                colors: {
                  fuchsia: '#FF1493',
                  seagreen: '#2E8B57'
                }
              }
            }
          }
        </script>
        <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
        <style>
          .hero-gradient {
            background: linear-gradient(135deg, #FF1493 0%, #2E8B57 100%);
          }
        </style>
    </head>
    <body class="bg-gray-50">
        <div id="root">
            <!-- Header -->
            <header class="bg-white shadow-sm sticky top-0 z-50">
                <nav class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
                    <div class="flex justify-between items-center">
                        <div class="text-2xl font-bold text-fuchsia">IRIS & CO.</div>
                        <div class="hidden md:flex space-x-8">
                            <a href="/shop" class="text-gray-700 hover:text-fuchsia">Shop</a>
                            <a href="/collections" class="text-gray-700 hover:text-fuchsia">Collections</a>
                            <a href="/about" class="text-gray-700 hover:text-fuchsia">About</a>
                            <a href="/contact" class="text-gray-700 hover:text-fuchsia">Contact</a>
                        </div>
                        <div class="flex items-center space-x-4">
                            <a href="/cart" class="text-gray-700 hover:text-fuchsia">
                                <i class="fas fa-shopping-bag"></i>
                            </a>
                        </div>
                    </div>
                </nav>
            </header>

            <!-- Hero Section -->
            <section class="hero-gradient text-white py-20">
                <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
                    <h1 class="text-5xl md:text-6xl font-bold mb-6">Effortless Elegance</h1>
                    <p class="text-xl md:text-2xl mb-8 max-w-3xl mx-auto">
                        Discover the perfect kaftan for every moment. One dress, infinite possibilities.
                    </p>
                    <div class="flex justify-center space-x-4">
                        <a href="/shop" class="bg-white text-fuchsia px-8 py-3 rounded-full font-semibold hover:bg-gray-100 transition">
                            Shop Now
                        </a>
                        <a href="/collections" class="border-2 border-white px-8 py-3 rounded-full font-semibold hover:bg-white hover:text-fuchsia transition">
                            Explore Collections
                        </a>
                    </div>
                </div>
            </section>

            <!-- Collections Preview -->
            <section class="py-16 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                <h2 class="text-3xl font-bold text-center mb-12 text-gray-800">Our Collections</h2>
                <div class="grid md:grid-cols-3 gap-8">
                    <div class="bg-white rounded-lg shadow-lg overflow-hidden group cursor-pointer">
                        <div class="h-64 bg-gradient-to-br from-pink-500 to-purple-600 group-hover:scale-105 transition-transform"></div>
                        <div class="p-6">
                            <h3 class="text-xl font-bold mb-2">Festival Fusion</h3>
                            <p class="text-gray-600">Rich, embellished kaftans for celebrations</p>
                        </div>
                    </div>
                    <div class="bg-white rounded-lg shadow-lg overflow-hidden group cursor-pointer">
                        <div class="h-64 bg-gradient-to-br from-teal-400 to-cyan-600 group-hover:scale-105 transition-transform"></div>
                        <div class="p-6">
                            <h3 class="text-xl font-bold mb-2">Resort Elegance</h3>
                            <p class="text-gray-600">Breezy vacation-ready kaftans</p>
                        </div>
                    </div>
                    <div class="bg-white rounded-lg shadow-lg overflow-hidden group cursor-pointer">
                        <div class="h-64 bg-gradient-to-br from-gray-700 to-gray-900 group-hover:scale-105 transition-transform"></div>
                        <div class="p-6">
                            <h3 class="text-xl font-bold mb-2">Urban Chic</h3>
                            <p class="text-gray-600">Minimalist everyday elegance</p>
                        </div>
                    </div>
                </div>
            </section>

            <!-- Features -->
            <section class="bg-white py-16">
                <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div class="grid md:grid-cols-4 gap-8 text-center">
                        <div>
                            <i class="fas fa-shipping-fast text-4xl text-fuchsia mb-4"></i>
                            <h3 class="font-bold mb-2">Free Global Shipping</h3>
                            <p class="text-sm text-gray-600">On orders over $200</p>
                        </div>
                        <div>
                            <i class="fas fa-sync-alt text-4xl text-seagreen mb-4"></i>
                            <h3 class="font-bold mb-2">Easy Returns</h3>
                            <p class="text-sm text-gray-600">30-day return policy</p>
                        </div>
                        <div>
                            <i class="fas fa-adjust text-4xl text-fuchsia mb-4"></i>
                            <h3 class="font-bold mb-2">Adjustable Fit</h3>
                            <p class="text-sm text-gray-600">One dress, multiple moods</p>
                        </div>
                        <div>
                            <i class="fas fa-leaf text-4xl text-seagreen mb-4"></i>
                            <h3 class="font-bold mb-2">Sustainable</h3>
                            <p class="text-sm text-gray-600">Ethically sourced fabrics</p>
                        </div>
                    </div>
                </div>
            </section>

            <!-- Footer -->
            <footer class="bg-gray-900 text-white py-12">
                <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div class="grid md:grid-cols-4 gap-8">
                        <div>
                            <h3 class="text-xl font-bold mb-4">IRIS & CO.</h3>
                            <p class="text-gray-400">Effortless Elegance</p>
                        </div>
                        <div>
                            <h4 class="font-bold mb-4">Shop</h4>
                            <ul class="space-y-2 text-gray-400">
                                <li><a href="/shop">All Products</a></li>
                                <li><a href="/collections">Collections</a></li>
                                <li><a href="/new-arrivals">New Arrivals</a></li>
                            </ul>
                        </div>
                        <div>
                            <h4 class="font-bold mb-4">Support</h4>
                            <ul class="space-y-2 text-gray-400">
                                <li><a href="/contact">Contact Us</a></li>
                                <li><a href="/shipping">Shipping Info</a></li>
                                <li><a href="/returns">Returns</a></li>
                            </ul>
                        </div>
                        <div>
                            <h4 class="font-bold mb-4">Follow Us</h4>
                            <div class="flex space-x-4">
                                <a href="#" class="text-2xl hover:text-fuchsia"><i class="fab fa-instagram"></i></a>
                                <a href="#" class="text-2xl hover:text-fuchsia"><i class="fab fa-facebook"></i></a>
                                <a href="#" class="text-2xl hover:text-fuchsia"><i class="fab fa-pinterest"></i></a>
                            </div>
                        </div>
                    </div>
                    <div class="border-t border-gray-800 mt-8 pt-8 text-center text-gray-400">
                        <p>&copy; 2025 IRIS & CO. All rights reserved.</p>
                    </div>
                </div>
            </footer>
        </div>
        
        <script src="https://cdn.jsdelivr.net/npm/axios@1.6.0/dist/axios.min.js"></script>
        <script>
          // Initialize cart session
          let sessionId = localStorage.getItem('cart_session') || 'session_' + Date.now() + Math.random().toString(36);
          localStorage.setItem('cart_session', sessionId);
        </script>
    </body>
    </html>
  `);
});

// Shop page
app.get('/shop', async (c) => {
  const { DB } = c.env;
  const products = await db.getProducts(DB);
  
  return c.html(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Shop All Kaftans - IRIS & CO</title>
        <script src="https://cdn.tailwindcss.com"></script>
        <script>
          tailwind.config = {
            theme: {
              extend: {
                colors: {
                  fuchsia: '#FF1493',
                  seagreen: '#2E8B57'
                }
              }
            }
          }
        </script>
        <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
    </head>
    <body class="bg-gray-50">
        <!-- Same header as homepage -->
        <header class="bg-white shadow-sm sticky top-0 z-50">
            <nav class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
                <div class="flex justify-between items-center">
                    <a href="/" class="text-2xl font-bold text-fuchsia">IRIS & CO.</a>
                    <div class="hidden md:flex space-x-8">
                        <a href="/shop" class="text-fuchsia font-semibold">Shop</a>
                        <a href="/collections" class="text-gray-700 hover:text-fuchsia">Collections</a>
                        <a href="/about" class="text-gray-700 hover:text-fuchsia">About</a>
                        <a href="/contact" class="text-gray-700 hover:text-fuchsia">Contact</a>
                    </div>
                    <div class="flex items-center space-x-4">
                        <a href="/cart" class="text-gray-700 hover:text-fuchsia">
                            <i class="fas fa-shopping-bag"></i>
                        </a>
                    </div>
                </div>
            </nav>
        </header>

        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
            <h1 class="text-4xl font-bold mb-8">All Kaftans</h1>
            
            <div class="grid md:grid-cols-3 lg:grid-cols-4 gap-6" id="products">
                ${products.map(p => `
                  <div class="bg-white rounded-lg shadow-md overflow-hidden group cursor-pointer" onclick="window.location='/shop/${p.slug}'">
                      <div class="relative h-80">
                          <img src="${p.images[0]?.url}" alt="${p.name}" class="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                          ${p.is_featured ? '<span class="absolute top-2 left-2 bg-fuchsia text-white px-3 py-1 rounded-full text-sm">Featured</span>' : ''}
                      </div>
                      <div class="p-4">
                          <h3 class="font-bold text-lg mb-2">${p.name}</h3>
                          <p class="text-gray-600 text-sm mb-2 line-clamp-2">${p.description}</p>
                          <div class="flex justify-between items-center">
                              <span class="text-xl font-bold text-fuchsia">$${p.price}</span>
                              ${p.compare_at_price ? `<span class="text-gray-400 line-through">$${p.compare_at_price}</span>` : ''}
                          </div>
                      </div>
                  </div>
                `).join('')}
            </div>
        </div>
    </body>
    </html>
  `);
});

export default app;
